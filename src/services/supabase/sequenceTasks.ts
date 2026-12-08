import { supabase } from "./config";
import { logger } from "@/lib/logger";
import { followUpSubject } from "@/lib/email/sequence";
import { substitutePlaceholders } from "@/lib/email/substitute";
import type { SequenceStepKind } from "@/lib/email/types";

/**
 * The Tasks tab of the Email page (migration 255): the calls, manual emails,
 * to-dos and LinkedIn reminders a sequence hands to a person. Doing one moves
 * the lead on to the next step of the sequence.
 */

export type TaskKind = Exclude<SequenceStepKind, "auto_email">;
export type TaskOutcome = "done" | "skipped" | "sent";

export interface SequenceTask {
  id: string;
  sequenceId: string;
  sequenceName: string;
  enrollmentId: string;
  stepIndex: number;
  kind: TaskKind;
  assignedTo: string | null;
  dueAt: Date;
  /** What the step says to do. */
  note: string;
  personName: string;
  personEmail: string;
  contactId: string | null;
  /** The lead's phone: the CRM's when it has one, else what came with the list. */
  phone: string | null;
  /** A LinkedIn profile address, when one is known. */
  linkedinUrl: string | null;
  mergeData: Record<string, unknown>;
  /** The step's own words, for a manual email. */
  stepSubject: string;
  stepBody: string;
  /** The first step's subject, which a follow-up with none of its own replies to. */
  firstSubject: string;
}

/** A task not made yet: the lead reaches this step later. */
export interface UpcomingTask {
  enrollmentId: string;
  sequenceName: string;
  stepIndex: number;
  kind: TaskKind;
  dueAt: Date;
  personName: string;
  personEmail: string;
}

interface TaskRow {
  id: string;
  sequence_id: string;
  enrollment_id: string;
  step_index: number;
  kind: TaskKind;
  assigned_to: string | null;
  due_at: string;
  sequence: { id: string; name: string; workspace_id: string | null } | null;
  enrollment: {
    id: string; to_email: string; to_name: string | null; merge_data: Record<string, unknown> | null;
    contact_id: string | null; status: string;
  } | null;
  step: { id: string; step_index: number; kind: string; subject: string; body_html: string; note: string | null } | null;
}

interface ContactRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  custom_fields: Record<string, unknown> | null;
}

const text = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s : null;
};

/** A LinkedIn address in a set of fields, whatever the field is called. */
function linkedinIn(fields: Record<string, unknown> | null | undefined): string | null {
  if (!fields) return null;
  for (const [key, value] of Object.entries(fields)) {
    if (/linked\s*in/i.test(key) && text(value)) return text(value);
  }
  return null;
}

/**
 * Where the LinkedIn reminder opens: the person's profile when one is known,
 * else LinkedIn's own people search for their name. Only a link the person
 * opens themselves; nothing here reads or does anything on LinkedIn.
 */
