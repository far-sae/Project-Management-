import type { SupabaseClient } from "@supabase/supabase-js";
import { brandText, escapeHtml, serviceEmailHtml } from "../_lib/appBrand";
import { decryptSecret } from "../_lib/crypto";
import { orgRoleOf } from "../_signroom/context.js";
import { siteOrigin } from "../_signroom/host/admin.js";
import { spend, userLimitKey } from "../_signroom/host/rateLimit.js";
import type { Notice, NoticeProject, SlackDeps, SlackLink, SlackStore } from "./slack.js";
import { SUPPORT_LIMIT_PER_HOUR, isAddress, type SupportDeps, type SupportMail } from "./support.js";

/** What the connectors read and write, on the service key (the server only). */

type Row = Record<string, any>;
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const SLACK_TIMEOUT_MS = 15_000;
const MAIL_TIMEOUT_MS = 20_000;
const NOTICE_TRIES = 5;

export function slackStore(sb: SupabaseClient, tokenKey: string | undefined): SlackStore {
  return {
    async ready() {
      const { error } = await sb.from("integrations").select("id").limit(1);
      return !error;
    },

    async orgRole(organizationId, userId) {
      const { data, error } = await sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle();
      if (error) throw new Error(`organizations: ${error.code ?? ""}`);
      return data ? orgRoleOf(data as Row, userId) : null;
    },

    async link(organizationId): Promise<SlackLink | null> {
      const { data, error } = await sb.from("integrations").select("id, user_id, metadata, access_token_encrypted").eq("org_id", organizationId).eq("provider", "slack").eq("status", "active").order("updated_at", { ascending: false }).limit(1);
      const r = !error ? (data as Row[] | null)?.[0] : undefined;
      if (!r) return null;
      const meta = (r.metadata ?? {}) as Row;
      let token: string | null = null;
      if (tokenKey && r.access_token_encrypted) {
        try {
          token = await decryptSecret(String(r.access_token_encrypted), tokenKey);
        } catch {
          token = null;
        }
      }
      return { id: r.id, userId: text(r.user_id), teamName: text(meta.team_name) || "Slack", channelId: text(meta.channel_id) || null, channelName: text(meta.channel_name) || null, token };
    },

    async setChannel(linkId, channel) {
      const { data, error } = await sb.from("integrations").select("metadata").eq("id", linkId).maybeSingle();
      if (error || !data) throw new Error("integrations: not found");
      const metadata = { ...((data as Row).metadata ?? {}), channel_id: channel.id, channel_name: channel.name };
      const up = await sb.from("integrations").update({ metadata, updated_at: new Date().toISOString() }).eq("id", linkId);
      if (up.error) throw new Error(`integrations: ${up.error.code ?? ""}`);
    },

    async revoke(linkId) {
      const up = await sb.from("integrations").update({ status: "revoked", updated_at: new Date().toISOString() }).eq("id", linkId);
      if (up.error) throw new Error(`integrations: ${up.error.code ?? ""}`);
    },

    async pending(limit): Promise<Notice[]> {
      const since = new Date(Date.now() - 86_400_000).toISOString();
      // Before migration 247 the table is not there: nothing waits.
      const { data, error } = await sb.from("slack_notices").select("id, organization_id, kind, project_id, task_id, detail").is("sent_at", null).lt("tries", NOTICE_TRIES).gte("created_at", since).order("created_at", { ascending: true }).limit(limit);
      if (error) return [];
      return ((data as Row[] | null) ?? []).map((r) => ({ id: r.id, organizationId: r.organization_id, kind: text(r.kind), projectId: r.project_id ?? null, taskId: r.task_id ?? null, detail: (r.detail ?? {}) as Record<string, unknown> }));
    },

    async projects(ids) {
      const out = new Map<string, NoticeProject>();
      if (ids.length === 0) return out;
      const { data } = await sb.from("projects").select("project_id, name, columns").in("project_id", ids.slice(0, 200));
      for (const r of (data as Row[] | null) ?? []) {
        const columns = (Array.isArray(r.columns) && r.columns.length ? r.columns : DEFAULT_COLUMNS).filter((c: Row) => c && typeof c.id === "string").map((c: Row) => ({ id: String(c.id), title: text(c.title) || String(c.id) }));
        out.set(String(r.project_id), { name: text(r.name) || "Project", columns });
      }
      return out;
    },

    async finish(id, ok, error) {
      if (ok) {
        await sb.from("slack_notices").update({ sent_at: new Date().toISOString(), error: null }).eq("id", id);
        return;
      }
      // Nowhere to send it: put aside at once. Slack said no: tried again a few times, then put aside.
      if (error === "no channel") {
        await sb.from("slack_notices").update({ tries: NOTICE_TRIES, error }).eq("id", id);
        return;
      }
      const { data } = await sb.from("slack_notices").select("tries").eq("id", id).maybeSingle();
      await sb.from("slack_notices").update({ tries: Number((data as Row | null)?.tries ?? 0) + 1, error: error ?? "failed" }).eq("id", id);
    },
  };
}

