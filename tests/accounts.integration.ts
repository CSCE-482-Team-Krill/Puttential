import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { decodePlayer } from '../src/shared/response-validation';

const connection = process.env.TEST_DATABASE_URL;
if (!connection)
  throw new Error(
    'Set TEST_DATABASE_URL to a migrated, provisioned disposable PostgreSQL database.',
  );
const target = new URL(connection);
if (
  !['127.0.0.1', 'localhost'].includes(target.hostname) ||
  !/test|iteration_two/.test(target.pathname)
)
  throw new Error('Integration tests require an explicitly named local test database.');
const origin = 'http://127.0.0.1:3000';
process.env.DATABASE_URL = connection;
process.env.APP_ORIGIN = origin;
process.env.BETTER_AUTH_URL = origin;
// Never send real email from tests, even when .env holds a Resend key.
process.env.EMAIL_TRANSPORT = 'memory';

let competitiveHandler: (typeof import('../src/backend/competitive-http'))['competitiveHandler'];
let authHandler: (typeof import('../src/backend/auth-http'))['authHandler'];
let accountHandler: (typeof import('../src/backend/account-http'))['accountHandler'];
let memoryOutbox: (typeof import('../src/backend/email'))['memoryOutbox'];
let rateLimitStorage: (typeof import('../src/backend/auth'))['rateLimitStorage'];
let prisma: (typeof import('../src/backend/prisma'))['prisma'];
const run = randomUUID().slice(0, 8);
const emails: string[] = [];
const guests: string[] = [];
const started = new Date();

before(async () => {
  ({ competitiveHandler } = await import('../src/backend/competitive-http'));
  ({ authHandler } = await import('../src/backend/auth-http'));
  ({ accountHandler } = await import('../src/backend/account-http'));
  ({ memoryOutbox } = await import('../src/backend/email'));
  ({ rateLimitStorage } = await import('../src/backend/auth'));
  ({ prisma } = await import('../src/backend/prisma'));
});
after(async () => {
  const users = await prisma.authUser.findMany({
    where: { email: { in: emails } },
    select: { guestId: true },
  });
  for (const user of users) if (user.guestId) guests.push(user.guestId);
  await prisma.authUser.deleteMany({ where: { email: { in: emails } } });
  await prisma.authVerification.deleteMany({ where: { createdAt: { gte: started } } });
  await prisma.guest.deleteMany({ where: { id: { in: guests } } });
  await prisma.$executeRaw`DELETE FROM api_rate_limits WHERE key LIKE ${`auth:%`} OR key LIKE ${`email:%`}`;
  await prisma.$disconnect();
});

/** A browser: a cookie jar that follows Set-Cookie, including deletions. */
class Device {
  jar = new Map<string, string>();
  cookie() {
    return [...this.jar].map(([name, value]) => `${name}=${value}`).join('; ');
  }
  absorb(response: Response) {
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(';');
      const split = pair!.indexOf('=');
      const name = pair!.slice(0, split).trim();
      const value = pair!.slice(split + 1).trim();
      const expired = attributes.some((a) => /^\s*max-age=0\s*$/i.test(a)) || value === '';
      if (expired) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    return response;
  }
  signedIn() {
    return [...this.jar.keys()].some((name) => name.endsWith('puttential.session_token'));
  }
}

const headersFor = (device: Device, json: boolean) => ({
  Origin: origin,
  ...(json ? { 'Content-Type': 'application/json' } : {}),
  ...(device.jar.size ? { Cookie: device.cookie() } : {}),
});
async function api(device: Device, path: string, method = 'GET', payload?: unknown) {
  return device.absorb(
    await competitiveHandler(
      new Request(`${origin}/api/${path}`, {
        method,
        headers: headersFor(device, true),
        ...(payload ? { body: JSON.stringify(payload) } : {}),
      }),
    ),
  );
}
async function auth(device: Device, path: string, payload: unknown) {
  return device.absorb(
    await authHandler(
      new Request(`${origin}/api/auth/${path}`, {
        method: 'POST',
        headers: headersFor(device, true),
        body: JSON.stringify(payload),
      }),
    ),
  );
}
async function open(device: Device, url: string) {
  return device.absorb(await authHandler(new Request(url, { headers: headersFor(device, false) })));
}
async function account(device: Device) {
  const response = device.absorb(
    await accountHandler(
      new Request(`${origin}/api/account`, { headers: headersFor(device, false) }),
    ),
  );
  assert.equal(response.status, 200);
  return (await response.json()) as { account: null | Record<string, unknown> };
}
async function me(device: Device) {
  const response = await api(device, 'me');
  assert.equal(response.status, 200, `GET /api/me returned ${response.status}`);
  return decodePlayer(await response.json()).player;
}
/** Bootstraps the device's anonymous guest like the game does. */
async function guest(device: Device) {
  const created = await api(device, 'guest', 'POST', {});
  assert.equal(created.status, 200);
  const player = await me(device);
  guests.push(player.id);
  return player;
}
function newAccount(name: string) {
  const email = `${name}@example.test`;
  emails.push(email);
  return { name, email, password: `pw-${name}-Secret` };
}
const linksTo = (email: string, subject: RegExp) =>
  memoryOutbox()
    .filter((m) => m.to === email && subject.test(m.subject))
    .map((m) => m.text.match(/https?:\/\/\S+/)![0]);

