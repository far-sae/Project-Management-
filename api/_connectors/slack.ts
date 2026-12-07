import type { OrgRole } from "../_signroom/context.js";

/**
 * Slack for an organisation ("TaskCalendar app in Slack"):
 *
 *   - Connecting is the existing OAuth pair of edge functions (oauth-start,
 *     oauth-callback; provider "slack"), which keeps the bot token encrypted
 *     in the `integrations` table, one row for the organisation.
 *   - Here: what the Connectors card shows, the channels to choose from, the
 *     channel chosen for notices, and disconnecting. Only the owner and admins
 *     change anything; every member may see what is connected.
 *   - Notices: the database writes one row in slack_notices when a task is
 *     made, moves to another status or gets other people, and when a project
 *     is made (migration 247). runNotices sends the waiting ones to the chosen
 *     channel; Vercel's cron calls it every minute.
 *   - The slash command (/taskcalendar add <task> in <project>) is answered by
 *     the slack-events edge function, which can read Slack's signature.
 */

export type SlackLink = { id: string; userId: string; teamName: string; channelId: string | null; channelName: string | null; token: string | null };
export type NoticeKind = "task_created" | "task_moved" | "task_assigned" | "project_created";
export type Notice = { id: string; organizationId: string; kind: NoticeKind | string; projectId: string | null; taskId: string | null; detail: Record<string, unknown> };
export type NoticeProject = { name: string; columns: Array<{ id: string; title: string }> };

export interface SlackStore {
  /** False until the tables exist (057 for integrations, 247 for notices). */
  ready(): Promise<boolean>;
  orgRole(organizationId: string, userId: string): Promise<OrgRole | null>;
  /** The organisation's live Slack connection, with its token read; null when none. */
  link(organizationId: string): Promise<SlackLink | null>;
  setChannel(linkId: string, channel: { id: string; name: string }): Promise<void>;
  revoke(linkId: string): Promise<void>;
  pending(limit: number): Promise<Notice[]>;
  projects(ids: string[]): Promise<Map<string, NoticeProject>>;
  finish(id: string, ok: boolean, error?: string): Promise<void>;
}

