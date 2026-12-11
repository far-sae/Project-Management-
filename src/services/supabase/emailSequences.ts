import { supabase } from "./config";
import { logger } from "@/lib/logger";
import { dedupeRecipients, normalizeEmail } from "@/lib/email/suppression";
import { followUpSubject } from "@/lib/email/sequence";
import { createCampaign, setCampaignStatus, type Recipient } from "./email";
import { timeZoneOf, type SequenceSchedule } from "@/lib/email/sequenceView";
import type {
  EmailEnrollment,
  EmailSequence,
  EmailSequenceStep,
  EnrollmentStatus,
  SequenceStatus,
  SequenceStepKind,
  StopReason,
} from "@/lib/email/types";

/** Raw shape of an `email_sequences` row (migration 158a). */
interface EmailSequenceRow {
  id: string;
  organization_id: string;
  workspace_id: string | null;
  created_by: string | null;
  name: string;
  status: SequenceStatus;
  created_at: string;
  updated_at: string;
  task_owner?: string | null;
  schedule_enabled?: boolean | null;
  send_days?: number[] | null;
  send_start_hour?: number | null;
  send_end_hour?: number | null;
  time_zone?: string | null;
  use_person_time_zone?: boolean | null;
  stop_on_meeting?: boolean | null;
  stop_on_lead_statuses?: string[] | null;
}

/** Raw shape of an `email_sequence_steps` row (migration 158b). */
interface EmailSequenceStepRow {
  id: string;
  sequence_id: string;
  step_index: number;
  delay_hours: number;
  subject: string;
  body_html: string;
  campaign_id: string | null;
  created_at: string;
  /** 255; absent on a database that has not had it, which reads as an automatic email. */
  kind?: SequenceStepKind | null;
  note?: string | null;
  subject_b?: string | null;
  body_html_b?: string | null;
  campaign_b_id?: string | null;
  ab_winner?: "a" | "b" | null;
  /** 280; absent on a database that has not had it, where version B goes to half the people. */
  ab_share_b?: number | null;
}

/** Raw shape of an `email_sequence_enrollments` row (migration 158c). */
interface EmailEnrollmentRow {
  id: string;
  sequence_id: string;
  organization_id: string;
  contact_id: string | null;
  to_email: string;
  to_name: string | null;
  merge_data: Record<string, unknown> | null;
  account_id: string | null;
  current_step: number;
  next_due_at: string | null;
  last_message_id: string | null;
  status: EnrollmentStatus;
  stop_reason: StopReason | null;
  stopped_at: string | null;
  created_at: string;
  /** 158c; read for the "Not sent" tab. */
  pinned_at?: string | null;
  /** 255; absent on a database that has not had it. */
  paused_at?: string | null;
}

export interface CreateSequenceInput {
  organizationId: string;
  workspaceId?: string | null;
  createdBy?: string | null;
  name: string;
}

/** Partial update — the editor only sends the field it changed. */
export interface UpdateSequenceInput {
  name?: string;
  status?: SequenceStatus;
  /** Sending days and hours (255). */
  schedule?: SequenceSchedule;
  /** The two stop rules a sequence chooses (255). Reply, bounce and unsubscribe always stop. */
  stopRules?: { onMeeting: boolean; onLeadStatuses: string[] };
}

export interface SaveStepInput {
  sequenceId: string;
  stepIndex: number;
  delayHours: number;
  subject: string;
  bodyHtml: string;
  /** What the step is. An automatic email when left out, as every step was before 255. */
  kind?: SequenceStepKind;
  /** What the person doing a task step should do. */
  note?: string;
  /**
   * Version B of an automatic email (255). Left out: version B is left as it
   * is. Null: there is no version B (any there was is taken off).
   */
  versionB?: { subject: string; bodyHtml: string } | null;
}

/**
 * The four numbers the Sequences list shows per sequence. `replied` is the
 * subset of stopped enrollments whose reason is 'replied' and `stopped` is
 * every other stopped reason, so the four add up to the enrollment total
 * rather than counting a reply twice.
 */
export interface SequenceCounts {
  active: number;
  replied: number;
  stopped: number;
  completed: number;
}

export interface SequenceDeliveryCounts {
  scheduled: number;
  sent: number;
  delivered: number;
  bounced: number;
  replies: number;
}

/**
 * What `enroll` did. `skipped` is not a failure: the partial unique index
 * `email_enrollments_one_active` (migration 158c) exists precisely so the same
 * address cannot be walked through one sequence twice, and re-enrolling a list
 * that overlaps an earlier one is an ordinary thing to do.
 */
export interface EnrollResult {
  added: number;
  skipped: number;
}

export const mapSequenceRow = (row: EmailSequenceRow): EmailSequence => ({
  id: row.id,
  organizationId: row.organization_id,
  workspaceId: row.workspace_id,
  createdBy: row.created_by,
  name: row.name,
  status: row.status,
  createdAt: new Date(row.created_at),
  updatedAt: new Date(row.updated_at),
  taskOwner: row.task_owner ?? null,
  scheduleEnabled: row.schedule_enabled ?? false,
  sendDays: row.send_days ?? [1, 2, 3, 4, 5],
  sendStartHour: row.send_start_hour ?? 9,
  sendEndHour: row.send_end_hour ?? 17,
  timeZone: row.time_zone ?? "UTC",
  usePersonTimeZone: row.use_person_time_zone ?? true,
  stopOnMeeting: row.stop_on_meeting ?? false,
  stopOnLeadStatuses: row.stop_on_lead_statuses ?? [],
});

