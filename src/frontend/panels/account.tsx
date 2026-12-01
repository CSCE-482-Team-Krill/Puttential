'use client';
import { useEffect, useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  USERNAME_RULES,
  validEmail,
  validPassword,
  validUsername,
} from '../../shared/account-rules';
import { AccountError, accountApi, reloadAs } from '../account-api';
import type { AccountLink, AccountState, AccountSummary } from '../account-api';

/** The Profile panel's account card: log in, create an account, or view the signed-in account. */

export type AccountStatus = 'loading' | 'ready' | 'unavailable';
export type AccountHandle = {
  status: AccountStatus;
  state: AccountState | null;
  reload: () => void;
};

/** Loads `/api/account` while the Profile panel is open with a guest session. */
export function useAccount(enabled: boolean): AccountHandle {
  const [status, setStatus] = useState<AccountStatus>('loading');
  const [state, setState] = useState<AccountState | null>(null);
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setStatus('loading');
    accountApi.load().then(
      (next) => {
        if (!live) return;
        setState(next);
        setStatus('ready');
      },
      () => {
        if (live) setStatus('unavailable');
      },
    );
    return () => {
      live = false;
    };
  }, [enabled, generation]);
  return { status, state, reload: () => setGeneration((n) => n + 1) };
}

type Notice = { tone: 'success' | 'error' | 'info'; text: string };

function linkNotice(link: AccountLink | null): Notice | null {
  switch (link?.kind) {
    case 'verified':
      return { tone: 'success', text: 'Email confirmed. You are signed in.' };
    case 'signed-in':
      return { tone: 'success', text: 'Signed in. Your account’s progress is loaded.' };
    case 'welcome':
      return {
        tone: 'success',
        text: 'Welcome to Puttential! Your account is ready and keeps this device’s progress.',
      };
    case 'signed-out':
      return { tone: 'info', text: 'Signed out. This device is playing as a guest again.' };
    case 'error':
      return { tone: 'error', text: link.message };
    default:
      return null;
  }
}

const errorText = (error: unknown) =>
  error instanceof AccountError
    ? error.message
    : 'That did not work. Check your connection and try again.';

function NoticeLine({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  return (
    <p
      className={`account-notice account-notice-${notice.tone}`}
      role={notice.tone === 'error' ? 'alert' : 'status'}
    >
      {notice.text}
    </p>
  );
}

function Field({
  label,
  hint,
  ...input
}: {
  label: string;
  hint?: string;
  type?: string;
  name: string;
  autoComplete: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  inputMode?: 'email' | 'text';
}) {
  const id = useId();
  const { onChange, ...rest } = input;
  return (
    <label className="account-field" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id}
        {...rest}
        {...(hint ? { 'aria-describedby': `${id}-hint` } : {})}
        spellCheck={false}
        autoCapitalize="none"
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && (
        <small className="account-field-hint" id={`${id}-hint`}>
          {hint}
        </small>
      )}
    </label>
  );
}

function AccountForm({
  label,
  busy,
  submit,
  onSubmit,
  children,
  secondary = false,
}: {
  label: string;
  busy: boolean;
  submit: string;
  onSubmit: () => Promise<void>;
  children: ReactNode;
  secondary?: boolean;
}) {
  return (
    <form
      className="account-form"
      aria-label={label}
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (!busy) void onSubmit();
      }}
    >
      {children}
      <button
        className={secondary ? 'account-secondary' : 'account-primary'}
        type="submit"
        disabled={busy}
      >
        {busy ? 'Please wait…' : submit}
      </button>
    </form>
  );
}

type Mode = 'login' | 'signup' | 'forgot' | 'reset' | 'check-email';

