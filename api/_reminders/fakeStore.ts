import { randomUUID } from "node:crypto";
import type { NumberDue, SubscriptionInfo } from "./billing.js";
import type { NoticeRow } from "./core.js";
import type { LeadInfo } from "./crm.js";
import type { OpenDeal } from "./deals.js";
import type { FollowUp } from "./followUps.js";
import type { DraftPayRun, ExpiringDocument, OpenShift } from "./hr.js";
import type { LeadReply, LeadTouch } from "./leads.js";
import type { BillingPlan, ClientAccount } from "./money.js";
import type { CollectionPayment } from "./shared/collections.js";
import type { DayBooking, DayCrmMeeting, DayProject, DaySequenceTask, DayTask } from "./morning.js";
import { reachFrom } from "./reach.js";
import type { SocialAccount, SocialPost } from "./social.js";
import type { ReminderStore } from "./store.js";
import type { HrWaiting } from "./waiting.js";

/**
 * The reminder store in memory, for tests. It keeps the rules of the
 * database: one log row for a kind, a thing, a person and a slot; a person
 * opens the workspaces the real rule gives them (reach.ts); a read gives back
 * only what the real query would.
 */

type OrgRole = "owner" | "admin" | "member" | "viewer";
type LogRow = { kind: string; subjectId: string; userId: string; slot: string };
type SeededFollowUp = FollowUp & { open: boolean; projectId: string | null };
type SeededTask = DayTask & { assignees: string[]; createdBy: string | null; done: boolean };
type SeededProject = DayProject & { ownerId: string | null; members: string[] };
type SeededMeeting = DayCrmMeeting & { createdBy: string; cancelled: boolean; /** A video booking made it (crm_bookings.meeting_id). */ booked: boolean };
type SeededBooking = DayBooking & { userId: string; status: "booked" | "cancelled" };
type SeededSequenceTask = DaySequenceTask & { assignedTo: string; status: string };
type SeededReply = LeadReply & { recorded: string };
type SeededLead = LeadInfo & { leadStatus: string; lastContactedAt: string | null };
type SeededDeal = OpenDeal & { ownerId: string; status: string };
type SeededAccount = Omit<ClientAccount, "leadName" | "leadOwnerId">;
type SeededHrRequest = HrWaiting & { organizationId: string; createdAt: string; open: boolean };
export type SeededPost = SocialPost & { status: string };

