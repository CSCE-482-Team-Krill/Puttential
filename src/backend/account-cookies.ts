/**
 * Cookie helpers shared by the guest API and the account service.
 *
 * This module has no imports so the hot guest path can ask "is anyone signed
 * in?" without loading Better Auth or touching the database.
 */

export const GUEST_COOKIE = 'puttential_guest';
/** Better Auth names the cookie `<prefix>.session_token`, with `__Secure-` on HTTPS. */
export const AUTH_COOKIE_PREFIX = 'puttential';
const SESSION_COOKIES = new Set([
  `${AUTH_COOKIE_PREFIX}.session_token`,
  `__Secure-${AUTH_COOKIE_PREFIX}.session_token`,
]);

/** Returns the value of one cookie from a `Cookie` request header. */
export function readCookie(header: string | null | undefined, name: string): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const trimmed = part.trim();
    const split = trimmed.indexOf('=');
    if (split > 0 && trimmed.slice(0, split) === name) return trimmed.slice(split + 1);
  }
  return undefined;
}

/** True when the request carries a Better Auth session cookie (valid or not). */
export function hasAccountSession(header: string | null | undefined): boolean {
  for (const part of header?.split(';') ?? []) {
    const trimmed = part.trim();
    const split = trimmed.indexOf('=');
    if (split > 0 && SESSION_COOKIES.has(trimmed.slice(0, split)) && trimmed.length > split + 1)
      return true;
  }
  return false;
}

/** The device's guest token when it has the expected shape. */
export function guestToken(header: string | null | undefined): string | undefined {
  const token = readCookie(header, GUEST_COOKIE);
  return token && /^[a-f0-9]{64}$/.test(token) ? token : undefined;
}

/**
 * Session cookies Better Auth asked to refresh while a guest API request was
 * being answered. The API handler copies them onto its response.
 */
const refreshedCookies = new WeakMap<Request, string[]>();

export function rememberSessionCookies(request: Request, cookies: string[]) {
  if (cookies.length) refreshedCookies.set(request, cookies);
}

export function takeSessionCookies(request: Request): string[] {
  const cookies = refreshedCookies.get(request) ?? [];
  refreshedCookies.delete(request);
  return cookies;
}

/**
 * Requests whose guest came from a signed-in account, with the name the page
 * header shows for it (GET /api/me reports both).
 */
const accountRequests = new WeakMap<Request, string>();

export function markAccountRequest(request: Request, label: string) {
  accountRequests.set(request, label);
}

export function accountRequestLabel(request: Request): string | undefined {
  return accountRequests.get(request);
}
