// Which pages one person sees and can use: the words and shapes the screens
// share. Only the owner chooses, on the Team page; the choice is kept in the
// table org_member_access, one row for each person and page (or part).
// It applies to members and to admins: only the owner is never limited.
// See supabase/migrations/213_member_access.sql, 214_member_page_access.sql
// and 242_owner_controls_access.sql.
import type { PageKey } from './pageCatalog';
import { AGENTS, AGENT_PARTS, AI_KEYS, AI_PART } from '../../api/_automation/shared/aiChat';

/** The pages the owner can open or close for one person. Each is also a page key. */
export type AccessArea =
  | 'dashboard' | 'projects_analytics' | 'inbox' | 'workload' | 'reports'
  | 'crm' | 'booking' | 'calls' | 'email' | 'social' | 'hr';

/**
 * What a row says. off: the person does not see the page and cannot open it.
 * use: sees it and works in it. manage: also does what was for admins only there.
 */
export type AccessLevel = 'off' | 'use' | 'manage';
/** What a person has been given in an area: nothing, or one of the two working levels. */
export type AreaAccess = 'none' | 'use' | 'manage';

/** One person's rows, by page. A page without a row: what a member had before the owner chose. */
export type MemberAccess = Partial<Record<AccessArea, AccessLevel>> & {
  /** A part of a page (a tab or a window), by its key: 'off' closes it. See ACCESS_PARTS. */
  [part: string]: AccessLevel | undefined;
};

export type AccessPage = {
  area: AccessArea;
  label: string;
  group: 'Work' | 'Sales and marketing' | 'People';
  /** What the person can do there, in one line. */
  hint: string;
  /** A member sees this page in their menu without the owner choosing anything. */
  standard?: boolean;
  /** The page has things that were for admins only, which can be given too. */
  manage?: { use: string; manage: string };
  /** A plan feature the organisation needs for this page to exist at all. */
  feature?: 'crm' | 'email_campaigns';
};

/** Every page that can be opened or closed for one person, in the order it is shown. */
export const ACCESS_PAGES: AccessPage[] = [
  { area: 'dashboard', label: 'Project Management', group: 'Work', hint: 'The home page with the projects this person is on.' },
  { area: 'projects_analytics', label: 'Projects analytics', group: 'Work', hint: 'Figures of the projects this person is on.' },
  { area: 'workload', label: 'Workload', group: 'Work', hint: 'Who has how much to do.', standard: true },
  { area: 'inbox', label: 'Inbox', group: 'Work', hint: 'Messages and mentions.' },
  { area: 'reports', label: 'Reports', group: 'Work', hint: 'Reports on tasks and projects.' },
  { area: 'crm', label: 'CRM', group: 'Sales and marketing', hint: 'Leads, companies, deals, follow-ups, agreements and invoices.', feature: 'crm' },
  // A page of its own since migration 284 (it was a part of the CRM). It works on the CRM's leads, so it needs a plan with the CRM.
  { area: 'booking', label: 'Booking', group: 'Sales and marketing', hint: 'Their own booking page: people pick a free time for a meeting.', feature: 'crm' },
  {
    area: 'calls', label: 'Calls', group: 'Sales and marketing', hint: 'Ring leads from the app. Calls are recorded.', feature: 'crm',
    manage: { use: 'Own calls only', manage: 'All calls and recordings' },
  },
  { area: 'email', label: 'Email', group: 'Sales and marketing', hint: 'Bulk email, sequences and templates.', feature: 'email_campaigns' },
  {
    area: 'social', label: 'Social media', group: 'Sales and marketing', hint: 'Posts for every platform.',
    manage: { use: 'Posts only', manage: 'Everything, with accounts and the autopilot' },
  },
  // HR was the owner's. "use" is the HR work without anybody's pay; "manage" is all of it.
  // The database gives the same two levels: supabase/migrations/224_hr_area_access.sql.
  {
    area: 'hr', label: 'HR', group: 'People', hint: 'Attendance, time, leave and documents of the whole team.',
    manage: { use: 'HR without pay', manage: 'Everything, with pay, payroll, expenses and income' },
  },
];

