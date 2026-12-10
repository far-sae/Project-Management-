/**
 * App/product owners = the people who built TaskCalendar.
 * Their user IDs can be set in VITE_APP_OWNER_USER_IDS (comma-separated) so they
 * always have full access (no subscription or limit checks).
 */

function getRawAppOwnerIds(): string {
  try {
    // By name only: touching import.meta.env as a whole puts every VITE_ setting into the public files.
    const ids: unknown = import.meta.env.VITE_APP_OWNER_USER_IDS;
    return typeof ids === "string" ? ids : "";
  } catch {
    return "";
  }
}

const raw = getRawAppOwnerIds();

function getAppOwnerUserIds(): string[] {
  if (!raw || typeof raw !== "string") return [];
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

export function isAppOwner(userId: string | null | undefined): boolean {
  if (!userId) return false;
  return getAppOwnerUserIds().includes(userId);
}
