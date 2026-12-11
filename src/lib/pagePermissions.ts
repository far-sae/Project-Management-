// src/lib/pagePermissions.ts
//
// Pure resolver that turns a member's built-in role + (optional) assigned
// custom role into a complete { pageKey -> 'none'|'view'|'edit' } map. No React,
// no Supabase — unit-tested in isolation. The plan-feature gate is applied
// separately at the route/sidebar layer (it already exists), so this resolver
// is only about role-driven access.

import { ALL_PAGE_KEYS, PAGE_CATALOG, type PageKey, type PageAccessLevel } from './pageCatalog';
import { ACCESS_AREAS, bookingOpenFor, pageOfArea, type MemberAccess } from './memberAccess';
// Whether one of the owner's pages is open for a person is one rule, read by the servers that write
// reminders too (a person whose CRM is off gets no CRM reminders): api/_reminders/shared/pageAccess.ts.
import { areaPageOpen, MEMBER_BLOCKED_PAGES as BLOCKED, MEMBER_CLOSED_UNTIL_GIVEN as CLOSED_UNTIL_GIVEN } from '../../api/_reminders/shared/pageAccess';

export type BuiltinRole = 'owner' | 'admin' | 'member' | 'viewer';

/** A custom role's stored permission map (a subset of pages). */
export type RolePermissionMap = Partial<Record<PageKey, 'view' | 'edit'>>;

const ALWAYS_AVAILABLE: PageKey[] = PAGE_CATALOG.filter((p) => p.alwaysAvailable).map((p) => p.key);

// Built-in fallbacks, used only when a member has NO custom role assigned, so
// today's behavior is preserved for un-migrated members.
//
// Pages a built-in 'member' cannot reach — mirrors the routes currently gated
// by `requireOrgAdmin`.
const MEMBER_BLOCKED_PAGES: PageKey[] = [...BLOCKED];
// Social media is closed for a member until the owner opens it for them.
const MEMBER_CLOSED_UNTIL_GIVEN: PageKey[] = [...CLOSED_UNTIL_GIVEN];

// Pages a built-in 'viewer' may view — mirrors today's viewer sidebar surface.
const VIEWER_VIEW_PAGES: PageKey[] = ['calendar', 'timeline', 'project_management'];

const fill = (level: PageAccessLevel): Record<PageKey, PageAccessLevel> =>
  Object.fromEntries(ALL_PAGE_KEYS.map((k) => [k, level])) as Record<PageKey, PageAccessLevel>;

/**
 * Resolve the effective per-page access for one member.
 *
 * Order: Owner → everything 'edit'. Else a custom role (if assigned) governs.
 * Else fall back to the built-in role's today-equivalent surface. Finally, any
 * `alwaysAvailable` page is floored at 'view' so nobody loses their own
 * tasks / calendar / profile.
 */
export const resolvePagePermissions = (input: {
  isOwner: boolean;
  builtinRole: BuiltinRole | null;
  customRole: { permissions: RolePermissionMap } | null;
  /** The pages the owner chose for this person (Team page). On: open. Off: closed.
   *  A page without a choice keeps what a member has by standard; an admin has it. */
  access?: MemberAccess;
}): Record<PageKey, PageAccessLevel> => {
  if (input.isOwner || input.builtinRole === 'owner') return fill('edit');

  const out = fill('none');

  if (input.customRole) {
    for (const k of ALL_PAGE_KEYS) {
      const lvl = input.customRole.permissions[k];
      if (lvl) out[k] = lvl;
    }
  } else if (input.builtinRole === 'admin') {
    for (const k of ALL_PAGE_KEYS) out[k] = 'edit';
    // The owner can close a page for an admin too. Only 'off' says anything: an admin has all of an open page.
    // HR is the owner's: an admin has it only when the owner gave it (Team page), like a member.
    for (const area of ACCESS_AREAS) {
      if (!areaPageOpen('admin', input.access, area)) out[pageOfArea(area)] = 'none';
    }
  } else if (input.builtinRole === 'viewer') {
    for (const k of VIEWER_VIEW_PAGES) out[k] = 'view';
  } else {
    // member (default)
    for (const k of ALL_PAGE_KEYS) out[k] = MEMBER_BLOCKED_PAGES.includes(k) ? 'none' : 'edit';
    for (const k of MEMBER_CLOSED_UNTIL_GIVEN) out[k] = 'none';
    // A row says otherwise: 'off' closes the page, 'use' or 'manage' opens it.
    for (const area of ACCESS_AREAS) out[pageOfArea(area)] = areaPageOpen('member', input.access, area) ? 'edit' : 'none';
  }

  // Booking is asked of the one rule the public booking page asks too, so closing it for a
  // person closes the page in the app and their link together (api/_booking/shared/access.ts).
  // Somebody with no role yet is read as a member here, like every other page above.
  if (!input.customRole) {
    out.booking = bookingOpenFor({ role: input.builtinRole ?? 'member', rows: input.access ?? {} }) ? 'edit' : 'none';
  }

  // alwaysAvailable floor — never below 'view'.
  for (const k of ALWAYS_AVAILABLE) {
    if (out[k] === 'none') out[k] = 'view';
  }
  return out;
};