export const ACCESS_AREAS: AccessArea[] = ACCESS_PAGES.map((p) => p.area);
export const isAccessArea = (value: unknown): value is AccessArea => ACCESS_AREAS.includes(value as AccessArea);
export const isAccessLevel = (value: unknown): value is AccessLevel => value === 'off' || value === 'use' || value === 'manage';

/** Each area is the page of the same name. */
export const pageOfArea = (area: AccessArea): PageKey => area;

/** What a person was given in an area. A page that was closed, or never chosen, is "none". */
export const givenIn = (access: MemberAccess, area: AccessArea): AreaAccess => {
  const level = access[area];
  return level === 'use' || level === 'manage' ? level : 'none';
};

/**
 * What somebody who was given HR may do there. `use` is the HR work without
 * anybody's pay; `manage` is all of it. Nothing for a level that is not known
 * (a screen that was not told).
 */
export const hrGiven = (level: AreaAccess | undefined | null): { use: boolean; manage: boolean } => ({
  use: level === 'use' || level === 'manage',
  manage: level === 'manage',
});

/**
 * Who may do what in HR, in one place. The owner: everything. A member or an
 * admin the owner gave HR to: the HR work without pay at 'use', all of it at
 * 'manage', except finalising and paying a pay run. Anybody else (an admin
 * too) sees only their own. The database says the same:
 * supabase/migrations/224_hr_area_access.sql and 254_hr_leavers.sql.
 */
export function hrRights(who: { isOwner?: boolean; isAdmin?: boolean; hrAccess?: AreaAccess | null }): {
  seePeople: boolean; editPeople: boolean; assignWorkspaces: boolean; seeAllTime: boolean; editTime: boolean;
  payroll: boolean; payrollDraftsOnly: boolean; manageExpenses: boolean; seeIncome: boolean;
} {
  const owner = Boolean(who.isOwner);
  const hr = hrGiven(who.hrAccess);
  return {
    seePeople: owner || hr.use,
    /** Employee details hold pay: the owner, and somebody with all of HR. */
    editPeople: owner || hr.manage,
    assignWorkspaces: owner || hr.use,
    seeAllTime: owner || hr.use,
    /** Changing and deleting anybody's time entries. */
    editTime: owner || hr.manage,
    payroll: owner || hr.manage,
    /** True for somebody who is in payroll only through HR: they work on draft runs, and do not finalise or pay. */
    payrollDraftsOnly: !owner && hr.manage,
    manageExpenses: owner || hr.manage,
    seeIncome: owner || hr.manage,
  };
}

/** True once the owner has chosen this person's pages (a row for any page). */
export const hasOwnPages = (access: MemberAccess | undefined): boolean => Boolean(access && Object.keys(access).length > 0);

/**
 * What the window on the Team page opens with for one person: their own rows,
 * and for a page without a row what a member has in their menu today (on for
 * the standard pages, off for the rest). For an admin a page without a row is on.
 */
export function pagesFor(access: MemberAccess | undefined, who: { admin?: boolean } = {}): Record<AccessArea, AccessLevel> {
  const out = {} as Record<AccessArea, AccessLevel>;
  for (const page of ACCESS_PAGES) {
    const row = access?.[page.area];
    // An admin has every page until the owner closes one: only 'off' says anything for an admin.
    // Except HR: it is the owner's, and an admin has it only when the owner gives it, like a member.
    if (who.admin && page.area === 'hr') out[page.area] = row === 'use' || row === 'manage' ? row : 'off';
    else if (who.admin) out[page.area] = row === 'off' ? 'off' : 'manage';
    else out[page.area] = row ?? (page.standard ? 'use' : 'off');
  }
  return out;
}

/** Booking was a part of the CRM until it became a page of its own: the key its switch had then. */
export const OLD_BOOKING_PART = 'crm_booking';

/**
 * Booking for somebody whose rows were written while it was a part of the CRM
 * (they have no row for 'booking'): they have it as they had it then. The CRM
 * closed, or the old part closed: Booking is closed. The CRM given: Booking
 * is given. No choice for the CRM: none for Booking either. A row for
 * 'booking' itself always wins, and the old part's key is taken out. The
 * database copies the same into rows, once: 284_booking_page_activity_reminders.sql.
 */
