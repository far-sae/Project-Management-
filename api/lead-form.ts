import { createHash, timingSafeEqual } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { adminClient, siteOrigin } from "./_signroom/host/admin.js";
import { refuseSignedOut } from "./_signroom/host/auth.js";
import { spend } from "./_signroom/host/rateLimit.js";
import { canSend, mailFrom, sendMail, type MailDeps } from "./_signroom/mail.js";
import { readKey } from "./_signroom/mailbox/crypto.js";
import { systemLookup } from "./_signroom/mailbox/ssrf.js";
import { nodemailerTransport } from "./_signroom/mailbox/transport.js";
import { supabaseStore as documentsStore } from "./_signroom/store.js";
import { needsSignIn, route as realBookingRoute, type BookingCall, type BookingDeps, type BookingMailer, type BookingResult } from "./_booking/router.js";
import { videoSigner } from "./_booking/invite.js";
import { reminderLinks, runReminders as realRunReminders, type ReminderDeps, type ReminderRun } from "./_booking/reminders.js";
import { ANSWERS_BYTES_MAX, BOOKING_FAILED_MESSAGE } from "./_booking/shared/types.js";
import { supabaseStore as bookingStore, type BookingStore, type ReminderStore } from "./_booking/store.js";
import { route as realRoute, type FormRequest, type FormResult, type LeadFormDeps } from "./_leadForm/router.js";
import { FORM_FAILED_MESSAGE } from "./_leadForm/shared/types.js";
import { supabaseStore } from "./_leadForm/store.js";

/**
 * Web forms that create leads: /api/lead-form?id=<form id>.
 *
 * This is the one public door into the CRM. It needs no sign-in and answers
 * any website, because the owner may put the form on their own site. It can
 * only do two things: hand out a form's wording, and take one submission for a
 * form that is switched on (rules and limits: _leadForm/router.ts). It never
 * reads anything back out of the CRM.
 *
 * Booking pages come in through the same door (?booking=<action>): a visitor
 * reads a person's page and its free times and books one. That hands out the
 * page's words, its fields and the start of each free time, and nothing else.
 *
 * One more thing comes through here, for the scheduler only: the reminders
 * before booked meetings (?booking=ops/run, every five minutes). It needs the
 * scheduler's secret and hands out nothing but three counts.
 */
export const config = { maxDuration: 60 };

export const MAX_BODY_BYTES = 12_000;
/**
 * A booking can carry more: the answers to up to eight questions of the page's
 * owner, in any alphabet (ANSWERS_BYTES_MAX), besides the name and the rest.
 */
export const MAX_BOOKING_BODY_BYTES = ANSWERS_BYTES_MAX + 12_000;

export type BookingHandlerDeps = {
  route: (deps: BookingDeps, r: BookingCall) => Promise<BookingResult>;
  /** The route deps for one request, or null when the database is not configured. */
  build: () => BookingDeps | null;
  /** The signed-in account, or null once it has answered (401, 403 or 503). Asked only for cancelling from the CRM. */
  signedIn: (req: VercelRequest, res: VercelResponse) => Promise<{ userId: string } | null>;
  /**
   * The reminders before booked meetings (?booking=ops/run): Vercel's cron
   * call every five minutes. It has no sign-in and no Origin, and is checked
   * by its "Authorization: Bearer <CRON_SECRET>" header instead. `deps` gives
   * null when the database is not configured.
   */
  reminders?: { deps: () => ReminderDeps | null; run?: (deps: ReminderDeps) => Promise<ReminderRun> };
  /** CRON_SECRET when omitted (tests pass their own). */
  cronSecret?: () => string | undefined;
};

/** The action of the scheduler's call. It is not one of the page's own actions: nobody else can ask for it. */
export const BOOKING_CRON_ACTION = "ops/run";

export type LeadFormHandlerDeps = {
  route: (deps: LeadFormDeps, r: FormRequest) => Promise<FormResult>;
  /** The route deps for one request, or null when the database is not configured. */
  build: () => LeadFormDeps | null;
  /** Booking pages, which share this function: ?booking=<action>. */
  booking?: BookingHandlerDeps;
};

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? "";

/** JSON, or the fields of a plain HTML form. */
function bodyOf(raw: unknown): Record<string, unknown> {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v || "{}");
    } catch {
      v = Object.fromEntries(new URLSearchParams(String(raw)));
    }
  }
  return v && typeof v === "object" && !Array.isArray(v) && !Buffer.isBuffer(v) ? (v as Record<string, unknown>) : {};
}

