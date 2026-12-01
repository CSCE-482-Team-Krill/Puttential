/**
 * Browser calls for the account panel. Better Auth's endpoints live under
 * `/api/auth`; `/api/account` summarizes the signed-in account. Plain fetch
 * keeps the browser bundle free of the Better Auth client.
 */

export type AccountSummary = {
  id: string;
  username: string | null;
  displayUsername: string | null;
  email: string;
  emailVerified: boolean;
  providers: string[];
  hasPassword: boolean;
  createdAt: string;
  /** Guest progress on this device that is not in the account yet. */
  device: { courses: number; maps: number } | null;
};
export type DeviceCourse = {
  puzzleId: string;
  title: string;
  date: string | null;
  community: boolean;
  today: boolean;
  attemptsStarted: number;
  solved: boolean;
  bestForceCost: number | null;
  inAccount: boolean;
};
export type DevicePreview = { courses: DeviceCourse[]; maps: { id: string; title: string }[] };
export type AccountFeatures = { email: boolean; google: boolean };
export type AccountState = { account: AccountSummary | null; features: AccountFeatures };

export class AccountError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = {
  // Existence is checked first, so a remaining sign-in failure is the password.
  INVALID_EMAIL_OR_PASSWORD: 'Incorrect password.',
  INVALID_USERNAME_OR_PASSWORD: 'Incorrect password.',
  ACCOUNT_NOT_FOUND: 'No account uses this email or username.',
  PASSWORD_NOT_SET:
    'This account signs in with Google. Use Continue with Google, or set a password with Forgot password.',
  EMAIL_TAKEN: 'This email is already registered. Log in, or use Forgot password.',
  EMAIL_NOT_FOUND: 'No account uses this email.',
  EMAIL_RECIPIENT_LIMIT: 'We already sent several emails to this address. Try again in an hour.',
  SIGN_IN_REQUIRED: 'Log in to add progress to your account.',
  INVALID_SELECTION: 'Choose which courses to add.',
  EMAIL_NOT_VERIFIED: 'Confirm your email first. We just sent a new link to your inbox.',
  USERNAME_IS_ALREADY_TAKEN: 'That username is taken. Try another.',
  USERNAME_TOO_SHORT: 'Usernames need at least 3 characters.',
  USERNAME_TOO_LONG: 'Usernames can have at most 24 characters.',
  INVALID_USERNAME: 'Use only letters, numbers, underscores and dots.',
  USERNAME_IS_IMMUTABLE: 'Your username is already set.',
  INVALID_EMAIL: 'Enter a valid email address.',
  PASSWORD_TOO_SHORT: 'Passwords need at least 8 characters.',
  PASSWORD_TOO_LONG: 'Passwords can have at most 128 characters.',
  INVALID_PASSWORD: 'Your current password is not correct.',
  INVALID_TOKEN: 'This link is invalid or has expired. Request a new one.',
  TOKEN_EXPIRED: 'This link has expired. Request a new one.',
  EMAIL_QUOTA: 'Account email is paused until tomorrow. Please try again later.',
  CREDENTIAL_ACCOUNT_NOT_FOUND: 'This account signs in with Google and has no password yet.',
  SESSION_EXPIRED: 'For your security, log out and log in again, then try again.',
  USER_NOT_FOUND: 'This account no longer exists.',
  INVALID_USER: 'Open this link in the browser where you are logged in to that account.',
  ACCOUNT_SERVICE_UNAVAILABLE: 'Accounts are unavailable right now. Guest play still works.',
  // Google sign-in redirect errors.
  account_not_linked:
    'An account with this email already exists but is not confirmed. Confirm it from your inbox or reset its password, then try Google again.',
  email_not_verified: 'Google has not verified this email address.',
  unable_to_create_user: 'Google sign-in could not create an account. Please try again.',
  signup_disabled: 'New accounts are not available right now.',
  access_denied: 'Google sign-in was canceled.',
  state_mismatch: 'Google sign-in expired. Please try again.',
  state_invalid: 'Google sign-in expired. Please try again.',
  please_restart_the_process: 'Google sign-in expired. Please try again.',
  // Linking Google to a signed-in account.
  account_already_linked_to_different_user:
    'This Google account already belongs to another Puttential account.',
  unable_to_link_account: 'Google could not be linked. Please try again.',
};

