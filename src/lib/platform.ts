/**
 * Who runs this site. Many organisations use it; the people who built it run
 * it. Only they are shown how the site is set up: which database file to run,
 * which setting is missing on the server. Everybody else is told a feature "is
 * not switched on yet" and nothing more.
 *
 * They are the app owners: the user ids in the build setting
 * VITE_APP_OWNER_USER_IDS (see lib/app-owner.ts and docs/ORGANIZATION_OWNER.md).
 * This only decides what is SHOWN; what a person may DO is decided by the
 * server and the database, never here.
 */

/** The user ids in the setting, with commas between them. */
export function appOwnerIds(setting: string | undefined | null): string[] {
  return (setting ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

/** The app owners, as built into this copy of the app. */
export const APP_OWNERS: string[] = appOwnerIds(import.meta.env?.VITE_APP_OWNER_USER_IDS as string | undefined);

/**
 * Whether this person is shown how the site is set up.
 *
 * The app owners, and nobody else. The owner of an organisation is a customer:
 * while no app owner is named, nobody is shown it. (It used to be every
 * organisation's owner then; a paying customer who made a team would have read
 * which database file to run.) Somebody who is not signed in is never shown it.
 */
export function canSeeInternals(
  appOwners: string[],
  userId: string | null | undefined,
  // Kept so callers need not change: the role in an organisation decides nothing here.
  _role?: { isOwner: boolean },
): boolean {
  if (!userId) return false;
  return appOwners.includes(userId);
}