/**
 * A fingerprint of where a request came from, for the spam limit. The network
 * address is hashed together with the form's id, so the same visitor cannot be
 * followed from one form to another, and the address itself is never kept.
 */
export function senderHashOf(req: VercelRequest, formId: string): string {
  const forwarded = first(req.headers["x-forwarded-for"]).split(",")[0].trim();
  const address = forwarded || first(req.headers["x-real-ip"]) || "unknown";
  return createHash("sha256").update(`${formId}|${address}`, "utf8").digest("hex").slice(0, 32);
}

export function leadFormHandler(d: LeadFormHandlerDeps) {
  return async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
    // Any website may show and send a form. No cookie or sign-in is ever used here, so this opens nothing else.
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    // A booking page shares this function (every function slot is in use): ?booking=<action>.
    const bookingAction = first((req.query ?? {}).booking);
    const length = Number(first(req.headers["content-length"]) || 0);
    if (length > (bookingAction ? MAX_BOOKING_BODY_BYTES : MAX_BODY_BYTES)) {
      res.status(413).json({ error: bookingAction ? BOOKING_FAILED_MESSAGE : FORM_FAILED_MESSAGE });
      return;
    }
    if (bookingAction === BOOKING_CRON_ACTION) {
      await bookingCron(d.booking, req, res);
      return;
    }
    if (bookingAction) {
      await bookingRequest(d.booking, bookingAction, req, res);
      return;
    }
    const formId = first((req.query ?? {}).id);
    let out: FormResult;
    try {
      const deps = d.build();
      if (!deps) {
        res.status(503).json({ error: FORM_FAILED_MESSAGE });
        return;
      }
      out = await d.route(deps, { method: String(req.method), formId, body: req.method === "POST" ? bodyOf(req.body) : {}, senderHash: senderHashOf(req, formId) });
    } catch (e) {
      // The name only: the text of a database error can carry what the visitor wrote.
      console.error("[lead-form] failed", e instanceof Error ? e.name : "unknown");
      res.status(500).json({ error: FORM_FAILED_MESSAGE });
      return;
    }
    res.status(out.status).json(out.json ?? {});
  };
}

/**
 * One request of a booking page (/api/lead-form?booking=<action>): reading a
 * page and its free times, booking, and moving or cancelling with the private
 * link, all without a sign-in (rules and limits: _booking/router.ts). Only
 * cancelling from the CRM asks who is signed in.
 */
async function bookingRequest(b: BookingHandlerDeps | undefined, action: string, req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!b) {
    res.status(404).json({ error: BOOKING_FAILED_MESSAGE });
    return;
  }
  let out: BookingResult;
  try {
    let userId: string | null = null;
    if (needsSignIn(action)) {
      const who = await b.signedIn(req, res);
      // It has answered (401, 403 or 503).
      if (!who) return;
      userId = who.userId;
    }
    const deps = b.build();
    if (!deps) {
      res.status(503).json({ error: BOOKING_FAILED_MESSAGE });
      return;
    }
    const query = req.query ?? {};
    out = await b.route(deps, {
      method: String(req.method),
      action: action.slice(0, 40),
      slug: first(query.slug).slice(0, 80),
      token: first(query.token).slice(0, 200),
      body: req.method === "POST" ? bodyOf(req.body) : {},
      // One fingerprint for all booking pages: a sender's limit is theirs wherever they book.
      senderHash: senderHashOf(req, "booking"),
      userId,
    });
  } catch (e) {
    // The name only: the text of a database error can carry what the visitor wrote.
    console.error("[booking] failed", e instanceof Error ? e.name : "unknown");
    res.status(500).json({ error: BOOKING_FAILED_MESSAGE });
    return;
  }
  res.status(out.status).json(out.json ?? {});
}

/**
 * "Authorization: Bearer <secret>" against the cron secret, in constant time
 * over their sha256 (so any length compares, and nothing about the secret's
 * length or prefix leaks through timing). The same check as the other
 * scheduled runs (api/automation.ts, api/voice.ts).
 */
function cronSecretMatches(req: VercelRequest, secret: string): boolean {
  const h = req.headers.authorization;
  const m = /^Bearer (\S+)$/.exec((Array.isArray(h) ? h[0] : h) ?? "");
  if (!m) return false;
  const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
  return timingSafeEqual(digest(m[1]), digest(secret));
}

/**
 * ?booking=ops/run, Vercel's cron call (a GET every 5 minutes; a POST is
 * accepted too): the reminders before booked meetings. The cron secret stands
 * in for a sign-in. The answer is three counts and nothing about anybody.
 */