export function withBookingCarriedOver<T extends Record<string, AccessLevel | undefined>>(rows: T): T {
  const { [OLD_BOOKING_PART]: oldPart, ...rest } = rows as Record<string, AccessLevel | undefined>;
  if (rest.booking === undefined) {
    if (oldPart === 'off' || rest.crm === 'off') rest.booking = 'off';
    else if (rest.crm === 'use' || rest.crm === 'manage') rest.booking = 'use';
  }
  return rest as T;
}

/** How many of the pages are on. */
export const pagesOn = (pages: Record<AccessArea, AccessLevel>): number => ACCESS_AREAS.filter((a) => pages[a] !== 'off').length;

export const ACCESS_NOT_SET_UP_MESSAGE = 'Choosing the pages of one person is not set up yet. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';

// ── the parts of a page ─────────────────────────────────────────────────────
//
// Inside a page the owner can close one part for one person: a tab or a window
// (CRM → Invoices, Email → Sequences, HR → Payroll…). A part is open unless a
// row closes it, so giving a page gives all of it until a part is switched off.
// The rows sit in the same table as the pages (org_member_access), under the
// part's key; the database takes any key of small letters and _.

/**
 * Parts that are not of one page in the menu: the views of a project, the
 * tabs of Settings (and inviting people), and the risky actions, which are
 * found on many pages. Each is a group of its own in the Pages window.
 */
export type PartSection = 'project' | 'messages' | 'ai' | 'settings' | 'actions';
/** Where a part is shown in the Pages window: under its page, or in a group of its own. */
export type PartHome = AccessArea | PartSection;

export type AccessPart = {
  key: string;
  area: PartHome;
  label: string;
  /** A heading inside the page's card, for parts that are not tabs of the page. */
  sub?: string;
  /** One short line on what the switch covers. */
  hint?: string;
  /** The addresses the part covers (a page of its own). */
  paths?: string[];
  /** The tab of the page it is (?tab= or the tab's value). */
  tab?: string;
  /** A choice of two instead of on and off: the words for open and for closed. */
  choice?: { on: string; off: string };
  /** Another part that must be open for this one to mean anything (it cannot be chosen while that one is off). */
  needs?: string;
  /** The line for an admin, when it is not the same as for a member (the AI is on for an admin until closed). */
  adminHint?: string;
};

export const PART_SECTIONS: Array<{ id: PartSection; label: string; group: 'Work' | 'Settings' | 'Actions'; hint: string }> = [
  { id: 'project', label: 'Project page', group: 'Work', hint: 'The views and windows of every project this person is on.' },
  { id: 'messages', label: 'Messages', group: 'Work', hint: 'The round Messages button on the pages: one-to-one messages.' },
  { id: 'ai', label: 'AI', group: 'Work', hint: 'The AI page and each of its agents. The agents can work across the app.' },
  { id: 'settings', label: 'Settings and team', group: 'Settings', hint: 'The tabs of Settings, and inviting people.' },
  { id: 'actions', label: 'Actions', group: 'Actions', hint: 'Risky things. Switch one off and its button is gone everywhere.' },
];
export const sectionOf = (id: PartSection) => PART_SECTIONS.find((s) => s.id === id);

type TabArea = 'email' | 'hr' | 'social' | 'settings';
const crm = (key: string, label: string, ...paths: string[]): AccessPart => ({ key: `crm_${key}`, area: 'crm', label, paths });
const tabOf = (area: TabArea, tab: string, label: string): AccessPart => ({ key: `${area}_${tab.replace(/-/g, '_')}`, area, label, tab });
const RECORD = 'On a lead, company or deal page';
const onRecord = (key: string, label: string): AccessPart => ({ key: `crm_lead_${key}`, area: 'crm', label, sub: RECORD });
const action = (key: string, label: string, hint: string): AccessPart => ({ key: `action_${key}`, area: 'actions', label, hint });
const project = (key: string, label: string): AccessPart => ({ key: `project_${key}`, area: 'project', label });