export type FakeReminderStore = ReminderStore & {
  /** False: as a database where migration 285 has not been run. */
  setReady(value: boolean): void;
  /** Makes the named read or write throw. */
  fail(method: string, on?: boolean): void;
  seedOrg(o: { id: string; ownerId: string; members?: Array<{ userId: string; role: OrgRole; status?: string }> }): void;
  seedWorkspace(w: { id: string; organizationId: string; name: string }): void;
  /** The workspaces an Org admin opens in an organisation (their fence). */
  setFence(organizationId: string, userId: string, workspaceIds: string[]): void;
  /** A row of the Team page's "Pages" for one person: a page (or part) 'off', 'use' or 'manage'. */
  setAccess(organizationId: string, userId: string, area: string, level: "off" | "use" | "manage"): void;
  seedPerson(p: { userId: string; timeZone?: string | null; prefs?: Record<string, unknown> }): void;
  seedProject(p: Partial<SeededProject> & { id: string; organizationId: string; workspaceId: string | null }): SeededProject;
  seedFollowUp(f: Partial<SeededFollowUp> & { title: string; dueDate: string; assignedTo: string; organizationId: string }): SeededFollowUp;
  seedLead(l: Partial<SeededLead> & { organizationId: string }): SeededLead;
  seedTask(t: Partial<SeededTask> & { title: string; projectId: string }): SeededTask;
  seedCrmMeeting(m: Partial<SeededMeeting> & { title: string; startsAt: string; createdBy: string; organizationId: string }): SeededMeeting;
  seedBooking(b: Partial<SeededBooking> & { title: string; startsAt: string; userId: string; organizationId: string }): SeededBooking;
  seedSequenceTask(t: Partial<SeededSequenceTask> & { assignedTo: string; dueAt: string; organizationId: string }): SeededSequenceTask;
  /** Approvals that wait in a workspace, and since when (long ago when left out). */
  setApprovals(workspaceId: string, count: number, since?: string): void;
  /** An HR request: leave, a clock-out, a time to fix or an expense. `open: false` once it is decided. */
  seedHrRequest(r: { kind: HrWaiting["kind"]; userId: string; organizationId: string; createdAt: string; open?: boolean }): { open: boolean };
  /** A service of a client on the Accounts page. Its lead (name and owner) is read from the seeded lead `contactId`. */
  seedAccount(a: Partial<SeededAccount> & { serviceName: string; organizationId: string; workspaceId: string; contactId: string; agreedAmount: number }): SeededAccount;
  seedPayment(p: CollectionPayment): void;
  /** A billing plan as it stands for the month the test asks about. */
  seedPlan(p: Partial<BillingPlan> & { name: string; workspaceId: string; expectedMinor: number }): BillingPlan;
  /** An account posts go out through. status "error": it needs connecting again. */
  seedSocialAccount(a: Partial<SocialAccount> & { name: string }): SocialAccount;
  /** The autopilot of a workspace wrote down that it stopped for a problem. */
  seedAutopilotProblem(p: { organizationId: string; workspaceId: string; title: string; at: string }): void;
  /** A shift on the clock. `clockedOutAt` null: still open. */
  seedShift(s: { id?: string; userId: string; organizationId: string; clockedInAt: string; clockedOutAt?: string | null }): { id: string; clockedOutAt: string | null };
  /** An HR document with an expiry date. */
  seedDocument(d: Partial<ExpiringDocument> & { title: string; userId: string; organizationId: string; expiresOn: string }): ExpiringDocument;
  /** A pay run. Only a draft is ever mentioned. */
  seedPayRun(r: Partial<DraftPayRun> & { organizationId: string; payDate: string; status?: string }): DraftPayRun & { status: string };
  /** One of a team's own phone numbers, with the wallet it is paid from. */
  seedNumber(n: Partial<NumberDue> & { number: string; organizationId: string; paidUntil: string }): NumberDue;
  /** The plan an organisation's owner holds, as the app stores it. */
  seedSubscription(s: Partial<SubscriptionInfo> & { userId: string; status: string }): SubscriptionInfo;
  /** A social post. `updatedAt` is when its status last changed. */
  seedPost(p: Partial<SeededPost> & { organizationId: string; workspaceId: string; status: string }): SeededPost;
  seedReply(r: Partial<SeededReply> & { organizationId: string; at: string }): SeededReply;
  seedTouch(t: LeadTouch): void;
  seedDeal(d: Partial<SeededDeal> & { name: string; ownerId: string; organizationId: string; updatedAt: string }): SeededDeal;
  setDealActivity(dealId: string, at: string): void;
  /** Every bell row written, oldest first. */
  notices(): NoticeRow[];
  /** As a person deleting a notice in the app does. */
  deleteNotices(match?: (n: NoticeRow) => boolean): void;
  log(): LogRow[];
};

const clone = <T>(v: T): T => structuredClone(v);

