import { guestToken } from './account-cookies';
import { accountFeatures } from './auth-config';

const headers = {
  'Cache-Control': 'private, no-store',
  Vary: 'Cookie',
  'X-Content-Type-Options': 'nosniff',
};

export type AccountSummary = {
  id: string;
  username: string | null;
  displayUsername: string | null;
  email: string;
  emailVerified: boolean;
  /** Sign-in methods: `credential` (email and password) and/or `google`. */
  providers: string[];
  hasPassword: boolean;
  createdAt: string;
  /** Guest progress on this device that is not in the account yet. */
  device: { courses: number; maps: number } | null;
};

const unavailable = (error: unknown) => {
  console.error('Account service unavailable', {
    type: error instanceof Error ? error.name : 'UnknownError',
  });
  return Response.json(
    {
      code: 'ACCOUNT_SERVICE_UNAVAILABLE',
      message: 'Accounts are unavailable right now. Guest play still works.',
    },
    { status: 503, headers: { ...headers, 'Retry-After': '5' } },
  );
};

/** The signed-in session plus refreshed cookies to send back. */
async function session(request: Request) {
  const { getAuth } = await import('./auth');
  const { headers: authHeaders, response } = await getAuth().api.getSession({
    headers: request.headers,
    returnHeaders: true,
  });
  const out = new Headers(headers);
  for (const cookie of authHeaders.getSetCookie()) out.append('Set-Cookie', cookie);
  return { user: response?.user ?? null, out };
}

/** The account's own guest and, if different, this device's anonymous guest. */
async function guests(userId: string, request: Request) {
  const token = guestToken(request.headers.get('cookie'));
  const { anonymousGuest, guestForAccount } = await import('./account-guest');
  const owned = await guestForAccount(userId, token);
  const device = await anonymousGuest(token);
  return { owned, device: device && device.id !== owned.id ? device : null };
}

/**
 * GET /api/account: who is signed in, for the Profile panel. Returns
 * `{ account: null }` for guests. Also refreshes the session cookie, so a
 * player who keeps visiting stays signed in.
 */
export async function accountHandler(request: Request): Promise<Response> {
  if (request.method !== 'GET')
    return Response.json(
      { code: 'METHOD_NOT_ALLOWED', message: 'Use GET.' },
      { status: 405, headers: { ...headers, Allow: 'GET' } },
    );
  try {
    const { user: signedIn, out } = await session(request);
    const features = accountFeatures();
    if (!signedIn) return Response.json({ account: null, features }, { headers: out });
    const { prisma } = await import('./prisma');
    const user = await prisma.authUser.findUnique({
      where: { id: signedIn.id },
      select: {
        id: true,
        username: true,
        displayUsername: true,
        email: true,
        emailVerified: true,
        createdAt: true,
        accounts: { select: { providerId: true } },
      },
    });
    if (!user) return Response.json({ account: null, features }, { headers: out });
    const providers = [
      ...new Set<string>(user.accounts.map((a: { providerId: string }) => a.providerId)),
    ].sort();
    const { device } = await guests(user.id, request);
    const summary = device ? await (await import('./guest-merge')).deviceSummary(device.id) : null;
    const account: AccountSummary = {
      id: user.id,
      username: user.username,
      displayUsername: user.displayUsername,
      email: user.email,
      emailVerified: user.emailVerified,
      providers,
      hasPassword: providers.includes('credential'),
      createdAt: user.createdAt.toISOString(),
      device: summary && (summary.courses > 0 || summary.maps > 0) ? summary : null,
    };
    return Response.json({ account, features }, { headers: out });
  } catch (error) {
    return unavailable(error);
  }
}

/**
 * GET /api/account/merge lists this device's guest progress; POST
 * `{ puzzleIds, maps }` adds the chosen courses (and authored community maps)
 * to the signed-in account.
 */
export async function accountMergeHandler(request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST')
    return Response.json(
      { code: 'METHOD_NOT_ALLOWED', message: 'Use GET or POST.' },
      { status: 405, headers: { ...headers, Allow: 'GET, POST' } },
    );
  try {
    if (request.method === 'POST') {
      const { checkOrigin, CompetitiveError } = await import('./competitive');
      try {
        checkOrigin(request);
      } catch (error) {
        if (error instanceof CompetitiveError)
          return Response.json(
            { code: error.code, message: error.message },
            { status: error.status, headers },
          );
        throw error;
      }
    }
    const { user, out } = await session(request);
    if (!user)
      return Response.json(
        { code: 'SIGN_IN_REQUIRED', message: 'Log in to add progress to your account.' },
        { status: 401, headers: out },
      );
    const { owned, device } = await guests(user.id, request);
    const merge = await import('./guest-merge');
    if (request.method === 'GET')
      return Response.json(
        device ? await merge.previewMerge(owned.id, device.id) : { courses: [], maps: [] },
        { headers: out },
      );
    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const input = body as { puzzleIds?: unknown; maps?: unknown } | null;
    if (
      !input ||
      !Array.isArray(input.puzzleIds) ||
      input.puzzleIds.length > merge.MERGE_LIMIT ||
      !input.puzzleIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64) ||
      typeof input.maps !== 'boolean'
    )
      return Response.json(
        { code: 'INVALID_SELECTION', message: 'Choose which courses to add.' },
        { status: 400, headers: out },
      );
    const added = device
      ? await merge.mergeDeviceGuest(owned.id, device.id, {
          puzzleIds: input.puzzleIds as string[],
          maps: input.maps,
        })
      : { courses: 0, maps: 0 };
    return Response.json(added, { headers: out });
  } catch (error) {
    return unavailable(error);
  }
}