function SignedOut({
  google,
  link,
  notice,
  setNotice,
}: {
  google: boolean;
  link: AccountLink | null;
  notice: Notice | null;
  setNotice: (notice: Notice | null) => void;
}) {
  const [mode, setMode] = useState<Mode>(link?.kind === 'reset-password' ? 'reset' : 'login');
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [sentTo, setSentTo] = useState<{ email: string; resend: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const resetToken = link?.kind === 'reset-password' ? link.token : null;

  const go = (next: Mode) => {
    setMode(next);
    setPassword('');
    setConfirm('');
    setNotice(null);
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await work();
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
      if (
        error instanceof AccountError &&
        error.code === 'EMAIL_NOT_VERIFIED' &&
        identifier.includes('@')
      ) {
        setSentTo({ email: identifier.trim(), resend: true });
        setMode('check-email');
      }
    } finally {
      setBusy(false);
    }
  };
  const invalid = (text: string) => {
    setNotice({ tone: 'error', text });
    return Promise.resolve();
  };

  const switcher = (mode === 'login' || mode === 'signup') && (
    <div className="account-switch" role="group" aria-label="Account options">
      <button type="button" aria-pressed={mode === 'login'} onClick={() => go('login')}>
        Log in
      </button>
      <button type="button" aria-pressed={mode === 'signup'} onClick={() => go('signup')}>
        Sign up
      </button>
    </div>
  );

  let body: ReactNode = null;
  if (mode === 'login')
    body = (
      <>
        <AccountForm
          label="Log in"
          busy={busy}
          submit="Log in"
          onSubmit={() =>
            !identifier.trim() || !password
              ? invalid('Enter your email or username and your password.')
              : run(async () => {
                  await accountApi.signIn(identifier, password);
                  reloadAs('signed-in');
                })
          }
        >
          <Field
            label="Email or username"
            name="identifier"
            autoComplete="username"
            value={identifier}
            onChange={setIdentifier}
            maxLength={254}
          />
          <Field
            label="Password"
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={setPassword}
            maxLength={128}
          />
        </AccountForm>
        <button type="button" className="account-text-button" onClick={() => go('forgot')}>
          Forgot password?
        </button>
        <p className="account-hint">
          Logging in switches this device to your account’s progress. The guest progress on this
          device returns when you log out.
        </p>
      </>
    );
  else if (mode === 'signup')
    body = (
      <>
        <AccountForm
          label="Create account"
          busy={busy}
          submit="Create account"
          onSubmit={() =>
            !validUsername(username.trim())
              ? invalid(
                  `Choose a username of ${USERNAME_RULES.min}–${USERNAME_RULES.max} letters, numbers, underscores or dots.`,
                )
              : !validEmail(email.trim())
                ? invalid('Enter a valid email address.')
                : !validPassword(password)
                  ? invalid('Passwords need 8–128 characters.')
                  : run(async () => {
                      await accountApi.signUp({ username, email, password });
                      setSentTo({ email: email.trim(), resend: true });
                      setPassword('');
                      setMode('check-email');
                    })
          }
        >
          <Field
            label="Username"
            name="username"
            autoComplete="username"
            value={username}
            onChange={setUsername}
            maxLength={USERNAME_RULES.max}
            hint="For logging in. 3–24 letters, numbers, _ or ."
          />
          <Field
            label="Email"
            type="email"
            inputMode="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={setEmail}
            maxLength={254}
          />
          <Field
            label="Password"
            type="password"
            name="new-password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            maxLength={128}
            hint="At least 8 characters."
          />
        </AccountForm>
        <p className="account-hint">
          Your guest progress on this device becomes your account’s progress. We email you a link to
          confirm the address.
        </p>
      </>
    );
  else if (mode === 'forgot')
    body = (
      <>
        <AccountForm
          label="Reset password"
          busy={busy}
          submit="Send reset link"
          onSubmit={() =>
            !validEmail(email.trim())
              ? invalid('Enter the email address of your account.')
              : run(async () => {
                  await accountApi.requestPasswordReset(email);
                  setSentTo({ email: email.trim(), resend: false });
                  setMode('check-email');
                })
          }
        >
          <p className="account-hint">Enter your account email and we will send a reset link.</p>
          <Field
            label="Email"
            type="email"
            inputMode="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={setEmail}
            maxLength={254}
          />
        </AccountForm>
        <button type="button" className="account-text-button" onClick={() => go('login')}>
          Back to log in
        </button>
      </>
    );
  else if (mode === 'reset')
    body = resetToken ? (
      <AccountForm
        label="Choose a new password"
        busy={busy}
        submit="Set new password"
        onSubmit={() =>
          !validPassword(password)
            ? invalid('Passwords need 8–128 characters.')
            : password !== confirm
              ? invalid('The two passwords do not match.')
              : run(async () => {
                  await accountApi.resetPassword(resetToken, password);
                  go('login');
                  setNotice({
                    tone: 'success',
                    text: 'Password updated. Log in with your new password.',
                  });
                })
        }
      >
        <p className="account-hint">
          Choose a new password. Your other devices will be signed out.
        </p>
        <Field
          label="New password"
          type="password"
          name="new-password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          maxLength={128}
          hint="At least 8 characters."
        />
        <Field
          label="Confirm new password"
          type="password"
          name="confirm-password"
          autoComplete="new-password"
          value={confirm}
          onChange={setConfirm}
          maxLength={128}
        />
      </AccountForm>
    ) : null;
  else
    body = (
      <div className="account-sent">
        <h4>Check your inbox</h4>
        <p className="account-hint">
          {sentTo?.resend
            ? `We sent a confirmation link to ${sentTo.email}. Open it to finish creating your account.`
            : `If ${sentTo?.email ?? 'that address'} has an account, a reset link is on its way.`}{' '}
          It can take a minute; check spam too.
        </p>
        <div className="account-actions">
          {sentTo?.resend && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await accountApi.resendVerification(sentTo.email);
                  setNotice({ tone: 'success', text: 'A new confirmation link is on its way.' });
                })
              }
            >
              Resend email
            </button>
          )}
          <button type="button" onClick={() => go('login')}>
            Back to log in
          </button>
        </div>
      </div>
    );

  return (
    <>
      <div className="account-head">
        <h3 id="account-heading">Account</h3>
      </div>
      <NoticeLine notice={notice} />
      {mode !== 'check-email' && mode !== 'reset' && (
        <p className="account-hint">Log in to keep your progress and nickname on every device.</p>
      )}
      {switcher}
      {body}
      {google && (mode === 'login' || mode === 'signup') && (
        <>
          <div className="account-divider" aria-hidden="true">
            <span>or</span>
          </div>
          <button
            type="button"
            className="account-google"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                window.location.assign(await accountApi.google());
              })
            }
          >
            <span className="account-google-mark" aria-hidden="true">
              G
            </span>
            Continue with Google
          </button>
        </>
      )}
    </>
  );
}

