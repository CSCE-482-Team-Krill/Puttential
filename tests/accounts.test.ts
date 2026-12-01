import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  guestToken,
  hasAccountSession,
  readCookie,
  rememberSessionCookies,
  takeSessionCookies,
} from '../src/backend/account-cookies';
import {
  accountFeatures,
  authBaseURL,
  authTrustedOrigins,
  googleCredentials,
  trustedIpHeaders,
} from '../src/backend/auth-config';
import {
  changeEmailMessage,
  emailTransport,
  resetPasswordEmail,
  verificationEmail,
} from '../src/backend/email';
import {
  accountLabel,
  publicName,
  validEmail,
  validPassword,
  validUsername,
} from '../src/shared/account-rules';
import { accountMessage, readAccountLink, withoutAccountParams } from '../src/frontend/account-api';

const token = 'a'.repeat(64);

test('cookie helpers find the guest token and either session cookie name', () => {
  const header = `theme=dark; puttential_guest=${token}; other=1`;
  assert.equal(readCookie(header, 'puttential_guest'), token);
  assert.equal(readCookie(header, 'missing'), undefined);
  assert.equal(guestToken(header), token);
  assert.equal(guestToken('puttential_guest=not-hex'), undefined);
  assert.equal(guestToken(null), undefined);
  assert.equal(hasAccountSession(header), false);
  assert.equal(hasAccountSession('puttential.session_token=abc.def'), true);
  assert.equal(hasAccountSession('a=1; __Secure-puttential.session_token=abc'), true);
  assert.equal(hasAccountSession('puttential.session_token='), false);
  assert.equal(hasAccountSession('better-auth.session_token=abc'), false);
});

test('refreshed session cookies are handed to the response once', () => {
  const request = new Request('http://127.0.0.1:3000/api/me');
  rememberSessionCookies(request, []);
  assert.deepEqual(takeSessionCookies(request), []);
  rememberSessionCookies(request, ['puttential.session_data=x; Path=/']);
  assert.deepEqual(takeSessionCookies(request), ['puttential.session_data=x; Path=/']);
  assert.deepEqual(takeSessionCookies(request), []);
});

test('account origin comes from BETTER_AUTH_URL, then APP_ORIGIN, then local development', () => {
  assert.equal(
    authBaseURL({ BETTER_AUTH_URL: 'https://a.example/', APP_ORIGIN: 'https://b.example' }),
    'https://a.example',
  );
  assert.equal(authBaseURL({ APP_ORIGIN: 'https://puttential.app' }), 'https://puttential.app');
  assert.equal(authBaseURL({}), 'http://127.0.0.1:3000');
  assert.throws(() => authBaseURL({ NODE_ENV: 'production' }), /APP_ORIGIN/);
  assert.deepEqual(
    authTrustedOrigins({ NODE_ENV: 'production', APP_ORIGIN: 'https://puttential.app' }),
    ['https://puttential.app'],
  );
  assert.deepEqual(authTrustedOrigins({}), ['http://127.0.0.1:3000', 'http://localhost:3000']);
});

test('Google is offered only with both credentials; Vercel IP header is trusted only on Vercel', () => {
  assert.equal(googleCredentials({ GOOGLE_CLIENT_ID: 'id' }), null);
  assert.deepEqual(googleCredentials({ GOOGLE_CLIENT_ID: ' id ', GOOGLE_CLIENT_SECRET: 's' }), {
    clientId: 'id',
    clientSecret: 's',
  });
  assert.deepEqual(accountFeatures({}), { email: true, google: false });
  assert.deepEqual(trustedIpHeaders({ VERCEL: '1' }), ['x-vercel-forwarded-for']);
  assert.deepEqual(trustedIpHeaders({}), ['x-forwarded-for']);
});

test('account rules match the username plugin and password limits', () => {
  for (const name of ['abc', 'Hao_Lin.2026', 'x'.repeat(24)]) assert.ok(validUsername(name), name);
  for (const name of ['ab', 'x'.repeat(25), 'has space', 'émile', 'a@b'])
    assert.ok(!validUsername(name), name);
  assert.ok(validEmail('player@example.com'));
  assert.ok(!validEmail('player@example'));
  assert.ok(!validEmail('two words@example.com'));
  assert.ok(validPassword('12345678'));
  assert.ok(!validPassword('1234567'));
  assert.ok(!validPassword('x'.repeat(129)));
});

test('email transport never logs links in production and templates escape names', () => {
  assert.equal(emailTransport({}), 'console');
  assert.equal(emailTransport({ RESEND_API_KEY: 're_test' }), 'resend');
  assert.equal(emailTransport({ EMAIL_TRANSPORT: 'memory', RESEND_API_KEY: 're_test' }), 'memory');
  assert.throws(() => emailTransport({ NODE_ENV: 'production' }), /RESEND_API_KEY/);
  assert.throws(
    () => emailTransport({ NODE_ENV: 'production', EMAIL_TRANSPORT: 'memory' }),
    /RESEND_API_KEY/,
  );
  const url = 'https://puttential.app/api/auth/verify-email?token=t&callbackURL=%2F';
  const message = verificationEmail('p@example.com', '<b>Hao</b>', url);
  assert.ok(message.text.includes(url));
  assert.ok(message.html.includes('&lt;b&gt;Hao&lt;/b&gt;'));
  assert.ok(!message.html.includes('<b>Hao</b>'));
  assert.ok(message.html.includes(url.replace(/&/g, '&amp;')));
  assert.match(resetPasswordEmail('p@example.com', null, url).subject, /Reset/);
});