test('a new account adopts the creating device’s guest; signed-out cookies cannot reach it', async () => {
  const laptop = new Device();
  const phone = new Device();
  const laptopGuest = await guest(laptop);
  const phoneGuest = await guest(phone);
  const a = newAccount(`new_${run}`);

  const signUp = await auth(laptop, 'sign-up/email', {
    name: a.name,
    username: a.name,
    displayUsername: a.name,
    email: a.email,
    password: a.password,
    callbackURL: '/?account=verified',
  });
  assert.equal(signUp.status, 200);
  assert.equal(laptop.signedIn(), false, 'no session before the email is confirmed');
  assert.equal((await me(laptop)).id, laptopGuest.id, 'the laptop keeps playing as its guest');
  const created = await prisma.authUser.findUniqueOrThrow({ where: { email: a.email } });
  assert.equal(created.pendingGuestId, laptopGuest.id);
  assert.equal(created.guestId, null);

  const early = await auth(phone, 'sign-in/email', {
    email: a.email,
    password: a.password,
    callbackURL: '/?account=verified',
  });
  assert.equal(early.status, 403);
  assert.equal(((await early.json()) as { code?: string }).code, 'EMAIL_NOT_VERIFIED');
  const links = linksTo(a.email, /Confirm/);
  assert.equal(links.length, 2, 'sign-up and the refused sign-in each send a link');

  // Confirming on the phone signs the phone in; the account adopts the laptop's guest.
  const verified = await open(phone, links.at(-1)!);
  assert.equal(verified.status, 302);
  assert.match(verified.headers.get('location') ?? '', /account=verified/);
  assert.ok(phone.signedIn());
  const owned = await me(phone);
  assert.equal(owned.id, laptopGuest.id);
  assert.equal(owned.nickname, a.name, 'a generated nickname becomes the username');
  const linked = await prisma.authUser.findUniqueOrThrow({ where: { email: a.email } });
  assert.equal(linked.guestId, laptopGuest.id);
  assert.equal(linked.pendingGuestId, null);

  // The phone's anonymous guest is untouched.
  const phoneAlone = new Device();
  phoneAlone.jar.set('puttential_guest', phone.jar.get('puttential_guest')!);
  assert.equal((await me(phoneAlone)).id, phoneGuest.id);
  // The laptop is still signed out, so its cookie no longer reaches the account's guest.
  assert.equal((await api(laptop, 'me')).status, 401);
  const replacement = await guest(laptop);
  assert.notEqual(replacement.id, laptopGuest.id);
});

