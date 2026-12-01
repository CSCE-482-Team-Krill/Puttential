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
import type { AccountLink, AccountState, AccountSummary, DevicePreview } from '../account-api';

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
    case 'merged':
      return { tone: 'success', text: 'Guest progress added to your account.' };
    case 'email-changed':
      return { tone: 'success', text: 'Email updated. Use your new address to log in.' };
    case 'google-linked':
      return { tone: 'success', text: 'Google linked. You can also log in with Google now.' };
    case 'deleted':
      return {
        tone: 'info',
        text: 'Your account was deleted. Your results stay on leaderboards, marked as a deleted account. This device now plays as a new guest.',
      };
    case 'save-result':
      return {
        tone: 'info',
        text: 'Log in or create an account. Then choose which guest results to add to it.',
      };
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
  danger = false,
}: {
  label: string;
  busy: boolean;
  submit: string;
  onSubmit: () => Promise<void>;
  children: ReactNode;
  secondary?: boolean;
  danger?: boolean;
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
        className={danger ? 'account-danger' : secondary ? 'account-secondary' : 'account-primary'}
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
  const [mode, setMode] = useState<Mode>(
    link?.kind === 'reset-password' ? 'reset' : link?.kind === 'save-result' ? link.mode : 'login',
  );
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
      // A registered email: prefill it so the Log in tab is one click away.
      if (error instanceof AccountError && error.code === 'EMAIL_TAKEN')
        setIdentifier(email.trim());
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
          After you log in, you can choose which guest results from this device to add to your
          account.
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
            : `We sent a password reset link to ${sentTo?.email ?? 'your email'}.`}{' '}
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function courseLine(course: DevicePreview['courses'][number]) {
  const parts = [
    course.community ? 'Community' : (course.date ?? 'Course'),
    course.solved ? 'Solved' : plural(course.attemptsStarted, 'start'),
  ];
  if (course.bestForceCost !== null) parts.push(`force ${course.bestForceCost}`);
  return parts.join(' · ');
}

/**
 * Guest results played on this device before logging in. The player picks
 * which ones to add; adding moves them into the account.
 */
function DeviceProgress({
  summary,
  expanded,
  setNotice,
}: {
  summary: { courses: number; maps: number };
  expanded: boolean;
  setNotice: (notice: Notice | null) => void;
}) {
  const [open, setOpen] = useState(expanded);
  const [hidden, setHidden] = useState(false);
  const [preview, setPreview] = useState<DevicePreview | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [maps, setMaps] = useState(true);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open || preview) return;
    let live = true;
    setFailed(false);
    accountApi.devicePreview().then(
      (next) => {
        if (!live) return;
        setPreview(next);
        setChosen(new Set(next.courses.map((c) => c.puzzleId)));
        setMaps(next.maps.length > 0);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [open, preview, attempt]);
  if (hidden) return null;
  const what = [
    summary.courses ? plural(summary.courses, 'course') : '',
    summary.maps ? plural(summary.maps, 'community map') : '',
  ]
    .filter(Boolean)
    .join(' and ');
  const toggle = (id: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const count = chosen.size + (maps && preview?.maps.length ? 1 : 0);
  return (
    <div className="account-merge" role="group" aria-labelledby="account-merge-title">
      <h4 id="account-merge-title">Guest progress on this device</h4>
      <p className="account-hint">
        You played {what} here as a guest. Choose what to add to your account. If a course is in
        both, your account keeps the better result and the earlier first solve.
      </p>
      {!open ? (
        <div className="account-actions">
          <button type="button" onClick={() => setOpen(true)}>
            Review guest progress
          </button>
          <button type="button" onClick={() => setHidden(true)}>
            Not now
          </button>
        </div>
      ) : failed ? (
        <div className="account-actions">
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            Retry loading
          </button>
        </div>
      ) : !preview ? (
        <p className="account-hint">Loading guest progress…</p>
      ) : (
        <>
          <div className="account-merge-quick" role="group" aria-label="Quick selection">
            <button
              type="button"
              className="account-text-button"
              onClick={() => {
                setChosen(new Set(preview.courses.map((c) => c.puzzleId)));
                setMaps(preview.maps.length > 0);
              }}
            >
              Select all
            </button>
            <button
              type="button"
              className="account-text-button"
              onClick={() => {
                setChosen(new Set(preview.courses.filter((c) => c.today).map((c) => c.puzzleId)));
                setMaps(false);
              }}
            >
              Today only
            </button>
            <button
              type="button"
              className="account-text-button"
              onClick={() => {
                setChosen(new Set());
                setMaps(false);
              }}
            >
              Clear
            </button>
          </div>
          <ul className="account-merge-list">
            {preview.courses.map((course) => (
              <li key={course.puzzleId}>
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.has(course.puzzleId)}
                    onChange={() => toggle(course.puzzleId)}
                  />
                  <span>
                    <strong>{course.title}</strong>
                    <small>
                      {courseLine(course)}
                      {course.inAccount ? ' · also in your account' : ''}
                    </small>
                  </span>
                </label>
              </li>
            ))}
            {preview.maps.length > 0 && (
              <li>
                <label>
                  <input type="checkbox" checked={maps} onChange={() => setMaps((v) => !v)} />
                  <span>
                    <strong>Community maps you published</strong>
                    <small>{preview.maps.map((m) => m.title).join(', ')}</small>
                  </span>
                </label>
              </li>
            )}
          </ul>
          <div className="account-actions">
            <button
              type="button"
              className="account-merge-add"
              disabled={busy || count === 0}
              onClick={() => {
                setBusy(true);
                setNotice(null);
                accountApi.addDeviceProgress([...chosen], maps && preview.maps.length > 0).then(
                  () => reloadAs('merged'),
                  (error) => {
                    setNotice({ tone: 'error', text: errorText(error) });
                    setBusy(false);
                  },
                );
              }}
            >
              {busy ? 'Adding…' : `Add ${plural(count, 'item')} to my account`}
            </button>
            <button type="button" onClick={() => setHidden(true)}>
              Not now
            </button>
          </div>
        </>
      )}
    </div>
  );
}

