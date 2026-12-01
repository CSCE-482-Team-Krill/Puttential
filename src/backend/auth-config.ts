/**
 * Environment-derived account settings. Kept free of Better Auth and Prisma
 * imports so unit tests can check them without a database.
 */

type Env = Record<string, string | undefined>;

/** `npm run game` serves the app here; accounts are tested on this exact origin. */
export const DEVELOPMENT_ORIGIN = 'http://127.0.0.1:3000';

const trimmed = (value: string | undefined) => value?.trim() || undefined;

/** The public origin Better Auth builds email and OAuth links from. */
export function authBaseURL(env: Env = process.env): string {
  const configured = trimmed(env.BETTER_AUTH_URL) ?? trimmed(env.APP_ORIGIN);
  if (configured) return new URL(configured).origin;
  if (env.NODE_ENV === 'production') throw new Error('APP_ORIGIN is required for accounts.');
  return DEVELOPMENT_ORIGIN;
}

/** Origins allowed to call the account API from a browser. */
export function authTrustedOrigins(env: Env = process.env): string[] {
  const origins = new Set([authBaseURL(env)]);
  if (env.NODE_ENV !== 'production') {
    origins.add(DEVELOPMENT_ORIGIN);
    origins.add('http://localhost:3000');
  }
  return [...origins];
}

/** Google sign-in is offered only when both OAuth credentials are configured. */
export function googleCredentials(
  env: Env = process.env,
): { clientId: string; clientSecret: string } | null {
  const clientId = trimmed(env.GOOGLE_CLIENT_ID);
  const clientSecret = trimmed(env.GOOGLE_CLIENT_SECRET);
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Which sign-in methods the account panel should show. */
export function accountFeatures(env: Env = process.env) {
  return { email: true, google: googleCredentials(env) !== null };
}

/** Vercel overwrites its forwarding header, so only that one is trusted there. */
export function trustedIpHeaders(env: Env = process.env): string[] {
  return env.VERCEL ? ['x-vercel-forwarded-for'] : ['x-forwarded-for'];
}
