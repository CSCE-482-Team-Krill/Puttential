import { createHash, randomBytes } from 'node:crypto';
import type { Guest, Prisma } from '../../generated/prisma/client';
import { validNickname } from '../shared/response-validation';
import { accountLabel } from '../shared/account-rules';
import { guestToken, markAccountRequest, rememberSessionCookies } from './account-cookies';
import { prisma } from './prisma';

/**
 * Accounts and guests.
 *
 * Every run, progress row and leaderboard entry belongs to a guest. An account
 * owns exactly one guest, so signing in only changes which guest the API uses:
 *
 * - A new account adopts the anonymous guest of the device that created it,
 *   the first time it is used signed in.
 * - An existing account always uses its own guest; the device's anonymous
 *   guest is left untouched and comes back after signing out.
 * - A guest owned by an account is reachable only while signed in.
 * - Deleting an account retires its guest: the results stay on leaderboards,
 *   marked as a deleted account, and no device can play as it again.
 */

const GUEST_LIFETIME_MS = 365 * 86_400_000;
const RENEW_BEFORE_MS = 180 * 86_400_000;
const DEFAULT_NICKNAME = /^Player [0-9a-f]{6}$/;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const isUniqueViolation = (error: unknown) =>
  !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002';

/** The guest a device token names, when it is current and nobody owns it. */
export async function anonymousGuest(token: string | undefined): Promise<Guest | null> {
  if (!token) return null;
  const found = await prisma.guest.findUnique({
    where: { sessionHash: hash(token) },
    include: { account: { select: { id: true } } },
  });
  if (!found || found.account || found.accountDeletedAt || found.expiresAt <= new Date())
    return null;
  const { account: _owner, ...guest } = found;
  return guest;
}

async function anonymousGuestById(id: string | null): Promise<Guest | null> {
  if (!id) return null;
  const found = await prisma.guest.findUnique({
    where: { id },
    include: { account: { select: { id: true } } },
  });
  if (!found || found.account || found.accountDeletedAt || found.expiresAt <= new Date())
    return null;
  const { account: _owner, ...guest } = found;
  return guest;
}

/** Remembers which device guest created the account (Better Auth user.create.after). */
export async function rememberCreatingGuest(userId: string, cookieHeader: string | null) {
  const guest = await anonymousGuest(guestToken(cookieHeader));
  if (guest)
    await prisma.authUser.updateMany({
      where: { id: userId, guestId: null },
      data: { pendingGuestId: guest.id },
    });
}

/** Gives a leaderboard name to a guest still using its generated default. */
async function renameDefault(
  tx: Prisma.TransactionClient,
  guestId: string,
  name: string | null | undefined,
) {
  if (!name || !validNickname(name)) return;
  // Same lock order as renaming a nickname, so standings stay consistent.
  await tx.$queryRaw`SELECT p.puzzle_id FROM puzzles p WHERE EXISTS (SELECT 1 FROM guest_progress g WHERE g.puzzle_id = p.puzzle_id AND g.guest_id = ${guestId}) ORDER BY p.puzzle_id FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM guests WHERE id = ${guestId} FOR UPDATE`;
  const fresh = await tx.guest.findUnique({ where: { id: guestId } });
  if (!fresh || !DEFAULT_NICKNAME.test(fresh.nickname)) return;
  await tx.guest.update({ where: { id: guestId }, data: { nickname: name.trim() } });
  await tx.puzzle.updateMany({
    where: { guestProgress: { some: { guestId } } },
    data: { boardRevision: { increment: 1 } },
  });
}

export async function adoptAccountName(guestId: string, name: string | null | undefined) {
  if (!name || !validNickname(name)) return;
  await prisma.$transaction((tx) => renameDefault(tx, guestId, name));
}

/** After an account first sets a username, use it as the default leaderboard name. */
export async function adoptUsernameForAccount(userId: string) {
  const user = await prisma.authUser.findUnique({
    where: { id: userId },
    select: { guestId: true, username: true, displayUsername: true },
  });
  if (user?.guestId) await adoptAccountName(user.guestId, user.displayUsername ?? user.username);
}