export const mapStepRow = (row: EmailSequenceStepRow): EmailSequenceStep => ({
  id: row.id,
  sequenceId: row.sequence_id,
  stepIndex: row.step_index,
  delayHours: row.delay_hours,
  subject: row.subject,
  bodyHtml: row.body_html,
  // Passed through as-is: null means the step has no wording stored yet and
  // claim_sequence_enrollments() will not claim it, which every screen that
  // reads this has to be able to see.
  campaignId: row.campaign_id,
  createdAt: new Date(row.created_at),
  kind: row.kind ?? "auto_email",
  note: row.note ?? "",
  subjectB: row.subject_b ?? null,
  bodyHtmlB: row.body_html_b ?? null,
  campaignBId: row.campaign_b_id ?? null,
  abWinner: row.ab_winner ?? null,
  // Left undefined when the database does not keep it yet: the editor then offers no share to choose.
  ...(row.ab_share_b === undefined ? {} : { abShareB: row.ab_share_b }),
});

export const mapEnrollmentRow = (row: EmailEnrollmentRow): EmailEnrollment => ({
  id: row.id,
  sequenceId: row.sequence_id,
  organizationId: row.organization_id,
  contactId: row.contact_id,
  toEmail: row.to_email,
  toName: row.to_name,
  mergeData: row.merge_data ?? {},
  accountId: row.account_id,
  currentStep: row.current_step,
  nextDueAt: row.next_due_at ? new Date(row.next_due_at) : null,
  lastMessageId: row.last_message_id,
  status: row.status,
  stopReason: row.stop_reason,
  stoppedAt: row.stopped_at ? new Date(row.stopped_at) : null,
  createdAt: new Date(row.created_at),
  pinnedAt: row.pinned_at ? new Date(row.pinned_at) : null,
  pausedAt: row.paused_at ? new Date(row.paused_at) : null,
});

// ── Sequences ─────────────────────────────────────────────────────────

/**
 * `workspaceId` is optional and defaults to "every workspace", which is what
 * the Email page passes when the workspace switcher is on All — the same
 * filter `listCampaigns` applies, and the same default the brief's
 * single-argument signature implies.
 */
export const listSequences = async (
  orgId: string,
  workspaceId: string | null = null,
): Promise<EmailSequence[]> => {
  let query = supabase.from("email_sequences").select("*").eq("organization_id", orgId);
  if (workspaceId !== null) {
    query = query.eq("workspace_id", workspaceId);
  }

  const { data, error } = await query.order("created_at", { ascending: false });

  if (error) {
    logger.error("Failed to list email sequences:", error);
    throw error;
  }

  return ((data ?? []) as EmailSequenceRow[]).map(mapSequenceRow);
};

/**
 * How many sequence steps are queued behind a mailbox that cannot send.
 *
 * A follow-up is pinned to the mailbox its thread started on, so unlike a
 * campaign message it cannot be picked up by another pool member. If that
 * mailbox is paused, or was taken out of rotation by three consecutive
 * failures, its pinned steps sit `queued` indefinitely — not lost, not failed,
 * and not stopped, because nothing is actually wrong with them. They go out
 * the moment the mailbox is fixed.
 *
 * Which is exactly why this exists: the sequence looks stalled and no screen
 * would otherwise say why. The Accounts tab shows the mailbox is in trouble;
 * this connects that to the mail waiting on it.
 *
 * Scoped to the workspace the list is showing, not to the whole organization.
 * Counting organization-wide would tell somebody in workspace A about mail
 * belonging to workspace B, on a screen where none of it appears — a number
 * they can neither explain nor act on. The join that needs (message to
 * enrollment to sequence) is why this is a database function rather than a
 * query from here.
 *
 * Returns zero rather than throwing. It annotates a screen that works without
 * it, and failing the whole list over a count would be the wrong trade.
 */
export const countStepsWaitingOnPausedMailbox = async (
  orgId: string,
  workspaceId: string | null = null,
): Promise<number> => {
  try {
    const { data, error } = await supabase.rpc("count_steps_waiting_on_paused_mailbox", {
      p_org: orgId,
      p_workspace: workspaceId,
    });

    if (error) {
      logger.error("Failed to count steps waiting on a paused mailbox:", error);
      return 0;
    }

    const count = Number(data ?? 0);
    return Number.isFinite(count) && count > 0 ? count : 0;
  } catch (err) {
    logger.error("Failed to count steps waiting on a paused mailbox:", err);
    return 0;
  }
};


/**
 * The enrollment counts for a whole page of sequences in one read, keyed by
 * sequence id. One query for the list rather than one per row: the list is
 * the only caller and it needs all of them at once.
 */