export type SlackDeps = {
  store: SlackStore;
  /** One call to Slack's Web API: its JSON answer. */
  api: (method: string, token: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /** This site's own address, for links in the notices. */
  site: string;
};

export type Reply = { status: number; json: unknown };

/** The slash command the Slack app has. */
export const SLASH_COMMAND = "/taskcalendar";
export const OWNER_ONLY_MESSAGE = "Only the owner or an admin can change the Slack connection.";
export const NOT_CONNECTED_MESSAGE = "Slack is not connected.";
export const SLACK_FAILED_MESSAGE = "Slack did not answer. Please try again in a minute.";
const NOTICES_A_RUN = 50;

const mayManage = (role: OrgRole | null): boolean => role === "owner" || role === "admin";

export async function slackStatus(d: SlackDeps, organizationId: string, userId: string): Promise<Reply> {
  const role = await d.store.orgRole(organizationId, userId);
  if (!role) return { status: 403, json: { error: "forbidden" } };
  if (!(await d.store.ready())) return { status: 200, json: { ready: false, connected: false, command: SLASH_COMMAND, mayManage: mayManage(role) } };
  const link = await d.store.link(organizationId);
  return {
    status: 200,
    json: {
      ready: true,
      connected: link !== null,
      team: link?.teamName ?? null,
      channel: link?.channelId ? { id: link.channelId, name: link.channelName ?? link.channelId } : null,
      connectedBy: link?.userId ?? null,
      mayManage: mayManage(role),
      command: SLASH_COMMAND,
    },
  };
}

async function managed(d: SlackDeps, organizationId: string, userId: string): Promise<{ link: SlackLink & { token: string } } | Reply> {
  if (!mayManage(await d.store.orgRole(organizationId, userId))) return { status: 403, json: { error: OWNER_ONLY_MESSAGE } };
  const link = await d.store.link(organizationId);
  if (!link || !link.token) return { status: 404, json: { error: NOT_CONNECTED_MESSAGE } };
  return { link: link as SlackLink & { token: string } };
}

async function channelsOf(d: SlackDeps, token: string): Promise<Array<{ id: string; name: string; private: boolean }> | null> {
  const out: Array<{ id: string; name: string; private: boolean }> = [];
  let cursor = "";
  for (let page = 0; page < 10; page += 1) {
    const reply = await d.api("conversations.list", token, { types: "public_channel,private_channel", exclude_archived: true, limit: 200, ...(cursor ? { cursor } : {}) });
    if (reply.ok !== true) return null;
    for (const c of (Array.isArray(reply.channels) ? reply.channels : []) as Array<Record<string, unknown>>) {
      if (typeof c.id === "string" && typeof c.name === "string") out.push({ id: c.id, name: c.name, private: c.is_private === true });
    }
    cursor = String((reply.response_metadata as Record<string, unknown> | undefined)?.next_cursor ?? "");
    if (!cursor) break;
  }
  return out;
}

export async function slackChannels(d: SlackDeps, organizationId: string, userId: string): Promise<Reply> {
  const m = await managed(d, organizationId, userId);
  if ("status" in m) return m;
  const channels = await channelsOf(d, m.link.token);
  if (!channels) return { status: 502, json: { error: SLACK_FAILED_MESSAGE } };
  return { status: 200, json: { channels } };
}

export async function slackChannel(d: SlackDeps, organizationId: string, userId: string, channelId: unknown): Promise<Reply> {
  const m = await managed(d, organizationId, userId);
  if ("status" in m) return m;
  const channels = await channelsOf(d, m.link.token);
  if (!channels) return { status: 502, json: { error: SLACK_FAILED_MESSAGE } };
  const chosen = channels.find((c) => c.id === channelId);
  if (!chosen) return { status: 400, json: { error: "Choose one of the channels in the list." } };
  // A public channel can be joined by the app itself; a private one needs the app invited (the card says so).
  if (!chosen.private) await d.api("conversations.join", m.link.token, { channel: chosen.id }).catch(() => undefined);
  await d.store.setChannel(m.link.id, { id: chosen.id, name: chosen.name });
  return { status: 200, json: { ok: true, channel: { id: chosen.id, name: chosen.name } } };
}

export async function slackDisconnect(d: SlackDeps, organizationId: string, userId: string): Promise<Reply> {
  const m = await managed(d, organizationId, userId);
  if ("status" in m) return m;
  // Slack forgets the token; whatever it answers, ours is switched off.
  await d.api("auth.revoke", m.link.token, {}).catch(() => undefined);
  await d.store.revoke(m.link.id);
  return { status: 200, json: { ok: true } };
}

// ── Notices ────────────────────────────────────────────────────────────────

/** Slack's own escaping: these three characters only. */
const esc = (v: unknown): string => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const day = (iso: unknown): string => {
  const d = new Date(String(iso ?? ""));
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const peopleOf = (v: unknown): string[] =>
  (Array.isArray(v) ? v : []).map((a) => String((a as Record<string, unknown>)?.displayName ?? (a as Record<string, unknown>)?.email ?? "").trim()).filter(Boolean);

export function noticeText(n: Notice, project: NoticeProject | undefined, site: string): string {
  const name = esc(project?.name ?? String(n.detail.name ?? "a project"));
  const title = esc(n.detail.title);
  const status = (id: unknown): string => esc(project?.columns.find((c) => c.id === id)?.title ?? id);
  const link = n.projectId ? ` <${site}/project/${n.projectId}|Open in TaskCalendar>` : "";
  const people = peopleOf(n.detail.assignees).map(esc);
  switch (n.kind) {
    case "task_created": {
      const extra = [people.length ? `For ${people.join(", ")}.` : "", n.detail.due ? `Due ${day(n.detail.due)}.` : ""].filter(Boolean).join(" ");
      return `New task in *${name}*: "${title}".${extra ? ` ${extra}` : ""}${link}`;
    }
    case "task_moved":
      return `"${title}" in *${name}* moved from ${status(n.detail.from)} to ${status(n.detail.to)}.${link}`;
    case "task_assigned":
      return `"${title}" in *${name}* is now for ${people.length ? people.join(", ") : "nobody"}.${link}`;
    case "project_created":
      return `New project: *${name}*.${link}`;
    default:
      return `Something changed in *${name}*.${link}`;
  }
}

/** Sends the waiting notices. A notice without a place to go is put aside, not kept for ever. */
export async function runNotices(d: SlackDeps): Promise<{ sent: number; failed: number }> {
  const notices = await d.store.pending(NOTICES_A_RUN);
  if (notices.length === 0) return { sent: 0, failed: 0 };
  const projects = await d.store.projects([...new Set(notices.map((n) => n.projectId).filter((id): id is string => !!id))]);
  const links = new Map<string, SlackLink | null>();
  let sent = 0;
  let failed = 0;
  for (const n of notices) {
    if (!links.has(n.organizationId)) links.set(n.organizationId, await d.store.link(n.organizationId).catch(() => null));
    const link = links.get(n.organizationId);
    if (!link || !link.token || !link.channelId) {
      failed += 1;
      await d.store.finish(n.id, false, "no channel");
      continue;
    }
    let reply: Record<string, unknown> = {};
    try {
      reply = await d.api("chat.postMessage", link.token, { channel: link.channelId, text: noticeText(n, n.projectId ? projects.get(n.projectId) : undefined, d.site), unfurl_links: false, unfurl_media: false });
    } catch {
      reply = { ok: false, error: "unreachable" };
    }
    if (reply.ok === true) {
      sent += 1;
      await d.store.finish(n.id, true);
    } else {
      failed += 1;
      await d.store.finish(n.id, false, String(reply.error ?? "failed").slice(0, 100));
    }
  }
  return { sent, failed };
}
