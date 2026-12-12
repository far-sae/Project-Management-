import type { SupabaseClient } from "@supabase/supabase-js";
import { withProspectColumn } from "../_lib/prospectColumn.js";
import { adminReach } from "../_signroom/adminFence.js";
import { orgRoleOf } from "../_signroom/context.js";
import type { NumberDue } from "./billing.js";
import type { LeadInfo } from "./crm.js";
import type { FollowUp } from "./followUps.js";
import type { LeadReply, LeadTouch } from "./leads.js";
import type { ClientAccount } from "./money.js";
import type { CollectionPayment } from "./shared/collections.js";
import { projectYear } from "../_signroom/shared/accounts.js";
import type { ClientProject } from "../_signroom/shared/types.js";
import type { DayTask } from "./morning.js";
import { reachFrom } from "./reach.js";
import type { SocialPost } from "./social.js";
import type { ReminderStore } from "./store.js";
import type { HrWaiting } from "./waiting.js";

/**
 * The reminder store on Supabase, with the service role (reminder_log and
 * notification_email_types let nobody else in). Reads only, except the log
 * row of a claim and the bell row of a notice.
 *
 * The service role is held by no row rule, so who may be told about what is
 * decided in the rules themselves (reach.ts, core.ts), never here.
 *
 * A part of the product that is not set up yet (no bookings, no sequences,
 * no CRM mailboxes) simply has nothing to remind about: a read of a table
 * that is not there gives back nothing.
 */

type Row = Record<string, unknown>;
type Failure = { code?: string; message?: string } | null;
type Answer = { data: unknown; error: Failure };

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const orNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** True when the database says a table, a column or a function is not there. */
export function notThere(error: Failure): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "42703" || error.code === "42883" || error.code === "PGRST202" || error.code === "PGRST204" || error.code === "PGRST205") return true;
  return /does not exist|could not find|schema cache/i.test(error.message ?? "");
}

/** The rows, or an error that names the read and the database's code only (never its text, which can carry what somebody wrote). */
function rows(what: string, answer: Answer): Row[] {
  if (answer.error) throw new Error(`reminders: ${what}: ${answer.error.code ?? "database error"}`);
  return Array.isArray(answer.data) ? (answer.data as Row[]) : [];
}

/** The same, for something that may not be set up: nothing when its table is not there. */
function rowsIfThere(what: string, answer: Answer): Row[] {
  if (answer.error && notThere(answer.error)) return [];
  return rows(what, answer);
}

/** A list in pieces small enough for one "in (…)" of a query. */
function chunks<T>(list: T[], size = 150): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** How many rows there are for each value of a column. */
function countBy(found: Row[], column: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of found) out[text(r[column])] = (out[text(r[column])] ?? 0) + 1;
  return out;
}

const leadName = (r: Row): string => `${text(r.first_name)} ${text(r.last_name)}`.trim();

const followUpOf = (r: Row): FollowUp => ({
  id: text(r.id), title: text(r.title), dueDate: text(r.due_date), assignedTo: text(r.assigned_to),
  organizationId: text(r.organization_id), workspaceId: orNull(r.workspace_id), contactId: orNull(r.contact_id),
});
const FOLLOW_UP_COLUMNS = "id, title, due_date, assigned_to, organization_id, workspace_id, contact_id";

const taskOf = (r: Row): DayTask => ({ id: text(r.task_id), title: text(r.title), dueDate: orNull(r.due_date), meetingAt: orNull(r.meeting_starts_at), projectId: text(r.project_id) });
const TASK_COLUMNS = "task_id, title, due_date, meeting_starts_at, project_id";

const LEAD_COLUMNS = "id, first_name, last_name, email, owner_id, organization_id, workspace_id, created_at";
const leadOf = (r: Row): LeadInfo => ({
  id: text(r.id), name: leadName(r), email: text(r.email), ownerId: orNull(r.owner_id), organizationId: text(r.organization_id),
  workspaceId: orNull(r.workspace_id), isProspect: r.is_prospect === true, created: text(r.created_at),
});

/** A row of social_content as the reminders use it. `origin` is there since the autopilot (207). */
const postOf = (r: Row): SocialPost => ({
  id: text(r.id), title: text(r.title), organizationId: text(r.organization_id), workspaceId: text(r.workspace_id), createdBy: orNull(r.created_by), accountId: orNull(r.account_id),
  scheduledAt: orNull(r.scheduled_at), updatedAt: text(r.updated_at), lastError: text(r.last_error), fromAutopilot: r.origin === "autopilot",
});

/** The key a person has in a jsonb list of people, as the app writes it. */
const asMember = (userId: string): Array<{ userId: string }> => [{ userId }];

