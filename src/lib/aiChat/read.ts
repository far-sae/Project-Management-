// What an agent reads before it asks the AI. Only its own part of the app,
// always with the person's own sign-in: the database's rules decide what they
// see, exactly as on the pages themselves. Each thing gets a ref (P1, T3, L2…)
// for the AI, and the screen gets a step after each read ("Read 4 projects").
// A read that fails is said in the steps; the agent goes on with what it has.
import type { ProjectAiPriority } from '../../../api/_automation/shared/projectAi';
import { filingStateFor } from '../../../api/_payroll/shared/filing';
import { trendItemsOf } from '../../../api/_social/shared/autopilot';
import type { PostMedia } from '../../../api/_social/shared/platforms';
import { spanOf } from '@/lib/socialInsights';
import { performance, type PerfPost, type PerfSnapshot } from '@/lib/socialPerformance';
import { NEW_PROJECT_COLUMNS } from './plan';
import type { AgentId, AiCtx, CtxHours, CtxLead, CtxPerson, CtxRights, CtxSocial, TeamRole } from './types';

const LEAD_STATUSES = ['new', 'open', 'in_progress', 'open_deal', 'unqualified', 'attempted_to_contact', 'connected', 'bad_timing'];
/** How far back hours are read. */
const HOURS_DAYS = 31;
/** The kinds of HR document, as the HR page names them (src/services/supabase/hrDocuments.ts). */
const DOCUMENT_KIND: Record<string, string> = { contract: 'Contract', id: 'ID', letter: 'Letter', certificate: 'Certificate', other: 'Other' };

// ── what the readers give ───────────────────────────────────────────────────

type Member = { userId: string; displayName?: string; email?: string; photoURL?: string; role?: string };
export type RProject = { projectId: string; name: string; workspaceId?: string | null; ownerId: string; members: Member[]; columns?: Array<{ id: string; title: string; order?: number }>; settings?: { isArchived?: boolean } };
export type RTask = { taskId: string; projectId: string; title: string; status: string; priority: string; dueDate: Date | null; assignees: Array<{ userId: string; displayName: string }>; isLocked?: boolean; updatedAt: Date };
export type RLead = { id: string; firstName: string; lastName: string | null; email: string | null; phone: string | null; jobTitle: string | null; companyId: string | null; leadStatus: string; workspaceId: string | null; updatedAt: Date };
export type RStage = { id: string; name: string; status: 'open' | 'won' | 'lost'; workspaceId: string; sortOrder: number };
export type RDeal = { id: string; name: string; value: number; currency: string | null; stageId: string; status: string; contactId: string | null; companyId?: string | null; workspaceId: string | null; updatedAt: Date };
export type RFollowUp = { id?: string; title: string; dueDate: Date | null; contactId: string | null; status: string };
export type RLeave = { id?: string; userId: string; leaveType: string; startDate: string; endDate: string; days: number; status: string };
export type RTime = { userId: string; userName?: string; clockedInAt: Date; clockedOutAt: Date | null; durationSeconds: number | null };
export type RInvoice = { id?: string; revision?: number; number: string; customer?: { name: string }; clientId: string; status: string; currency: string; totalMinor: number; payments: Array<{ amountMinor: number }>; issueDate: string; dueDate: string };
export type RDocument = { userId: string; title: string; category: string; fileName: string; expiresOn: string | null };

export type RAgreement = { id: string; title: string; type: string; status: string; created: string; participants?: Array<{ name?: string; email?: string; role?: string }>; trashedAt?: string };

export type RSocialAccount = { id: string; workspaceId: string; provider: string; displayName: string; status: string };
export type RSocialPost = {
  id: string; workspaceId: string; accountId: string | null; title: string; body: string; status: string;
  scheduledAt: Date | null; publishedAt: Date | null; media: PostMedia | null; createdAt: Date;
};
export type RAutopilot = {
  saved: boolean; mode: string; postsPerWeek: number; jobs: { waiting: number; running: number; done: number; failed: number };
  notes: Array<{ kind: string; title: string; body: string; data: Record<string, unknown>; createdAt: string }>;
};

/** How many social posts the Social agent lists (the newest first), and how many autopilot notes. */
export const SOCIAL_POSTS_LISTED = 100;
const AUTOPILOT_NOTES_KEPT = 5;
/** The numbers are read from this many days back: the 30 days the answer is about, and the 30 before to compare with. */
const NUMBERS_DAYS = 60;

