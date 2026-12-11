import type { SupabaseClient } from "@supabase/supabase-js";
import type { NewReplyLabel, ReplyLabelStore, ReplyToLabel, StoredReplyLabel } from "./replyLabels.js";
import { isReplyLabel, type ReplySource } from "./shared/replyLabels.js";

/**
 * The labels of replies in the database (migration 276), read and written with
 * the server's own key. Who may ask is decided before anything here is called
 * (replyLabels.ts).
 */

type Row = Record<string, unknown>;
type Failure = { code?: string; message?: string } | null;

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const orNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** True when a read failed only because migration 276 has not been run. */
export function tablesMissing(error: Failure): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205" || error.code === "PGRST202") return true;
  return /email_reply_label|reply_labels_waiting/.test(error.message ?? "") && /does not exist|could not find|schema cache/i.test(error.message ?? "");
}

function must<T>(res: { data: T; error: Failure }): T {
  if (res.error) throw new Error(`reply labels: ${res.error.code ?? "database error"}`);
  return res.data;
}

const keyColumn = (source: ReplySource): "event_id" | "crm_reply_id" => (source === "campaign" ? "event_id" : "crm_reply_id");

const LABEL_COLUMNS = "organization_id, workspace_id, source, event_id, crm_reply_id, contact_id, address, label, set_by, quote, reply_at, suppressed_at, labelled_at";

function labelOf(r: Row): StoredReplyLabel | null {
  const source: ReplySource = r.source === "crm" ? "crm" : "campaign";
  if (!isReplyLabel(r.label)) return null;
  return {
    source,
    replyId: text(source === "crm" ? r.crm_reply_id : r.event_id),
    label: r.label,
    setBy: r.set_by === "person" ? "person" : "ai",
    quote: orNull(r.quote),
    suppressedAt: orNull(r.suppressed_at),
    labelledAt: text(r.labelled_at),
    replyAt: orNull(r.reply_at),
    contactId: orNull(r.contact_id),
    organizationId: text(r.organization_id),
    workspaceId: orNull(r.workspace_id),
    address: text(r.address),
  };
}

const rowOf = (l: NewReplyLabel): Row => ({
  organization_id: l.reply.organizationId,
  workspace_id: l.reply.workspaceId,
  source: l.reply.source,
  [keyColumn(l.reply.source)]: l.reply.id,
  contact_id: l.reply.contactId,
  address: l.reply.address.slice(0, 320),
  label: l.label,
  set_by: l.setBy,
  set_by_user: l.userId,
  quote: l.quote,
  reply_at: l.reply.at || null,
  labelled_at: l.at,
  updated_at: l.at,
});

