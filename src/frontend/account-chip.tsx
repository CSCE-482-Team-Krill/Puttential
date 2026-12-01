/**
 * Sign-in status in the page header. Signed out it offers "Log in"; signed in
 * it shows the account's initial and name. Both open the Profile panel, where
 * the account card lives. Narrow screens hide it; the Profile icon's dot shows
 * the status there instead.
 */
export function AccountChip({
  name,
  expanded,
  onOpen,
}: {
  /** The signed-in account's `@username` or email; null for a guest. */
  name: string | null;
  expanded: boolean;
  onOpen: () => void;
}) {
  if (!name)
    return (
      <button type="button" className="account-chip" aria-expanded={expanded} onClick={onOpen}>
        Log in
      </button>
    );
  const initial = (name.startsWith('@') ? name.slice(1) : name).slice(0, 1).toUpperCase();
  return (
    <button
      type="button"
      className="account-chip account-chip-signed-in"
      aria-expanded={expanded}
      aria-label={`Signed in as ${name}. Open Profile`}
      title={`Signed in as ${name}`}
      onClick={onOpen}
    >
      <span className="account-chip-avatar" aria-hidden="true">
        {initial}
      </span>
      <span className="account-chip-name" aria-hidden="true">
        {name}
      </span>
    </button>
  );
}