async function bookingCron(b: BookingHandlerDeps | undefined, req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const secret = b?.cronSecret ? b.cronSecret() : process.env.CRON_SECRET;
  if (!b?.reminders || !secret) {
    res.status(503).json({ error: BOOKING_FAILED_MESSAGE });
    return;
  }
  if (!cronSecretMatches(req, secret)) {
    res.status(403).json({ error: "forbidden" });
    return;
  }
  let out: ReminderRun;
  try {
    const deps = b.reminders.deps();
    if (!deps) {
      res.status(503).json({ error: BOOKING_FAILED_MESSAGE });
      return;
    }
    out = await (b.reminders.run ?? realRunReminders)(deps);
  } catch (e) {
    // The name only: the text of a database error can carry an address.
    console.error("[booking] reminders failed", e instanceof Error ? e.name : "unknown");
    res.status(500).json({ error: BOOKING_FAILED_MESSAGE });
    return;
  }
  res.status(200).json({ ok: true, sent: out.sent, failed: out.failed, skipped: out.skipped });
}

function buildDeps(): LeadFormDeps | null {
  const sb = adminClient();
  return sb ? { store: supabaseStore(sb) } : null;
}

/**
 * The real deps of a booking page: its own store, the limits kept in
 * sr_attempts, and the documents server's mail (so a confirmation goes out
 * exactly as the workspace's other email does: its own mailbox when one is
 * connected, else the app's sender, with the same limits and delivery log).
 */
function buildBookingDeps(): (BookingDeps & { store: BookingStore & ReminderStore }) | null {
  const sb = adminClient();
  if (!sb) return null;
  const mail: MailDeps = {
    store: documentsStore(sb),
    sb,
    fetch,
    resendKey: process.env.RESEND_API_KEY || undefined,
    from: mailFrom(process.env.SIGNROOM_MAIL_FROM, siteOrigin()) ?? undefined,
    key: readKey(process.env.SIGNROOM_MAIL_KEY),
    transport: nodemailerTransport,
    lookup: systemLookup,
  };
  const mailer: BookingMailer = async (from, m) => {
    const workspace = await mail.store.ensureWorkspace(from.workspaceId, from.workspaceName || "Workspace", from.userId);
    await sendMail(mail, workspace, {
      to: m.to,
      subject: m.subject,
      text: m.text,
      ...(m.html ? { html: m.html } : {}),
      purpose: m.purpose,
      ...(m.lead ? { lead: true } : {}),
      ...(m.calendar ? { attachments: [{ filename: m.calendar.filename, content: new TextEncoder().encode(m.calendar.content), contentType: "text/calendar" as const }] } : {}),
    });
  };
  return {
    store: bookingStore(sb),
    spend: async (key, limit, windowMinutes) => {
      const spent = await spend(sb, BOOKING_LIMIT_TOOL, key, limit, windowMinutes);
      // The count itself could not be kept: reading a page still works, taking a time does not.
      return spent.ok || (spent.unavailable === true && key.startsWith("look:"));
    },
    // With neither the app's sender nor a key for the workspace's own mailbox, nothing could go out.
    mail: canSend(mail) || mail.key ? mailer : null,
    site: siteOrigin() ?? "https://taskcalendar.co.uk",
    // The same secret the call server (Supabase function call-guest) checks join links with. Read by name, kept
    // inside the signer, never logged. Without it a video call in TaskCalendar is not offered.
    video: videoSigner(process.env.CALL_INVITE_SECRET),
  };
}

export const BOOKING_LIMIT_TOOL = "booking";

/**
 * The real deps of the reminder run: the same store and the same mail as a
 * booking. The private link a reminder carries is made from the scheduler's
 * own secret (read by name, kept inside the maker, never logged): without
 * that secret no run happens at all, so nothing new has to be set up.
 */
function buildReminderDeps(): ReminderDeps | null {
  const booking = buildBookingDeps();
  if (!booking) return null;
  const started = Date.now();
  return { store: booking.store, mail: booking.mail, site: booking.site, linkToken: reminderLinks(process.env.CRON_SECRET), elapsed: () => Date.now() - started };
}

async function bookingSignedIn(req: VercelRequest, res: VercelResponse): Promise<{ userId: string } | null> {
  const who = await refuseSignedOut(req, res);
  return who ? { userId: who.userId } : null;
}

export default leadFormHandler({
  route: realRoute,
  build: buildDeps,
  booking: { route: realBookingRoute, build: buildBookingDeps, signedIn: bookingSignedIn, reminders: { deps: buildReminderDeps } },
});
