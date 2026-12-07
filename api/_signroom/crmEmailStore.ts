import type { SupabaseClient } from "@supabase/supabase-js";
import { StoreError } from "./errors.js";
import type { MailboxRow } from "./mailbox/store.js";

/**
 * Database access for the CRM's own email (migration 244): its extra
 * mailboxes, its settings, how each mailbox's answers are read, and the
 * answers themselves. Always with the service role and always filtered by
 * the workspace id. store.ts exposes these as Store methods; fakeStore.ts keeps
 * the same rows in memory.
 */

/** A mailbox of the CRM: 'oauth' (Google or Microsoft), 'main' (sr_mailboxes) or the id of an sr_crm_mailboxes row. */
export type MailboxRef = string;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isMailboxRef = (v: unknown): v is MailboxRef => v === "oauth" || v === "main" || (typeof v === "string" && UUID.test(v));

/** One more SMTP mailbox of a workspace (sr_crm_mailboxes): the columns of sr_mailboxes, with its own id. */
export type CrmMailboxRow = MailboxRow & { id: string; created_at: string };

/** The CRM's email settings of one workspace (sr_crm_email_settings). */
export type CrmEmailSettings = {
  /** The mailbox CRM email goes from; null: the rule of before (Google or Microsoft, else the first mailbox). */
  defaultMailbox: MailboxRef | null;
  signature: string;
  /** Emails to leads a day. */
  dailyLimit: number;
  /** Off: emails to leads go at any time. */
  hoursOn: boolean;
  timeZone: string;
  /** 1 (Monday) .. 7 (Sunday). */
  days: number[];
  startHour: number;
  /** The hour the sending stops (exclusive), 1..24. */
  endHour: number;
};

/** How one mailbox's answers are read (sr_crm_mailbox_reading). IMAP columns only for an SMTP mailbox; an empty password means "the SMTP password". */
export type MailboxReadingRow = {
  workspace_id: string;
  mailbox: MailboxRef;
  imap_host: string | null;
  imap_port: number | null;
  imap_username: string | null;
  imap_password_enc: string | null;
  checked_at: string | null;
  last_error: string | null;
};

/** A lead email still waiting for its answer: who it went to, and when. */
export type OpenLeadEmail = { address: string; sentAt: string };
/** One answer read in a CRM mailbox, as it is recorded. */
export type MailboxReply = { workspaceId: string; mailbox: MailboxRef; address: string; at: string; subject: string; body: string };

export const CRM_MAILBOXES = "sr_crm_mailboxes";
export const CRM_SETTINGS = "sr_crm_email_settings";
export const CRM_READING = "sr_crm_mailbox_reading";
const MAILBOX_COLUMNS = "id, workspace_id, provider, host, port, security, username, from_email, password_enc, verified_at, last_error, created_at";
const READING_COLUMNS = "workspace_id, mailbox, imap_host, imap_port, imap_username, imap_password_enc, checked_at, last_error";

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new StoreError(r.error.message);
  return r.data;
};

export async function listCrmMailboxes(sb: SupabaseClient, workspaceId: string): Promise<CrmMailboxRow[]> {
  const data = must(await sb.from(CRM_MAILBOXES).select(MAILBOX_COLUMNS).eq("workspace_id", workspaceId).order("created_at", { ascending: true }));
  return (data ?? []) as unknown as CrmMailboxRow[];
}

export async function insertCrmMailbox(sb: SupabaseClient, row: CrmMailboxRow & { updated_at: string }): Promise<void> {
  must(await sb.from(CRM_MAILBOXES).insert(row));
}

/** Like markMailbox (mailbox/store.ts): only the very row that was checked, password included. */
export async function markCrmMailbox(sb: SupabaseClient, checked: CrmMailboxRow, patch: { verified_at: string | null; last_error: string | null }): Promise<boolean> {
  const data = must(
    await sb.from(CRM_MAILBOXES).update(patch).eq("workspace_id", checked.workspace_id).eq("id", checked.id).eq("password_enc", checked.password_enc).select("id"),
  ) as unknown[] | null;
  return (data?.length ?? 0) > 0;
}

export async function deleteCrmMailbox(sb: SupabaseClient, workspaceId: string, id: string): Promise<void> {
  must(await sb.from(CRM_MAILBOXES).delete().eq("workspace_id", workspaceId).eq("id", id));
}

type SettingsRow = {
  default_mailbox: string | null;
  signature: string | null;
  daily_limit: number | null;
  hours_on: boolean | null;
  time_zone: string | null;
  days: number[] | null;
  start_hour: number | null;
  end_hour: number | null;
};

export async function loadCrmEmailSettings(sb: SupabaseClient, workspaceId: string): Promise<CrmEmailSettings | null> {
  const r = must(
    await sb.from(CRM_SETTINGS).select("default_mailbox, signature, daily_limit, hours_on, time_zone, days, start_hour, end_hour").eq("workspace_id", workspaceId).maybeSingle(),
  ) as SettingsRow | null;
  if (!r) return null;
  return {
    defaultMailbox: isMailboxRef(r.default_mailbox) ? r.default_mailbox : null,
    signature: r.signature ?? "",
    dailyLimit: r.daily_limit ?? 200,
    hoursOn: !!r.hours_on,
    timeZone: r.time_zone || "Europe/London",
    days: Array.isArray(r.days) && r.days.length ? r.days.map(Number) : [1, 2, 3, 4, 5],
    startHour: r.start_hour ?? 9,
    endHour: r.end_hour ?? 17,
  };
}