export function linkedinLink(profile: string | null | undefined, name: string): string {
  const p = text(profile);
  if (p) {
    const withScheme = /^https?:\/\//i.test(p) ? p : /^(www\.)?linkedin\.com\//i.test(p) ? `https://${p}` : null;
    if (withScheme && /^https:\/\/([a-z]+\.)?linkedin\.com\//i.test(withScheme.replace(/^http:/i, "https:"))) {
      return withScheme;
    }
  }
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(name.trim())}`;
}

const fillSubject = (subject: string, data: Record<string, unknown>): string =>
  subject.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
    const v = data[key];
    return v === null || v === undefined ? "" : String(v);
  });

/**
 * The words a manual email task starts with: the step's, filled in for this
 * person. A follow-up with no subject of its own replies to the first step's,
 * which keeps it in the same thread.
 */
export function draftFor(
  step: { stepIndex: number; subject: string; bodyHtml: string },
  firstSubject: string,
  data: Record<string, unknown>,
): { subject: string; bodyHtml: string } {
  const subject = step.stepIndex === 0 ? step.subject : followUpSubject(step.subject, firstSubject);
  return { subject: fillSubject(subject, data), bodyHtml: substitutePlaceholders(step.bodyHtml, data) };
}

/** Tasks sorted the way the tab shows them. */
export function taskBuckets<T extends { dueAt: Date }>(tasks: T[], now: Date = new Date()) {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfTomorrow = new Date(startOfToday);
  startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);
  const byDue = [...tasks].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  return {
    overdue: byDue.filter((t) => t.dueAt < startOfToday),
    today: byDue.filter((t) => t.dueAt >= startOfToday && t.dueAt < startOfTomorrow),
    upcoming: byDue.filter((t) => t.dueAt >= startOfTomorrow),
  };
}

const TASK_SELECT =
  "id, sequence_id, enrollment_id, step_index, kind, assigned_to, due_at, " +
  "sequence:email_sequences(id, name, workspace_id), " +
  "enrollment:email_sequence_enrollments(id, to_email, to_name, merge_data, contact_id, status), " +
  "step:email_sequence_steps(id, step_index, kind, subject, body_html, note)";

/**
 * The open tasks of a workspace: the signed-in person's, or everybody's
 * (`everyone`, for the owner). A task of a paused person is left out until
 * they are picked up again.
 */
export async function listOpenTasks(opts: {
  orgId: string;
  workspaceId: string | null;
  userId: string | null;
  everyone: boolean;
}): Promise<SequenceTask[]> {
  let query = supabase
    .from("email_sequence_tasks")
    .select(TASK_SELECT)
    .eq("organization_id", opts.orgId)
    .eq("status", "open");
  if (!opts.everyone && opts.userId) query = query.eq("assigned_to", opts.userId);
  const { data, error } = await query.order("due_at", { ascending: true }).limit(500);
  if (error) {
    logger.error("Failed to read sequence tasks:", error);
    throw error;
  }
  const rows = ((data ?? []) as unknown as TaskRow[]).filter((r) =>
    (opts.workspaceId === null || r.sequence?.workspace_id === opts.workspaceId)
    && r.enrollment?.status !== "paused");

  const contactIds = [...new Set(rows.map((r) => r.enrollment?.contact_id).filter((id): id is string => !!id))];
  const contacts = new Map<string, ContactRow>();
  if (contactIds.length > 0) {
    // The lead's own record has the freshest phone. A lead this person may
    // not see in the CRM simply is not returned, and the list's data stands in.
    const { data: found } = await supabase
      .from("crm_contacts")
      .select("id, first_name, last_name, phone, custom_fields")
      .in("id", contactIds);
    for (const c of (found ?? []) as ContactRow[]) contacts.set(c.id, c);
  }

  // The first step's subject, for a manual follow-up that replies to it.
  const firstSubjects = new Map<string, string>();
  const emailSeqs = [...new Set(rows.filter((r) => r.kind === "manual_email").map((r) => r.sequence_id))];
  if (emailSeqs.length > 0) {
    const { data: firsts } = await supabase
      .from("email_sequence_steps")
      .select("sequence_id, subject")
      .in("sequence_id", emailSeqs)
      .eq("step_index", 0);
    for (const f of (firsts ?? []) as Array<{ sequence_id: string; subject: string }>) firstSubjects.set(f.sequence_id, f.subject ?? "");
  }

  return rows.map((r) => {
    const merge = r.enrollment?.merge_data ?? {};
    const contact = r.enrollment?.contact_id ? contacts.get(r.enrollment.contact_id) : undefined;
    const email = r.enrollment?.to_email ?? "";
    const name = text(r.enrollment?.to_name)
      ?? text([contact?.first_name, contact?.last_name].filter(Boolean).join(" "))
      ?? email;
    return {
      id: r.id,
      sequenceId: r.sequence_id,
      sequenceName: r.sequence?.name ?? "",
      enrollmentId: r.enrollment_id,
      stepIndex: r.step_index,
      kind: r.kind,
      assignedTo: r.assigned_to,
      dueAt: new Date(r.due_at),
      note: r.step?.note ?? "",
      personName: name,
      personEmail: email,
      contactId: r.enrollment?.contact_id ?? null,
      phone: text(contact?.phone) ?? text(merge.phone) ?? text(merge.mobile_phone),
      linkedinUrl: linkedinIn(contact?.custom_fields) ?? linkedinIn(merge),
      mergeData: merge,
      stepSubject: r.step?.subject ?? "",
      stepBody: r.step?.body_html ?? "",
      firstSubject: firstSubjects.get(r.sequence_id) ?? "",
    };
  });
}

/**
 * Tasks that are coming: people whose NEXT step is a task, due later. They
 * become real tasks when the step falls due.
 */
export async function listUpcomingTasks(orgId: string, workspaceId: string | null): Promise<UpcomingTask[]> {
  let seqQuery = supabase.from("email_sequences").select("id, name, status").eq("organization_id", orgId);
  if (workspaceId !== null) seqQuery = seqQuery.eq("workspace_id", workspaceId);
  const { data: seqs, error: seqError } = await seqQuery;
  if (seqError) throw seqError;
  const live = ((seqs ?? []) as Array<{ id: string; name: string; status: string }>).filter((s) => s.status === "active");
  if (live.length === 0) return [];
  const ids = live.map((s) => s.id);

  const { data: steps, error: stepError } = await supabase
    .from("email_sequence_steps")
    .select("sequence_id, step_index, kind")
    .in("sequence_id", ids)
    .not("kind", "eq", "auto_email");
  if (stepError) throw stepError;
  const taskSteps = new Map<string, TaskKind>();
  for (const s of (steps ?? []) as Array<{ sequence_id: string; step_index: number; kind: TaskKind }>) {
    taskSteps.set(`${s.sequence_id}:${s.step_index}`, s.kind);
  }
  if (taskSteps.size === 0) return [];

  const { data: people, error: peopleError } = await supabase
    .from("email_sequence_enrollments")
    .select("id, sequence_id, to_email, to_name, current_step, next_due_at")
    .in("sequence_id", ids)
    .eq("status", "active")
    .gt("next_due_at", new Date().toISOString())
    .order("next_due_at", { ascending: true })
    .limit(500);
  if (peopleError) throw peopleError;

  const names = new Map(live.map((s) => [s.id, s.name]));
  const out: UpcomingTask[] = [];
  for (const p of (people ?? []) as Array<{
    id: string; sequence_id: string; to_email: string; to_name: string | null; current_step: number; next_due_at: string;
  }>) {
    const kind = taskSteps.get(`${p.sequence_id}:${p.current_step}`);
    if (!kind) continue;
    out.push({
      enrollmentId: p.id,
      sequenceName: names.get(p.sequence_id) ?? "",
      stepIndex: p.current_step,
      kind,
      dueAt: new Date(p.next_due_at),
      personName: text(p.to_name) ?? p.to_email,
      personEmail: p.to_email,
    });
  }
  return out;
}

/**
 * Does a task. 'sent' is only for a manual email, with the words the person
 * wrote and checked; the database refuses an address on the do-not-email list.
 */
export async function completeTask(
  taskId: string,
  outcome: TaskOutcome,
  words: { subject?: string; bodyHtml?: string; note?: string } = {},
): Promise<string> {
  const { data, error } = await supabase.rpc("complete_sequence_task", {
    p_task: taskId,
    p_outcome: outcome,
    p_subject: words.subject ?? null,
    p_body: words.bodyHtml ?? null,
    p_note: text(words.note) ?? null,
  });
  if (error) {
    logger.error("Failed to complete a sequence task:", error);
    throw error;
  }
  return String(data ?? outcome);
}