export const ACCESS_PARTS: AccessPart[] = [
  crm('overview', 'Overview', '/crm/dashboard'),
  crm('leads', 'Leads', '/crm/contacts'),
  crm('inbox', 'Inbox', '/crm/inbox'),
  crm('companies', 'Companies', '/crm/companies'),
  crm('deals', 'Deals', '/crm/deals'),
  crm('agreements', 'Agreements', '/crm/agreements', '/crm/templates'),
  crm('invoices', 'Invoices', '/crm/invoices', '/crm/accounts-overview', '/crm/document-settings'),
  crm('accounts', 'Accounts', '/crm/accounts'),
  crm('tasks', 'Follow-ups', '/crm/tasks'),
  crm('automation', 'Automation', '/crm/automation'),
  crm('activity', 'Activity', '/crm/activity'),
  crm('reports', 'Reports', '/crm/reports'),
  crm('tags', 'Tags', '/crm/tags'),
  crm('settings', 'Settings', '/crm/settings'),
  crm('find_leads', 'Find leads', '/find-leads'),
  // The AI finds who to sell to (from the website, or like the clients already won). It uses credits, so a
  // member and a viewer have it only when it is given (OPT_IN_PARTS); it needs Find leads.
  {
    key: 'crm_buyer_groups', area: 'crm', label: 'Buyer groups and lookalikes (AI)', needs: 'crm_find_leads',
    hint: 'In Find leads. Uses credits. Off unless you switch it on.',
    adminHint: 'In Find leads. Uses credits. On for an admin until you switch it off.',
  },
  tabOf('email', 'prospects', 'Prospects'), tabOf('email', 'groups', 'Groups'), tabOf('email', 'templates', 'Templates'),
  tabOf('email', 'campaigns', 'Campaigns'), tabOf('email', 'sequences', 'Sequences'), tabOf('email', 'tasks', 'Tasks'), tabOf('email', 'replies', 'Inbox'),
  tabOf('email', 'accounts', 'Accounts'), tabOf('email', 'suppression', 'Suppression'), tabOf('email', 'settings', 'Settings'),
  tabOf('hr', 'overview', 'Overview'), tabOf('hr', 'people', 'People'), tabOf('hr', 'attendance', 'Attendance'), tabOf('hr', 'leave', 'Leave'),
  tabOf('hr', 'time-tracking', 'Time tracking'), tabOf('hr', 'payroll', 'Payroll'),
  // The tax numbers of the business and the files for the government: nobody but the owner has this until it is given.
  {
    key: 'hr_payroll_tax', area: 'hr', label: 'Payroll tax and filing', needs: 'hr_payroll',
    hint: 'The tax numbers of the business and the files for the government. Off unless you switch it on.',
  },
  tabOf('hr', 'expenses', 'Expenses'),
  tabOf('hr', 'income', 'Income'), tabOf('hr', 'documents', 'Documents'),
  tabOf('social', 'library', 'Posts'), tabOf('social', 'calendar', 'Calendar'), tabOf('social', 'accounts', 'Accounts'),
  tabOf('social', 'analytics', 'Analytics'), tabOf('social', 'autopilot', 'Autopilot'), tabOf('social', 'studio', 'AI Studio'),
  // On the page of one lead, company or deal.
  onRecord('calls', 'Call button'), onRecord('email', 'Email button'), onRecord('meetings', 'Meetings'),
  onRecord('accounts', 'Accounts tab'), onRecord('agreements', 'Agreements'), onRecord('invoices', 'Invoices'),
  onRecord('notes', 'Notes'),
  // The page of one project.
  project('board', 'Board'), project('list', 'List'), project('timeline', 'Timeline'), project('mindmap', 'Mind map'),
  project('done', 'Done'), project('chat', 'Chat window'), project('team', 'Team (in the chat window)'),
  project('feed', 'Feed (in the chat window)'), project('calls', 'Calls and meetings'), project('clock', 'Clock in and out'),
  // One-to-one messages (the round Messages button). The database says the same: 258_messages_access.sql.
  { key: 'messages', area: 'messages', label: 'Messages', hint: 'Off: no Messages button, no direct messages and no message alerts.' },
  {
    key: 'messages_anyone', area: 'messages', label: 'Who they can message', hint: 'Only people in their projects: people who are on a project with them.',
    choice: { on: 'Everyone in the team', off: 'Only people in their projects' }, needs: 'messages',
  },
  // The AI: the AI page, and one switch for each of its agents. The agents can act across the app, so for a
  // member and a viewer all of it is off until the owner gives it; an admin has it until the owner closes it.
  // An agent also needs its own part of the app (the CRM page for Sales…). The server says the same
  // (api/_automation/aiChat.ts, agentOpen); there is no "Ask AI inside projects" any more.
  {
    key: AI_PART, area: 'ai', label: 'AI page (chat with agents)', hint: 'Off unless you switch it on. The agents can work across the app.',
    adminHint: 'On for an admin until you switch it off. The agents can work across the app.',
  },
  { key: AGENT_PARTS.projects, area: 'ai', label: 'AI · Projects', needs: AI_PART },
  { key: AGENT_PARTS.sales, area: 'ai', label: 'AI · Sales (CRM)', hint: 'Needs the CRM page too.', needs: AI_PART },
  { key: AGENT_PARTS.email, area: 'ai', label: 'AI · Email & marketing', hint: 'Needs the Email page too.', needs: AI_PART },
  { key: AGENT_PARTS.hr, area: 'ai', label: 'AI · HR', needs: AI_PART },
  { key: AGENT_PARTS.money, area: 'ai', label: 'AI · Money', hint: 'Needs CRM → Invoices too.', needs: AI_PART },
  { key: AGENT_PARTS.reports, area: 'ai', label: 'AI · Reports', needs: AI_PART },
  // Settings, and inviting people.
  tabOf('settings', 'profile', 'Profile'), tabOf('settings', 'appearance', 'Appearance'), tabOf('settings', 'notifications', 'Notifications'),
  tabOf('settings', 'security', 'Security'), tabOf('settings', 'subscription', 'Plan and credits'), tabOf('settings', 'capacity', 'Capacity'),
  tabOf('settings', 'organization', 'Organization'), tabOf('settings', 'audit-log', 'Audit log'), tabOf('settings', 'mfa', 'Two-factor'),
  tabOf('settings', 'connectors', 'Connectors (Claude, ChatGPT, Slack)'), tabOf('settings', 'support', 'Contact us'),
  { key: 'team_invite', area: 'settings', label: 'Invite people', hint: 'The Invite button on the Team page.' },
  // Risky actions, wherever they are.
  action('delete', 'Delete', 'Leads, companies, deals, projects and tasks.'),
  action('export', 'Export and download', 'CSV files and PDF downloads.'),
  action('record_payment', 'Record payment', 'On invoices and client accounts.'),
  action('send_invoice', 'Send invoice or receipt', 'Emailing an invoice or a receipt to a client.'),
  action('send_agreement', 'Send agreement', 'Sending an agreement to be signed.'),
  action('buy_number', 'Buy phone number', 'Buying a number for calls.'),
];