/** How many agreements are listed for the agent, and of how many the text is read (the ones the message is about first). */
export const AGREEMENTS_LISTED = 100;
export const AGREEMENT_TEXTS = 6;
const TERMS_KEPT = 8;
const TERM_MAX = 300;
const MONEY_LINE = /[£$€₹]\s?\d|\b\d[\d,.]*\s?(gbp|usd|eur|inr|pounds?|dollars?|euros?|rupees?)\b|\b(fees?|prices?|totals?|rates?|deposit|retainer|monthly|annual(ly)?|per (month|year|hour|day|week))\b/i;

/**
 * The lines of an agreement's text that name money: an amount, a fee, a
 * price. A few of them, each kept short, without the marks of the text. A
 * heading alone ("Fees") says nothing and is left out.
 */
export function moneyTerms(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*#/.test(raw)) continue;
    const line = raw
      .replace(/\*\*|__/g, '')
      .replace(/^\s*(?:[-*]|\d+\.)\s+/, '')
      .replace(/^\s*\|\s*|\s*\|\s*$/g, '')
      .replace(/\s*\|\s*/g, ' · ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!line || /^[-·\s]+$/.test(line) || !MONEY_LINE.test(line)) continue;
    out.push(line.length > TERM_MAX ? `${line.slice(0, TERM_MAX - 1)}…` : line);
    if (out.length >= TERMS_KEPT) break;
  }
  return out;
}

/** Where an agent's data comes from. The page uses the app's own services; tests hand in their own. */
export type Readers = {
  workspaces(organizationId: string): Promise<Array<{ workspaceId: string; name: string }>>;
  projects(userId: string, organizationId: string): Promise<RProject[]>;
  tasks(organizationId: string): Promise<RTask[]>;
  /** Projects used and allowed by the plan, or null when it cannot be told. */
  plan(): Promise<{ used: number; limit: number | null } | null>;
  leads(organizationId: string, workspaceId: string | null): Promise<RLead[]>;
  companies(organizationId: string, workspaceId: string | null): Promise<Array<{ id: string; name: string }>>;
  stages(organizationId: string, workspaceIds: string[]): Promise<RStage[]>;
  deals(organizationId: string, workspaceId: string | null): Promise<RDeal[]>;
  followUps(organizationId: string, workspaceId: string | null): Promise<RFollowUp[]>;
  templates(organizationId: string, workspaceId: string | null): Promise<Array<{ name: string; subject: string }>>;
  campaigns(organizationId: string, workspaceId: string | null): Promise<Array<{ name: string; status: string; sentCount: number; createdAt: Date }>>;
  leave(organizationId: string): Promise<RLeave[]>;
  hours(organizationId: string): Promise<RTime[]>;
  invoices(workspaceId: string): Promise<RInvoice[]>;
  /** The documents HR keeps for the team's people. Read only for somebody who sees the people in HR. */
  documents?(organizationId: string): Promise<RDocument[]>;
  /** The agreements the person may see in a workspace (their own sign-in decides which). */
  agreements?(workspaceId: string): Promise<RAgreement[]>;
  /** The text of one agreement. */
  agreementText?(workspaceId: string, id: string): Promise<string>;
  /** Which workspace each person is placed in (the Team page), or null when people are not placed in workspaces. */
  placements?(organizationId: string): Promise<Array<{ userId: string; workspaceId: string }> | null>;
  /** The social accounts and posts of one workspace (Social media). */
  social?(workspaceId: string): Promise<{ accounts: RSocialAccount[]; posts: RSocialPost[] }>;
  /** The posts on the pages and their daily records, as Social → Analytics reads them. */
  socialNumbers?(workspaceId: string, since: Date): Promise<{ posts: PerfPost[]; snapshots: PerfSnapshot[] }>;
  /** The autopilot of one workspace: its switch, its work and its latest notes (the trends among them). */
  autopilot?(workspaceId: string): Promise<RAutopilot>;
};