export const listEnrollmentCounts = async (
  sequenceIds: string[],
): Promise<Record<string, SequenceCounts>> => {
  const counts: Record<string, SequenceCounts> = {};
  if (sequenceIds.length === 0) return counts;

  const { data, error } = await supabase
    .from("email_sequence_enrollments")
    .select("sequence_id, status, stop_reason")
    .in("sequence_id", sequenceIds);

  if (error) {
    logger.error("Failed to count sequence enrollments:", error);
    throw error;
  }

  const rows = (data ?? []) as Pick<EmailEnrollmentRow, "sequence_id" | "status" | "stop_reason">[];
  for (const row of rows) {
    const bucket = counts[row.sequence_id] ?? { active: 0, replied: 0, stopped: 0, completed: 0 };
    if (row.status === "active") bucket.active += 1;
    else if (row.status === "completed") bucket.completed += 1;
    else if (row.stop_reason === "replied") bucket.replied += 1;
    else bucket.stopped += 1;
    counts[row.sequence_id] = bucket;
  }

  return counts;
};

/**
 * How many steps each of these sequences has, keyed by sequence id — the
 * "3 steps" on each row of the list, read once for the whole page rather than
 * per row. Only the `sequence_id` column is selected: the list does not need
 * the wording, and the wording is the big part of a step.
 */
export const listStepCounts = async (
  sequenceIds: string[],
): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {};
  if (sequenceIds.length === 0) return counts;

  const { data, error } = await supabase
    .from("email_sequence_steps")
    .select("sequence_id")
    .in("sequence_id", sequenceIds);

  if (error) {
    logger.error("Failed to count sequence steps:", error);
    throw error;
  }

  for (const row of (data ?? []) as { sequence_id: string }[]) {
    counts[row.sequence_id] = (counts[row.sequence_id] ?? 0) + 1;
  }

  return counts;
};

export const listSequenceDeliveryCounts = async (
  sequenceIds: string[],
): Promise<Record<string, SequenceDeliveryCounts>> => {
  const result: Record<string, SequenceDeliveryCounts> = {};
  if (sequenceIds.length === 0) return result;
  const { data: steps, error: stepError } = await supabase
    .from('email_sequence_steps').select('sequence_id, campaign_id').in('sequence_id', sequenceIds);
  if (stepError) throw stepError;
  const campaignToSequence = new Map<string, string>();
  for (const step of (steps ?? []) as { sequence_id: string; campaign_id: string | null }[]) {
    if (step.campaign_id) campaignToSequence.set(step.campaign_id, step.sequence_id);
  }
  const campaignIds = [...campaignToSequence.keys()];
  if (campaignIds.length === 0) return result;
  const { data: messages, error: messageError } = await supabase.from('email_messages')
    .select('campaign_id, status, replied_at, bounced_at').in('campaign_id', campaignIds);
  if (messageError) throw messageError;
  for (const row of (messages ?? []) as { campaign_id: string; status: string; replied_at: string | null; bounced_at: string | null }[]) {
    const sequenceId = campaignToSequence.get(row.campaign_id);
    if (!sequenceId) continue;
    const counts = result[sequenceId] ?? { scheduled: 0, sent: 0, delivered: 0, bounced: 0, replies: 0 };
    if (row.status === 'queued') counts.scheduled += 1;
    if (row.status === 'sending' || row.status === 'sent') counts.sent += 1;
    if (row.status === 'sent' && !row.bounced_at) counts.delivered += 1;
    if (row.bounced_at) counts.bounced += 1;
    if (row.replied_at) counts.replies += 1;
    result[sequenceId] = counts;
  }
  return result;
};

export const getSequence = async (
  id: string,
): Promise<{ sequence: EmailSequence; steps: EmailSequenceStep[] }> => {
  const { data, error } = await supabase
    .from("email_sequences")
    .select("*")
    .eq("id", id)
    .single();

  if (error) {
    logger.error("Failed to load email sequence:", error);
    throw error;
  }

  return { sequence: mapSequenceRow(data as EmailSequenceRow), steps: await listSteps(id) };
};

export const listSteps = async (sequenceId: string): Promise<EmailSequenceStep[]> => {
  const { data, error } = await supabase
    .from("email_sequence_steps")
    .select("*")
    .eq("sequence_id", sequenceId)
    .order("step_index", { ascending: true });

  if (error) {
    logger.error("Failed to list sequence steps:", error);
    throw error;
  }

  return ((data ?? []) as EmailSequenceStepRow[]).map(mapStepRow);
};

/**
 * Creates the sequence and its first step in one go.
 *
 * The step is inserted blank and, deliberately, WITHOUT a hidden campaign: a
 * campaign is what makes a step sendable, and a step nobody has written yet
 * must not be. `saveStep` creates it the first time the step is saved with
 * wording, which is also the only moment there is a subject and a body to put
 * in it. Until then `claim_sequence_enrollments()` leaves the enrollment where
 * it stands rather than advancing past the step, which is exactly right.
 */
export const createSequence = async (input: CreateSequenceInput): Promise<EmailSequence> => {
  const base = {
    organization_id: input.organizationId,
    workspace_id: input.workspaceId ?? null,
    created_by: input.createdBy ?? null,
    name: input.name,
  };
  // A new sequence stops for a lead once a meeting is booked with them (255).
  // A database without that rule makes the sequence as before.
  let { data, error } = await supabase
    .from("email_sequences")
    .insert({ ...base, stop_on_meeting: true })
    .select()
    .single();
  if (error && error.code === "PGRST204") {
    ({ data, error } = await supabase.from("email_sequences").insert(base).select().single());
  }

  if (error) {
    logger.error("Failed to create email sequence:", error);
    throw error;
  }

  const sequence = mapSequenceRow(data as EmailSequenceRow);

  const { error: stepError } = await supabase.from("email_sequence_steps").insert({
    sequence_id: sequence.id,
    step_index: 0,
    // Step 0 is sent on enrollment, so its delay is ignored — stored as 0
    // rather than the column default of 72 so nothing on screen claims a wait
    // that will not happen.
    delay_hours: 0,
    subject: "",
    body_html: "",
  });

  if (stepError) {
    logger.error("Failed to create the sequence's first step:", stepError);
    throw stepError;
  }

  return sequence;
};