type Setting = 'password' | 'email' | 'delete';

function SignedIn({
  account,
  google,
  reload,
  notice,
  setNotice,
  onUsernameSet,
  expandDevice,
}: {
  account: AccountSummary;
  /** Google sign-in is configured here, so it can be linked. */
  google: boolean;
  reload: () => void;
  notice: Notice | null;
  setNotice: (notice: Notice | null) => void;
  onUsernameSet: () => Promise<void>;
  expandDevice: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Setting | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [chosen, setChosen] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const toggle = (setting: Setting) => {
    setOpen((value) => (value === setting ? null : setting));
    setCurrent('');
    setNext('');
    setNewEmail('');
    setConfirmPassword('');
    setNotice(null);
  };
  const linkable = google && !account.providers.includes('google');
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
      {account.device && (
        <DeviceProgress summary={account.device} expanded={expandDevice} setNotice={setNotice} />
      )}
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
      {open === 'password' && (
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
                    toggle('password');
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
      {open === 'email' && (
        <AccountForm
          label="Change email"
          busy={busy}
          submit="Send confirmation link"
          onSubmit={() => {
            const address = newEmail.trim();
            return !validEmail(address)
              ? invalid('Enter a valid email address.')
              : address.toLowerCase() === account.email.toLowerCase()
                ? invalid('That is already your email.')
                : run(async () => {
                    await accountApi.changeEmail(address);
                    toggle('email');
                    setNotice({
                      tone: 'success',
                      text: `We sent a confirmation link to ${address}. Your email changes after you open it.`,
                    });
                  });
          }}
        >
          <Field
            label="New email"
            type="email"
            inputMode="email"
            name="email"
            autoComplete="email"
            value={newEmail}
            onChange={setNewEmail}
            maxLength={254}
            hint="We email a link to the new address. Until you open it, you keep your current email."
          />
        </AccountForm>
      )}
      {open === 'delete' && (
        <div className="account-delete" role="group" aria-labelledby="account-delete-title">
          <h4 id="account-delete-title">Delete account</h4>
          <p className="account-hint">
            This removes your email address, your ways to log in and your sessions, and cannot be
            undone. Your results stay on leaderboards under your nickname, marked “(account
            deleted)”, and courses you published stay in Community. This device will play as a new
            guest.
          </p>
          <AccountForm
            label="Delete account"
            busy={busy}
            danger
            submit="Delete my account"
            onSubmit={() =>
              account.hasPassword && !confirmPassword
                ? invalid('Enter your password to delete your account.')
                : run(async () => {
                    await accountApi.deleteAccount(
                      account.hasPassword ? confirmPassword : undefined,
                    );
                    reloadAs('deleted');
                  })
            }
          >
            {account.hasPassword ? (
              <Field
                label="Password"
                type="password"
                name="delete-password"
                autoComplete="current-password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                maxLength={128}
              />
            ) : (
              <p className="account-hint">
                For your security, this works within a day of logging in. If it does not, log out,
                log in with Google again, and come back here.
              </p>
            )}
          </AccountForm>
        </div>
      )}
      <div className="account-actions">
        {account.hasPassword && (
          <button
            type="button"
            aria-expanded={open === 'password'}
            onClick={() => toggle('password')}
          >
            {open === 'password' ? 'Cancel password change' : 'Change password'}
          </button>
        )}
        <button type="button" aria-expanded={open === 'email'} onClick={() => toggle('email')}>
          {open === 'email' ? 'Cancel email change' : 'Change email'}
        </button>
        {linkable && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                window.location.assign(await accountApi.linkGoogle());
              })
            }
          >
            Link Google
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
      <button
        type="button"
        className="account-text-button account-delete-toggle"
        aria-expanded={open === 'delete'}
        onClick={() => toggle('delete')}
      >
        {open === 'delete' ? 'Keep my account' : 'Delete account…'}
      </button>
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
            google={handle.state.features.google}
            reload={handle.reload}
            notice={notice}
            setNotice={setNotice}
            onUsernameSet={onUsernameSet}
            // Right after logging in, show the guest results ready to add.
            expandDevice={link?.kind === 'signed-in' || link?.kind === 'verified'}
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