const PART_KEYS = new Set(ACCESS_PARTS.map((p) => p.key));

export const partsOf = (area: PartHome): AccessPart[] => ACCESS_PARTS.filter((p) => p.area === area);
export const isPartKey = (value: unknown): value is string => typeof value === 'string' && PART_KEYS.has(value);
/** A page or a part: what a row of org_member_access may name. */
export const isAccessKey = (value: unknown): boolean => isAccessArea(value) || isPartKey(value);

/** The part of a page an address is in, the longest match first; null outside every part. */
export function partForPath(pathname: string): string | null {
  let best: { key: string; len: number } | null = null;
  for (const part of ACCESS_PARTS) {
    for (const path of part.paths ?? []) {
      if ((pathname === path || pathname.startsWith(`${path}/`)) && (!best || path.length > best.len)) best = { key: part.key, len: path.length };
    }
  }
  return best?.key ?? null;
}

/** The part of a page a tab is, by the page and the tab's value. */
export const partForTab = (area: TabArea, tab: string): string => `${area}_${tab.replace(/-/g, '_')}`;

/** Open unless a row closes it. */
export const partOpen = (access: MemberAccess | undefined, key: string): boolean => access?.[key as AccessArea] !== 'off';

/** The roles of the team a row can say something for (the owner is never limited). */
export type AccessRole = 'member' | 'admin' | 'viewer';

/**
 * The parts a person does not have until the owner gives them (a row 'use'),
 * by role. A member and a viewer: the AI page and each agent (the agents can
 * act across the app); a viewer also writing to people outside their projects.
 * Every other part, and everything for an admin, is open until closed ('off').
 * The database says the same for messages (258_messages_access.sql,
 * access_part_open); the AI is checked by the server (api/_automation/aiChat.ts).
 */
