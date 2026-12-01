import { createHash } from 'node:crypto';
import { betterAuth } from 'better-auth/minimal';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { username } from 'better-auth/plugins/username';
import { PASSWORD_RULES, USERNAME_RULES } from '../shared/account-rules';
import { AUTH_COOKIE_PREFIX } from './account-cookies';
import {
  adoptUsernameForAccount,
  markAccountDeleted,
  rememberCreatingGuest,
  retireAccountGuest,
} from './account-guest';
import {
  authBaseURL,
  authTrustedOrigins,
  googleCredentials,
  trustedIpHeaders,
} from './auth-config';
import {
  changeEmailMessage,
  EmailQuotaError,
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

/** Sends account mail; a used-up allowance becomes a 429 the panel can explain. */
async function deliver(message: EmailMessage) {
  let sent: boolean;
  try {
    sent = await sendEmail(message);
  } catch (error) {
    if (error instanceof EmailQuotaError)
      throw new APIError('TOO_MANY_REQUESTS', { code: 'EMAIL_QUOTA', message: error.message });
    throw error;
  }
  if (!sent)
    throw new APIError('TOO_MANY_REQUESTS', {
      code: 'EMAIL_RECIPIENT_LIMIT',
      message: 'We already sent several emails to this address. Try again in an hour.',
    });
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

const lower = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
const refuse = (
  status: 'UNPROCESSABLE_ENTITY' | 'NOT_FOUND' | 'UNAUTHORIZED',
  code: string,
  message: string,
): never => {
  throw new APIError(status, { code, message });
};

/**
 * Better Auth hides whether an email is registered. Puttential tells players
 * directly instead (the username check already does), so these run before
 * sign-up, sign-in and reset requests. Rate limits still apply.
 */
async function explainAccountState(path: string, body: unknown) {
  const input = (body ?? {}) as { email?: unknown; username?: unknown; newEmail?: unknown };
  if (path === '/sign-up/email' || path === '/change-email') {
    const email = lower(path === '/change-email' ? input.newEmail : input.email);
    if (email && (await prisma.authUser.findUnique({ where: { email }, select: { id: true } })))
      refuse(
        'UNPROCESSABLE_ENTITY',
        'EMAIL_TAKEN',
        path === '/change-email'
          ? 'Another account already uses this email.'
          : 'This email is already registered. Log in, or use Forgot password.',
      );
  } else if (path === '/request-password-reset') {
    const email = lower(input.email);
    if (email && !(await prisma.authUser.findUnique({ where: { email }, select: { id: true } })))
      refuse('NOT_FOUND', 'EMAIL_NOT_FOUND', 'No account uses this email.');
  } else if (path === '/sign-in/email' || path === '/sign-in/username') {
    const byEmail = path === '/sign-in/email';
    const value = lower(byEmail ? input.email : input.username);
    if (!value) return;
    const user = await prisma.authUser.findUnique({
      where: byEmail ? { email: value } : { username: value },
      select: { accounts: { select: { providerId: true } } },
    });
    if (!user)
      refuse(
        'UNAUTHORIZED',
        'ACCOUNT_NOT_FOUND',
        byEmail ? 'No account uses this email.' : 'No account uses this username.',
      );
    else if (!user.accounts.some((a: { providerId: string }) => a.providerId === 'credential'))
      refuse(
        'UNAUTHORIZED',
        'PASSWORD_NOT_SET',
        'This account signs in with Google. Use Continue with Google, or set a password with Forgot password.',
      );
  }
}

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
    user: {
      modelName: 'authUser',
      // The new address gets a confirmation link; the email changes when it is opened.
      changeEmail: { enabled: true },
      // A password, or a session started within the last day for Google-only accounts.
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          await retireAccountGuest(user.id);
        },
        afterDelete: async (user) => {
          await quietly('mark-account-deleted', () => markAccountDeleted(user.id));
        },
      },
    },
    session: {
      modelName: 'authSession',
      expiresIn: 30 * 86_400,
      updateAge: 86_400,
      // Guest API requests read the signed cookie instead of the database for 5 minutes.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    account: {
      modelName: 'authAccount',
      // A signed-in player may link any Google account, whatever its address.
      accountLinking: { enabled: true, allowDifferentEmails: true },
    },
    verification: { modelName: 'authVerification' },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_RULES.min,
      maxPasswordLength: PASSWORD_RULES.max,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await deliver(resetPasswordEmail(user.email, nameOf(user), url));
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 86_400,
      sendVerificationEmail: async ({ user, url }) => {
        // Changing email sends this link to the new address while the account keeps the old one.
        const stored = await prisma.authUser.findUnique({
          where: { id: user.id },
          select: { email: true },
        });
        const changing = !!stored && stored.email !== user.email.toLowerCase();
        await deliver(
          (changing ? changeEmailMessage : verificationEmail)(user.email, nameOf(user), url),
        );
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
    // Tell players plainly when an email or username has no account, or already has one.
    hooks: { before: createAuthMiddleware(async (ctx) => explainAccountState(ctx.path, ctx.body)) },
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
        '/change-email': { window: 3600, max: 6 },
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