test('an existing account switches guests on sign-in and back on sign-out', async () => {
  const first = new Device();
  const a = newAccount(`old_${run}`);
  await guest(first);
  assert.equal(
    (
      await auth(first, 'sign-up/email', {
        name: a.name,
        username: a.name,
        email: a.email,
        password: a.password,
      })
    ).status,
    200,
  );
  assert.equal((await open(first, linksTo(a.email, /Confirm/)[0]!)).status, 302);
  const owned = await me(first);

  const tablet = new Device();
  const tabletGuest = await guest(tablet);
  assert.equal((await account(tablet)).account, null);
  const login = await auth(tablet, 'sign-in/username', {
    username: a.name.toUpperCase(),
    password: a.password,
  });
  assert.equal(login.status, 200, 'usernames are case-insensitive');
  assert.equal((await me(tablet)).id, owned.id);
  const summary = (await account(tablet)).account!;
  assert.equal(summary.email, a.email);
  assert.equal(summary.username, a.name);
  assert.deepEqual(summary.providers, ['credential']);
  assert.equal(summary.hasPassword, true);
  assert.equal(summary.emailVerified, true);

  // Writes still require the guest the client confirmed.
  const rename = await api(tablet, 'me', 'PATCH', {
    expectedGuestId: tabletGuest.id,
    nickname: 'Wrong guest',
  });
  assert.equal(rename.status, 409);

  assert.equal((await auth(tablet, 'sign-out', {})).status, 200);
  assert.equal(tablet.signedIn(), false);
  assert.equal((await me(tablet)).id, tabletGuest.id, 'the device guest returns after sign-out');
  assert.equal((await account(tablet)).account, null);

  // A forged or stale session cookie falls back to the device guest.
  tablet.jar.set('puttential.session_token', 'not-a-session');
  assert.equal((await me(tablet)).id, tabletGuest.id);
});

test('password reset works by email link and stays silent for unknown addresses', async () => {
  const device = new Device();
  const a = newAccount(`reset_${run}`);
  await guest(device);
  await auth(device, 'sign-up/email', {
    name: a.name,
    username: a.name,
    email: a.email,
    password: a.password,
  });
  await open(device, linksTo(a.email, /Confirm/)[0]!);
  const before = memoryOutbox().length;
  const unknown = await auth(new Device(), 'request-password-reset', {
    email: `nobody_${run}@example.test`,
    redirectTo: '/?account=reset-password',
  });
  assert.equal(unknown.status, 200);
  assert.equal(memoryOutbox().length, before, 'no email for an unknown address');

  const requested = await auth(new Device(), 'request-password-reset', {
    email: a.email,
    redirectTo: '/?account=reset-password',
  });
  assert.equal(requested.status, 200);
  const landing = await open(new Device(), linksTo(a.email, /Reset/).at(-1)!);
  assert.equal(landing.status, 302);
  const location = new URL(landing.headers.get('location')!, origin);
  assert.equal(location.searchParams.get('account'), 'reset-password');
  const token = location.searchParams.get('token');
  assert.ok(token);
  const reset = await auth(new Device(), 'reset-password', {
    token,
    newPassword: `${a.password}-2`,
  });
  assert.equal(reset.status, 200);
  // Without the short-lived cookie cache, the old session is checked in the database.
  const revoked = new Device();
  revoked.jar.set(
    'puttential.session_token',
    device.jar.get('puttential.session_token') ?? 'missing',
  );
  assert.equal((await api(revoked, 'me')).status, 401, 'reset signs other devices out');
  const old = await auth(new Device(), 'sign-in/email', { email: a.email, password: a.password });
  assert.equal(old.status, 401);
  const fresh = await auth(new Device(), 'sign-in/email', {
    email: a.email,
    password: `${a.password}-2`,
  });
  assert.equal(fresh.status, 200);
});

test('concurrent first requests link exactly one guest to an account', async () => {
  const device = new Device();
  const a = newAccount(`race_${run}`);
  // No guest cookie: the account gets a guest of its own.
  await auth(device, 'sign-up/email', {
    name: a.name,
    username: a.name,
    email: a.email,
    password: a.password,
  });
  assert.equal((await open(device, linksTo(a.email, /Confirm/)[0]!)).status, 302);
  const players = await Promise.all(Array.from({ length: 6 }, () => me(device)));
  assert.equal(new Set(players.map((p) => p.id)).size, 1);
  const user = await prisma.authUser.findUniqueOrThrow({ where: { email: a.email } });
  assert.equal(user.guestId, players[0]!.id);
  assert.equal(players[0]!.nickname, a.name);
});

test('auth rate limits share one fixed window in PostgreSQL', async () => {
  const key = `ip-${run}|/sign-in/email`;
  const rule = { window: 60, max: 2 };
  assert.deepEqual(await rateLimitStorage.consume(key, rule), { allowed: true, retryAfter: null });
  assert.deepEqual(await rateLimitStorage.consume(key, rule), { allowed: true, retryAfter: null });
  const blocked = await rateLimitStorage.consume(key, rule);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfter! >= 1 && blocked.retryAfter! <= 60);
});