export function fakeReminderStore(): FakeReminderStore {
  let ready = true;
  const failing = new Set<string>();
  const log: LogRow[] = [];
  const notices: NoticeRow[] = [];
  const people = new Map<string, { timeZone: string | null; prefs: Record<string, unknown> }>();
  const orgs: Array<{ organization_id: string; owner_id: string; members: Array<{ userId: string; role: OrgRole; status?: string }> }> = [];
  const workspaces: Array<{ workspace_id: string; organization_id: string; name: string }> = [];
  const fences = new Map<string, string[]>();
  const access = new Map<string, Record<string, string>>();
  const projects: SeededProject[] = [];
  const followUps: SeededFollowUp[] = [];
  const leads: SeededLead[] = [];
  const tasks: SeededTask[] = [];
  const meetings: SeededMeeting[] = [];
  const bookings: SeededBooking[] = [];
  const sequenceTasks: SeededSequenceTask[] = [];
  const approvals = new Map<string, { count: number; since: string }>();
  const accounts: SeededAccount[] = [];
  const payments: CollectionPayment[] = [];
  const plans: BillingPlan[] = [];
  const socialAccounts: SocialAccount[] = [];
  const autopilotProblems: Array<{ organizationId: string; workspaceId: string; title: string; at: string }> = [];
  const shifts: Array<OpenShift & { clockedOutAt: string | null }> = [];
  const documents: ExpiringDocument[] = [];
  const payRuns: Array<DraftPayRun & { status: string }> = [];
  const numbers: NumberDue[] = [];
  const subscriptions: SubscriptionInfo[] = [];
  const hrRequests: SeededHrRequest[] = [];
  const posts: SeededPost[] = [];
  const replies: SeededReply[] = [];
  const touches: LeadTouch[] = [];
  const deals: SeededDeal[] = [];
  const dealActivity = new Map<string, string>();

  const check = (method: string): void => {
    if (failing.has(method)) throw new Error(`${method} failed`);
  };
  const between = (at: string, from: string, until: string): boolean => Date.parse(at) >= Date.parse(from) && Date.parse(at) <= Date.parse(until);
  const byTime = <T>(pick: (row: T) => string) => (a: T, b: T): number => Date.parse(pick(a)) - Date.parse(pick(b));
  const openFollowUp = (f: SeededFollowUp): boolean => f.open && f.projectId === null && !!f.assignedTo && !!f.dueDate;
  const followUpOut = ({ open: _open, projectId: _projectId, ...f }: SeededFollowUp): FollowUp => clone(f);
  const leadOut = ({ leadStatus: _leadStatus, lastContactedAt: _lastContactedAt, ...l }: SeededLead): LeadInfo => clone(l);

  return {
    setReady(value) { ready = value; },
    fail(method, on = true) { if (on) failing.add(method); else failing.delete(method); },
    seedOrg(o) { orgs.push({ organization_id: o.id, owner_id: o.ownerId, members: o.members ?? [] }); },
    seedWorkspace(w) { workspaces.push({ workspace_id: w.id, organization_id: w.organizationId, name: w.name }); },
    setFence(organizationId, userId, workspaceIds) { fences.set(`${organizationId}:${userId}`, workspaceIds); },
    setAccess(organizationId, userId, area, level) { access.set(`${organizationId}:${userId}`, { ...(access.get(`${organizationId}:${userId}`) ?? {}), [area]: level }); },
    seedPerson(p) { people.set(p.userId, { timeZone: p.timeZone ?? null, prefs: p.prefs ?? {} }); },
    seedProject(p) {
      const row: SeededProject = { name: "Project", ownerId: null, members: [], ...p };
      projects.push(row);
      return row;
    },
    seedFollowUp(f) {
      const row: SeededFollowUp = { id: randomUUID(), workspaceId: null, contactId: null, open: true, projectId: null, ...f };
      followUps.push(row);
      return row;
    },
    seedLead(l) {
      const row: SeededLead = { id: randomUUID(), name: "Elena Rossi", email: "elena@harbour.example", ownerId: null, workspaceId: null, isProspect: false, created: "2026-12-01T09:00:00.000Z", leadStatus: "new", lastContactedAt: null, ...l };
      leads.push(row);
      return row;
    },
    seedTask(t) {
      const row: SeededTask = { id: randomUUID(), dueDate: null, meetingAt: null, assignees: [], createdBy: null, done: false, ...t };
      tasks.push(row);
      return row;
    },
    seedCrmMeeting(m) {
      const row: SeededMeeting = { id: randomUUID(), workspaceId: null, contactId: null, cancelled: false, booked: false, ...m };
      meetings.push(row);
      return row;
    },
    seedBooking(b) {
      const row: SeededBooking = { id: randomUUID(), name: "Tom Okafor", workspaceId: null, contactId: null, taskId: null, status: "booked", ...b };
      bookings.push(row);
      return row;
    },
    seedSequenceTask(t) {
      const row: SeededSequenceTask = { id: randomUUID(), kind: "call", sequenceName: "Dentists", workspaceId: null, status: "open", ...t };
      sequenceTasks.push(row);
      return row;
    },
    setApprovals(workspaceId, count, since = "2000-01-01T00:00:00.000Z") { approvals.set(workspaceId, { count, since }); },
    seedAccount(a) {
      const row: SeededAccount = { id: randomUUID(), billingType: "monthly", openingPaid: 0, serviceStart: null, serviceEnd: null, dueDay: null, dueDate: null, currency: "", ...a };
      accounts.push(row);
      return row;
    },
    seedPayment(p) { payments.push(clone(p)); },
    seedPlan(p) {
      const row: BillingPlan = { id: randomUUID(), clientName: "", currency: "GBP", receivedMinor: 0, invoiced: false, ...p };
      plans.push(row);
      return row;
    },
    seedSocialAccount(a) {
      const row: SocialAccount = { id: randomUUID(), status: "connected", lastError: "", ...a };
      socialAccounts.push(row);
      return row;
    },
    seedAutopilotProblem(p) { autopilotProblems.push(clone(p)); },
    seedShift(s) {
      const row = { id: randomUUID(), clockedOutAt: null, ...s };
      shifts.push(row);
      return row;
    },
    seedDocument(d) {
      const row: ExpiringDocument = { id: randomUUID(), personName: "", ...d };
      documents.push(row);
      return row;
    },
    seedPayRun(r) {
      const row = { id: randomUUID(), periodStart: "2026-12-01", periodEnd: "2026-12-31", status: "draft", ...r };
      payRuns.push(row);
      return row;
    },
    seedNumber(n) {
      const row: NumberDue = { id: randomUUID(), status: "active", unpaidSince: null, included: false, cost: 500, wallet: null, ...n };
      numbers.push(row);
      return row;
    },
    seedSubscription(s) {
      const row: SubscriptionInfo = { plan: "advanced", cancelAtPeriodEnd: false, periodEnd: null, updatedAt: null, ...s };
      subscriptions.push(row);
      return row;
    },
    seedHrRequest(r) {
      const row: SeededHrRequest = { open: true, ...r };
      hrRequests.push(row);
      return row;
    },
    seedPost(p) {
      const row: SeededPost = { id: randomUUID(), title: "Post", createdBy: null, accountId: null, scheduledAt: null, updatedAt: "2000-01-01T00:00:00.000Z", lastError: "", fromAutopilot: false, ...p };
      posts.push(row);
      return row;
    },
    seedReply(r) {
      const row: SeededReply = { source: "crm", id: randomUUID(), workspaceId: null, contactId: null, address: "elena@harbour.example", body: "Thanks.", recorded: r.at, ...r };
      replies.push(row);
      return row;
    },
    seedTouch(t) { touches.push(clone(t)); },
    seedDeal(d) {
      const row: SeededDeal = { id: randomUUID(), workspaceId: null, expectedCloseDate: null, status: "open", ...d };
      deals.push(row);
      return row;
    },
    setDealActivity(dealId, at) { dealActivity.set(dealId, at); },
    notices: () => notices.map(clone),
    deleteNotices(match = () => true) {
      for (let i = notices.length - 1; i >= 0; i--) if (match(notices[i])) notices.splice(i, 1);
    },
    log: () => log.map(clone),

    // ── the groundwork ──
    async ready() {
      check("ready");
      return ready;
    },
    async claim(kind, subjectId, userId, slot) {
      check("claim");
      if (log.some((l) => l.kind === kind && l.subjectId === subjectId && l.userId === userId && l.slot === slot)) return false;
      log.push({ kind, subjectId, userId, slot });
      return true;
    },
    async claimed(kind, subjectIds, slot, userId) {
      check("claimed");
      return [...new Set(log.filter((l) => l.kind === kind && subjectIds.includes(l.subjectId) && (!slot || l.slot === slot) && (!userId || l.userId === userId)).map((l) => l.subjectId))];
    },
    async people(userIds) {
      check("people");
      return userIds.filter((id) => people.has(id)).map((userId) => ({ userId, ...clone(people.get(userId) as { timeZone: string | null; prefs: Record<string, unknown> }) }));
    },
    async reach(userId) {
      check("reach");
      const mine = orgs.filter((o) => o.owner_id === userId || o.members.some((m) => m.userId === userId));
      const fence: Record<string, string[] | null> = {};
      for (const o of mine) fence[o.organization_id] = fences.get(`${o.organization_id}:${userId}`) ?? null;
      return reachFrom(userId, {
        access: Object.fromEntries(mine.map((o) => [o.organization_id, access.get(`${o.organization_id}:${userId}`)])),
        orgs: mine,
        workspaces: workspaces.filter((w) => mine.some((o) => o.organization_id === w.organization_id)),
        fences: fence,
        projectWorkspaces: projects.filter((p) => p.workspaceId && (p.ownerId === userId || p.members.includes(userId))).map((p) => p.workspaceId as string),
      });
    },
    async timeZones() {
      check("timeZones");
      return [...new Set([...people.values()].map((p) => (p.timeZone ?? "").trim()))];
    },
    async peopleToServe(kind, zones, limit) {
      check("peopleToServe");
      const out: Array<{ userId: string; timeZone: string }> = [];
      for (const [userId, p] of [...people.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        const stored = (p.timeZone ?? "").trim();
        const zone = zones.find((z) => z.zone === stored);
        if (!zone) continue;
        if (log.some((l) => l.kind === kind && l.subjectId === userId && l.userId === userId && l.slot === zone.slot)) continue;
        out.push({ userId, timeZone: stored });
        if (out.length >= limit) break;
      }
      return out;
    },
    async insertNotice(row) {
      check("insertNotice");
      notices.push(clone(row));
    },

    // ── the CRM ──
    async leads(ids) {
      check("leads");
      return leads.filter((l) => ids.includes(l.id)).map(leadOut);
    },
    async orgOwner(organizationId) {
      return orgs.find((o) => o.organization_id === organizationId)?.owner_id ?? null;
    },

    // ── follow-ups ──
    async followUpsDue(from, until, limit) {
      check("followUpsDue");
      return followUps.filter((f) => openFollowUp(f) && between(f.dueDate, from, until)).sort(byTime((f) => f.dueDate)).slice(0, limit).map(followUpOut);
    },
    async followUpsOf(userId, before, limit) {
      check("followUpsOf");
      return followUps.filter((f) => openFollowUp(f) && f.assignedTo === userId && Date.parse(f.dueDate) <= Date.parse(before)).sort(byTime((f) => f.dueDate)).slice(0, limit).map(followUpOut);
    },

    // ── the day ──
    async tasksDue(userId, until, limit) {
      check("tasksDue");
      return tasks
        .filter((t) => !t.done && t.assignees.includes(userId) && t.dueDate && Date.parse(t.dueDate) <= Date.parse(until))
        .sort(byTime((t) => t.dueDate as string)).reverse().slice(0, limit)
        .map(({ assignees: _a, createdBy: _c, done: _d, ...t }) => clone(t));
    },
    async taskMeetings(userId, from, until) {
      check("taskMeetings");
      return tasks
        .filter((t) => t.meetingAt && between(t.meetingAt, from, until) && (t.assignees.includes(userId) || t.createdBy === userId))
        .map(({ assignees: _a, createdBy: _c, done: _d, ...t }) => clone(t));
    },
    async projects(ids) {
      check("projects");
      return projects.filter((p) => ids.includes(p.id)).map(({ ownerId: _o, members: _m, ...p }) => clone(p));
    },
    async crmMeetings(userId, from, until) {
      check("crmMeetings");
      return meetings.filter((m) => m.createdBy === userId && !m.cancelled && !m.booked && between(m.startsAt, from, until)).map(({ createdBy: _c, cancelled: _x, booked: _b, ...m }) => clone(m));
    },

    // ── money not received ──
    async clientAccounts(workspaceIds, leadOwnerId) {
      check("clientAccounts");
      return accounts
        .filter((a) => workspaceIds.includes(a.workspaceId))
        .map((a) => {
          const lead = leads.find((l) => l.id === a.contactId);
          return { ...clone(a), leadName: lead?.name ?? "", leadOwnerId: lead?.ownerId ?? null };
        })
        .filter((a) => !leadOwnerId || a.leadOwnerId === leadOwnerId);
    },
    async accountPayments(accountIds) {
      check("accountPayments");
      return payments.filter((p) => accountIds.includes(p.accountId)).map(clone);
    },
    async billingPlans(workspaceIds) {
      check("billingPlans");
      return plans.filter((p) => workspaceIds.includes(p.workspaceId)).map(clone);
    },

    // ── social media ──
    async failedPosts(since, limit) {
      check("failedPosts");
      return posts.filter((p) => p.status === "failed" && Date.parse(p.updatedAt) >= Date.parse(since)).sort(byTime((p) => p.updatedAt)).slice(0, limit).map(({ status: _s, ...p }) => clone(p));
    },
    async postsToApproveSoon(from, until, limit) {
      check("postsToApproveSoon");
      return posts
        .filter((p) => p.status === "in_review" && !!p.scheduledAt && between(p.scheduledAt, from, until))
        .sort(byTime((p) => p.scheduledAt as string)).slice(0, limit).map(({ status: _s, ...p }) => clone(p));
    },
    async socialAccounts(ids) {
      check("socialAccounts");
      return socialAccounts.filter((a) => ids.includes(a.id)).map(clone);
    },
    async socialGiven(organizationId) {
      check("socialGiven");
      return [...access.entries()].filter(([key, rows]) => key.startsWith(`${organizationId}:`) && rows.social === "manage").map(([key]) => key.slice(organizationId.length + 1));
    },
    async autopilotProblems(title, since, limit) {
      check("autopilotProblems");
      const seen = new Map<string, { organizationId: string; workspaceId: string }>();
      for (const p of autopilotProblems) if (p.title === title && Date.parse(p.at) >= Date.parse(since)) seen.set(p.workspaceId, { organizationId: p.organizationId, workspaceId: p.workspaceId });
      return [...seen.values()].slice(0, limit);
    },

    // ── HR: the clock, documents, pay day ──
    async openShifts(before, limit) {
      check("openShifts");
      return shifts
        .filter((s) => s.clockedOutAt === null && Date.parse(s.clockedInAt) <= Date.parse(before))
        .sort(byTime((s) => s.clockedInAt)).reverse().slice(0, limit)
        .map(({ clockedOutAt: _c, ...s }) => clone(s));
    },
    async documentsExpiring(organizationId, from, until, userId) {
      check("documentsExpiring");
      return documents.filter((d) => d.organizationId === organizationId && d.expiresOn >= from && d.expiresOn <= until && (!userId || d.userId === userId)).map(clone);
    },
    async draftPayRuns(organizationId, from, until) {
      check("draftPayRuns");
      return payRuns.filter((r) => r.organizationId === organizationId && r.status === "draft" && r.payDate >= from && r.payDate <= until).map(({ status: _s, ...r }) => clone(r));
    },

    // ── phone numbers and the plan ──
    async numbersToWatch(until, limit) {
      check("numbersToWatch");
      return numbers.filter((n) => Date.parse(n.paidUntil) <= Date.parse(until)).sort(byTime((n) => n.paidUntil)).slice(0, limit).map(clone);
    },
    async orgAdmins(organizationId) {
      check("orgAdmins");
      const org = orgs.find((o) => o.organization_id === organizationId);
      if (!org) return [];
      return [...new Set([org.owner_id, ...org.members.filter((m) => (m.role === "owner" || m.role === "admin") && (m.status ?? "active") === "active").map((m) => m.userId)])];
    },
    async subscriptionsToWatch(since, until, limit) {
      check("subscriptionsToWatch");
      return subscriptions
        .filter((s) =>
          (s.status === "active" && s.cancelAtPeriodEnd && !!s.periodEnd && Date.parse(s.periodEnd) > Date.parse(since) && Date.parse(s.periodEnd) <= Date.parse(until))
          || ((s.status === "expired" || s.status === "cancelled") && !!s.updatedAt && Date.parse(s.updatedAt) >= Date.parse(since)))
        .slice(0, limit).map(clone);
    },

    // ── meetings planned by hand ──
    async plannedMeetings(from, until, limit) {
      check("plannedMeetings");
      return meetings
        .filter((m) => !m.cancelled && !m.booked && m.createdBy && between(m.startsAt, from, until))
        .sort(byTime((m) => m.startsAt)).slice(0, limit)
        .map((m) => ({ id: m.id, title: m.title, startsAt: m.startsAt, hostId: m.createdBy, organizationId: m.organizationId, workspaceId: m.workspaceId, contactId: m.contactId }));
    },
    async bookings(userId, from, until) {
      check("bookings");
      return bookings.filter((b) => b.userId === userId && b.status === "booked" && between(b.startsAt, from, until)).map(({ userId: _u, status: _s, ...b }) => clone(b));
    },
    async sequenceTasks(userId, until, limit) {
      check("sequenceTasks");
      return sequenceTasks
        .filter((t) => t.assignedTo === userId && t.status === "open" && Date.parse(t.dueAt) <= Date.parse(until))
        .sort(byTime((t) => t.dueAt)).slice(0, limit)
        .map(({ assignedTo: _a, status: _s, ...t }) => clone(t));
    },
    // ── waiting for a yes ──
    async approvalsWaiting(workspaceIds, before) {
      check("approvalsWaiting");
      const out: Record<string, number> = {};
      for (const id of workspaceIds) {
        const a = approvals.get(id);
        if (a && a.count > 0 && (!before || Date.parse(a.since) <= Date.parse(before))) out[id] = a.count;
      }
      return out;
    },
    async hrWaiting(organizationId, before) {
      check("hrWaiting");
      return hrRequests.filter((r) => r.open && r.organizationId === organizationId && Date.parse(r.createdAt) <= Date.parse(before)).map((r) => ({ kind: r.kind, userId: r.userId }));
    },
    async postsInReview(workspaceIds, before) {
      check("postsInReview");
      const out: Record<string, number> = {};
      for (const p of posts) {
        if (p.status === "in_review" && workspaceIds.includes(p.workspaceId) && Date.parse(p.updatedAt) <= Date.parse(before)) out[p.workspaceId] = (out[p.workspaceId] ?? 0) + 1;
      }
      return out;
    },

    // ── leads ──
    async repliesBetween(from, until, limit) {
      check("repliesBetween");
      return replies.filter((r) => between(r.recorded, from, until)).sort(byTime((r) => r.recorded)).slice(0, limit).map(({ recorded: _r, ...r }) => clone(r));
    },
    async touchesSince(contactIds, since) {
      check("touchesSince");
      return touches.filter((t) => contactIds.includes(t.contactId) && Date.parse(t.at) >= Date.parse(since)).map(clone);
    },
    async newLeads(from, until, limit) {
      check("newLeads");
      return leads
        .filter((l) => !l.isProspect && l.leadStatus === "new" && !l.lastContactedAt && between(l.created, from, until))
        .sort(byTime((l) => l.created)).slice(0, limit).map(leadOut);
    },

    // ── deals ──
    async openDealsOf(userId, limit) {
      check("openDealsOf");
      return deals.filter((d) => d.ownerId === userId && d.status === "open").slice(0, limit).map(({ ownerId: _o, status: _s, ...d }) => clone(d));
    },
    async lastDealActivity(dealIds) {
      check("lastDealActivity");
      const out: Record<string, string> = {};
      for (const id of dealIds) if (dealActivity.has(id)) out[id] = dealActivity.get(id) as string;
      return out;
    },
  };
}