/** Who is asking, where, and what is open for them. */
export type ReadEnv = {
  organizationId: string;
  organizationName: string;
  /** The workspace the person is in (or the one they used last), or null. */
  workspaceId: string | null;
  /**
   * The workspace chosen in the switcher, when one is chosen: an agent then
   * reads the projects, tasks and HR records of that workspace only. Null or
   * absent under "All workspaces": everything the person may see.
   */
  onlyWorkspaceId?: string | null;
  /** What the person wrote, so an agent reads in full the things the message is about (an agreement, say). */
  ask?: string;
  me: { userId: string; name: string; email: string; photoURL: string };
  timeZone: string;
  now: Date;
  rights: CtxRights;
  /** The owner or an admin of the team: they may change every project. */
  admin?: boolean;
  focusProjectId: string | null;
  /** The parts of the app open for the person (the Team page's pages and parts, the plan's features). */
  open: { projects: boolean; crm: boolean; email: boolean; invoices: boolean };
  /** The team's people, for names. `role`: their role in the whole team. */
  people: Array<{ userId: string; name: string; email: string; photoURL: string; role?: string }>;
  currency: string;
  /** Who owns the team. */
  teamOwnerId?: string | null;
  /** The time zone the company saved for itself, or null when it follows each person's own. */
  companyTimeZone?: string | null;
  /** The team's country (an ISO code such as "GB"): whether its payroll is an estimate or filed goes by it. */
  country?: string | null;
};

// ── helpers ─────────────────────────────────────────────────────────────────

/** The day (YYYY-MM-DD) an instant falls on in a time zone. */
export function dayIn(instant: Date, zone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return instant.toISOString().slice(0, 10);
  }
}

/** The day and the time (YYYY-MM-DD HH:MM) an instant falls on in a time zone. */
export function whenIn(instant: Date, zone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(instant);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
    return `${dayIn(instant, zone)} ${get('hour')}:${get('minute')}`;
  } catch {
    return instant.toISOString().slice(0, 16).replace('T', ' ');
  }
}

const priorityOf = (v: string): ProjectAiPriority => (v === 'low' ? 'low' : v === 'high' || v === 'urgent' ? 'high' : 'medium');
const count = (n: number, one: string, many: string) => `Read ${n} ${n === 1 ? one : many}`;

export function emptyCtx(env: ReadEnv): AiCtx {
  return {
    organizationId: env.organizationId,
    organizationName: env.organizationName,
    workspaceId: env.workspaceId,
    me: env.me,
    today: dayIn(env.now, env.timeZone),
    timeZone: env.timeZone,
    rights: env.rights,
    focusProjectId: env.focusProjectId,
    workspaces: [],
    projects: [],
    people: [],
    tasks: [],
    projectLimit: null,
    leads: [],
    leadStatuses: LEAD_STATUSES,
    stages: [],
    deals: [],
    followUps: [],
    templates: [],
    campaigns: [],
    leave: [],
    hours: [],
    invoices: [],
    currency: env.currency,
    payFiling: filingStateFor(env.country),
    nowMs: env.now.getTime(),
    ...(env.teamOwnerId !== undefined ? { teamOwnerId: env.teamOwnerId } : {}),
    ...(env.companyTimeZone !== undefined ? { companyTimeZone: env.companyTimeZone } : {}),
  };
}

// ── reading ─────────────────────────────────────────────────────────────────

/**
 * Reads what one agent needs. `step` is told one short sentence after each
 * read, for the agent's card. Never throws.
 */
