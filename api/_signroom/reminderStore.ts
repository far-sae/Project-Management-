import type { SupabaseClient } from "@supabase/supabase-js";
import { StoreError } from "./errors.js";
import type { ReminderKind } from "./shared/reminderTimes.js";

/**
 * Database access for the automatic reminders (migration 282): which
 * documents have them switched on (sr_reminder_plans), and each reminder that
 * was sent, tried or left out (sr_reminders). Always with the service role.
 * store.ts exposes these as Store methods; fakeStore.ts keeps the same rows in
 * memory.
 *
 * Nothing here touches sr_agreements: an agreement's own history is its
 * signing record, and reminders are kept beside it.
 */

/** The document a plan belongs to: one agreement or one invoice. */
export type ReminderDoc = { agreementId: string } | { invoiceId: string };

/** "Send reminders automatically" for one document (sr_reminder_plans, one row a document). */
export type ReminderPlan = {
  id: string;
  workspaceId: string;
  agreementId?: string;
  invoiceId?: string;
  /** Switched on. "Stop reminders" makes it false; the row and what was sent stay. */
  active: boolean;
  /** The deadline the reminders are for (YYYY-MM-DD), as it was when they were switched on; "" for an agreement with none. */
  dueDate: string;
  /** An invoice's reminder goes the way the invoice went: the PDF attached, a private link, or both. */
  attachPdf: boolean;
  includeLink: boolean;
  /** The checked origin a private link is built on. */
  linkOrigin?: string;
  /** Who switched it on or off last (an email address). */
  changedBy: string;
  updated: string;
};

export type NewReminderPlan = Omit<ReminderPlan, "id" | "updated">;

/**
 * One reminder to one person (sr_reminders). `recipientKey` is the signer's id
 * in an agreement and the email address for an invoice; with the plan and the
 * kind it is unique, which is what makes a reminder go once only.
 */
export type Reminder = {
  id: string;
  planId: string;
  workspaceId: string;
  kind: ReminderKind;
  recipientKey: string;
  recipient: string;
  /** sending: claimed, being sent now. queued: an agreement email handed to the job runner. */
  status: "sending" | "queued" | "sent" | "failed" | "skipped";
  /** Why it failed or was left out, as a short code (reminders.ts turns it into words). */
  reason?: string;
  /** A failed one that may be tried again on a later run. */
  retry: boolean;
  attempts: number;
  jobId?: string;
  claimedAt: string;
  sentAt?: string;
};

export type ReminderPatch = Partial<Pick<Reminder, "status" | "retry" | "jobId" | "sentAt">> & { reason?: string | null };

export const PLANS = "sr_reminder_plans";
export const REMINDERS = "sr_reminders";
const PLAN_COLUMNS = "id, workspace_id, agreement_id, invoice_id, active, due_date, attach_pdf, include_link, link_origin, changed_by, updated_at";
const REMINDER_COLUMNS = "id, plan_id, workspace_id, kind, recipient_key, recipient, status, reason, retry, attempts, job_id, claimed_at, sent_at";

type Row = Record<string, unknown>;

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new StoreError(r.error.message);
  return r.data;
};

function planFrom(r: Row): ReminderPlan {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    ...(r.agreement_id ? { agreementId: String(r.agreement_id) } : {}),
    ...(r.invoice_id ? { invoiceId: String(r.invoice_id) } : {}),
    active: r.active === true,
    dueDate: String(r.due_date ?? ""),
    attachPdf: r.attach_pdf !== false,
    includeLink: r.include_link === true,
    ...(r.link_origin ? { linkOrigin: String(r.link_origin) } : {}),
    changedBy: String(r.changed_by ?? ""),
    updated: String(r.updated_at ?? ""),
  };
}