export const updateSequence = async (id: string, input: UpdateSequenceInput): Promise<void> => {
  const row: Record<string, unknown> = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.schedule !== undefined ? {
      schedule_enabled: input.schedule.scheduleEnabled,
      send_days: [...new Set(input.schedule.sendDays)].sort((a, b) => a - b),
      send_start_hour: input.schedule.sendStartHour,
      send_end_hour: input.schedule.sendEndHour,
      time_zone: input.schedule.timeZone,
      use_person_time_zone: input.schedule.usePersonTimeZone,
    } : {}),
    ...(input.stopRules !== undefined ? {
      stop_on_meeting: input.stopRules.onMeeting,
      stop_on_lead_statuses: input.stopRules.onLeadStatuses,
    } : {}),
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase.from("email_sequences").update(row).eq("id", id);

  if (error) {
    logger.error("Failed to update email sequence:", error);
    throw error;
  }
};

// ── Steps and their hidden campaigns ──────────────────────────────────

/**
 * How many `email_messages` rows each of these step campaigns has, keyed by
 * campaign id. A count, never the rows: the only question the editor asks is
 * "has this step gone to anybody", and a step sent to ten thousand people must
 * not pull ten thousand rows into the browser to answer it.
 */
export const countStepMessages = async (
  campaignIds: string[],
): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {};
  const ids = campaignIds.filter((id): id is string => !!id);
  if (ids.length === 0) return counts;

  await Promise.all(
    ids.map(async (campaignId) => {
      const { count, error } = await supabase
        .from("email_messages")
        .select("id", { count: "exact", head: true })
        .eq("campaign_id", campaignId);

      if (error) {
        logger.error("Failed to count messages for a sequence step:", error);
        throw error;
      }

      counts[campaignId] = count ?? 0;
    }),
  );

  return counts;
};

/**
 * How each step's hidden campaign counted opens, keyed by campaign id.
 *
 * Per step is where this number is actually worth having: "which follow-up is
 * being read" is a question about step 2 versus step 3, and the campaign-level
 * figure a sequence produces is per step already, because every step owns its
 * own hidden campaign.
 *
 * Both numbers come back. `opened` excludes the opens that looked automatic
 * and `prefetch` says how many those were, so the second is what tells the
 * reader how much to trust the first.
 *
 * Returns an empty map rather than throwing: this annotates an editor that
 * works without it.
 */
export const listStepOpenCounts = async (
  campaignIds: string[],
): Promise<Record<string, { opened: number; prefetch: number }>> => {
  const counts: Record<string, { opened: number; prefetch: number }> = {};
  const ids = campaignIds.filter((id): id is string => !!id);
  if (ids.length === 0) return counts;

  try {
    const { data, error } = await supabase
      .from("email_campaigns")
      .select("id, opened_count, opened_prefetch_count")
      .in("id", ids);

    if (error) {
      logger.error("Failed to read open counts for sequence steps:", error);
      return counts;
    }

    for (const row of (data ?? []) as Array<{
      id: string;
      opened_count?: number | null;
      opened_prefetch_count?: number | null;
    }>) {
      counts[row.id] = {
        opened: row.opened_count ?? 0,
        prefetch: row.opened_prefetch_count ?? 0,
      };
    }
  } catch (err) {
    logger.error("Failed to read open counts for sequence steps:", err);
  }

  return counts;
};

/** Updates the wording on a step's hidden campaign. */
const updateStepCampaign = async (
  campaignId: string,
  fields: { name?: string; subject?: string; bodyHtml?: string },
): Promise<void> => {
  const row: Record<string, unknown> = {
    ...(fields.name !== undefined ? { name: fields.name } : {}),
    ...(fields.subject !== undefined ? { subject: fields.subject } : {}),
    ...(fields.bodyHtml !== undefined ? { body_html: fields.bodyHtml } : {}),
  };

  const { error } = await supabase.from("email_campaigns").update(row).eq("id", campaignId);

  if (error) {
    logger.error("Failed to update a sequence step's campaign:", error);
    throw error;
  }
};

/** The name a step's hidden campaign carries. Never shown on the Campaigns
 *  list — that list excludes `kind = 'sequence'` — but it is what an admin
 *  reading the database sees, so it says which step of which sequence. */
const stepCampaignName = (sequenceName: string, stepIndex: number): string =>
  `${sequenceName} — step ${stepIndex + 1}`;

