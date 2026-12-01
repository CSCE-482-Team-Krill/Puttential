import { createHash } from 'node:crypto';
import { isVercelPreview } from './auth-config';

/**
 * Account email: verification and password reset.
 *
 * Delivery goes through the Resend REST API. Without RESEND_API_KEY outside
 * production, messages are printed to the server terminal so local sign-up
 * still works; on a Vercel Preview they appear in the deployment's runtime
 * logs. EMAIL_TRANSPORT=memory keeps them in memory for tests.
 */

export type EmailMessage = { to: string; subject: string; text: string; html: string };

/** The whole project shares Resend's free daily allowance (100 emails). */
const DAILY_LIMIT = 90;
/** Stops one address from being flooded with links. */
const RECIPIENT_HOURLY_LIMIT = 5;

/** The shared daily allowance is used up; nobody can receive mail until tomorrow (UTC). */
export class EmailQuotaError extends Error {
  constructor() {
    super('Account email is paused until tomorrow. Please try again later.');
  }
}

const outbox: EmailMessage[] = [];
/** Messages captured by EMAIL_TRANSPORT=memory. */
export const memoryOutbox = (): EmailMessage[] => outbox;

type Transport = 'resend' | 'console' | 'memory';

export function emailTransport(env: Record<string, string | undefined> = process.env): Transport {
  const configured = env.EMAIL_TRANSPORT?.trim();
  const transport: Transport =
    configured === 'resend' || configured === 'console' || configured === 'memory'
      ? configured
      : env.RESEND_API_KEY?.trim()
        ? 'resend'
        : 'console';
  if (env.NODE_ENV === 'production' && !isVercelPreview(env) && transport !== 'resend')
    throw new Error('RESEND_API_KEY is required to send account email in production.');
  return transport;
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32);

/** Counts one use of a fixed window in api_rate_limits and returns the new total. */
async function countUse(key: string, windowSeconds: number) {
  const { prisma } = await import('./prisma');
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO api_rate_limits (key, count, expires_at)
    VALUES (${key}, 1, NOW() + ${windowSeconds * 2}::int * interval '1 second')
    ON CONFLICT (key) DO UPDATE SET count = api_rate_limits.count + 1
    RETURNING count`;
  return rows[0]?.count ?? 1;
}

/** Sends one message. Returns false when the recipient already received the hourly maximum. */
export async function sendEmail(message: EmailMessage): Promise<boolean> {
  const transport = emailTransport();
  const now = Date.now();
  const hour = Math.floor(now / 3_600_000);
  const day = new Date(now).toISOString().slice(0, 10);
  const recipient = message.to.trim().toLowerCase();
  if ((await countUse(`email:to:${hour}:${digest(recipient)}`, 3600)) > RECIPIENT_HOURLY_LIMIT) {
    console.warn('Account email skipped: recipient hourly limit reached.');
    return false;
  }
  if (transport === 'resend' && (await countUse(`email:day:${day}`, 86_400)) > DAILY_LIMIT)
    throw new EmailQuotaError();

  if (transport === 'memory') {
    outbox.push({ ...message, to: recipient });
    return true;
  }
  if (transport === 'console') {
    const link = message.text.match(/https?:\/\/\S+/)?.[0] ?? '(no link)';
    console.info(
      `\n[account email · not sent] To: ${recipient}\nSubject: ${message.subject}\nLink: ${link}\n`,
    );
    return true;
  }

  const replyTo = process.env.EMAIL_REPLY_TO?.trim();
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM?.trim() || 'Puttential <noreply@mail.puttential.app>',
      to: [recipient],
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(replyTo ? { reply_to: replyTo } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    // Resend's body can echo the recipient; log only the status.
    console.error('Account email delivery failed', { status: response.status });
    throw new Error('Account email could not be sent.');
  }
  return true;
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function layout(title: string, paragraphs: string[], action?: { label: string; url: string }) {
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 14px;line-height:1.5">${escapeHtml(p)}</p>`)
    .join('');
  const button = action
    ? `<p style="margin:22px 0"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:12px 20px;border-radius:6px;background:#2e7d32;color:#ffffff;font-weight:700;text-decoration:none">${escapeHtml(action.label)}</a></p>
<p style="margin:0 0 14px;line-height:1.5;color:#566768;font-size:13px">If the button does not work, open this link:<br><a href="${escapeHtml(action.url)}" style="color:#25682a;word-break:break-all">${escapeHtml(action.url)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#dff3d9;font-family:Arial,Helvetica,sans-serif;color:#2d3a3a">
<div style="max-width:520px;margin:0 auto;padding:24px;border:1px solid #cdd8cc;border-radius:14px;background:#f8f9f4">
<p style="margin:0 0 8px;color:#2e7d32;font-weight:800;letter-spacing:0.04em">PUTTENTIAL</p>
<h1 style="margin:0 0 16px;font-size:20px">${escapeHtml(title)}</h1>${body}${button}
<p style="margin:18px 0 0;color:#566768;font-size:12px">You received this because someone used this address on puttential.app. If it was not you, you can ignore this email.</p>
</div></body></html>`;
}

const greeting = (name: string | null | undefined) => (name ? `Hi ${name},` : 'Hi,');

export function verificationEmail(to: string, name: string | null | undefined, url: string) {
  const lines = [
    greeting(name),
    'Confirm this email address to finish creating your Puttential account. The link works for 24 hours and signs you in.',
  ];
  return {
    to,
    subject: 'Confirm your Puttential email',
    text: `${lines.join('\n\n')}\n\n${url}\n`,
    html: layout('Confirm your email', lines, { label: 'Confirm email', url }),
  };
}

export function resetPasswordEmail(to: string, name: string | null | undefined, url: string) {
  const lines = [
    greeting(name),
    'Use this link to choose a new Puttential password. It works for one hour. Choosing a new password signs out your other devices.',
  ];
  return {
    to,
    subject: 'Reset your Puttential password',
    text: `${lines.join('\n\n')}\n\n${url}\n`,
    html: layout('Reset your password', lines, { label: 'Choose a new password', url }),
  };
}

/** Sent to the new address when a signed-in player changes their email. */
export function changeEmailMessage(to: string, name: string | null | undefined, url: string) {
  const lines = [
    greeting(name),
    'Confirm this address to make it the email of your Puttential account. The link works for 24 hours. Until you open it, your account keeps its current email.',
  ];
  return {
    to,
    subject: 'Confirm your new Puttential email',
    text: `${lines.join('\n\n')}\n\n${url}\n`,
    html: layout('Confirm your new email', lines, { label: 'Use this email', url }),
  };
}