const providerName = (id: string) =>
  id === 'credential' ? 'email and password' : id === 'google' ? 'Google' : id;

function SignedIn({
  account,
  reload,
  notice,
  setNotice,
  onUsernameSet,
}: {
  account: AccountSummary;
  reload: () => void;
  notice: Notice | null;
  setNotice: (notice: Notice | null) => void;
  onUsernameSet: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [chosen, setChosen] = useState('');
  const name = account.displayUsername ?? account.username;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await work();
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setBusy(false);
    }
  };
  const invalid = (text: string) => {
    setNotice({ tone: 'error', text });
    return Promise.resolve();
  };
  return (
    <>
      <div className="account-identity">
        <span className="account-avatar" aria-hidden="true">
          {(name ?? account.email).slice(0, 1).toUpperCase()}
        </span>
        <div className="account-identity-text">
          <h3 id="account-heading">{name ? `@${name}` : 'Your account'}</h3>
          <p>
            <span className="account-email">{account.email}</span>
            <span className={`account-badge${account.emailVerified ? '' : ' account-badge-warn'}`}>
              {account.emailVerified ? 'Verified' : 'Not verified'}
            </span>
          </p>
        </div>
      </div>
      <NoticeLine notice={notice} />
      <p className="account-hint">
        Signs in with {account.providers.map(providerName).join(' or ') || 'email'}. Your runs,
        progress and nickname follow this account to every device where you log in.
      </p>
      {!account.username && (
        <AccountForm
          label="Choose a username"
          busy={busy}
          secondary
          submit="Set username"
          onSubmit={() =>
            !validUsername(chosen.trim())
              ? invalid('Use 3–24 letters, numbers, underscores or dots.')
              : run(async () => {
                  await accountApi.setUsername(chosen);
                  setNotice({ tone: 'success', text: 'Username set. You can log in with it now.' });
                  reload();
                  await onUsernameSet();
                })
          }
        >
          <Field
            label="Username"
            name="username"
            autoComplete="username"
            value={chosen}
            onChange={setChosen}
            maxLength={USERNAME_RULES.max}
            hint="Optional. Lets you log in with a username. It cannot be changed later."
          />
        </AccountForm>
      )}
      {changing && (
        <AccountForm
          label="Change password"
          busy={busy}
          submit="Update password"
          onSubmit={() =>
            !current
              ? invalid('Enter your current password.')
              : !validPassword(next)
                ? invalid('New passwords need 8–128 characters.')
                : run(async () => {
                    await accountApi.changePassword(current, next);
                    setChanging(false);
                    setCurrent('');
                    setNext('');
                    setNotice({
                      tone: 'success',
                      text: 'Password updated. Your other devices were signed out.',
                    });
                  })
          }
        >
          <Field
            label="Current password"
            type="password"
            name="current-password"
            autoComplete="current-password"
            value={current}
            onChange={setCurrent}
            maxLength={128}
          />
          <Field
            label="New password"
            type="password"
            name="new-password"
            autoComplete="new-password"
            value={next}
            onChange={setNext}
            maxLength={128}
            hint="At least 8 characters. Other devices will be signed out."
          />
        </AccountForm>
      )}
      <div className="account-actions">
        {account.hasPassword && (
          <button type="button" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>
            {changing ? 'Cancel password change' : 'Change password'}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await accountApi.signOut();
              reloadAs('signed-out');
            })
          }
        >
          Log out
        </button>
      </div>
    </>
  );
}

export function AccountSection({
  handle,
  link,
  onUsernameSet,
}: {
  handle: AccountHandle;
  link: AccountLink | null;
  onUsernameSet: () => Promise<void>;
}) {
  const [notice, setNotice] = useState<Notice | null>(() => linkNotice(link));
  const signedIn = handle.state?.account ?? null;
  const resetting = link?.kind === 'reset-password';
  return (
    <section
      className="profile-account"
      aria-labelledby={handle.status === 'ready' ? 'account-heading' : undefined}
      aria-busy={handle.status === 'loading'}
    >
      {handle.status === 'loading' && <p className="account-hint">Checking your account…</p>}
      {handle.status === 'unavailable' && (
        <>
          <p className="account-hint">
            Accounts are unavailable right now. Guest play still works.
          </p>
          <div className="account-actions">
            <button type="button" onClick={handle.reload}>
              Retry account check
            </button>
          </div>
        </>
      )}
      {handle.status === 'ready' &&
        handle.state &&
        (signedIn && !resetting ? (
          <SignedIn
            account={signedIn}
            reload={handle.reload}
            notice={notice}
            setNotice={setNotice}
            onUsernameSet={onUsernameSet}
          />
        ) : (
          <SignedOut
            google={handle.state.features.google}
            link={link}
            notice={notice}
            setNotice={setNotice}
          />
        ))}
    </section>
  );
}