/**
 * Saves one step and the hidden campaign that carries its wording.
 *
 * The campaign is not optional. `email_messages` has no subject and no body
 * column: every step's words live on an `email_campaigns` row of kind
 * 'sequence', and `claim_sequence_enrollments()` refuses a step whose
 * `campaign_id` is null, so a step saved without one would silently never
 * send. `account_id` stays null on purpose — the step's campaign is shared by
 * every enrollment at that step, so pinning it would route all of them through
 * one mailbox and undo the pool; the per-enrollment pin lives on
 * `email_messages.pinned_account_id` and the worker writes it (migration 158d).
 *
 * The follow-up subject is resolved HERE, at save time, because that is where
 * the campaign is written. So saving step 0 also re-resolves the campaigns of
 * the later steps that inherit its subject — except a step already sent to
 * somebody, whose wording is fixed, including the subject people have already
 * received.
 */
export const saveStep = async (input: SaveStepInput): Promise<EmailSequenceStep> => {
  const kind: SequenceStepKind = input.kind ?? "auto_email";
  const sendsEmail = kind === "auto_email" || kind === "manual_email";
  const { sequence, steps } = await getSequence(input.sequenceId);
  const stepZeroSubject =
    input.stepIndex === 0
      ? input.subject.trim()
      : (steps.find((s) => s.stepIndex === 0)?.subject ?? "").trim();

  // Step 0 starts the thread and carries its own subject; a later step with a
  // blank subject inherits `Re: ` + step 0's, which is what keeps the
  // follow-up in the same conversation.
  const resolvedSubject =
    input.stepIndex === 0
      ? input.subject.trim()
      : followUpSubject(input.subject, stepZeroSubject);

  // The editor's activation guard checks this once, on draft -> active, and an
  // active sequence stays editable afterwards. Without the same check here,
  // clearing step 2's body on a running sequence writes an empty body_html to
  // its hidden campaign and everybody who reaches step 2 receives a blank
  // message; clearing step 0's subject makes every inherited subject "Re: ".
  // Neither shows up anywhere until the mail has gone out.
  //
  // Enforced for an active or paused sequence only. A draft is a thing being
  // written, and refusing to save half-written wording would make it unusable.
  if ((sequence.status === "active" || sequence.status === "paused") && sendsEmail) {
    if (input.bodyHtml.trim() === "") {
      throw new Error(
        "This step has no message, and the sequence is live. Write the message before saving, " +
          "or pause and archive the sequence if you meant to stop it.",
      );
    }
    if (input.stepIndex === 0 && input.subject.trim() === "") {
      throw new Error(
        "The first step needs a subject, and the sequence is live. Every follow-up that " +
          "inherits it would go out with an empty one.",
      );
    }
  }

  const base = {
    sequence_id: input.sequenceId,
    step_index: input.stepIndex,
    delay_hours: input.delayHours,
    subject: sendsEmail ? input.subject : "",
    body_html: sendsEmail ? input.bodyHtml : "",
  };
  const withKind = { ...base, kind, note: (input.note ?? "").slice(0, 2000) };
  let { data, error } = await supabase
    .from("email_sequence_steps")
    .upsert(withKind, { onConflict: "sequence_id,step_index" })
    .select()
    .single();

  // A database that has not had 255 has no kind or note on a step. An
  // automatic email needs neither, so it is saved as it always was.
  if (error && error.code === "PGRST204" && kind === "auto_email") {
    ({ data, error } = await supabase
      .from("email_sequence_steps")
      .upsert(base, { onConflict: "sequence_id,step_index" })
      .select()
      .single());
  }

  if (error) {
    logger.error("Failed to save sequence step:", error);
    throw error;
  }

  let step = mapStepRow(data as EmailSequenceStepRow);

  // A call, a to-do or a LinkedIn reminder sends nothing, so it has no
  // hidden campaign to write: its words are the note.
  if (!sendsEmail) return step;

  if (step.campaignId) {
    await updateStepCampaign(step.campaignId, {
      name: stepCampaignName(sequence.name, step.stepIndex),
      subject: resolvedSubject,
      bodyHtml: input.bodyHtml,
    });
  } else {
    const campaign = await createCampaign({
      organizationId: sequence.organizationId,
      workspaceId: sequence.workspaceId,
      createdBy: sequence.createdBy,
      // The whole pool. See the doc comment above.
      accountId: null,
      kind: "sequence",
      name: stepCampaignName(sequence.name, step.stepIndex),
      subject: resolvedSubject,
      bodyHtml: input.bodyHtml,
    });
    // createCampaign inserts at the table's default 'draft', and
    // claim_email_batch() only claims messages whose campaign is 'sending' or
    // 'scheduled' — a step campaign left at draft would queue rows that are
    // never sent.
    await setCampaignStatus(campaign.id, "sending");

    const { error: linkError } = await supabase
      .from("email_sequence_steps")
      .update({ campaign_id: campaign.id })
      .eq("id", step.id);

    if (linkError) {
      logger.error("Failed to link a sequence step to its campaign:", linkError);
      // Put the campaign back, because nothing else ever will. These three
      // writes are not one transaction, and a failure here leaves a step that
      // cannot send (claim_sequence_enrollments() refuses a step with no
      // campaign) beside a campaign nothing points at. The step is recoverable
      // -- saving it again builds a new campaign and links that -- but each
      // retry would strand another one, and a 'sequence' campaign is invisible
      // in the Campaigns list and never finalized, so they accumulate silently
      // for ever.
      //
      // The delete is best-effort and its own failure is swallowed: the error
      // the user needs is the one below, about the step, and reporting a
      // cleanup failure instead would name the wrong problem.
      const { error: cleanupError } = await supabase
        .from("email_campaigns")
        .delete()
        .eq("id", campaign.id);
      if (cleanupError) {
        logger.error("Failed to clean up an orphaned step campaign:", cleanupError);
      }
      throw linkError;
    }

    step = { ...step, campaignId: campaign.id };
  }

  if (kind === "auto_email" && input.versionB !== undefined) {
    step = await saveVersionB(sequence, step, input, stepZeroSubject);
  }

  if (input.stepIndex === 0) {
    await reresolveInheritedSubjects(steps, resolvedSubject);
  }

  return step;
};