function reminderFrom(r: Row): Reminder {
  return {
    id: String(r.id),
    planId: String(r.plan_id),
    workspaceId: String(r.workspace_id),
    kind: r.kind === "before" ? "before" : "due",
    recipientKey: String(r.recipient_key ?? ""),
    recipient: String(r.recipient ?? ""),
    status: r.status as Reminder["status"],
    ...(r.reason ? { reason: String(r.reason) } : {}),
    retry: r.retry === true,
    attempts: Number(r.attempts ?? 0),
    ...(r.job_id ? { jobId: String(r.job_id) } : {}),
    claimedAt: String(r.claimed_at ?? ""),
    ...(r.sent_at ? { sentAt: String(r.sent_at) } : {}),
  };
}

const docColumn = (doc: ReminderDoc): [string, string] => ("agreementId" in doc ? ["agreement_id", doc.agreementId] : ["invoice_id", doc.invoiceId]);

export async function getReminderPlan(sb: SupabaseClient, doc: ReminderDoc): Promise<ReminderPlan | null> {
  const [column, id] = docColumn(doc);
  const data = must(await sb.from(PLANS).select(PLAN_COLUMNS).eq(column, id).maybeSingle()) as Row | null;
  return data ? planFrom(data) : null;
}

/** Switches a document's reminders on or off: its one row is made, or changed. What was already sent stays. */
export async function saveReminderPlan(sb: SupabaseClient, plan: NewReminderPlan): Promise<ReminderPlan> {
  const row = {
    workspace_id: plan.workspaceId,
    agreement_id: plan.agreementId ?? null,
    invoice_id: plan.invoiceId ?? null,
    active: plan.active,
    due_date: plan.dueDate || null,
    attach_pdf: plan.attachPdf,
    include_link: plan.includeLink,
    link_origin: plan.linkOrigin ?? null,
    changed_by: plan.changedBy,
    updated_at: new Date().toISOString(),
  };
  const data = must(
    await sb.from(PLANS).upsert(row, { onConflict: plan.agreementId ? "agreement_id" : "invoice_id" }).select(PLAN_COLUMNS).single(),
  ) as Row;
  return planFrom(data);
}

/** "Stop reminders": the row stays, switched off. False when the document has no row. */
export async function stopReminderPlan(sb: SupabaseClient, doc: ReminderDoc, by: string): Promise<boolean> {
  const [column, id] = docColumn(doc);
  const data = must(await sb.from(PLANS).update({ active: false, changed_by: by, updated_at: new Date().toISOString() }).eq(column, id).select("id")) as Row[] | null;
  return (data?.length ?? 0) > 0;
}

/** The switched-on plans whose deadline is between two days (YYYY-MM-DD, both counted), the nearest deadline first. */
export async function listReminderPlansDue(sb: SupabaseClient, from: string, to: string, limit: number): Promise<ReminderPlan[]> {
  const data = must(
    await sb.from(PLANS).select(PLAN_COLUMNS).eq("active", true).gte("due_date", from).lte("due_date", to).order("due_date", { ascending: true }).limit(limit),
  ) as Row[] | null;
  return (data ?? []).map(planFrom);
}

export async function listReminders(sb: SupabaseClient, planIds: string[]): Promise<Reminder[]> {
  if (!planIds.length) return [];
  const data = must(await sb.from(REMINDERS).select(REMINDER_COLUMNS).in("plan_id", planIds).order("claimed_at", { ascending: true })) as Row[] | null;
  return (data ?? []).map(reminderFrom);
}

/** The reminders handed to the job runner whose outcome is not written down yet, oldest first. */
export async function listQueuedReminders(sb: SupabaseClient, limit: number): Promise<Reminder[]> {
  const data = must(await sb.from(REMINDERS).select(REMINDER_COLUMNS).eq("status", "queued").order("claimed_at", { ascending: true }).limit(limit)) as Row[] | null;
  return (data ?? []).map(reminderFrom);
}

/**
 * Takes a reminder for this run: its row is made, in "sending". Null when the
 * row is already there (another run has it, or it was settled): the database's
 * unique rule on (plan, kind, person) is what lets only one run through.
 */