export const OPT_IN_PARTS: Readonly<Record<AccessRole, readonly string[]>> = {
  member: [...AI_KEYS, 'crm_buyer_groups', 'hr_payroll_tax'],
  viewer: ['messages_anyone', ...AI_KEYS, 'crm_buyer_groups', 'hr_payroll_tax'],
  admin: ['hr_payroll_tax'],
};
export const VIEWER_OPT_IN_PARTS: readonly string[] = OPT_IN_PARTS.viewer;
/** True when a part is closed for this role until the owner gives it. */
export const isOptIn = (key: string, role: AccessRole): boolean => OPT_IN_PARTS[role].includes(key);

/** The switches the Pages window shows for a viewer: Messages, and the AI they can have (they only look). */
export const VIEWER_PARTS: readonly string[] = ['messages', 'messages_anyone', AI_PART, AGENT_PARTS.projects, AGENT_PARTS.reports];

/** Whether a part is open for a person of this role, by their rows. */
export const partOpenFor = (access: MemberAccess | undefined, key: string, role: AccessRole): boolean => {
  if (isOptIn(key, role)) {
    const level = access?.[key as AccessArea];
    return level === 'use' || level === 'manage';
  }
  return partOpen(access, key);
};

/** The AI item of the menu (and the AI buttons outside it): the AI page and at least one agent. */
export const aiMenuOpen = (open: (key: string) => boolean): boolean =>
  open(AI_PART) && AGENTS.some((a) => open(AGENT_PARTS[a.id]));

/**
 * The AI switches an admin may give a member or a viewer on Team -> Pages:
 * only those the admin has themselves. The AI page, and each agent whose
 * switch is open for the admin and whose part of the app they may use (the
 * CRM page for Sales and Money, CRM -> Invoices for Money, Email for Email,
 * Project Management for Projects). The database says the same:
 * 262_ai_access_by_admins.sql.
 */
export function aiKeysAdminMayGive(me: { partOpen: (key: string) => boolean; canAccessPage: (page: AccessArea) => boolean }): string[] {
  if (!me.partOpen(AI_PART)) return [];
  const out = [AI_PART];
  for (const agent of AGENTS) {
    const key = AGENT_PARTS[agent.id];
    if (!me.partOpen(key)) continue;
    if (agent.area && !me.canAccessPage(agent.area)) continue;
    if (agent.id === 'money' && !me.partOpen('crm_invoices')) continue;
    out.push(key);
  }
  return out;
}

/**
 * The parts outside the AI that are off until given, and that an admin who
 * has them may give too: buyer groups and lookalikes, and payroll tax.
 */
export const GIVEN_PARTS: readonly string[] = ['crm_buyer_groups', 'hr_payroll_tax'];

/** Every switch an admin may ever change on Team -> Pages: the AI switches and the parts that are given. */
export const ADMIN_GIVABLE_KEYS: readonly string[] = [...AI_KEYS, ...GIVEN_PARTS];

/**
 * The switches an admin may give a member or a viewer on Team -> Pages: only
 * those the admin has themselves. The AI switches as above, and:
 *  - buyer groups, when they are open for the admin (on until the owner
 *    closes them), with Find leads and the CRM page;
 *  - payroll tax, only when the owner gave it to the admin (it is off for an
 *    admin too until given), with Payroll and the HR page.
 * The database says the same: 262_ai_access_by_admins.sql and
 * 275_buyer_groups.sql (admin_may_set_ai).
 */
export function keysAdminMayGive(me: { partOpen: (key: string) => boolean; canAccessPage: (page: AccessArea) => boolean }): string[] {
  const out = aiKeysAdminMayGive(me);
  if (me.partOpen('crm_buyer_groups') && me.partOpen('crm_find_leads') && me.canAccessPage('crm')) out.push('crm_buyer_groups');
  if (me.partOpen('hr_payroll_tax') && me.partOpen('hr_payroll') && me.canAccessPage('hr')) out.push('hr_payroll_tax');
  return out;
}

/** The parts closed for a person, as rows to keep: only the closed ones say anything. */
export const closedParts = (access: MemberAccess | undefined, role: AccessRole = 'member'): Record<string, AccessLevel> => {
  const out: Record<string, AccessLevel> = {};
  for (const part of ACCESS_PARTS) if (!partOpenFor(access, part.key, role)) out[part.key] = 'off';
  return out;
};