/**
 * Version B of an automatic email step (migration 255), on its own hidden
 * campaign so it is sent, counted and threaded exactly like version A. Null
 * takes version B off: the step goes back to sending A to everybody, and B's
 * campaign is deleted unless something was sent from it.
 */
const saveVersionB = async (
  sequence: EmailSequence,
  step: EmailSequenceStep,
  input: SaveStepInput,
  stepZeroSubject: string,
): Promise<EmailSequenceStep> => {
  const b = input.versionB;
  if (!b) {
    if (!step.campaignBId && !step.subjectB && !step.bodyHtmlB) return step;
    const { error } = await supabase
      .from("email_sequence_steps")
      .update({ campaign_b_id: null, subject_b: null, body_html_b: null, ab_winner: null })
      .eq("id", step.id);
    if (error) {
      logger.error("Failed to take version B off a step:", error);
      throw error;
    }
    if (step.campaignBId) {
      const counts = await countStepMessages([step.campaignBId]);
      if ((counts[step.campaignBId] ?? 0) === 0) {
        await supabase.from("email_campaigns").delete().eq("id", step.campaignBId);
      }
    }
    return { ...step, campaignBId: null, subjectB: null, bodyHtmlB: null, abWinner: null };
  }

  if (b.bodyHtml.trim() === "") throw new Error("Write the message for version B, or take version B off.");
  if (input.stepIndex === 0 && b.subject.trim() === "") throw new Error("Version B needs a subject.");
  const resolved = input.stepIndex === 0 ? b.subject.trim() : followUpSubject(b.subject, stepZeroSubject);
  const name = `${stepCampaignName(sequence.name, step.stepIndex)} (B)`;

  let campaignBId = step.campaignBId ?? null;
  if (campaignBId) {
    await updateStepCampaign(campaignBId, { name, subject: resolved, bodyHtml: b.bodyHtml });
  } else {
    const campaign = await createCampaign({
      organizationId: sequence.organizationId,
      workspaceId: sequence.workspaceId,
      createdBy: sequence.createdBy,
      accountId: null,
      kind: "sequence",
      name,
      subject: resolved,
      bodyHtml: b.bodyHtml,
    });
    await setCampaignStatus(campaign.id, "sending");
    campaignBId = campaign.id;
  }

  const { error } = await supabase
    .from("email_sequence_steps")
    .update({ campaign_b_id: campaignBId, subject_b: b.subject, body_html_b: b.bodyHtml })
    .eq("id", step.id);
  if (error) {
    logger.error("Failed to save version B:", error);
    throw error;
  }
  return { ...step, campaignBId, subjectB: b.subject, bodyHtmlB: b.bodyHtml };
};

/**
 * Picks the A/B winner: everybody who reaches this step from now on gets it.
 * Null goes back to splitting half and half.
 */
export const pickWinner = async (stepId: string, winner: "a" | "b" | null): Promise<void> => {
  const { error } = await supabase.from("email_sequence_steps").update({ ab_winner: winner }).eq("id", stepId);
  if (error) {
    logger.error("Failed to pick the A/B winner:", error);
    throw error;
  }
};

/**
 * Re-writes the subject on every later step that inherits step 0's — skipping
 * any step already sent to somebody, whose wording is fixed.
 *
 * `steps` is the list as it was BEFORE this save, which is what says which
 * steps had a blank subject of their own.
 */
const reresolveInheritedSubjects = async (
  steps: EmailSequenceStep[],
  stepZeroSubject: string,
): Promise<void> => {
  // Version A and version B (255) alike: each inherits when its own subject is blank.
  const campaignIds = steps.flatMap((s) => {
    if (s.stepIndex === 0) return [];
    const out: string[] = [];
    if (s.subject.trim() === "" && s.campaignId) out.push(s.campaignId);
    if ((s.subjectB ?? "").trim() === "" && s.campaignBId) out.push(s.campaignBId);
    return out;
  });
  if (campaignIds.length === 0) return;

  const counts = await countStepMessages(campaignIds);

  const inherited = followUpSubject("", stepZeroSubject);
  for (const campaignId of campaignIds) {
    if ((counts[campaignId] ?? 0) > 0) continue;
    await updateStepCampaign(campaignId, { subject: inherited });
  }
};

/**
 * Removes a step. Its hidden campaign goes with it only when nothing was ever
 * sent from it: a campaign with messages is the record of what went to whom,
 * and deleting it would take that history with it.
 */
