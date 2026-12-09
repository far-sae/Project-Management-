// One page opened or closed for one person: what the owner does on the Team
// page ("Pages") one switch at a time, for the AI page ("give Dana the CRM
// page"). It writes the same rows that window writes
// (src/components/team/MemberPagesDialog.tsx):
//   - a member keeps a row for every page, on or off, so what they have today
//     is read first and only the one page is changed;
//   - an admin has every page until one is closed: closing writes an "off"
//     row, opening takes that row away. HR is the other way round for an
//     admin: theirs only with a row that gives it.
// Only the owner is let through by the database.
import { ACCESS_NOT_SET_UP_MESSAGE, isAccessArea, pagesFor, type AccessArea } from '@/lib/memberAccess';
import { loadOrgAccess, saveAdminPages, saveMemberPages } from './memberAccess';

/** What a person reads while pages for one person cannot be kept yet. */
export const PAGES_NOT_READY_MESSAGE = 'Pages for one person cannot be chosen yet. Please try again later.';

export async function setPersonPage(
  organizationId: string,
  person: { userId: string; role: 'admin' | 'member' },
  area: AccessArea,
  open: boolean,
  grantedBy: string,
): Promise<void> {
  if (!isAccessArea(area)) throw new Error('That is not one of the pages.');
  const all = await loadOrgAccess(organizationId);
  if (!all.ready) throw new Error(PAGES_NOT_READY_MESSAGE);
  const access = all.byUser[person.userId];
  try {
    if (person.role === 'admin') {
      if (area === 'hr') {
        // All of HR stays all of HR; otherwise opening gives the page to work in.
        if (open) await saveAdminPages(organizationId, person.userId, [], [], grantedBy, { hr: access?.hr === 'manage' ? 'manage' : 'use' });
        else await saveAdminPages(organizationId, person.userId, [], ['hr'], grantedBy);
        return;
      }
      if (open) await saveAdminPages(organizationId, person.userId, [], [area], grantedBy);
      else await saveAdminPages(organizationId, person.userId, [area], [], grantedBy);
      return;
    }
    const pages = pagesFor(access);
    pages[area] = open ? (pages[area] === 'off' ? 'use' : pages[area]) : 'off';
    await saveMemberPages(organizationId, person.userId, pages, grantedBy);
  } catch (error) {
    // The set-up sentence is for the people who run the site, never for a customer.
    if (error instanceof Error && error.message === ACCESS_NOT_SET_UP_MESSAGE) throw new Error(PAGES_NOT_READY_MESSAGE);
    throw error;
  }
}