export function replyLabelStore(sb: SupabaseClient): ReplyLabelStore {
  let known = false;

  async function label(source: ReplySource, id: string): Promise<StoredReplyLabel | null> {
    const found = must(await sb.from("email_reply_labels").select(LABEL_COLUMNS).eq(keyColumn(source), id).maybeSingle());
    return found ? labelOf(found as Row) : null;
  }

  /** An answer to a campaign or sequence email, with the workspace of that campaign. Automatic answers are not replies to label. */
  async function campaignReply(id: string): Promise<ReplyToLabel | null> {
    const event = must(await sb.from("email_inbox_events").select("id, organization_id, kind, address, message_id, created_at").eq("id", id).maybeSingle()) as Row | null;
    if (!event || event.kind !== "reply" || !event.message_id) return null;
    const message = must(await sb.from("email_messages").select("campaign_id, contact_id").eq("id", text(event.message_id)).maybeSingle()) as Row | null;
    if (!message) return null;
    const [campaign, words] = await Promise.all([
      sb.from("email_campaigns").select("workspace_id").eq("id", text(message.campaign_id)).maybeSingle(),
      sb.from("email_reply_texts").select("subject, body_text").eq("event_id", id).maybeSingle(),
    ]);
    const c = must(campaign) as Row | null;
    if (!c) return null;
    // The words are an extra (217): a reply without them can still be labelled by hand.
    const w = words.error ? null : (words.data as Row | null);
    return {
      source: "campaign", id, organizationId: text(event.organization_id), workspaceId: orNull(c.workspace_id), contactId: orNull(message.contact_id),
      address: text(event.address), subject: text(w?.subject), body: text(w?.body_text), at: text(event.created_at),
    };
  }

  async function crmReply(id: string): Promise<ReplyToLabel | null> {
    const found = await sb.from("crm_email_replies").select("id, organization_id, workspace_id, contact_id, address, subject, body_text, received_at, created_at").eq("id", id).maybeSingle();
    // A database without the CRM's answers (236) has none to label.
    if (found.error && (found.error.code === "42P01" || found.error.code === "PGRST205")) return null;
    const r = must(found) as Row | null;
    if (!r) return null;
    return {
      source: "crm", id, organizationId: text(r.organization_id), workspaceId: orNull(r.workspace_id), contactId: orNull(r.contact_id),
      address: text(r.address), subject: text(r.subject), body: text(r.body_text), at: text(r.received_at) || text(r.created_at),
    };
  }

  return {
    async ready() {
      if (known) return true;
      const probe = await sb.from("email_reply_label_settings").select("workspace_id").limit(1);
      if (probe.error) {
        if (tablesMissing(probe.error)) return false;
        must(probe);
      }
      known = true;
      return true;
    },

    async settings(workspaceId) {
      const found = must(await sb.from("email_reply_label_settings").select("enabled, enabled_at").eq("workspace_id", workspaceId).maybeSingle()) as Row | null;
      return { enabled: found?.enabled === true, enabledAt: orNull(found?.enabled_at) };
    },

    async saveSettings(s) {
      const before = must(await sb.from("email_reply_label_settings").select("enabled, enabled_at").eq("workspace_id", s.workspaceId).maybeSingle()) as Row | null;
      // Turned on again after being off: counted from now. Still on: since when it was.
      const enabledAt = s.enabled ? (before?.enabled === true && before.enabled_at ? text(before.enabled_at) : s.at) : null;
      must(
        await sb.from("email_reply_label_settings").upsert(
          { workspace_id: s.workspaceId, organization_id: s.organizationId, enabled: s.enabled, enabled_at: enabledAt, updated_by: s.userId, updated_at: s.at },
          { onConflict: "workspace_id" },
        ),
      );
    },

    async switchedOn() {
      const rows = (must(await sb.from("email_reply_label_settings").select("workspace_id, organization_id, enabled_at").eq("enabled", true).not("enabled_at", "is", null).order("updated_at", { ascending: true }).limit(500)) ?? []) as Row[];
      return rows.map((r) => ({ workspaceId: text(r.workspace_id), organizationId: text(r.organization_id), enabledAt: text(r.enabled_at) }));
    },

    async waiting(workspaceId, since, limit) {
      const rows = (must(await sb.rpc("reply_labels_waiting", { p_workspace: workspaceId, p_since: since, p_limit: limit })) ?? []) as Row[];
      return rows
        .map((r): ReplyToLabel => ({
          source: r.source === "crm" ? "crm" : "campaign", id: text(r.reply_id), organizationId: text(r.organization_id), workspaceId: orNull(r.workspace_id),
          contactId: orNull(r.contact_id), address: text(r.address), subject: text(r.subject), body: text(r.body_text), at: text(r.reply_at),
        }))
        .filter((r) => r.id)
        .sort((a, b) => a.at.localeCompare(b.at))
        .slice(0, limit);
    },

    reply: (source, id) => (source === "crm" ? crmReply(id) : campaignReply(id)),
    label,

    async addLabel(l) {
      // The reply's own column is unique: a label that is there stays, whoever wrote it.
      must(await sb.from("email_reply_labels").upsert(rowOf(l), { onConflict: keyColumn(l.reply.source), ignoreDuplicates: true }));
      const now = await label(l.reply.source, l.reply.id);
      if (!now) throw new Error("reply labels: the label was not kept");
      return now;
    },

    async setLabel(l) {
      // suppressed_at is not in the row: what was written there stays.
      must(await sb.from("email_reply_labels").upsert(rowOf(l), { onConflict: keyColumn(l.reply.source) }));
      const now = await label(l.reply.source, l.reply.id);
      if (!now) throw new Error("reply labels: the label was not kept");
      return now;
    },

    async suppress(organizationId, address) {
      // An address already on the list keeps the reason it has (a bounce stays a bounce).
      must(await sb.from("email_suppressions").upsert({ organization_id: organizationId, email: address, reason: "unsubscribed" }, { onConflict: "organization_id,email", ignoreDuplicates: true }));
      // The list alone stops the mail; this also ends the sequences at that address, as the unsubscribe link does.
      const stopped = await sb.rpc("stop_enrollments_for_address", { p_org: organizationId, p_address: address, p_reason: "unsubscribed" });
      if (stopped.error) console.error("[automation] sequences were not stopped for an unsubscribe reply", stopped.error.code ?? "unknown");
      return true;
    },

    async markSuppressed(source, id, at) {
      must(await sb.from("email_reply_labels").update({ suppressed_at: at, updated_at: at }).eq(keyColumn(source), id));
    },
  };
}