/** The columns a project has when it never chose its own (src/types/task.ts DEFAULT_COLUMNS). */
const DEFAULT_COLUMNS = [
  { id: "undefined", title: "Undefined task" },
  { id: "todo", title: "To-do" },
  { id: "inprogress", title: "On-Progress" },
  { id: "done", title: "Done" },
  { id: "needreview", title: "Need review" },
];

/** One call to Slack's Web API, sent as a form (every method takes that). */
export async function slackApi(method: string, token: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) form.set(k, String(v));
  const res = await fetch(`https://slack.com/api/${encodeURIComponent(method)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
  });
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, error: `http_${res.status}` };
  }
}

export function slackDeps(sb: SupabaseClient): SlackDeps {
  return { store: slackStore(sb, (process.env.INTEGRATION_TOKEN_KEY ?? "").trim() || undefined), api: slackApi, site: siteOrigin() ?? "" };
}

// ── Contact us ─────────────────────────────────────────────────────────────

/** The people who run the site: APP_OWNER_USER_IDS, or VITE_APP_OWNER_USER_IDS as the page has it. */
export function appOwnerIds(env: Record<string, string | undefined> = process.env): string[] {
  const raw = (env.APP_OWNER_USER_IDS ?? "").trim() || (env.VITE_APP_OWNER_USER_IDS ?? "").trim();
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * The platform's own sending address, as the documents server works it out
 * (api/_signroom/mail.ts mailFrom): SIGNROOM_MAIL_FROM, else documents@ the
 * site's own domain. Kept here in a few lines so this function does not load
 * the whole documents mailer.
 */
export function platformFrom(configured: string | undefined, site: string | null): string | null {
  const raw = (configured ?? "").trim();
  if (raw) {
    const m = /<([^<>]+)>\s*$/.exec(raw);
    const address = (m ? m[1] : raw).trim().toLowerCase();
    return isAddress(address) ? address : null;
  }
  if (!site) return null;
  try {
    const host = new URL(site).hostname.toLowerCase().replace(/^www\./, "");
    return host.includes(".") && isAddress(`documents@${host}`) ? `documents@${host}` : null;
  } catch {
    return null;
  }
}

/**
 * Sends a plain email from the platform's own address (the one the support form uses), through Resend.
 * True when it was handed over; false when it could not be (not set up, refused, unreachable).
 * It is the app's own email, so it goes in TaskCalendar's layout (../_lib/appBrand): the words escaped in the
 * card, and the same words as text with the footer line.
 */
export async function sendPlatformMail(m: { to: string[]; subject: string; text: string; replyTo?: string }, sender = "TaskCalendar"): Promise<boolean> {
  const key = (process.env.RESEND_API_KEY ?? "").trim();
  const from = platformFrom(process.env.SIGNROOM_MAIL_FROM, siteOrigin());
  if (!key || !from || m.to.length === 0) return false;
  const html = serviceEmailHtml({ title: m.subject, contentHtml: `<div>${escapeHtml(m.text).replace(/\r\n|\r|\n/g, "<br>")}</div>` });
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `"${sender}" <${from}>`, to: m.to, ...(m.replyTo ? { reply_to: m.replyTo } : {}), subject: m.subject, text: brandText(m.text, { kind: "service" }), html }),
      signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
    });
    await res.text();
    if (!res.ok) console.error("[mail] Resend refused", res.status);
    return res.ok;
  } catch (e) {
    console.error("[mail] Resend unreachable", e instanceof Error ? e.name : "error");
    return false;
  }
}

const sendThroughResend = (m: SupportMail): Promise<boolean> => sendPlatformMail(m, "TaskCalendar support form");

export function supportDeps(sb: SupabaseClient): SupportDeps {
  return {
    supportEmail: process.env.SUPPORT_EMAIL,
    ownerIds: appOwnerIds(),
    emailOf: async (userId) => {
      const { data, error } = await sb.auth.admin.getUserById(userId);
      return error ? null : data?.user?.email ?? null;
    },
    spend: (userId) => spend(sb, "support-message", userLimitKey(userId), SUPPORT_LIMIT_PER_HOUR, 60),
    send: sendThroughResend,
  };
}