const OWN_CODES = new Set([
  'ACCOUNT_NOT_FOUND',
  'PASSWORD_NOT_SET',
  'EMAIL_TAKEN',
  'EMAIL_NOT_FOUND',
  'EMAIL_RECIPIENT_LIMIT',
  'EMAIL_QUOTA',
]);

/** A sentence a player can act on, for a Better Auth error code or HTTP status. */
export function accountMessage(code: string | undefined, status = 400): string {
  const known = code
    ? (MESSAGES[code] ?? MESSAGES[code.toUpperCase()] ?? MESSAGES[code.toLowerCase()])
    : undefined;
  if (known) return known;
  if (status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (status >= 500) return 'Accounts are unavailable right now. Guest play still works.';
  return 'That did not work. Check the details and try again.';
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      ...(body === undefined
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new AccountError('NETWORK', 'Could not reach Puttential. Check your connection.', 0);
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const code =
      payload && typeof payload === 'object' && typeof (payload as any).code === 'string'
        ? ((payload as any).code as string)
        : undefined;
    const serverMessage =
      payload && typeof (payload as any).message === 'string'
        ? ((payload as any).message as string)
        : '';
    // Puttential's own account checks send sentences meant for players; Better Auth's are mapped.
    const message =
      code && OWN_CODES.has(code) && serverMessage
        ? serverMessage
        : accountMessage(code, response.status);
    throw new AccountError(code ?? `HTTP_${response.status}`, message, response.status);
  }
  return payload as T;
}

function accountState(value: unknown): AccountState {
  const v = value as any;
  if (!v || typeof v !== 'object' || !v.features || typeof v.features.google !== 'boolean')
    throw new AccountError('INVALID_RESPONSE', accountMessage(undefined, 503), 503);
  const a = v.account;
  if (
    a !== null &&
    (typeof a !== 'object' || typeof a.email !== 'string' || !Array.isArray(a.providers))
  )
    throw new AccountError('INVALID_RESPONSE', accountMessage(undefined, 503), 503);
  const account = a === null ? null : { ...a, device: a.device ?? null };
  return { account, features: { email: v.features.email !== false, google: v.features.google } };
}

/** Where Better Auth sends the player back to after email links and Google. */
export const ACCOUNT_RETURN = {
  verified: '/?account=verified',
  signedIn: '/?account=signed-in',
  welcome: '/?account=welcome',
  error: '/?account=error',
  resetPassword: '/?account=reset-password',
  emailChanged: '/?account=email-changed',
  googleLinked: '/?account=google-linked',
} as const;

export const accountApi = {
  load: async () => accountState(await call<unknown>('/api/account')),
  signIn: (identifier: string, password: string) => {
    const id = identifier.trim();
    return id.includes('@')
      ? call('/api/auth/sign-in/email', {
          email: id,
          password,
          rememberMe: true,
          callbackURL: ACCOUNT_RETURN.verified,
        })
      : call('/api/auth/sign-in/username', {
          username: id,
          password,
          rememberMe: true,
          callbackURL: ACCOUNT_RETURN.verified,
        });
  },
  signUp: (input: { username: string; email: string; password: string }) =>
    call('/api/auth/sign-up/email', {
      name: input.username.trim(),
      username: input.username.trim(),
      displayUsername: input.username.trim(),
      email: input.email.trim(),
      password: input.password,
      callbackURL: ACCOUNT_RETURN.verified,
    }),
  google: async () => {
    const result = await call<{ url?: unknown }>('/api/auth/sign-in/social', {
      provider: 'google',
      callbackURL: ACCOUNT_RETURN.signedIn,
      newUserCallbackURL: ACCOUNT_RETURN.welcome,
      errorCallbackURL: ACCOUNT_RETURN.error,
    });
    if (typeof result.url !== 'string')
      throw new AccountError('INVALID_RESPONSE', accountMessage(undefined, 503), 503);
    return result.url;
  },
  resendVerification: (email: string) =>
    call('/api/auth/send-verification-email', {
      email: email.trim(),
      callbackURL: ACCOUNT_RETURN.verified,
    }),
  requestPasswordReset: (email: string) =>
    call('/api/auth/request-password-reset', {
      email: email.trim(),
      redirectTo: ACCOUNT_RETURN.resetPassword,
    }),
  resetPassword: (token: string, newPassword: string) =>
    call('/api/auth/reset-password', { token, newPassword }),
  setUsername: (username: string) =>
    call('/api/auth/update-user', { username: username.trim(), displayUsername: username.trim() }),
  changePassword: (currentPassword: string, newPassword: string) =>
    call('/api/auth/change-password', { currentPassword, newPassword, revokeOtherSessions: true }),
  signOut: () => call('/api/auth/sign-out', {}),
  /** Emails a confirmation link to the new address; the email changes when it is opened. */
  changeEmail: (newEmail: string) =>
    call('/api/auth/change-email', {
      newEmail: newEmail.trim(),
      callbackURL: ACCOUNT_RETURN.emailChanged,
    }),
  /** Returns Google's URL; Google sends the player back to link it to this account. */
  linkGoogle: async () => {
    const result = await call<{ url?: unknown }>('/api/auth/link-social', {
      provider: 'google',
      callbackURL: ACCOUNT_RETURN.googleLinked,
      errorCallbackURL: ACCOUNT_RETURN.error,
    });
    if (typeof result.url !== 'string')
      throw new AccountError('INVALID_RESPONSE', accountMessage(undefined, 503), 503);
    return result.url;
  },
  /** Accounts with a password confirm with it; Google-only accounts need a recent log in. */
  deleteAccount: (password?: string) => call('/api/auth/delete-user', password ? { password } : {}),
  devicePreview: async () => {
    const preview = await call<DevicePreview>('/api/account/merge');
    if (!preview || !Array.isArray(preview.courses) || !Array.isArray(preview.maps))
      throw new AccountError('INVALID_RESPONSE', accountMessage(undefined, 503), 503);
    return preview;
  },
  addDeviceProgress: (puzzleIds: string[], maps: boolean) =>
    call<{ courses: number; maps: number }>('/api/account/merge', { puzzleIds, maps }),
};

/** What an email link or Google redirect asked the Profile panel to show. */
export type AccountLink =
  | {
      kind:
        | 'verified'
        | 'signed-in'
        | 'welcome'
        | 'signed-out'
        | 'merged'
        | 'email-changed'
        | 'google-linked'
        | 'deleted';
    }
  /** Opened from the result panel: start on log in or sign up. Not a URL link. */
  | { kind: 'save-result'; mode: 'login' | 'signup' }
  | { kind: 'reset-password'; token: string }
  | { kind: 'error'; message: string };

const ACCOUNT_PARAMS = ['account', 'token', 'error', 'error_description'];

/** Reads `?account=…` from a location search string. */
export function readAccountLink(search: string): AccountLink | null {
  const params = new URLSearchParams(search);
  const kind = params.get('account');
  if (!kind) return null;
  const error = params.get('error');
  const token = params.get('token');
  if (kind === 'verified' && error)
    return {
      kind: 'error',
      message: 'This confirmation link is invalid or has expired. Log in to get a new one.',
    };
  if (kind === 'email-changed' && error)
    return {
      kind: 'error',
      message:
        error === 'INVALID_USER'
          ? accountMessage(error)
          : 'This email change link is invalid or has expired. Request a new one from your Profile.',
    };
  if (kind === 'reset-password')
    return token && !error
      ? { kind: 'reset-password', token }
      : {
          kind: 'error',
          message: 'This reset link is invalid or has expired. Request a new one below.',
        };
  if (error) return { kind: 'error', message: accountMessage(error) };
  if (
    kind === 'verified' ||
    kind === 'signed-in' ||
    kind === 'welcome' ||
    kind === 'signed-out' ||
    kind === 'merged' ||
    kind === 'email-changed' ||
    kind === 'google-linked' ||
    kind === 'deleted'
  )
    return { kind };
  return { kind: 'error', message: accountMessage(undefined) };
}

/** The same URL without account parameters, so a refresh does not repeat them. */
export function withoutAccountParams(href: string): string {
  const url = new URL(href);
  for (const name of ACCOUNT_PARAMS) url.searchParams.delete(name);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Reloads so every panel reads the new guest identity or its new records. */
export function reloadAs(kind: 'signed-in' | 'signed-out' | 'merged' | 'deleted') {
  window.location.assign(`/?account=${kind}`);
}
