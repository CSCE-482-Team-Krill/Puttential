/** Account rules shared by the account service and the account panel. */

export const USERNAME_RULES = { min: 3, max: 24 } as const;
export const PASSWORD_RULES = { min: 8, max: 128 } as const;

/** Letters, numbers, underscores and dots; Better Auth stores the lowercase form. */
export function validUsername(value: string): boolean {
  return (
    value.length >= USERNAME_RULES.min &&
    value.length <= USERNAME_RULES.max &&
    /^[a-zA-Z0-9_.]+$/.test(value)
  );
}

/** A practical email shape check; delivery is what proves the address. */
export function validEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function validPassword(value: string): boolean {
  return value.length >= PASSWORD_RULES.min && value.length <= PASSWORD_RULES.max;
}

/** Shown after the nickname of a guest whose account was deleted. */
export const DELETED_ACCOUNT_SUFFIX = ' (account deleted)';

/** A player's public name, marked when their account no longer exists. */
export function publicName(player: { nickname: string; accountDeleted?: boolean }): string {
  return player.accountDeleted ? `${player.nickname}${DELETED_ACCOUNT_SUFFIX}` : player.nickname;
}

/** How the page header names the signed-in account: its username, else its email. */
export function accountLabel(user: {
  email: string;
  username?: string | null | undefined;
  displayUsername?: string | null | undefined;
}): string {
  const name = user.displayUsername?.trim() || user.username?.trim();
  return name ? `@${name}` : user.email;
}