export async function readFor(agent: AgentId, env: ReadEnv, step: (text: string) => void, r: Readers): Promise<AiCtx> {
  const ctx = emptyCtx(env);
  const people = new Map<string, CtxPerson>();
  /** A person's role in the whole team, from the team's own list (a role in one project is another thing). */
  const teamRoleOf = (userId: string): TeamRole | undefined => {
    const role = env.people.find((x) => x.userId === userId)?.role;
    if ((env.teamOwnerId && userId === env.teamOwnerId) || role === 'owner') return 'owner';
    return role === 'admin' || role === 'member' || role === 'viewer' ? role : undefined;
  };
  const addPerson = (p: { userId: string; name?: string; email?: string; photoURL?: string }) => {
    if (!p.userId || people.has(p.userId)) return;
    const teamRole = teamRoleOf(p.userId);
    people.set(p.userId, { userId: p.userId, name: p.name || p.email || '', email: p.email ?? '', photoURL: p.photoURL ?? '', ref: `U${people.size + 1}`, ...(teamRole ? { teamRole } : {}) });
  };
  addPerson(env.me);

  /** One read: its result, or null after saying it failed. */
  async function attempt<T>(what: string, run: () => Promise<T>): Promise<T | null> {
    try {
      return await run();
    } catch {
      step(`Could not read the ${what}`);
      return null;
    }
  }

  async function readWorkspaces(quiet = false) {
    const list = (await attempt('workspaces', () => r.workspaces(env.organizationId))) ?? [];
    ctx.workspaces = list.map((w, i) => ({ ref: `W${i + 1}`, id: w.workspaceId, name: w.name }));
    if (!quiet) step(list.length === 0 ? 'No workspace yet' : count(list.length, 'workspace', 'workspaces'));
  }

  async function readProjects() {
    const [list, limit] = await Promise.all([attempt('projects', () => r.projects(env.me.userId, env.organizationId)), r.plan().catch(() => null)]);
    ctx.projectLimit = limit;
    const only = env.onlyWorkspaceId ?? null;
    const live = (list ?? []).filter((p) => !p.settings?.isArchived && (!only || p.workspaceId === only));
    live.sort((a, b) => (a.projectId === env.focusProjectId ? -1 : b.projectId === env.focusProjectId ? 1 : a.name.localeCompare(b.name)));
    ctx.projects = live.map((p, i) => {
      const members = p.members.filter((m) => m && m.userId);
      for (const m of members) addPerson({ userId: m.userId, name: m.displayName, email: m.email, photoURL: m.photoURL });
      const columns = [...(p.columns ?? [])].filter((c) => c && c.id).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((c) => ({ id: c.id, title: c.title || c.id }));
      const mine = members.find((m) => m.userId === env.me.userId);
      const canChange = !env.rights.viewer && (Boolean(env.admin) || env.rights.owner || p.ownerId === env.me.userId || (mine !== undefined && mine.role !== 'viewer'));
      const memberIds = [...new Set([p.ownerId, ...members.map((m) => m.userId)].filter(Boolean))];
      // The people who run a project (its owner, the team's owner and admins) may rename and delete it.
      const canManage = !env.rights.viewer && (Boolean(env.admin) || env.rights.owner || p.ownerId === env.me.userId);
      // Who may invite to it, as on the Team page: those who run it, and an admin of this one project.
      const canAddPeople = canManage || (!env.rights.viewer && mine?.role === 'admin');
      return { ref: `P${i + 1}`, id: p.projectId, name: p.name, workspaceId: p.workspaceId ?? null, columns: columns.length > 0 ? columns : NEW_PROJECT_COLUMNS, memberIds, canChange, canManage, canAddPeople };
    });
    step(list === null ? 'Could not read the projects' : ctx.projects.length === 0 ? 'No projects yet' : count(ctx.projects.length, 'project', 'projects'));
    // No project: no task to read.
    if (list === null || ctx.projects.length === 0) return;
    const ids = new Set(ctx.projects.map((p) => p.id));
    const tasks = await attempt('tasks', () => r.tasks(env.organizationId));
    if (tasks === null) return;
    ctx.tasks = tasks
      .filter((t) => ids.has(t.projectId) && !t.isLocked)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .map((t, i) => ({
        ref: `T${i + 1}`, id: t.taskId, projectId: t.projectId, title: t.title, status: t.status, priority: priorityOf(t.priority),
        dueDay: t.dueDate ? dayIn(t.dueDate, env.timeZone) : null,
        assignees: (t.assignees ?? []).filter((a) => a && a.userId).map((a) => ({ userId: a.userId, displayName: a.displayName || '' })),
      }));
    step(ctx.tasks.length === 0 ? 'No tasks yet' : count(ctx.tasks.length, 'task', 'tasks'));
  }

  async function readLeads(quiet = false) {
    const [list, companies] = await Promise.all([
      attempt('leads', () => r.leads(env.organizationId, env.workspaceId)),
      r.companies(env.organizationId, env.workspaceId).catch(() => []),
    ]);
    const company = new Map(companies.map((c) => [c.id, c.name]));
    ctx.companies = companies.map((c) => ({ id: c.id, name: c.name }));
    ctx.leads = [...(list ?? [])]
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .map((l, i): CtxLead => ({
        ref: `L${i + 1}`, id: l.id, firstName: l.firstName ?? '', lastName: l.lastName ?? '', email: l.email ?? '', phone: l.phone ?? '', jobTitle: l.jobTitle ?? '',
        company: (l.companyId && company.get(l.companyId)) || '', status: l.leadStatus ?? '', workspaceId: l.workspaceId ?? null,
      }));
    if (!quiet && list !== null) step(ctx.leads.length === 0 ? 'No leads yet' : count(ctx.leads.length, 'lead', 'leads'));
  }

  async function readCrm() {
    await readLeads();
    const wsIds = env.workspaceId ? [env.workspaceId] : ctx.workspaces.map((w) => w.id);
    const [stages, deals, followUps] = await Promise.all([
      attempt('deal stages', () => r.stages(env.organizationId, wsIds)),
      attempt('deals', () => r.deals(env.organizationId, env.workspaceId)),
      attempt('follow-ups', () => r.followUps(env.organizationId, env.workspaceId)),
    ]);
    ctx.stages = [...(stages ?? [])].sort((a, b) => a.sortOrder - b.sortOrder).map((s, i) => ({ ref: `S${i + 1}`, id: s.id, name: s.name, status: s.status, workspaceId: s.workspaceId }));
    ctx.deals = [...(deals ?? [])].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).map((d, i) => ({
      ref: `D${i + 1}`, id: d.id, name: d.name, value: Number(d.value) || 0, currency: d.currency, stageId: d.stageId, status: d.status, contactId: d.contactId, workspaceId: d.workspaceId,
      ...(d.companyId ? { companyId: d.companyId } : {}),
    }));
    // One that has an id can be pointed at (F1), to be marked done.
    ctx.followUps = (followUps ?? []).map((f, i) => ({
      ...(f.id ? { ref: `F${i + 1}`, id: f.id } : {}),
      title: f.title, dueDay: f.dueDate ? dayIn(f.dueDate, env.timeZone) : null, contactId: f.contactId, done: f.status === 'completed',
    }));
    if (deals !== null) step(count(ctx.deals.length, 'deal', 'deals'));
    if (followUps !== null) step(count(ctx.followUps.length, 'follow-up', 'follow-ups'));
  }

  async function readEmail() {
    const [templates, campaigns] = await Promise.all([
      attempt('templates', () => r.templates(env.organizationId, env.workspaceId)),
      attempt('campaigns', () => r.campaigns(env.organizationId, env.workspaceId)),
    ]);
    ctx.templates = (templates ?? []).map((t) => ({ name: t.name, subject: t.subject }));
    ctx.campaigns = (campaigns ?? []).map((c) => ({ name: c.name, status: c.status, sent: c.sentCount ?? 0, day: dayIn(c.createdAt, env.timeZone) }));
    if (templates !== null) step(count(ctx.templates.length, 'template', 'templates'));
    if (campaigns !== null) step(count(ctx.campaigns.length, 'campaign', 'campaigns'));
  }

  async function readTime() {
    for (const p of env.people) addPerson(p);
    const team = env.rights.seesTeamTime;
    const [leave, hours, here] = await Promise.all([attempt('leave', () => r.leave(env.organizationId)), attempt('hours', () => r.hours(env.organizationId)), peopleHere()]);
    // The person's own records always; other people's only for somebody who sees the team's time, and only of this workspace.
    const mine = (id: string) => id === env.me.userId || (team && (here === null || here.has(id)));
    const nameOf = (id: string, fallback = '') => people.get(id)?.name || fallback || 'Someone';
    // One that has an id can be pointed at (V1), to be approved or declined.
    ctx.leave = (leave ?? []).filter((l) => mine(l.userId)).map((l, i) => ({
      ...(l.id ? { ref: `V${i + 1}`, id: l.id } : {}),
      userId: l.userId, name: nameOf(l.userId), leaveType: l.leaveType, startDate: l.startDate, endDate: l.endDate, days: Number(l.days) || 0, status: l.status,
    }));
    const since = env.now.getTime() - HOURS_DAYS * 86_400_000;
    ctx.hours = (hours ?? [])
      .filter((h) => mine(h.userId) && h.clockedInAt.getTime() >= since)
      .sort((a, b) => a.clockedInAt.getTime() - b.clockedInAt.getTime())
      .map((h): CtxHours => {
        const open = h.clockedOutAt === null;
        const seconds = open ? Math.max(0, Math.round((env.now.getTime() - h.clockedInAt.getTime()) / 1000)) : Math.max(0, h.durationSeconds ?? Math.round(((h.clockedOutAt as Date).getTime() - h.clockedInAt.getTime()) / 1000));
        return { userId: h.userId, name: nameOf(h.userId, h.userName), day: dayIn(h.clockedInAt, env.timeZone), seconds, open };
      });
    if (leave !== null) step(count(ctx.leave.length, 'leave request', 'leave requests'));
    if (hours !== null) step(count(ctx.hours.length, 'clock entry', 'clock entries'));
  }

  /**
   * The people placed in the chosen workspace, as on the HR page. Null: do
   * not sort by workspace (All workspaces, or people are not placed in
   * workspaces, or the list could not be read).
   */
  let placed: Promise<Set<string> | null> | null = null;
  function peopleHere(): Promise<Set<string> | null> {
    const only = env.onlyWorkspaceId ?? null;
    const read = r.placements;
    if (!only || !read) return Promise.resolve(null);
    placed ??= read(env.organizationId)
      .then((rows) => (rows === null ? null : new Set(rows.filter((x) => x.workspaceId === only).map((x) => x.userId))))
      .catch(() => null);
    return placed;
  }

  async function readInvoices() {
    const ws = env.workspaceId ?? ctx.workspaces[0]?.id ?? null;
    if (!ws) {
      step('No invoices yet');
      return;
    }
    const list = await attempt('invoices', () => r.invoices(ws));
    ctx.invoices = (list ?? []).map((i) => ({
      // What a payment needs: which invoice, and the state it was read in.
      ...(i.id && typeof i.revision === 'number' ? { id: i.id, revision: i.revision } : {}),
      number: i.number, customer: i.customer?.name ?? '', status: i.status, currency: i.currency, totalMinor: i.totalMinor,
      paidMinor: (i.payments ?? []).reduce((n, p) => n + (Number(p.amountMinor) || 0), 0), issueDate: i.issueDate, dueDate: i.dueDate,
    }));
    if (list !== null) step(count(ctx.invoices.length, 'invoice', 'invoices'));
  }

  /**
   * The agreements, for an invoice that must follow what was agreed. Read as
   * the person, so they are the ones the person's role lets them see. All are
   * listed; the text is read of a few only: the ones the message is about
   * (somebody of the agreement is named in it) first, then the newest.
   */
  async function readAgreements() {
    const list = r.agreements;
    const ws = env.workspaceId ?? ctx.workspaces[0]?.id ?? null;
    if (!list || !ws) return;
    const all = await attempt('agreements', () => list(ws));
    if (all === null) return;
    const live = all.filter((a) => a && a.id && !a.trashedAt).sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, AGREEMENTS_LISTED);
    const peopleOf = (a: RAgreement) => (a.participants ?? []).map((x) => (x?.name ?? '').trim()).filter(Boolean).slice(0, 4);
    const asked = ` ${(env.ask ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    const about = (a: RAgreement) =>
      peopleOf(a).some((name) => name.toLowerCase().split(/\s+/).some((word) => word.length >= 4 && asked.includes(` ${word} `)))
      || (a.title.trim().length >= 4 && asked.includes(` ${a.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `));
    const inFull = [...live.filter(about), ...live.filter((a) => !about(a))].slice(0, AGREEMENT_TEXTS);
    const terms = new Map<string, string[]>();
    const text = r.agreementText;
    if (text) {
      await Promise.all(inFull.map(async (a) => {
        try {
          terms.set(a.id, moneyTerms(await text(ws, a.id)));
        } catch {
          /* listed without its lines */
        }
      }));
    }
    ctx.agreements = live.map((a, i) => ({
      ref: `G${i + 1}`, id: a.id, title: a.title || 'Agreement', type: a.type || 'Agreement', status: a.status || '', people: peopleOf(a),
      created: String(a.created ?? '').slice(0, 10), terms: terms.get(a.id) ?? [],
    }));
    step(live.length === 0 ? 'No agreements yet' : count(live.length, 'agreement', 'agreements'));
  }

  /** The documents HR keeps, only for somebody who sees the people in HR. Read after the people, for their names. */
  async function readDocuments() {
    const read = r.documents;
    if (!env.rights.seesHrPeople || !read) return;
    const [list, here] = await Promise.all([attempt('documents', () => read(env.organizationId)), peopleHere()]);
    if (list === null) return;
    ctx.documents = list.filter((d) => here === null || here.has(d.userId) || d.userId === env.me.userId).map((d) => ({
      userId: d.userId, name: people.get(d.userId)?.name || 'Someone', category: DOCUMENT_KIND[d.category] ?? 'Other', title: d.title || d.fileName || '', expiresOn: d.expiresOn ?? null,
    }));
    step(count(ctx.documents.length, 'document', 'documents'));
  }

  /**
   * Social media of the workspace the person is in, and of no other: its
   * accounts, its posts, the numbers of its pages (as Social → Analytics
   * counts them, for the last 30 days), and the autopilot with its trends.
   * Only for somebody who may make posts there. Whatever a reader gives that
   * belongs to another workspace is left out here too.
   */
  async function readSocial() {
    const ws = env.workspaceId ?? ctx.workspaces[0]?.id ?? null;
    if (!env.rights.canPostSocial || !ws) {
      if (!ws) step('No workspace yet');
      return;
    }
    const [data, numbers, pilot] = await Promise.all([
      r.social ? attempt('social media', () => r.social!(ws)) : Promise.resolve(null),
      r.socialNumbers ? attempt('numbers of your posts', () => r.socialNumbers!(ws, new Date(env.now.getTime() - NUMBERS_DAYS * 86_400_000))) : Promise.resolve(null),
      r.autopilot ? attempt('autopilot', () => r.autopilot!(ws)) : Promise.resolve(null),
    ]);
    const accounts = (data?.accounts ?? []).filter((a) => a && a.workspaceId === ws);
    const ours = new Set(accounts.map((a) => a.id));
    const posts = (data?.posts ?? [])
      .filter((p) => p && p.workspaceId === ws)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, SOCIAL_POSTS_LISTED);
    const zone = env.timeZone;
    const social: CtxSocial = {
      workspaceId: ws,
      workspaceName: ctx.workspaces.find((w) => w.id === ws)?.name ?? '',
      accounts: accounts.map((a, i) => ({ ref: `SA${i + 1}`, id: a.id, provider: a.provider, name: a.displayName, connected: a.status === 'connected' })),
      posts: posts.map((p, i) => {
        const at = p.publishedAt ?? p.scheduledAt;
        return {
          ref: `SP${i + 1}`, id: p.id, title: p.title, text: p.body, status: p.status, when: at ? whenIn(at, zone) : null,
          accountId: p.accountId, media: p.media, draft: !p.accountId && (p.status === 'draft' || p.status === 'in_review' || p.status === 'approved'),
        };
      }),
      results: null,
      autopilot: null,
      trends: null,
    };
    if (numbers) {
      // Only the posts of this workspace's own accounts (when they are known).
      const mine = data ? numbers.posts.filter((p) => ours.has(p.accountId)) : numbers.posts;
      const kept = new Set(mine.map((p) => p.id));
      social.results = performance(mine, numbers.snapshots.filter((s) => kept.has(s.postId)), spanOf('', '', env.now), '', env.now);
    }
    if (pilot) {
      social.autopilot = {
        mode: pilot.saved ? pilot.mode : 'off', postsPerWeek: pilot.postsPerWeek, jobs: pilot.jobs,
        notes: pilot.notes.filter((n) => n.kind !== 'trends').slice(0, AUTOPILOT_NOTES_KEPT).map((n) => ({ kind: n.kind, title: n.title, body: n.body })),
      };
      const latest = pilot.notes.find((n) => n.kind === 'trends');
      social.trends = latest ? trendItemsOf(latest.data) : [];
    }
    ctx.social = social;
    if (data) step(count(social.posts.length, 'social post', 'social posts'));
    if (social.results) step(social.results.any ? count(social.results.totals.posts, 'post with numbers', 'posts with numbers') : 'No numbers of your posts yet');
    if (pilot) step('Read the autopilot');
  }

  switch (agent) {
    case 'projects':
      await readWorkspaces();
      await readProjects();
      // The team's other people too, so the AI can say plainly that one is not on a project.
      for (const p of env.people) addPerson(p);
      break;
    case 'sales':
      await readWorkspaces(true);
      for (const p of env.people) addPerson(p);
      await readCrm();
      break;
    case 'email':
      await readWorkspaces(true);
      await readEmail();
      break;
    case 'social':
      // The workspace's name, for the plan of a reel ("For the workspace …").
      await readWorkspaces(true);
      await readSocial();
      break;
    case 'hr':
      await readTime();
      await readDocuments();
      break;
    case 'money':
      await readWorkspaces(true);
      await readLeads(true);
      await readInvoices();
      await readAgreements();
      break;
    case 'reports': {
      const closed: NonNullable<AiCtx['closed']> = [];
      await readWorkspaces(true);
      if (env.open.projects) await readProjects();
      else closed.push('projects');
      if (env.open.crm) await readCrm();
      else closed.push('crm');
      if (env.open.email) await readEmail();
      else closed.push('email');
      await readTime();
      if (env.open.invoices) await readInvoices();
      else closed.push('invoices');
      ctx.closed = closed;
      break;
    }
  }
  ctx.people = [...people.values()];
  return ctx;
}

/** The app's own services, loaded when the AI page first reads. */
export async function realReaders(): Promise<Readers> {
  const [db, ws, plan, contacts, companies, stages, deals, tasks, audience, email, leave, time, signroom, hrDocuments, hrWorkspaces] = await Promise.all([
    import('@/services/supabase/database'),
    import('@/services/supabase/workspaces'),
    import('@/services/plan'),
    import('@/services/supabase/crmHub/contacts'),
    import('@/services/supabase/crmHub/companies'),
    import('@/services/supabase/crmHub/dealStages'),
    import('@/services/supabase/crmHub/deals'),
    import('@/services/supabase/crmHub/tasks'),
    import('@/services/supabase/emailAudience'),
    import('@/services/supabase/email'),
    import('@/services/supabase/leave'),
    import('@/services/supabase/timeEntries'),
    import('@/services/signroom/client'),
    import('@/services/supabase/hrDocuments'),
    import('@/services/supabase/hrWorkspaces'),
  ]);
  return {
    workspaces: (org) => ws.getOrganizationWorkspaces(org),
    projects: (userId, org) => db.getUserProjects(userId, org) as Promise<RProject[]>,
    tasks: (org) => db.getOrganizationTasks(org) as Promise<RTask[]>,
    plan: async () => {
      const p = await plan.fetchPlan();
      return p && !p.unlimited ? { used: p.projects.used, limit: p.projects.limit } : null;
    },
    leads: (org, w) => contacts.listContacts(org, { workspaceId: w }) as Promise<RLead[]>,
    companies: (org, w) => companies.listCompanies(org, { workspaceId: w }),
    stages: async (org, wsIds) => (await Promise.all(wsIds.map((w) => stages.listDealStages(org, w)))).flat() as RStage[],
    deals: (org, w) => deals.listDeals(org, { workspaceId: w }) as Promise<RDeal[]>,
    followUps: (org, w) => tasks.listTasks(org, { workspaceId: w }) as Promise<RFollowUp[]>,
    templates: (org, w) => audience.listTemplates(org, w),
    campaigns: (org, w) => email.listCampaigns(org, w),
    leave: (org) => leave.listLeaveRequests(org),
    hours: (org) => time.getOrganizationTimeEntries(org),
    invoices: (w) => signroom.signroomClient(w).call<RInvoice[]>('billing'),
    documents: (org) => hrDocuments.listEmployeeDocuments(org),
    agreements: (w) => signroom.signroomClient(w).call<RAgreement[]>('agreements'),
    agreementText: async (w, id) => (await signroom.signroomClient(w).call<{ content?: string }>(`agreements/${id}`)).content ?? '',
    placements: async (org) => {
      const placed = await hrWorkspaces.listPersonWorkspaces(org);
      return placed.available ? placed.assignments : null;
    },
    social: async (w) => {
      const social = await import('@/services/supabase/social');
      const data = await social.listSocialData(w);
      return { accounts: data.accounts, posts: data.content };
    },
    socialNumbers: async (w, since) => (await import('@/services/supabase/socialPerformance')).listSocialPerformance(w, since),
    autopilot: async (w) => {
      const pilot = await (await import('@/services/social/autopilot')).loadAutopilot(w);
      return {
        saved: pilot.saved, mode: pilot.settings.mode, postsPerWeek: pilot.settings.postsPerWeek, jobs: pilot.jobs,
        notes: pilot.notes.map((n) => ({ kind: n.kind, title: n.title, body: n.body, data: n.data, createdAt: n.createdAt })),
      };
    },
  };
}