export const deleteStep = async (stepId: string, campaignId: string | null): Promise<void> => {
  const { error } = await supabase.from("email_sequence_steps").delete().eq("id", stepId);

  if (error) {
    logger.error("Failed to delete sequence step:", error);
    throw error;
  }

  if (!campaignId) return;

  const counts = await countStepMessages([campaignId]);
  if ((counts[campaignId] ?? 0) > 0) return;

  const { error: campaignError } = await supabase
    .from("email_campaigns")
    .delete()
    .eq("id", campaignId);

  if (campaignError) {
    // The step is already gone and the leftover campaign is invisible — it is
    // excluded from the Campaigns list by kind — so this is reported and not
    // thrown: failing here would tell the user the removal failed when it did
    // not.
    logger.error("Failed to delete an unused sequence step campaign:", campaignError);
  }
};

// ── Enrollments ───────────────────────────────────────────────────────

const ENROLL_CHUNK_SIZE = 500;
/** PostgreSQL's unique_violation, which is what the one-active-enrollment
 *  index raises for an address already walking this sequence. */
const UNIQUE_VIOLATION = "23505";

/**
 * Enrolls people, starting them at step 0 due now.
 *
 * An address already active in this sequence is skipped and counted, never
 * surfaced as a failure: the partial unique index (migration 158c) is there so
 * nobody receives the same sequence twice, and re-enrolling a list that
 * overlaps an earlier one is an ordinary thing to do. Addresses already active
 * are filtered out before the insert; the per-row retry below is for the
 * narrower case of two people enrolling the same list at once.
 *
 * Suppressed addresses are deliberately NOT filtered here.
 * `claim_sequence_enrollments()` stops a suppressed enrollment itself
 * (migration 159), so the stop is recorded with a reason a person can read
 * instead of the enrollment quietly never existing.
 */
export const enroll = async (
  sequenceId: string,
  orgId: string,
  recipients: Recipient[],
): Promise<EnrollResult> => {
  const unique = dedupeRecipients(recipients);
  if (unique.length === 0) return { added: 0, skipped: 0 };

  const { data: activeRows, error: activeError } = await supabase
    .from("email_sequence_enrollments")
    .select("to_email")
    .eq("sequence_id", sequenceId)
    .in("status", ["active", "paused"]);

  if (activeError) {
    logger.error("Failed to load existing enrollments:", activeError);
    throw activeError;
  }

  const alreadyActive = new Set(
    ((activeRows ?? []) as { to_email: string }[]).map((r) => normalizeEmail(r.to_email)),
  );

  const fresh = unique.filter((r) => !alreadyActive.has(normalizeEmail(r.email)));
  let skipped = unique.length - fresh.length;
  let added = 0;

  let withTimeZone = true;
  const toRow = (r: Recipient) => ({
    sequence_id: sequenceId,
    organization_id: orgId,
    contact_id: r.contactId ?? null,
    to_email: r.email,
    to_name: r.name ?? null,
    merge_data: r.mergeData ?? {},
    current_step: 0,
    next_due_at: new Date().toISOString(),
    // The person's own time zone, when the list has one (255). Only written
    // when known, so a database without the column takes the rest as before.
    ...(withTimeZone && timeZoneOf(r.mergeData) ? { time_zone: timeZoneOf(r.mergeData) } : {}),
  });

  for (let i = 0; i < fresh.length; i += ENROLL_CHUNK_SIZE) {
    const chunk = fresh.slice(i, i + ENROLL_CHUNK_SIZE);
    let { error } = await supabase.from("email_sequence_enrollments").insert(chunk.map(toRow));
    if (error && error.code === "PGRST204" && withTimeZone) {
      withTimeZone = false;
      ({ error } = await supabase.from("email_sequence_enrollments").insert(chunk.map(toRow)));
    }

    if (!error) {
      added += chunk.length;
      continue;
    }

    if (error.code !== UNIQUE_VIOLATION) {
      logger.error("Failed to enroll recipients:", error);
      throw error;
    }

    // One address in the chunk was enrolled between the read above and this
    // insert, and the whole statement was rejected with it. Retry the chunk a
    // row at a time so the rest still go in.
    for (const recipient of chunk) {
      const { error: rowError } = await supabase
        .from("email_sequence_enrollments")
        .insert(toRow(recipient));

      if (!rowError) added += 1;
      else if (rowError.code === UNIQUE_VIOLATION) skipped += 1;
      else {
        logger.error("Failed to enroll a recipient:", rowError);
        throw rowError;
      }
    }
  }

  return { added, skipped };
};

export const listEnrollments = async (sequenceId: string): Promise<EmailEnrollment[]> => {
  const { data, error } = await supabase
    .from("email_sequence_enrollments")
    .select("*")
    .eq("sequence_id", sequenceId)
    .order("created_at", { ascending: false });

  if (error) {
    logger.error("Failed to list sequence enrollments:", error);
    throw error;
  }

  return ((data ?? []) as EmailEnrollmentRow[]).map(mapEnrollmentRow);
};

/**
 * Stops one enrollment by hand. An UPDATE, not a DELETE: migration 158c grants
 * no delete on this table deliberately — an enrollment is the record of what
 * was sent to somebody and why it stopped, which is what a complaint is
 * answered with. `next_due_at` is cleared so the materializer's
 * `next_due_at <= now()` claim can never pick it up again.
 */
