import { timingSafeEqual } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { adminClient } from "../_signroom/host/admin.js";
import { bodyBytes } from "../_signroom/host/bodySize.js";
import { allowedOrigin } from "../_signroom/host/origin.js";
import { isUuid } from "../_signroom/validate.js";
import { runNotices, slackChannel, slackChannels, slackDisconnect, slackStatus, type SlackDeps } from "./slack.js";
import { sendSupport, supportInfo, type SupportDeps } from "./support.js";
import { slackDeps, supportDeps } from "./store.js";

/**
 * /api/connectors/... (vercel.json sends it to the email function as
 * ?connectors=..., as /api/mcp is: the plan has no room for another function).
 *
 * For our own pages, signed in:
 *   GET  support                 the support address to show, when one is set
 *   POST support                 send a "Contact us" message
 *   GET  slack?organizationId=   what the Slack card shows
 *   GET  slack/channels?organizationId=
 *   POST slack/channel           { organizationId, channelId }
 *   POST slack/disconnect        { organizationId }
 * For Vercel's cron, with CRON_SECRET:
 *   GET  slack/run               send the waiting Slack notices
 */

export const MAX_BODY_BYTES = 20_000;
export const UNAVAILABLE_MESSAGE = "This is temporarily unavailable. Please try again in a minute.";
export const SIGN_IN_MESSAGE = "Please sign in first.";

export type ConnectorsDeps = { support: SupportDeps | null; slack: SlackDeps | null; cronSecret: string | undefined };
export type ConnectorsRequest = {
  method: string;
  route: string;
  query: Record<string, string>;
  body: unknown;
  ownPage: boolean;
  authorization: string;
  signedIn: () => Promise<{ userId: string; email: string } | null>;
};
export type Reply = { status: number; json: unknown };

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const NO = (allow: string): Reply => ({ status: 405, json: { error: "method_not_allowed", allow } });

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function handleConnectors(d: ConnectorsDeps, r: ConnectorsRequest): Promise<Reply> {
  if (r.route === "slack/run") {
    if (!d.cronSecret || !d.slack) return { status: 503, json: { error: UNAVAILABLE_MESSAGE } };
    if (!sameText(r.authorization, `Bearer ${d.cronSecret}`)) return { status: 403, json: { error: "forbidden" } };
    return { status: 200, json: await runNotices(d.slack) };
  }

  if (!["support", "slack", "slack/channels", "slack/channel", "slack/disconnect"].includes(r.route)) return { status: 404, json: { error: "not_found" } };
  if (!r.ownPage) return { status: 403, json: { error: "forbidden" } };
  const who = await r.signedIn();
  if (!who) return { status: 401, json: { error: SIGN_IN_MESSAGE } };
  const body = record(r.body);

  if (r.route === "support") {
    if (!d.support) return { status: 503, json: { error: UNAVAILABLE_MESSAGE } };
    if (r.method === "GET") return { status: 200, json: supportInfo(d.support) };
    if (r.method !== "POST") return NO("GET, POST");
    // The address to answer is the account's own, never one typed in the body.
    return sendSupport(d.support, { userId: who.userId, email: who.email, name: typeof body.name === "string" ? body.name : "" }, body);
  }

  if (!d.slack) return { status: 503, json: { error: UNAVAILABLE_MESSAGE } };
  const organizationId = r.method === "GET" ? r.query.organizationId ?? "" : typeof body.organizationId === "string" ? body.organizationId : "";
  if (!isUuid(organizationId)) return { status: 400, json: { error: "Choose an organisation." } };
  switch (r.route) {
    case "slack":
      return r.method === "GET" ? slackStatus(d.slack, organizationId, who.userId) : NO("GET");
    case "slack/channels":
      return r.method === "GET" ? slackChannels(d.slack, organizationId, who.userId) : NO("GET");
    case "slack/channel":
      return r.method === "POST" ? slackChannel(d.slack, organizationId, who.userId, body.channelId) : NO("POST");
    default:
      return r.method === "POST" ? slackDisconnect(d.slack, organizationId, who.userId) : NO("POST");
  }
}

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? "";

function bodyOf(raw: unknown): unknown {
  if (typeof raw !== "string") return Buffer.isBuffer(raw) ? {} : raw ?? {};
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
}

/** The signed-in account behind our own Bearer token (a confirmed email only), or null. */
async function signedIn(req: VercelRequest): Promise<{ userId: string; email: string } | null> {
  const m = /^Bearer\s+(\S+)$/i.exec(first(req.headers.authorization));
  const sb = adminClient();
  if (!m || !sb) return null;
  try {
    const { data, error } = await sb.auth.getUser(m[1]);
    return !error && data?.user?.email_confirmed_at && data.user.email ? { userId: data.user.id, email: data.user.email } : null;
  } catch {
    return null;
  }
}

export function connectorsHandler(build: () => ConnectorsDeps) {
  return async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
    res.setHeader("Cache-Control", "no-store");
    if (bodyBytes(req) > MAX_BODY_BYTES) {
      res.status(413).json({ error: "That request is too large." });
      return;
    }
    let out: Reply;
    try {
      const query: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.query ?? {})) if (k !== "connectors") query[k] = first(v);
      out = await handleConnectors(build(), {
        method: String(req.method),
        route: first((req.query ?? {}).connectors).replace(/^\/+|\/+$/g, ""),
        query,
        body: bodyOf(req.body),
        ownPage: allowedOrigin(req),
        authorization: first(req.headers.authorization),
        signedIn: () => signedIn(req),
      });
    } catch (e) {
      console.error("[connectors] failed", e instanceof Error ? e.name : "unknown");
      out = { status: 503, json: { error: UNAVAILABLE_MESSAGE } };
    }
    res.status(out.status).json(out.json);
  };
}

function realDeps(): ConnectorsDeps {
  const sb = adminClient();
  return {
    support: sb ? supportDeps(sb) : null,
    slack: sb ? slackDeps(sb) : null,
    cronSecret: (process.env.CRON_SECRET ?? "").trim() || undefined,
  };
}

export default connectorsHandler(realDeps);