export function reminderStore(sb: SupabaseClient): ReminderStore {
  let known = false;

  /** Of these meetings, the ones a booking made (crm_bookings.meeting_id, migration 281). None before that migration. */
  const bookedMeetings = async (ids: string[]): Promise<Set<string>> => {
    if (ids.length === 0) return new Set();
    return new Set(rowsIfThere("booked meetings", await sb.from("crm_bookings").select("meeting_id").in("meeting_id", ids)).map((b) => text(b.meeting_id)));
  };

  return {
    // ── the groundwork ──
    async ready() {
      if (known) return true;
      const probe = await sb.from("reminder_log").select("kind").limit(1);
      if (probe.error) {
        if (notThere(probe.error)) return false;
        throw new Error(`reminders: the log could not be read: ${probe.error.code ?? "database error"}`);
      }
      known = true;
      return true;
    },

    async claim(kind, subjectId, userId, slot) {
      const r = await sb.rpc("claim_reminder", { p_kind: kind, p_subject: subjectId, p_user: userId, p_slot: slot });
      if (r.error) throw new Error(`reminders: claim: ${r.error.code ?? "database error"}`);
      return r.data === true;
    },

    async claimed(kind, subjectIds, slot, userId) {
      if (subjectIds.length === 0) return [];
      let q = sb.from("reminder_log").select("subject_id").eq("kind", kind).in("subject_id", subjectIds);
      if (slot) q = q.eq("slot", slot);
      if (userId) q = q.eq("user_id", userId);
      const found = rows("claimed", await q);
      return [...new Set(found.map((r) => text(r.subject_id)))];
    },

    async people(userIds) {
      if (userIds.length === 0) return [];
      const found = rows("people", await sb.from("user_profiles").select("id, timezone, notification_preferences").in("id", userIds));
      return found.map((r) => ({
        userId: text(r.id),
        timeZone: orNull(r.timezone),
        prefs: r.notification_preferences && typeof r.notification_preferences === "object" ? (r.notification_preferences as Record<string, unknown>) : {},
      }));
    },

    async reach(userId) {
      // The organisations that name the person: as owner, or in the members list.
      const [owned, listed] = await Promise.all([
        sb.from("organizations").select("organization_id, owner_id, members").eq("owner_id", userId),
        sb.from("organizations").select("organization_id, owner_id, members").contains("members", asMember(userId)),
      ]);
      const orgs = new Map<string, Row>();
      for (const o of [...rows("organisations", owned), ...rows("organisations", listed)]) orgs.set(text(o.organization_id), o);
      const mine = [...orgs.values()].filter((o) => orgRoleOf(o, userId));
      if (mine.length === 0) return { workspaces: [], orgs: [] };
      const orgIds = mine.map((o) => text(o.organization_id));

      const workspaces = rows("workspaces", await sb.from("workspaces").select("workspace_id, organization_id, name").in("organization_id", orgIds));
      const fences: Record<string, string[] | null> = {};
      let onProjects = false;
      for (const o of mine) {
        const role = orgRoleOf(o, userId);
        // It throws when the fence cannot be read, so a failure never opens one.
        if (role === "admin") fences[text(o.organization_id)] = await adminReach(sb, text(o.organization_id), userId, role);
        if (role === "member" || role === "viewer") onProjects = true;
      }
      let projectWorkspaces: string[] = [];
      if (onProjects) {
        const [own, on] = await Promise.all([
          sb.from("projects").select("workspace_id").in("organization_id", orgIds).eq("owner_id", userId),
          sb.from("projects").select("workspace_id").in("organization_id", orgIds).contains("members", asMember(userId)),
        ]);
        projectWorkspaces = [...rows("projects", own), ...rows("projects", on)].map((p) => text(p.workspace_id)).filter(Boolean);
      }
      // The pages the owner opened or closed for the person (Team page). Before migration 213 there are none.
      const access: Record<string, Record<string, string>> = {};
      for (const a of rowsIfThere("page access", await sb.from("org_member_access").select("organization_id, area, level").eq("user_id", userId).in("organization_id", orgIds))) {
        (access[text(a.organization_id)] ??= {})[text(a.area)] = text(a.level);
      }
      return reachFrom(userId, {
        access,
        orgs: mine.map((o) => ({ organization_id: text(o.organization_id), owner_id: o.owner_id, members: o.members })),
        workspaces: workspaces.map((w) => ({ workspace_id: text(w.workspace_id), organization_id: text(w.organization_id), name: text(w.name) })),
        fences,
        projectWorkspaces,
      });
    },

    async timeZones() {
      const r = await sb.rpc("reminder_time_zones");
      if (r.error) throw new Error(`reminders: time zones: ${r.error.code ?? "database error"}`);
      return (Array.isArray(r.data) ? (r.data as unknown[]) : []).map((z) => (typeof z === "string" ? z : text((z as Row | null)?.reminder_time_zones)));
    },

    async peopleToServe(kind, zones, limit) {
      if (zones.length === 0) return [];
      const r = await sb.rpc("reminder_people_to_serve", { p_kind: kind, p_zones: zones, p_limit: limit });
      if (r.error) throw new Error(`reminders: people to serve: ${r.error.code ?? "database error"}`);
      return (Array.isArray(r.data) ? (r.data as Row[]) : []).map((p) => ({ userId: text(p.user_id), timeZone: text(p.time_zone) })).filter((p) => p.userId);
    },

    async insertNotice(n) {
      const r = await sb.from("notifications").insert({
        user_id: n.userId,
        type: n.type,
        title: n.title,
        message: n.message,
        task_id: null,
        project_id: null,
        actor_user_id: null,
        actor_display_name: null,
        read: false,
        link: n.link,
        workspace_id: n.workspaceId,
        details: n.details,
        created_at: new Date().toISOString(),
      });
      if (r.error) throw new Error(`reminders: notice: ${r.error.code ?? "database error"}`);
    },

    // ── the CRM ──
    async leads(ids) {
      if (ids.length === 0) return [];
      const answer = await withProspectColumn((useColumn) => sb.from("crm_contacts").select(useColumn ? `${LEAD_COLUMNS}, is_prospect` : LEAD_COLUMNS).in("id", ids));
      return rows("leads", answer as Answer).map(leadOf);
    },

    async orgOwner(organizationId) {
      const found = rows("organisation", await sb.from("organizations").select("owner_id").eq("organization_id", organizationId).limit(1));
      return orNull(found[0]?.owner_id);
    },

    // ── follow-ups ──
    async followUpsDue(from, until, limit) {
      const q = sb.from("crm_tasks").select(FOLLOW_UP_COLUMNS).in("status", ["pending", "in_progress"]).is("project_id", null).not("assigned_to", "is", null).gte("due_date", from).lte("due_date", until);
      return rows("follow-ups", await q.order("due_date", { ascending: true }).limit(limit)).map(followUpOf);
    },

    async followUpsOf(userId, before, limit) {
      const q = sb.from("crm_tasks").select(FOLLOW_UP_COLUMNS).in("status", ["pending", "in_progress"]).is("project_id", null).eq("assigned_to", userId).lte("due_date", before);
      return rows("follow-ups", await q.order("due_date", { ascending: true }).limit(limit)).map(followUpOf);
    },

    // ── the day ──
    async tasksDue(userId, until, limit) {
      const q = sb.from("tasks").select(TASK_COLUMNS).contains("assignees", asMember(userId)).is("completed_at", null).neq("status", "done").lte("due_date", until);
      return rows("tasks", await q.order("due_date", { ascending: false }).limit(limit)).map(taskOf);
    },

    async taskMeetings(userId, from, until) {
      const [given, made] = await Promise.all([
        sb.from("tasks").select(TASK_COLUMNS).contains("assignees", asMember(userId)).gte("meeting_starts_at", from).lte("meeting_starts_at", until).limit(100),
        sb.from("tasks").select(TASK_COLUMNS).eq("created_by", userId).gte("meeting_starts_at", from).lte("meeting_starts_at", until).limit(100),
      ]);
      const found = new Map<string, DayTask>();
      // A database from before task meetings (175) has none.
      for (const r of [...rowsIfThere("task meetings", given), ...rowsIfThere("task meetings", made)]) found.set(text(r.task_id), taskOf(r));
      return [...found.values()];
    },

    async projects(ids) {
      if (ids.length === 0) return [];
      return rows("projects", await sb.from("projects").select("project_id, name, organization_id, workspace_id").in("project_id", ids)).map((p) => ({
        id: text(p.project_id), name: text(p.name), organizationId: text(p.organization_id), workspaceId: orNull(p.workspace_id),
      }));
    },

    async crmMeetings(userId, from, until) {
      const q = sb.from("crm_meetings").select("id, title, starts_at, organization_id, workspace_id, contact_id").eq("created_by", userId).is("cancelled_at", null).gte("starts_at", from).lte("starts_at", until);
      const found = rowsIfThere("meetings", await q.order("starts_at", { ascending: true }).limit(100));
      // A video booking keeps a meeting of its own: it is listed as the booking, not a second time here.
      const booked = await bookedMeetings(found.map((m) => text(m.id)));
      return found.filter((m) => !booked.has(text(m.id))).map((m) => ({
        id: text(m.id), title: text(m.title), startsAt: text(m.starts_at), organizationId: text(m.organization_id), workspaceId: orNull(m.workspace_id), contactId: orNull(m.contact_id),
      }));
    },

    async bookings(userId, from, until) {
      const q = sb.from("crm_bookings").select("id, title, name, starts_at, organization_id, workspace_id, contact_id, task_id").eq("user_id", userId).eq("status", "booked").gte("starts_at", from).lte("starts_at", until);
      return rowsIfThere("bookings", await q.order("starts_at", { ascending: true }).limit(100)).map((b) => ({
        id: text(b.id), title: text(b.title), name: text(b.name), startsAt: text(b.starts_at), organizationId: text(b.organization_id),
        workspaceId: orNull(b.workspace_id), contactId: orNull(b.contact_id), taskId: orNull(b.task_id),
      }));
    },

    async sequenceTasks(userId, until, limit) {
      const tasks = rowsIfThere("sequence tasks", await sb.from("email_sequence_tasks").select("id, kind, due_at, sequence_id, organization_id").eq("assigned_to", userId).eq("status", "open").lte("due_at", until).order("due_at", { ascending: true }).limit(limit));
      if (tasks.length === 0) return [];
      const sequences = new Map(rowsIfThere("sequences", await sb.from("email_sequences").select("id, name, workspace_id").in("id", [...new Set(tasks.map((t) => text(t.sequence_id)))])).map((s) => [text(s.id), s]));
      return tasks.map((t) => {
        const s = sequences.get(text(t.sequence_id));
        return { id: text(t.id), kind: text(t.kind), dueAt: text(t.due_at), sequenceName: text(s?.name), organizationId: text(t.organization_id), workspaceId: orNull(s?.workspace_id) };
      });
    },

    // ── waiting for a yes ──
    async approvalsWaiting(workspaceIds, before) {
      if (workspaceIds.length === 0) return {};
      let q = sb.from("auto_approvals").select("workspace_id").eq("state", "pending").eq("asked", true).in("workspace_id", workspaceIds);
      if (before) q = q.lte("created_at", before);
      return countBy(rowsIfThere("approvals", await q.limit(1000)), "workspace_id");
    },

    async hrWaiting(organizationId, before) {
      // Each kind is a part of HR of its own: one that is not set up yet has nothing that waits.
      const [leave, clockOuts, timeFixes, expenses] = await Promise.all([
        sb.from("leave_requests").select("user_id").eq("organization_id", organizationId).eq("status", "pending").lte("created_at", before).limit(500),
        sb.from("hr_clock_out_requests").select("user_id").eq("organization_id", organizationId).eq("status", "pending").lte("created_at", before).limit(500),
        sb.from("hr_time_fix_requests").select("user_id").eq("organization_id", organizationId).eq("status", "open").lte("created_at", before).limit(500),
        sb.from("expenses").select("user_id").eq("organization_id", organizationId).eq("status", "pending").lte("created_at", before).limit(500),
      ]);
      const of = (kind: HrWaiting["kind"], what: string, answer: Answer): HrWaiting[] => rowsIfThere(what, answer).map((r) => ({ kind, userId: text(r.user_id) }));
      return [...of("leave", "leave requests", leave), ...of("clock_out", "clock-out requests", clockOuts), ...of("time_fix", "time fixes", timeFixes), ...of("expense", "expenses", expenses)];
    },

    async postsInReview(workspaceIds, before) {
      if (workspaceIds.length === 0) return {};
      return countBy(rowsIfThere("posts in review", await sb.from("social_content").select("workspace_id").eq("status", "in_review").in("workspace_id", workspaceIds).lte("updated_at", before).limit(1000)), "workspace_id");
    },

    // ── leads ──
    async repliesBetween(from, until, limit) {
      const out: Array<LeadReply & { recorded: string }> = [];

      // Answers to emails written on a lead's page, whoever recorded them (the mail worker or the documents server).
      const crm = rowsIfThere("lead replies", await sb.from("crm_email_replies").select("id, organization_id, workspace_id, contact_id, address, body_text, received_at, created_at").gte("created_at", from).lte("created_at", until).order("created_at", { ascending: true }).limit(limit));
      for (const r of crm) {
        out.push({ source: "crm", id: text(r.id), organizationId: text(r.organization_id), workspaceId: orNull(r.workspace_id), contactId: orNull(r.contact_id), address: text(r.address), body: text(r.body_text).slice(0, 4000), at: text(r.received_at) || text(r.created_at), recorded: text(r.created_at) });
      }

      // Answers to campaigns and sequences: the scan's record of a reply, its words when they were kept, and the lead it was sent to.
      const events = rowsIfThere("campaign replies", await sb.from("email_inbox_events").select("id, organization_id, address, message_id, created_at").eq("kind", "reply").gte("created_at", from).lte("created_at", until).order("created_at", { ascending: true }).limit(limit));
      if (events.length > 0) {
        const ids = events.map((e) => text(e.id));
        const messageIds = [...new Set(events.map((e) => text(e.message_id)).filter(Boolean))];
        const [words, messages] = await Promise.all([
          sb.from("email_reply_texts").select("event_id, workspace_id, body_text").in("event_id", ids),
          messageIds.length > 0 ? sb.from("email_messages").select("id, contact_id, campaign_id").in("id", messageIds) : Promise.resolve({ data: [], error: null }),
        ]);
        const wordsOf = new Map(rowsIfThere("reply words", words).map((w) => [text(w.event_id), w]));
        const messageOf = new Map(rowsIfThere("messages", messages as Answer).map((m) => [text(m.id), m]));
        // The workspace of a reply whose words were not kept: the one of the campaign it answers.
        const campaignIds = [...new Set(events.filter((e) => !wordsOf.has(text(e.id))).map((e) => text(messageOf.get(text(e.message_id))?.campaign_id)).filter(Boolean))];
        const campaignOf = new Map((campaignIds.length > 0 ? rowsIfThere("campaigns", await sb.from("email_campaigns").select("id, workspace_id").in("id", campaignIds)) : []).map((c) => [text(c.id), c]));
        for (const e of events) {
          const w = wordsOf.get(text(e.id));
          const m = messageOf.get(text(e.message_id));
          out.push({
            source: "campaign", id: text(e.id), organizationId: text(e.organization_id),
            workspaceId: orNull(w?.workspace_id) ?? orNull(campaignOf.get(text(m?.campaign_id))?.workspace_id),
            contactId: orNull(m?.contact_id), address: text(e.address), body: text(w?.body_text).slice(0, 4000), at: text(e.created_at), recorded: text(e.created_at),
          });
        }
      }

      return out.sort((a, b) => a.recorded.localeCompare(b.recorded)).slice(0, limit).map(({ recorded: _recorded, ...r }) => r);
    },

    async touchesSince(contactIds, since) {
      if (contactIds.length === 0) return [];
      const out: LeadTouch[] = [];
      const activities = rows("timeline", await sb.from("crm_activities").select("contact_id, type, created_at, metadata").in("contact_id", contactIds).gte("created_at", since).order("created_at", { ascending: false }).limit(2000));
      for (const a of activities) {
        const direction = text((a.metadata as Row | null)?.direction);
        // The lead's own reply and a bounce are not something the team did.
        if (direction === "in" || direction === "bounce") continue;
        out.push({ contactId: text(a.contact_id), type: text(a.type), at: text(a.created_at) });
      }
      const emails = rowsIfThere("lead emails", await sb.from("crm_lead_emails").select("contact_id, sent_at").in("contact_id", contactIds).gte("sent_at", since).limit(2000));
      for (const e of emails) out.push({ contactId: text(e.contact_id), type: "email", at: text(e.sent_at) });
      return out;
    },

    async newLeads(from, until, limit) {
      const answer = await withProspectColumn((useColumn) => {
        let q = sb.from("crm_contacts").select(useColumn ? `${LEAD_COLUMNS}, is_prospect` : LEAD_COLUMNS).eq("lead_status", "new").is("last_contacted_at", null).gte("created_at", from).lte("created_at", until);
        if (useColumn) q = q.eq("is_prospect", false);
        return q.order("created_at", { ascending: true }).limit(limit);
      });
      return rows("new leads", answer as Answer).map(leadOf);
    },

    // ── money not received ──
    async clientAccounts(workspaceIds, leadOwnerId) {
      if (workspaceIds.length === 0) return [];
      // A database from before the Accounts page (166) or its due days (210) has nothing to remind about.
      const found = rowsIfThere("client accounts", await sb.from("crm_client_accounts")
        .select("id, organization_id, workspace_id, contact_id, service_name, billing_type, agreed_amount, opening_paid, service_start, service_end, due_day, due_date, currency")
        .in("workspace_id", workspaceIds).order("created_at", { ascending: true }).limit(1000));
      if (found.length === 0) return [];
      const leads = new Map<string, Row>();
      for (const ids of chunks([...new Set(found.map((a) => text(a.contact_id)).filter(Boolean))])) {
        for (const l of rows("account leads", await sb.from("crm_contacts").select("id, first_name, last_name, owner_id").in("id", ids))) leads.set(text(l.id), l);
      }
      const out: ClientAccount[] = [];
      for (const a of found) {
        const lead = leads.get(text(a.contact_id));
        if (leadOwnerId && orNull(lead?.owner_id) !== leadOwnerId) continue;
        out.push({
          id: text(a.id), organizationId: text(a.organization_id), workspaceId: text(a.workspace_id), contactId: text(a.contact_id), serviceName: text(a.service_name),
          billingType: a.billing_type === "monthly" ? "monthly" : "one_time", agreedAmount: Number(a.agreed_amount) || 0, openingPaid: Number(a.opening_paid) || 0,
          serviceStart: orNull(a.service_start), serviceEnd: orNull(a.service_end), dueDay: typeof a.due_day === "number" ? a.due_day : null, dueDate: orNull(a.due_date),
          currency: text(a.currency), leadName: lead ? leadName(lead) : "", leadOwnerId: orNull(lead?.owner_id),
        });
      }
      return out;
    },

    async accountPayments(accountIds) {
      const out: CollectionPayment[] = [];
      for (const ids of chunks(accountIds)) {
        for (const p of rowsIfThere("account payments", await sb.from("crm_account_payments").select("account_id, amount, paid_on, billing_month").in("account_id", ids).limit(5000))) {
          out.push({ accountId: text(p.account_id), amount: Number(p.amount) || 0, paidOn: text(p.paid_on), billingMonth: orNull(p.billing_month) });
        }
      }
      return out;
    },

    async billingPlans(workspaceIds, month) {
      if (workspaceIds.length === 0 || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [];
      const plans = rowsIfThere("billing plans", await sb.from("sr_projects")
        .select("id, workspace_id, client_id, name, billing_type, currency, monthly_fee_minor, start_month, end_month, monthly_entries")
        .in("workspace_id", workspaceIds).eq("status", "Active").eq("archived", false).limit(500));
      if (plans.length === 0) return [];
      const clients = new Map<string, string>();
      for (const ids of chunks([...new Set(plans.map((p) => text(p.client_id)).filter(Boolean))])) {
        for (const c of rowsIfThere("plan clients", await sb.from("sr_clients").select("id, name").in("id", ids))) clients.set(text(c.id), text(c.name));
      }
      // Invoices of these plans issued in that month: a draft and a voided one do not count.
      const year = Number(month.slice(0, 4));
      const m = Number(month.slice(5, 7));
      const next = m === 12 ? `${year + 1}-01-01` : `${year}-${String(m + 1).padStart(2, "0")}-01`;
      const invoiced = new Set<string>();
      const counts = (i: Record<string, unknown>): boolean => {
        const plan = plans.find((p) => text(p.id) === text(i.project_id));
        return Boolean(plan) && i.status !== "Draft" && i.status !== "Voided" && text(i.currency) === text(plan?.currency);
      };
      for (const ids of chunks(plans.map((p) => text(p.id)))) {
        const issued = rowsIfThere("plan invoices", await sb.from("sr_invoices").select("id, project_id, status, currency").in("project_id", ids).gte("issue_date", `${month}-01`).lt("issue_date", next).limit(2000));
        for (const i of issued) if (counts(i)) invoiced.add(text(i.project_id));
      }
      // What was paid in the month on any invoice of these plans (an invoice of last month paid now counts for now).
      const paid = new Map<string, number>();
      for (const ids of chunks(plans.map((p) => text(p.id)))) {
        const all = rowsIfThere("plan invoices paid", await sb.from("sr_invoices").select("id, project_id, status, currency").in("project_id", ids).limit(5000)).filter(counts);
        const planOf = new Map(all.map((i) => [text(i.id), text(i.project_id)]));
        for (const invoiceIds of chunks([...planOf.keys()])) {
          const payments = rowsIfThere("plan payments", await sb.from("sr_payments").select("invoice_id, amount_minor, paid_on").in("invoice_id", invoiceIds).gte("paid_on", `${month}-01`).lt("paid_on", next).limit(5000));
          for (const pay of payments) {
            const plan = planOf.get(text(pay.invoice_id));
            if (plan && text(pay.paid_on).startsWith(month)) paid.set(plan, (paid.get(plan) ?? 0) + (Number(pay.amount_minor) || 0));
          }
        }
      }
      return plans.map((p) => {
        // What the month should bring and what was written down for it by hand: the year overview's own sums.
        const sums = projectYear({
          id: text(p.id), currency: text(p.currency), billingType: p.billing_type, monthlyFeeMinor: Number(p.monthly_fee_minor) || 0,
          startMonth: text(p.start_month), endMonth: text(p.end_month), monthlyEntries: p.monthly_entries && typeof p.monthly_entries === "object" ? p.monthly_entries : {},
          annualTargetMinor: 0, contractValueMinor: 0,
        } as ClientProject, [], year);
        return {
          id: text(p.id), name: text(p.name), clientName: clients.get(text(p.client_id)) ?? "", workspaceId: text(p.workspace_id), currency: text(p.currency),
          expectedMinor: sums.expectedMonths[m - 1] ?? 0, receivedMinor: (sums.months[m - 1] ?? 0) + (paid.get(text(p.id)) ?? 0), invoiced: invoiced.has(text(p.id)),
        };
      });
    },

    // ── social media ──
    async failedPosts(since, limit) {
      return rowsIfThere("failed posts", await sb.from("social_content").select("*").eq("status", "failed").gte("updated_at", since).order("updated_at", { ascending: true }).limit(limit)).map(postOf);
    },

    async postsToApproveSoon(from, until, limit) {
      return rowsIfThere("posts in review", await sb.from("social_content").select("*").eq("status", "in_review").gte("scheduled_at", from).lte("scheduled_at", until).order("scheduled_at", { ascending: true }).limit(limit)).map(postOf);
    },

    async socialAccounts(ids) {
      if (ids.length === 0) return [];
      return rowsIfThere("social accounts", await sb.from("social_accounts").select("id, display_name, provider, status, last_error").in("id", ids))
        .map((a) => ({ id: text(a.id), name: text(a.display_name) || text(a.provider), status: text(a.status), lastError: text(a.last_error) }));
    },

    async socialGiven(organizationId) {
      return rowsIfThere("social access", await sb.from("org_member_access").select("user_id").eq("organization_id", organizationId).eq("area", "social").eq("level", "manage").limit(500)).map((a) => text(a.user_id)).filter(Boolean);
    },

    async autopilotProblems(title, since, limit) {
      const found = rowsIfThere("autopilot notes", await sb.from("social_autopilot_notes").select("organization_id, workspace_id").eq("kind", "problem").eq("title", title).gte("created_at", since).order("created_at", { ascending: true }).limit(limit));
      const seen = new Map<string, { organizationId: string; workspaceId: string }>();
      for (const n of found) seen.set(text(n.workspace_id), { organizationId: text(n.organization_id), workspaceId: text(n.workspace_id) });
      return [...seen.values()];
    },

    // ── HR: the clock, documents, pay day ──
    async openShifts(before, limit) {
      const found = rowsIfThere("open shifts", await sb.from("time_entries").select("entry_id, user_id, organization_id, clocked_in_at").is("clocked_out_at", null).lte("clocked_in_at", before).order("clocked_in_at", { ascending: false }).limit(limit));
      return found.filter((s) => orNull(s.user_id)).map((s) => ({ id: text(s.entry_id), userId: text(s.user_id), organizationId: text(s.organization_id), clockedInAt: text(s.clocked_in_at) }));
    },

    async documentsExpiring(organizationId, from, until, userId) {
      let q = sb.from("employee_documents").select("id, title, user_id, organization_id, expires_on").eq("organization_id", organizationId).gte("expires_on", from).lte("expires_on", until);
      if (userId) q = q.eq("user_id", userId);
      const found = rowsIfThere("documents", await q.order("expires_on", { ascending: true }).limit(500));
      if (found.length === 0) return [];
      // Whose document it is, by the name the team knows them under. Only read for somebody who sees other people's documents.
      const names = new Map<string, string>();
      if (!userId) {
        const [org] = rows("organisation", await sb.from("organizations").select("members").eq("organization_id", organizationId).limit(1));
        for (const m of Array.isArray(org?.members) ? (org.members as Row[]) : []) names.set(text(m?.userId), text(m?.displayName).trim() || text(m?.name).trim());
      }
      return found.map((d) => ({ id: text(d.id), title: text(d.title), userId: text(d.user_id), personName: names.get(text(d.user_id)) ?? "", organizationId: text(d.organization_id), expiresOn: text(d.expires_on).slice(0, 10) }));
    },

    async draftPayRuns(organizationId, from, until) {
      const found = rowsIfThere("pay runs", await sb.from("payroll_runs").select("run_id, organization_id, period_start, period_end, pay_date").eq("organization_id", organizationId).eq("status", "draft").gte("pay_date", from).lte("pay_date", until).limit(50));
      return found.map((r) => ({ id: text(r.run_id), organizationId: text(r.organization_id), periodStart: text(r.period_start).slice(0, 10), periodEnd: text(r.period_end).slice(0, 10), payDate: text(r.pay_date).slice(0, 10) }));
    },

    // ── phone numbers and the plan ──
    async numbersToWatch(until, limit) {
      const found = rowsIfThere("phone numbers", await sb.from("org_phone_numbers").select("id, organization_id, number, country, status, paid_until, unpaid_since").in("status", ["active", "unpaid"]).lte("paid_until", until).order("paid_until", { ascending: true }).limit(limit));
      if (found.length === 0) return [];
      // What a month costs, as the database charges it. A price that cannot be read is no price: nothing is said.
      const costs: Record<string, number> = {};
      for (const c of rowsIfThere("number prices", await sb.from("credit_costs").select("action, credits").in("action", ["phone_number_month_us", "phone_number_month_uk"]))) {
        if (Number.isFinite(Number(c.credits))) costs[text(c.action) === "phone_number_month_uk" ? "GB" : "US"] = Number(c.credits);
      }
      const owners = new Map<string, string>();
      for (const o of rows("number organisations", await sb.from("organizations").select("organization_id, owner_id").in("organization_id", [...new Set(found.map((n) => text(n.organization_id)))]))) {
        if (orNull(o.owner_id)) owners.set(text(o.organization_id), text(o.owner_id));
      }
      const wallets = new Map<string, Row>();
      if (owners.size > 0) {
        for (const w of rowsIfThere("wallets", await sb.from("credit_wallets").select("owner_id, plan_credits, topup_credits, plan_grant, period_end, unlimited").in("owner_id", [...new Set(owners.values())]))) wallets.set(text(w.owner_id), w);
      }
      const out: NumberDue[] = [];
      for (const n of found) {
        const status = n.status === "unpaid" ? "unpaid" : "active";
        // Free with the plan? Asked of the database, as the monthly run does. Not knowing counts as free: no false alarm.
        let included = true;
        if (status === "active") {
          const asked = await sb.rpc("phone_number_included", { p_id: text(n.id) });
          included = asked.error ? true : asked.data === true;
        }
        const owner = owners.get(text(n.organization_id));
        const w = owner ? wallets.get(owner) : undefined;
        out.push({
          id: text(n.id), number: text(n.number), organizationId: text(n.organization_id), status, paidUntil: text(n.paid_until), unpaidSince: orNull(n.unpaid_since),
          included, cost: costs[text(n.country) === "GB" ? "GB" : "US"] ?? 0,
          wallet: owner && w ? { ownerId: owner, unlimited: w.unlimited === true, planCredits: Number(w.plan_credits) || 0, topupCredits: Number(w.topup_credits) || 0, planGrant: Number(w.plan_grant) || 0, periodEnd: orNull(w.period_end) } : null,
        });
      }
      return out;
    },

    async orgAdmins(organizationId) {
      const [org] = rows("organisation", await sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).limit(1));
      if (!org) return [];
      const ids = new Set<string>();
      if (orNull(org.owner_id)) ids.add(text(org.owner_id));
      for (const m of Array.isArray(org.members) ? (org.members as Row[]) : []) {
        const id = text(m?.userId);
        const role = id ? orgRoleOf(org, id) : null;
        if (role === "owner" || role === "admin") ids.add(id);
      }
      return [...ids];
    },

    async subscriptionsToWatch(since, until, limit) {
      const columns = "user_id, status, plan, cancel_at_period_end, current_period_end, updated_at";
      const [ending, stopped] = await Promise.all([
        sb.from("subscriptions").select(columns).eq("status", "active").eq("cancel_at_period_end", true).gt("current_period_end", since).lte("current_period_end", until).limit(limit),
        sb.from("subscriptions").select(columns).in("status", ["expired", "cancelled"]).gte("updated_at", since).limit(limit),
      ]);
      return [...rowsIfThere("plans that end", ending), ...rowsIfThere("plans that stopped", stopped)].filter((s) => orNull(s.user_id)).map((s) => ({
        userId: text(s.user_id), status: text(s.status), plan: text(s.plan), cancelAtPeriodEnd: s.cancel_at_period_end === true, periodEnd: orNull(s.current_period_end), updatedAt: orNull(s.updated_at),
      }));
    },

    // ── meetings planned by hand ──
    async plannedMeetings(from, until, limit) {
      const q = sb.from("crm_meetings").select("id, title, starts_at, organization_id, workspace_id, contact_id, created_by").is("cancelled_at", null).not("created_by", "is", null).gte("starts_at", from).lte("starts_at", until);
      const found = rowsIfThere("planned meetings", await q.order("starts_at", { ascending: true }).limit(limit));
      // The booking page reminds its own meetings: never a second reminder from here.
      const booked = await bookedMeetings(found.map((m) => text(m.id)));
      return found.filter((m) => !booked.has(text(m.id))).map((m) => ({
        id: text(m.id), title: text(m.title), startsAt: text(m.starts_at), hostId: text(m.created_by), organizationId: text(m.organization_id), workspaceId: orNull(m.workspace_id), contactId: orNull(m.contact_id),
      }));
    },

    // ── deals ──
    async openDealsOf(userId, limit) {
      const found = rows("deals", await sb.from("crm_deals").select("id, name, organization_id, workspace_id, updated_at, expected_close_date").eq("owner_id", userId).eq("status", "open").order("updated_at", { ascending: true }).limit(limit));
      return found.map((d) => ({ id: text(d.id), name: text(d.name), organizationId: text(d.organization_id), workspaceId: orNull(d.workspace_id), updatedAt: text(d.updated_at), expectedCloseDate: orNull(d.expected_close_date) }));
    },

    async lastDealActivity(dealIds) {
      if (dealIds.length === 0) return {};
      // Newest first, so the latest of every deal comes early (as the Deals page reads it).
      const found = rows("deal timeline", await sb.from("crm_activities").select("deal_id, created_at").in("deal_id", dealIds).order("created_at", { ascending: false }).limit(2000));
      const out: Record<string, string> = {};
      for (const a of found) if (a.deal_id && !out[text(a.deal_id)]) out[text(a.deal_id)] = text(a.created_at);
      return out;
    },
  };
}