export async function saveCrmEmailSettings(sb: SupabaseClient, workspaceId: string, s: CrmEmailSettings): Promise<void> {
  must(
    await sb.from(CRM_SETTINGS).upsert(
      {
        workspace_id: workspaceId,
        default_mailbox: s.defaultMailbox,
        signature: s.signature,
        daily_limit: s.dailyLimit,
        hours_on: s.hoursOn,
        time_zone: s.timeZone,
        days: s.days,
        start_hour: s.startHour,
        end_hour: s.endHour,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "workspace_id" },
    ),
  );
}

export async function listMailboxReading(sb: SupabaseClient, workspaceId: string): Promise<MailboxReadingRow[]> {
  const data = must(await sb.from(CRM_READING).select(READING_COLUMNS).eq("workspace_id", workspaceId));
  return (data ?? []) as unknown as MailboxReadingRow[];
}

export async function saveMailboxReading(sb: SupabaseClient, row: MailboxReadingRow): Promise<void> {
  must(await sb.from(CRM_READING).upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: "workspace_id,mailbox" }));
}

/** When a mailbox was last read and what went wrong; the row is made when there is none (a Google or Microsoft mailbox has no IMAP details). */
export async function markMailboxReading(sb: SupabaseClient, workspaceId: string, mailbox: MailboxRef, patch: { checked_at: string; last_error: string | null }): Promise<void> {
  const updated = must(await sb.from(CRM_READING).update(patch).eq("workspace_id", workspaceId).eq("mailbox", mailbox).select("mailbox")) as unknown[] | null;
  if ((updated?.length ?? 0) > 0) return;
  must(await sb.from(CRM_READING).insert({ workspace_id: workspaceId, mailbox, ...patch }));
}

export async function deleteMailboxReading(sb: SupabaseClient, workspaceId: string, mailbox: MailboxRef): Promise<void> {
  must(await sb.from(CRM_READING).delete().eq("workspace_id", workspaceId).eq("mailbox", mailbox));
}

/** Emails to leads that went out (or are going out) since `since`, of the given purposes. A failed one does not count. */
export async function countCrmSends(sb: SupabaseClient, workspaceId: string, purposes: readonly string[], since: string): Promise<number> {
  const r = await sb
    .from("sr_deliveries")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .in("purpose", [...purposes])
    .neq("status", "failed")
    .gte("created_at", since);
  if (r.error) throw new StoreError(r.error.message);
  return r.count ?? 0;
}

const PAGE = 500;

/** The CRM mailboxes that sent lead emails still waiting for an answer, since `since`: what the reading run looks at. */
export async function crmReadTargets(sb: SupabaseClient, since: string): Promise<Array<{ workspaceId: string; mailbox: MailboxRef }>> {
  const data = must(
    await sb.from("crm_lead_emails").select("workspace_id, from_mailbox").is("replied_at", null).not("from_mailbox", "is", null).gte("sent_at", since).limit(PAGE),
  ) as Array<{ workspace_id: string; from_mailbox: string }> | null;
  const seen = new Map<string, { workspaceId: string; mailbox: MailboxRef }>();
  for (const r of data ?? []) if (isMailboxRef(r.from_mailbox)) seen.set(`${r.workspace_id}|${r.from_mailbox}`, { workspaceId: r.workspace_id, mailbox: r.from_mailbox });
  return [...seen.values()];
}

/** The addresses one CRM mailbox wrote to since `since` and has had no answer from, each with its earliest such email. */
export async function openLeadEmails(sb: SupabaseClient, workspaceId: string, mailbox: MailboxRef, since: string, limit: number): Promise<OpenLeadEmail[]> {
  const data = must(
    await sb
      .from("crm_lead_emails")
      .select("to_email, sent_at")
      .eq("workspace_id", workspaceId)
      .eq("from_mailbox", mailbox)
      .is("replied_at", null)
      .gte("sent_at", since)
      .order("sent_at", { ascending: true })
      .limit(PAGE),
  ) as Array<{ to_email: string; sent_at: string }> | null;
  const first = new Map<string, string>();
  for (const r of data ?? []) {
    const address = String(r.to_email ?? "").trim().toLowerCase();
    if (address && !first.has(address)) first.set(address, r.sent_at);
  }
  return [...first.entries()].slice(0, limit).map(([address, sentAt]) => ({ address, sentAt }));
}

export async function recordCrmMailboxReply(sb: SupabaseClient, r: MailboxReply): Promise<string | null> {
  const out = await sb.rpc("record_crm_mailbox_reply", {
    p_workspace: r.workspaceId,
    p_mailbox: r.mailbox,
    p_address: r.address,
    p_at: r.at,
    p_subject: r.subject,
    p_body: r.body,
  });
  if (out.error) throw new StoreError(out.error.message);
  return typeof out.data === "string" ? out.data : null;
}