async function ownedGuest(userId: string): Promise<Guest | null> {
  const user = await prisma.authUser.findUnique({
    where: { id: userId },
    select: { guest: true },
  });
  const guest = user?.guest ?? null;
  // Account guests stay valid while the account is used.
  if (guest && guest.expiresAt.getTime() - Date.now() < RENEW_BEFORE_MS)
    return prisma.guest.update({
      where: { id: guest.id },
      data: { expiresAt: new Date(Date.now() + GUEST_LIFETIME_MS) },
    });
  return guest;
}

/**
 * Links a guest to an account that has none: the guest of the device that
 * created the account, else this device's anonymous guest, else a new one.
 * Concurrent first requests are safe; exactly one link wins.
 */
async function linkGuest(userId: string, token: string | undefined, allowAdopt = true) {
  const user = await prisma.authUser.findUnique({
    where: { id: userId },
    select: { guestId: true, pendingGuestId: true, username: true, displayUsername: true },
  });
  if (!user || user.guestId) return;
  const adopted = allowAdopt
    ? ((await anonymousGuestById(user.pendingGuestId)) ?? (await anonymousGuest(token)))
    : null;
  const created = !adopted;
  const name = user.displayUsername ?? user.username;
  const guest =
    adopted ??
    (await prisma.guest.create({
      data: {
        // No browser holds this token: the guest is reachable only through the account.
        sessionHash: hash(randomBytes(32).toString('hex')),
        nickname: name && validNickname(name) ? name : `Player ${randomBytes(3).toString('hex')}`,
        expiresAt: new Date(Date.now() + GUEST_LIFETIME_MS),
      },
    }));
  const discard = async () => {
    if (created) await prisma.guest.delete({ where: { id: guest.id } }).catch(() => undefined);
  };
  try {
    // Claim and rename together: concurrent requests wait on the account row and
    // never see the linked guest under its generated name.
    const claimed = await prisma.$transaction(async (tx) => {
      const { count } = await tx.authUser.updateMany({
        where: { id: userId, guestId: null },
        data: { guestId: guest.id, pendingGuestId: null },
      });
      if (count === 1 && !created) await renameDefault(tx, guest.id, name);
      return count === 1;
    });
    if (!claimed) return discard();
  } catch (error) {
    await discard();
    // Another account claimed the same anonymous guest a moment earlier.
    if (isUniqueViolation(error) && !created) return linkGuest(userId, undefined, false);
    throw error;
  }
}

/** The guest an account plays as, linking one on its first signed-in request. */
export async function guestForAccount(userId: string, token: string | undefined): Promise<Guest> {
  const existing = await ownedGuest(userId);
  if (existing) return existing;
  await linkGuest(userId, token);
  const linked = await ownedGuest(userId);
  if (!linked) throw new Error('Account guest could not be linked.');
  return linked;
}

/**
 * Resolves the signed-in account's guest, or null when the session cookie is
 * missing, expired or revoked. Refreshed session cookies are remembered for
 * the API response.
 */
export async function accountGuest(request: Request): Promise<Guest | null> {
  const { getAuth } = await import('./auth');
  const { headers, response } = await getAuth().api.getSession({
    headers: request.headers,
    returnHeaders: true,
  });
  rememberSessionCookies(request, headers.getSetCookie());
  if (!response) return null;
  const guest = await guestForAccount(response.user.id, guestToken(request.headers.get('cookie')));
  markAccountRequest(request, accountLabel(response.user));
  return guest;
}

/**
 * Account deletion, in two steps around Better Auth removing the user:
 *
 * 1. Before: give the guest a fresh random session hash, so the cookie of the
 *    device that created the account can never reach it again. Harmless if
 *    deletion then fails, because an owned guest is not reachable by cookie.
 * 2. After: mark the guest as belonging to a deleted account. Its runs,
 *    progress, leaderboard entries and community maps stay as they are.
 */
const retiring = new Map<string, string>();

export async function retireAccountGuest(userId: string) {
  const user = await prisma.authUser.findUnique({
    where: { id: userId },
    select: { guestId: true },
  });
  if (!user?.guestId) return;
  await prisma.guest.update({
    where: { id: user.guestId },
    data: { sessionHash: hash(randomBytes(32).toString('hex')) },
  });
  retiring.set(userId, user.guestId);
}

export async function markAccountDeleted(userId: string) {
  const guestId = retiring.get(userId);
  retiring.delete(userId);
  if (!guestId) return;
  await prisma.guest.update({ where: { id: guestId }, data: { accountDeletedAt: new Date() } });
}
