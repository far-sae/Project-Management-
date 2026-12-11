/**
 * Whether one of the pages the owner opens or closes for a person on the Team
 * page (CRM, Calls, Email, Social, HR…) is open for them: by their role and
 * their rows of org_member_access.
 *
 * One rule, read by the app (src/lib/pagePermissions.ts builds its map of
 * pages from it) and by the servers that write notices (api/_reminders): a
 * person whose CRM is switched off gets no CRM reminders.
 *
 * Booking is not asked here: it has a rule of its own, which the public
 * booking page asks too (api/_booking/shared/access.ts).
 *
 * Pure: no database, no network, nothing of Node.
 */

export type PageRole = "owner" | "admin" | "member" | "viewer";

/** A person's rows in one organisation: the page (or part) and what it says ('off', 'use', 'manage'). */
export type AccessRows = Readonly<Record<string, string | undefined>>;

/** Pages a member does not have until the owner opens them (they were for admins only). */
export const MEMBER_BLOCKED_PAGES = ["dashboard", "inbox", "team", "comments", "contracts", "hr", "reports"] as const;
/** Social media is closed for a member until the owner opens it for them. */
export const MEMBER_CLOSED_UNTIL_GIVEN = ["social"] as const;

const given = (level: string | undefined): boolean => level === "use" || level === "manage";

/**
 * True when the page of this area is open for the person.
 *
 *   owner   every page, always.
 *   admin   every page until the owner closes it ('off'). HR is the owner's:
 *           an admin has it only when it was given, like a member.
 *   member  what a member has by standard, unless a row says otherwise:
 *           'off' closes the page, 'use' or 'manage' opens it.
 *   viewer  none of these pages (a client looks at projects only).
 */
export function areaPageOpen(role: PageRole | null | undefined, rows: AccessRows | null | undefined, area: string): boolean {
  if (role === "owner") return true;
  if (role === "viewer" || !role) return false;
  const row = rows?.[area];
  if (role === "admin") return area === "hr" ? given(row) : row !== "off";
  if (row) return row !== "off";
  return !(MEMBER_BLOCKED_PAGES as readonly string[]).includes(area) && !(MEMBER_CLOSED_UNTIL_GIVEN as readonly string[]).includes(area);
}

/**
 * What somebody who was given HR may do there. `use` is the HR work without
 * anybody's pay; `manage` is all of it. Nothing for a level that is not known.
 */
export const hrGiven = (level: string | undefined | null): { use: boolean; manage: boolean } => ({
  use: level === "use" || level === "manage",
  manage: level === "manage",
});

/**
 * Who decides in HR (the same as hrRights in the app and has_hr_access in the
 * database, migrations 224 and 254): the owner decides everything; a member
 * or an admin who was given HR decides leave, clock-outs and time fixes at
 * 'use', and expenses too at 'manage'. Anybody else decides nothing.
 */
export function hrDecides(role: PageRole | null | undefined, rows: AccessRows | null | undefined): { requests: boolean; expenses: boolean } {
  if (role === "owner") return { requests: true, expenses: true };
  if (role !== "admin" && role !== "member") return { requests: false, expenses: false };
  const hr = hrGiven(rows?.hr);
  return { requests: hr.use, expenses: hr.manage };
}
