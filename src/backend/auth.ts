import { createHash } from 'node:crypto';
import { betterAuth } from 'better-auth/minimal';
import { APIError } from 'better-auth/api';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { username } from 'better-auth/plugins/username';
import { PASSWORD_RULES, USERNAME_RULES } from '../shared/account-rules';
import { AUTH_COOKIE_PREFIX } from './account-cookies';
import { adoptUsernameForAccount, rememberCreatingGuest } from './account-guest';
import {
  authBaseURL,
  authTrustedOrigins,
  googleCredentials,
  trustedIpHeaders,
} from './auth-config';
import {
  EmailQuotaError,
  existingAccountEmail,
  resetPasswordEmail,
  sendEmail,
  verificationEmail,
  type EmailMessage,
} from './email';
import { prisma } from './prisma';

/**
 * Better Auth runs inside the Next.js app: `/api/auth/*` is its handler and
 * the guest API asks it for the current session. Nothing here runs in the
 * browser.
 */

const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32);

/** Fixed-window limits stored in api_rate_limits, shared by every server instance. */
export const rateLimitStorage = {
  async consume(key: string, rule: { window: number; max: number }) {
    const windowSeconds = Math.max(1, Math.ceil(rule.window));
    const now = Date.now();
    const bucket = Math.floor(now / (windowSeconds * 1000));
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO api_rate_limits (key, count, expires_at)
      VALUES (${`auth:${windowSeconds}:${bucket}:${digest(key)}`}, 1, NOW() + ${windowSeconds * 2}::int * interval '1 second')
      ON CONFLICT (key) DO UPDATE SET count = api_rate_limits.count + 1
      RETURNING count`;
    if ((rows[0]?.count ?? 1) <= rule.max) return { allowed: true, retryAfter: null };
    const retryAfter = Math.ceil(((bucket + 1) * windowSeconds * 1000 - now) / 1000);
    return { allowed: false, retryAfter: Math.max(1, retryAfter) };
  },
};

/** Sends account mail; a used-up daily allowance becomes a 429 the panel can explain. */
async function deliver(message: EmailMessage) {
  try {
    await sendEmail(message);
  } catch (error) {
    if (error instanceof EmailQuotaError)
      throw new APIError('TOO_MANY_REQUESTS', { code: 'EMAIL_QUOTA', message: error.message });
    throw error;
  }
}

/** Account side effects must never turn a successful sign-up into an error. */
async function quietly(task: string, work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    console.error('Account hook failed', {
      task,
      type: error instanceof Error ? error.name : 'UnknownError',
    });
  }
}

const nameOf = (user: { name?: unknown; displayUsername?: unknown; username?: unknown }) =>
  [user.displayUsername, user.username, user.name].find(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  ) ?? null;

function createAuth() {
  const google = googleCredentials();
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  const baseURL = authBaseURL();
  return betterAuth({
    appName: 'Puttential',
    baseURL,
    basePath: '/api/auth',
    ...(secret ? { secret } : {}),
    trustedOrigins: authTrustedOrigins(),
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
    user: { modelName: 'authUser' },
    session: {
      modelName: 'authSession',
      expiresIn: 30 * 86_400,
      updateAge: 86_400,
      // Guest API requests read the signed cookie instead of the database for 5 minutes.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    account: { modelName: 'authAccount' },
    verification: { modelName: 'authVerification' },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_RULES.min,
      maxPasswordLength: PASSWORD_RULES.max,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        // Stay silent on failure: the response must not reveal whether the email has an account.
        await quietly('reset-email', () =>
          sendEmail(resetPasswordEmail(user.email, nameOf(user), url)),
        );
      },
      onExistingUserSignUp: async ({ user }) => {
        await quietly('existing-account-email', () =>
          sendEmail(existingAccountEmail(user.email, nameOf(user), baseURL)),
        );
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 86_400,
      sendVerificationEmail: async ({ user, url }) => {
        await deliver(verificationEmail(user.email, nameOf(user), url));
      },
    },
    ...(google
      ? {
          socialProviders: {
            google: { ...google, prompt: 'select_account' as const },
          },
        }
      : {}),
    plugins: [
      username({
        minUsernameLength: USERNAME_RULES.min,
        maxUsernameLength: USERNAME_RULES.max,
        // A Google account may set its username once; it is a login name, not a display name.
        immutableUsername: true,
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          after: async (user, context) => {
            const cookie =
              context?.headers?.get('cookie') ?? context?.request?.headers.get('cookie') ?? null;
            await quietly('remember-guest', () => rememberCreatingGuest(user.id, cookie));
          },
        },
        update: {
          after: async (user) => {
            if (typeof user.username === 'string')
              await quietly('adopt-username', () => adoptUsernameForAccount(user.id));
          },
        },
      },
    },
    rateLimit: {
      customStorage: rateLimitStorage,
      customRules: {
        // Each of these can send an email; Resend's free plan allows 100 a day.
        '/sign-up/email': { window: 3600, max: 10 },
        '/send-verification-email': { window: 3600, max: 6 },
        '/request-password-reset': { window: 3600, max: 6 },
      },
    },
    advanced: {
      cookiePrefix: AUTH_COOKIE_PREFIX,
      ipAddress: { ipAddressHeaders: trustedIpHeaders() },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
let instance: Auth | undefined;

/** One Better Auth instance per server process, created on first use. */
export function getAuth(): Auth {
  return (instance ??= createAuth());
}