test('account links from email and Google become one Profile notice and leave the URL', () => {
  assert.equal(readAccountLink('?date=2026-11-20'), null);
  assert.deepEqual(readAccountLink('?account=verified'), { kind: 'verified' });
  assert.deepEqual(readAccountLink('?account=welcome'), { kind: 'welcome' });
  assert.deepEqual(readAccountLink('?account=merged'), { kind: 'merged' });
  assert.deepEqual(readAccountLink('?account=reset-password&token=abc'), {
    kind: 'reset-password',
    token: 'abc',
  });
  assert.equal(readAccountLink('?account=reset-password&error=INVALID_TOKEN')?.kind, 'error');
  assert.equal(readAccountLink('?account=verified&error=TOKEN_EXPIRED')?.kind, 'error');
  const google = readAccountLink('?account=error&error=account_not_linked');
  assert.ok(google?.kind === 'error' && /not confirmed/.test(google.message));
  assert.equal(
    withoutAccountParams(
      'https://puttential.app/?account=reset-password&token=abc&date=2026-11-20#x',
    ),
    '/?date=2026-11-20#x',
  );
  assert.equal(withoutAccountParams('https://puttential.app/?account=verified'), '/');
});

test('account errors become sentences a player can act on', () => {
  assert.match(accountMessage('INVALID_EMAIL_OR_PASSWORD'), /Incorrect password/);
  assert.match(accountMessage('EMAIL_TAKEN'), /already registered/);
  assert.match(accountMessage('EMAIL_NOT_FOUND'), /No account/);
  assert.match(accountMessage('PASSWORD_NOT_SET'), /Google/);
  assert.match(accountMessage('USERNAME_IS_ALREADY_TAKEN'), /taken/);
  assert.match(accountMessage('ACCOUNT_NOT_LINKED'), /not confirmed/);
  assert.match(accountMessage(undefined, 429), /Too many attempts/);
  assert.match(accountMessage(undefined, 503), /unavailable/);
  assert.match(accountMessage('SOMETHING_NEW', 400), /did not work/);
});

test('a Vercel Preview links back to itself, trusts both of its URLs and offers no Google', () => {
  const preview = {
    NODE_ENV: 'production',
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    VERCEL_BRANCH_URL: 'puttential-git-accounts-team.vercel.app',
    VERCEL_URL: 'puttential-abc123-team.vercel.app',
    // Even if Production's origin leaks into Preview, links must not point there.
    APP_ORIGIN: 'https://puttential.app',
    GOOGLE_CLIENT_ID: 'id',
    GOOGLE_CLIENT_SECRET: 'secret',
  };
  assert.equal(authBaseURL(preview), 'https://puttential-git-accounts-team.vercel.app');
  assert.deepEqual(authTrustedOrigins(preview), [
    'https://puttential-git-accounts-team.vercel.app',
    'https://puttential-abc123-team.vercel.app',
  ]);
  assert.equal(googleCredentials(preview), null);
  assert.deepEqual(accountFeatures(preview), { email: true, google: false });
  assert.equal(emailTransport(preview), 'console', 'Preview links go to the runtime log');
  assert.equal(emailTransport({ ...preview, RESEND_API_KEY: 're_test' }), 'resend');
  assert.equal(
    authBaseURL({ ...preview, BETTER_AUTH_URL: 'https://preview.example.test/' }),
    'https://preview.example.test',
  );
  // Production still requires Resend.
  assert.throws(() => emailTransport({ ...preview, VERCEL_ENV: 'production' }), /RESEND_API_KEY/);
});

test('the header names the account, and deleted accounts are marked on public names', () => {
  assert.equal(
    accountLabel({ email: 'p@example.com', username: 'hao', displayUsername: 'Hao' }),
    '@Hao',
  );
  assert.equal(accountLabel({ email: 'p@example.com', username: null }), 'p@example.com');
  assert.equal(publicName({ nickname: 'hao' }), 'hao');
  assert.equal(publicName({ nickname: 'hao', accountDeleted: true }), 'hao (account deleted)');
  const url = 'https://puttential.app/api/auth/verify-email?token=t';
  const message = changeEmailMessage('new@example.com', 'Hao', url);
  assert.match(message.subject, /new Puttential email/);
  assert.ok(message.text.includes(url));
});

test('email changes, Google links and deletions return to the Profile with a notice', () => {
  assert.deepEqual(readAccountLink('?account=email-changed'), { kind: 'email-changed' });
  assert.deepEqual(readAccountLink('?account=google-linked'), { kind: 'google-linked' });
  assert.deepEqual(readAccountLink('?account=deleted'), { kind: 'deleted' });
  const expired = readAccountLink('?account=email-changed&error=TOKEN_EXPIRED');
  assert.ok(expired?.kind === 'error' && /email change link/.test(expired.message));
  const taken = readAccountLink('?account=error&error=account_already_linked_to_different_user');
  assert.ok(taken?.kind === 'error' && /another Puttential account/.test(taken.message));
  assert.match(accountMessage('SESSION_EXPIRED'), /log in again/);
});