export const stopEnrollment = async (id: string): Promise<void> => {
  // Through the database function, never as a direct UPDATE here.
  //
  // A direct update sets the enrollment's status and nothing else, and
  // stopping an enrollment is only half of stopping a sequence: the step that
  // has already been materialized is an ordinary queued email_messages row,
  // and claim_email_batch() has no idea what an enrollment is. So an operator
  // who stopped somebody whose next step was already queued would have had it
  // delivered anyway -- hours or days later, because the send window and the
  // warmup allowance are what hold a sequence step in the queue.
  //
  // And it was unrecoverable. Once the status reads 'stopped', a later reply
  // or bounce for that address finds nothing to stop, so its cancel matches
  // nothing either, and the message goes out.
  //
  // stop_enrollment_by_member() checks membership and then calls the one
  // definition of what stopping means, which stops and cancels in a single
  // statement. It has to be a definer function: `authenticated` has no UPDATE
  // on email_messages at all, by design.
  const { error } = await supabase.rpc("stop_enrollment_by_member", {
    p_enrollment: id,
  });

  if (error) {
    logger.error("Failed to stop enrollment:", error);
    throw error;
  }
};

// ── The numbers (migration 255) ───────────────────────────────────────

/** One sequence's row on the list: its people and what its emails did. */
export interface SequenceStats {
  steps: number;
  people: number;
  active: number;
  paused: number;
  finished: number;
  replied: number;
  bounced: number;
  unsubscribed: number;
  /** Ended early for any other reason: by hand, a meeting, a CRM step, a failure. */
  stopped: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  repliedMessages: number;
}

/** What one step (or one version of it) did. */
export interface StepNumbers {
  sent: number;
  delivered: number;
  opened: number;
  /** Opened by a mail client or scanner on its own; never added to `opened`. */
  openedAuto: number;
  clicked: number;
  replied: number;
  bounced: number;
  unsubscribed: number;
}

export interface StepStats {
  total: StepNumbers;
  a?: StepNumbers;
  b?: StepNumbers;
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const emptyNumbers = (): StepNumbers => ({
  sent: 0, delivered: 0, opened: 0, openedAuto: 0, clicked: 0, replied: 0, bounced: 0, unsubscribed: 0,
});

/**
 * The list's numbers for every sequence in one call, keyed by sequence id.
 * Null when the database cannot answer (it has not had 255 yet): the list
 * then falls back to the older counts rather than showing nothing.
 */
export const listSequenceStats = async (
  orgId: string,
  workspaceId: string | null,
): Promise<Record<string, SequenceStats> | null> => {
  const { data, error } = await supabase.rpc("email_sequence_list_stats", {
    p_org: orgId,
    p_workspace: workspaceId,
  });
  if (error) {
    logger.error("Failed to read sequence numbers:", error);
    return null;
  }
  const out: Record<string, SequenceStats> = {};
  for (const r of (data ?? []) as Array<Record<string, unknown>>) {
    out[String(r.sequence_id)] = {
      steps: num(r.steps), people: num(r.people), active: num(r.active), paused: num(r.paused),
      finished: num(r.finished), replied: num(r.replied), bounced: num(r.bounced),
      unsubscribed: num(r.unsubscribed), stopped: num(r.stopped), sent: num(r.sent),
      delivered: num(r.delivered), opened: num(r.opened), clicked: num(r.clicked),
      repliedMessages: num(r.replied_messages),
    };
  }
  return out;
};

/**
 * Each step's numbers, keyed by step index, with a version A and B where the
 * step is an A/B test. Empty rather than failing: the numbers annotate an
 * editor that works without them.
 */
export const listStepStats = async (sequenceId: string): Promise<Record<number, StepStats>> => {
  const out: Record<number, StepStats> = {};
  try {
    const { data, error } = await supabase.rpc("email_sequence_step_stats", { p_sequence: sequenceId });
    if (error) {
      logger.error("Failed to read step numbers:", error);
      return out;
    }
    for (const r of (data ?? []) as Array<Record<string, unknown>>) {
      const idx = num(r.step_index);
      const n: StepNumbers = {
        sent: num(r.sent), delivered: num(r.delivered), opened: num(r.opened), openedAuto: num(r.opened_auto),
        clicked: num(r.clicked), replied: num(r.replied), bounced: num(r.bounced), unsubscribed: num(r.unsubscribed),
      };
      const step = out[idx] ?? { total: emptyNumbers() };
      if (r.variant === "b") step.b = n; else step.a = n;
      (Object.keys(n) as Array<keyof StepNumbers>).forEach((k) => { step.total[k] += n[k]; });
      out[idx] = step;
    }
  } catch (err) {
    logger.error("Failed to read step numbers:", err);
  }
  return out;
};

// ── Many people at once (migration 255) ───────────────────────────────

const manyPeople = async (fn: string, ids: string[]): Promise<number> => {
  if (ids.length === 0) return 0;
  const { data, error } = await supabase.rpc(fn, { p_ids: ids });
  if (error) {
    logger.error(`Failed to run ${fn}:`, error);
    throw error;
  }
  return num(data);
};

/** Holds these people where they are. A step already waiting to go is taken back and sent after the pick-up. */
export const pauseEnrollments = (ids: string[]): Promise<number> => manyPeople("pause_sequence_enrollments", ids);

/** Picks these people up again where they were. */
export const resumeEnrollments = (ids: string[]): Promise<number> => manyPeople("resume_sequence_enrollments", ids);

/** Takes these people out of the sequence for good ("Stopped by hand"). */
export const removeEnrollments = (ids: string[]): Promise<number> => manyPeople("stop_sequence_enrollments", ids);
