/**
 * Environment-derived account settings. Kept free of Better Auth and Prisma
 * imports so unit tests can check them without a database.
 */

type Env = Record<string, string | undefined>;

/** `npm run game` serves the app here; accounts are tested on this exact origin. */
export const DEVELOPMENT_ORIGIN = 'http://127.0.0.1:3000';

const trimmed = (value: string | undefined) => value?.trim() || undefined;

/** A Vercel Preview deployment: its own database branch and its own URLs. */
export function isVercelPreview(env: Env = process.env): boolean {
  return env.VERCEL === '1' && env.VERCEL_ENV === 'preview';
}

/**
 * Where a Preview deployment is reached: the branch URL, which stays the same
 * across pushes, then the URL of this exact deployment. Vercel sets both
 * without a scheme.
 */
function previewOrigins(env: Env): string[] {
  return [env.VERCEL_BRANCH_URL, env.VERCEL_URL]
    .map(trimmed)
    .filter((host): host is string => !!host)
    .map((host) => `https://${host}`);
}

/** The public origin Better Auth builds email and OAuth links from. */
export function authBaseURL(env: Env = process.env): string {
  const explicit = trimmed(env.BETTER_AUTH_URL);
  if (explicit) return new URL(explicit).origin;
  // Preview links must point back to the preview, never to the production site.
  const preview = isVercelPreview(env) ? previewOrigins(env)[0] : undefined;
  if (preview) return preview;
  const configured = trimmed(env.APP_ORIGIN);
  if (configured) return new URL(configured).origin;
  if (env.NODE_ENV === 'production') throw new Error('APP_ORIGIN is required for accounts.');
  return DEVELOPMENT_ORIGIN;
}

/** Origins allowed to call the account API from a browser. */
export function authTrustedOrigins(env: Env = process.env): string[] {
  const origins = new Set([authBaseURL(env)]);
  if (isVercelPreview(env)) for (const origin of previewOrigins(env)) origins.add(origin);
  if (env.NODE_ENV !== 'production') {
    origins.add(DEVELOPMENT_ORIGIN);
    origins.add('http://localhost:3000');
  }
  return [...origins];
}

/**
 * Google sign-in is offered only when both OAuth credentials are configured.
 * Never on Preview: Google accepts only the redirect URLs registered for the
 * production site and local development, and preview URLs change every push.
 */
export function googleCredentials(
  env: Env = process.env,
): { clientId: string; clientSecret: string } | null {
  if (isVercelPreview(env)) return null;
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