export async function claimReminder(
  sb: SupabaseClient,
  r: { planId: string; workspaceId: string; kind: ReminderKind; recipientKey: string; recipient: string },
): Promise<Reminder | null> {
  const out = await sb
    .from(REMINDERS)
    .insert({ plan_id: r.planId, workspace_id: r.workspaceId, kind: r.kind, recipient_key: r.recipientKey, recipient: r.recipient, status: "sending", attempts: 1 })
    .select(REMINDER_COLUMNS)
    .single();
  if (out.error) {
    if ((out.error as { code?: string }).code === "23505") return null;
    throw new StoreError(out.error.message);
  }
  return reminderFrom(out.data as Row);
}

/**
 * Takes a failed reminder for one more try: only while it is still the failed
 * row that was read (same number of attempts), so two runs never both retry it.
 */
export async function retryReminder(sb: SupabaseClient, id: string, attempts: number): Promise<boolean> {
  const t = new Date().toISOString();
  const data = must(
    await sb
      .from(REMINDERS)
      .update({ status: "sending", retry: false, reason: null, attempts: attempts + 1, claimed_at: t, updated_at: t })
      .eq("id", id)
      .eq("status", "failed")
      .eq("retry", true)
      .eq("attempts", attempts)
      .select("id"),
  ) as Row[] | null;
  return (data?.length ?? 0) > 0;
}

/** Writes how a claimed reminder ended. Only a row still in `from` moves, so a late writer never undoes a newer state. */
export async function settleReminder(sb: SupabaseClient, id: string, from: Reminder["status"], patch: ReminderPatch): Promise<boolean> {
  const row: Row = { updated_at: new Date().toISOString() };
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.reason !== undefined) row.reason = patch.reason;
  if (patch.retry !== undefined) row.retry = patch.retry;
  if (patch.jobId !== undefined) row.job_id = patch.jobId;
  if (patch.sentAt !== undefined) row.sent_at = patch.sentAt;
  const data = must(await sb.from(REMINDERS).update(row).eq("id", id).eq("status", from).select("id")) as Row[] | null;
  return (data?.length ?? 0) > 0;
}

let tablesSeen = false;

/**
 * True once migration 282 is run (its tables answer). Once they have answered
 * they are there for good, so the database is not asked again.
 */
export async function remindersReady(sb: SupabaseClient): Promise<boolean> {
  if (tablesSeen) return true;
  const r = await sb.from(PLANS).select("id").limit(1);
  tablesSeen = !r.error;
  return tablesSeen;
}

/**
 * Whether an address must get no email from this workspace's organisation:
 * "list" when it is on the do-not-email list (email_suppressions: it
 * unsubscribed, bounced, complained, or was added by hand), "erased" when the
 * person asked to be deleted (the do-not-contact list of migration 279, kept as
 * hashes). Null otherwise, and where a list is not there or cannot be read.
 */
export async function noEmailReason(sb: SupabaseClient, workspaceId: string, address: string): Promise<"list" | "erased" | null> {
  const email = address.trim().toLowerCase();
  if (!email) return null;
  const w = await sb.from("workspaces").select("organization_id").eq("workspace_id", workspaceId).maybeSingle();
  const org = (w.data as { organization_id?: string } | null)?.organization_id;
  if (w.error || !org) return null;
  const listed = await sb.from("email_suppressions").select("email").eq("organization_id", org).eq("email", email).limit(1);
  if (!listed.error && (listed.data?.length ?? 0) > 0) return "list";
  try {
    const gone = await sb.rpc("crm_do_not_contact_check", { p_org: org, p_emails: [email], p_phones: [] });
    const found = (gone.data as { emails?: unknown } | null)?.emails;
    if (!gone.error && Array.isArray(found) && found.some((e) => typeof e === "string" && e.trim().toLowerCase() === email)) return "erased";
  } catch {
    // The list cannot be read: nothing says this person must not be written to.
  }
  return null;
}
