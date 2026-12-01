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
};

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
    const { getAuth } = await import('./auth');
    const { headers: authHeaders, response: session } = await getAuth().api.getSession({
      headers: request.headers,
      returnHeaders: true,
    });
    const out = new Headers(headers);
    for (const cookie of authHeaders.getSetCookie()) out.append('Set-Cookie', cookie);
    const features = accountFeatures();
    if (!session) return Response.json({ account: null, features }, { headers: out });
    const { prisma } = await import('./prisma');
    const user = await prisma.authUser.findUnique({
      where: { id: session.user.id },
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
    const account: AccountSummary = {
      id: user.id,
      username: user.username,
      displayUsername: user.displayUsername,
      email: user.email,
      emailVerified: user.emailVerified,
      providers,
      hasPassword: providers.includes('credential'),
      createdAt: user.createdAt.toISOString(),
    };
    return Response.json({ account, features }, { headers: out });
  } catch (error) {
    console.error('Account summary unavailable', {
      type: error instanceof Error ? error.name : 'UnknownError',
    });
    return Response.json(
      {
        code: 'ACCOUNT_SERVICE_UNAVAILABLE',
        message: 'Accounts are unavailable right now. Guest play still works.',
      },
      { status: 503, headers: { ...headers, 'Retry-After': '5' } },
    );
  }
}
