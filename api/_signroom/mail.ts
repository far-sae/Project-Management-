import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError, StoreError } from "./errors.js";
import type { EmailOAuth, Store } from "./store.js";
import type { Delivery, Workspace } from "./shared/types.js";
import { brandingOf } from "./branding.js";
import type { ScanDeps } from "./virusScan.js";
import type { EvidenceKey } from "./evidence.js";
import type { SpendResult } from "./host/rateLimit.js";
import { UNAVAILABLE_MESSAGE } from "./host/rateLimit.js";
import { decryptPassword } from "./mailbox/crypto.js";
import { displayName, htmlOf } from "./mailbox/content.js";
import { isLoginFailure, mapSmtpError, scrubForLog } from "./mailbox/errors.js";
import type { Lookup } from "./mailbox/ssrf.js";
import type { MailboxRow } from "./mailbox/store.js";
import type { TransportFactory } from "./mailbox/transport.js";
import { MAILBOX_REFUSED_MESSAGE, MAILBOX_SEND_FAILED_MESSAGE, markUnreadable, openTransport, SERVER_UNREACHABLE_MESSAGE } from "./emailConnection.js";
import { refuseSendLimits } from "./mailLimits.js";
import { accessFor } from "./oauthConnection.js";
import { setupSentence } from "./setupMessages.js";
import { PROVIDER_UNCONFIRMED_MESSAGE, RECONNECT_MESSAGE, sendViaProvider } from "./workEmail.js";
import { crmEmailSettings, DEFAULT_CRM_EMAIL_SETTINGS, LEAD_PURPOSES, signHtml, UNSIGNED_PURPOSES, type CrmEmailSettings } from "./crmEmail.js";
import { brandHtml, brandText, type BrandKind } from "../_lib/appBrand";
import type { CrmMailboxRow, MailboxRef } from "./crmEmailStore.js";
import type { ImapReader } from "./crmImap.js";

export { displayName };
export { MAIL_DAY_LIMIT, MAIL_MINUTE_LIMIT, MAIL_NEW_DAY_LIMIT, MAIL_NEW_DAYS, MAIL_TOOL } from "./mailLimits.js";

/**
 * Sends one email for a workspace. Three ways out, tried in this order: the
 * workspace's verified Google or Microsoft connection, else its verified SMTP
 * mailbox, else the platform's own address through Resend over HTTPS
 * (RESEND_API_KEY, from the address in SIGNROOM_MAIL_FROM). The first two need
 * SIGNROOM_MAIL_KEY and the tables of migration 186; without either, every
 * email goes through Resend exactly as before. Every send writes an
 * sr_deliveries row (sending, then sent or failed).
 */
export type MailDeps = {
  store: Store;
  sb: SupabaseClient;
  fetch: typeof fetch;
  resendKey: string | undefined;
  /** The address platform mail goes from (mailFrom below); undefined when none can be worked out, and then nothing is sent through Resend. */
  from?: string;
  /** SIGNROOM_MAIL_KEY as 32 bytes (the workspace's own mailbox secrets), or null/undefined when it is not configured. */
  key?: Buffer | null;
  /** Opens the SMTP connection; nodemailer when omitted (tests pass a fake). */
  transport?: TransportFactory;
  /** Resolves an SMTP server's name; the system resolver when omitted (tests pass a fake). */
  lookup?: Lookup;
  /** sr_attempts limits; the real ones from host/rateLimit.ts when omitted (tests pass fakes). */
  spend?: (sb: SupabaseClient, tool: string, key: string, limit: number, windowMin: number) => Promise<SpendResult>;
  peek?: (sb: SupabaseClient, tool: string, key: string, limit: number, windowMin: number) => Promise<SpendResult>;
  now?: () => Date;
  /** Cloudmersive virus scan for letterhead and agreement PDF uploads; missing means the scan fails closed. */
  scan?: ScanDeps;
  /** SIGNROOM_JOB_KEY as 32 bytes (job payload encryption), or null when it is not configured. */
  jobKey?: Buffer | null;
  /** The active evidence signing key, or null when none is configured. */
  evidenceKey?: EvidenceKey | null;
  /** Reads the answers to CRM email in an SMTP mailbox (IMAP); imapflow in production, a fake in tests. Missing: answers are not read over IMAP. */
  imap?: ImapReader;
  /** Whether the workspace's team is on Advanced or Premium; read from the database when omitted (tests pass a fake). */
  paidPlan?: (workspaceId: string) => Promise<boolean>;
  /** The server's settings, for the site's own Google and Microsoft apps (platformEmailApp.ts); process.env when omitted. */
  env?: Record<string, string | undefined>;
};

export type Mail = {
  to: string;
  subject: string;
  text: string;
  /** The same email as a page, for mail programs that show one. Left out: the text, as a page. */
  html?: string;
  purpose: string;
  invoiceId?: string;
  agreementId?: string;
  participantId?: string;
  /** The job sending it; recorded on the delivery row so a held job can mark that row failed. */
  jobId?: string;
  /**
   * An email to a lead (from a lead's page, an AI agent, a meeting invite).
   * Its answer is asked for in the CRM mailbox it goes from (Reply-To that
   * mailbox), so the CRM can read it there; never in a mailbox of the Email
   * page. Through the platform's address it keeps the workspace's reply-to.
   */
  lead?: boolean;
  /** The CRM mailbox chosen in "From": 'oauth', 'main' or an extra mailbox's id. Left out: the workspace's default. */
  fromMailbox?: MailboxRef;
  /** Lines that go last, after the signature (an agent email's opt-out lines). */
  footer?: string;
  /**
   * The files that go with the email, on every route: PDFs, or a calendar file
   * (`contentType: "text/calendar"`, a booking's .ics). Names are cleaned here
   * (pdfFilename, calendarFilename).
   */
  attachments?: { filename: string; content: Uint8Array; contentType?: "text/calendar" }[];
};

/**
 * A PDF's file name as it goes out: only letters, digits, space, dot, dash and
 * underscore, no leading dots, at most 120 characters, always ending in .pdf.
 */
export function pdfFilename(name: string): string {
  const base = name
    .replace(/[^A-Za-z0-9 ._-]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\.pdf$/i, "")
    .replace(/^[\s.]+|[\s.]+$/g, "")
    .slice(0, 116)
    .trim();
  return (base || "document") + ".pdf";
}

/** A calendar file's name as it goes out: the same clean letters as a PDF's, always ending in .ics. */
export function calendarFilename(name: string): string {
  const base = name
    .replace(/[^A-Za-z0-9 ._-]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\.ics$/i, "")
    .replace(/^[\s.]+|[\s.]+$/g, "")
    .slice(0, 116)
    .trim();
  return (base || "meeting") + ".ics";
}

const filesOf = (mail: Mail): { filename: string; content: Uint8Array; contentType?: "text/calendar" }[] =>
  (mail.attachments ?? []).map((a) =>
    a.contentType === "text/calendar"
      ? { filename: calendarFilename(a.filename), content: a.content, contentType: "text/calendar" as const }
      : { filename: pdfFilename(a.filename), content: a.content },
  );

/**
 * The value written to sr_deliveries.route for mail sent by the platform
 * through Resend. The name is the delivery log's own (the shared Delivery
 * type), kept so the screens and the database check agree; it means "sent by
 * the platform".
 */
export const ROUTE = "securovix" as const satisfies NonNullable<Delivery["route"]>;
/** sr_deliveries.route for mail sent from the workspace's own mailbox (SMTP, Google or Microsoft). */
export const MAILBOX_ROUTE = "mailbox" as const satisfies NonNullable<Delivery["route"]>;
export type Route = typeof ROUTE | typeof MAILBOX_ROUTE;

export const PRODUCT_NAME = "TaskCalendar";
export const SEND_FAILED_MESSAGE = "We couldn't send this email. Please try again in a few minutes.";
const RESEND_TIMEOUT_MS = 20_000;

const ADDRESS = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/;

/**
 * The address platform mail goes from: SIGNROOM_MAIL_FROM (a plain address, or
 * "Name <address>", of which only the address is used), else documents@ the
 * site's own domain (PUBLIC_SITE_URL without a leading www.). Null when
 * neither gives a usable address.
 */
export function mailFrom(configured: string | undefined, siteOrigin: string | null): string | null {
  const raw = (configured ?? "").trim();
  if (raw) {
    const m = /<([^<>]+)>\s*$/.exec(raw);
    const address = (m ? m[1] : raw).trim().toLowerCase();
    return ADDRESS.test(address) && address.length <= 254 ? address : null;
  }
  if (!siteOrigin) return null;
  let host: string;
  try {
    host = new URL(siteOrigin).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
  const address = `documents@${host}`;
  return host.includes(".") && ADDRESS.test(address) ? address : null;
}

const senderName = (ws: Workspace) => displayName(ws.senderName || brandingOf(ws).companyName);

/**
 * The workspace's Google or Microsoft row. Before migration 186 is run its
 * table is not there: that reads as "no connection", so mail keeps going out
 * through Resend. Any other database failure is thrown.
 */
async function oauthRowOf(d: Pick<MailDeps, "store">, workspaceId: string): Promise<EmailOAuth | null> {
  try {
    return await d.store.getEmailOAuth(workspaceId);
  } catch (e) {
    if (e instanceof StoreError && setupSentence(e.message)) return null;
    throw e;
  }
}

/** Said when the mailbox chosen in "From" is gone, not checked, or must be signed in to again. */
export const CHOSEN_MAILBOX_MESSAGE = "The mailbox chosen in From can't send right now. Choose another one, or check CRM Settings → Email.";

/** The workspace's extra CRM mailboxes; none before migration 244 (or on any failed read: the other routes still work). */
export async function extraMailboxes(d: Pick<MailDeps, "store">, workspaceId: string): Promise<CrmMailboxRow[]> {
  try {
    return await d.store.listCrmMailboxes(workspaceId);
  } catch (e) {
    console.error("[signroom-mail] could not read the extra mailboxes", e instanceof Error ? e.name : "error");
    return [];
  }
}

/** An extra mailbox that can send, with its password; null when it is not verified or its password no longer decrypts. */
async function usableExtra(d: MailDeps, row: CrmMailboxRow): Promise<{ row: MailboxRow; password: string; mark: Marker } | null> {
  if (!d.key || !row.verified_at) return null;
  const password = decryptPassword(d.key, row.workspace_id, row.password_enc);
  const mark: Marker = (patch) => d.store.markCrmMailbox(row, patch);
  if (password === null) {
    await mark({ verified_at: null, last_error: PASSWORD_UNREADABLE }).catch(() => false);
    return null;
  }
  return { row, password, mark };
}
const PASSWORD_UNREADABLE = "Enter your mailbox password again.";

/** Records a refused login on the very row that was used to send. */
type Marker = (patch: { verified_at: string | null; last_error: string | null }) => Promise<boolean>;

/** The verified SMTP mailbox and its password, or null (the platform route). An unreadable password unverifies the row. */
export async function usableMailbox(d: MailDeps, workspaceId: string): Promise<{ row: MailboxRow; password: string } | null> {
  if (!d.key) return null;
  let row: MailboxRow | null;
  try {
    row = await d.store.getMailbox(workspaceId);
  } catch (e) {
    // A failed read (the table missing before migration 186 included) means "no usable mailbox": the platform route still works.
    console.error("[signroom-mail] could not read the mailbox", e instanceof Error ? e.name : "error");
    return null;
  }
  if (!row || !row.verified_at) return null;
  const password = decryptPassword(d.key, workspaceId, row.password_enc);
  if (password === null) {
    await markUnreadable(d.store, row);
    return null;
  }
  return { row, password };
}

/**
 * A Google or Microsoft row that is the route: verified, or verified once and
 * now refusing sends until it is reconnected. Only a verified row is ever
 * marked `reconnect`; a never-verified row whose renewal is refused goes back
 * to `configured` (oauthConnection.ts markReconnect), so it never blocks mail.
 */
export const isOAuthRoute = (c: EmailOAuth | null): c is EmailOAuth => !!c && (c.status === "verified" || c.status === "reconnect");

/**
 * The workspace's Google or Microsoft route and its access token, read or
 * renewed now, before the `sending` hook, so every refusal here is definite: a
 * `reconnect` row is a 409 with its own sentence (never a silent fallback to
 * another route), else accessFor's own refusals. Null when the row is not a route.
 */
async function oauthRoute(d: MailDeps, conn: EmailOAuth | null): Promise<{ conn: EmailOAuth; accessToken: string } | null> {
  if (!isOAuthRoute(conn)) return null;
  if (conn.status === "reconnect") throw new AppError(RECONNECT_MESSAGE, 409);
  return { conn, accessToken: await accessFor(d, conn) };
}

/**
 * The address the workspace's mail goes from when it is its own, with no
 * network and no decryption: a verified (or `reconnect`) Google or Microsoft
 * row's email, else a verified SMTP mailbox's; null when mail goes from the
 * platform. Always null without SIGNROOM_MAIL_KEY (nothing could be decrypted
 * to send with) and before migration 186.
 */
export async function deliveryAddress(d: Pick<MailDeps, "store" | "key">, workspaceId: string): Promise<string | null> {
  if (!d.key) return null;
  const conn = await oauthRowOf(d, workspaceId);
  if (isOAuthRoute(conn)) return conn.email;
  try {
    const row = await d.store.getMailbox(workspaceId);
    if (row?.verified_at) return row.from_email;
  } catch (e) {
    console.error("[signroom-mail] could not read the mailbox", e instanceof Error ? e.name : "error");
  }
  return (await extraMailboxes(d, workspaceId)).find((r) => r.verified_at)?.from_email ?? null;
}

/** The Gmail or Graph send, after the hook: any failure here is unclear and is never retried by the caller. */
async function viaProvider(d: MailDeps, ws: Workspace, mail: Words, conn: EmailOAuth, accessToken: string, deliveryId: string): Promise<void> {
  try {
    await sendViaProvider(
      d.fetch,
      conn.provider,
      accessToken,
      { name: senderName(ws), address: conn.email },
      { to: mail.to, subject: mail.subject, text: mail.text, ...(mail.textOnly ? {} : { html: mail.html }), replyTo: mail.lead ? conn.email : ws.replyTo || conn.email, attachments: filesOf(mail) },
      deliveryId,
    );
  } catch (e) {
    // A raw fetch error can carry the URL: only its name, or our status, is logged.
    console.error("[signroom-mail] provider send failed", e instanceof AppError ? e.status : e instanceof Error ? e.name : "error");
    if (e instanceof AppError) throw e;
    throw new AppError(PROVIDER_UNCONFIRMED_MESSAGE, 502);
  }
}

async function viaMailbox(d: MailDeps, ws: Workspace, mail: Words, row: MailboxRow, password: string, mark: Marker): Promise<void> {
  const open = await openTransport(d, row, password);
  if (open.ok === false) throw new AppError(SERVER_UNREACHABLE_MESSAGE, 502);
  try {
    await open.transport.send({
      from: { name: senderName(ws), address: row.from_email },
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      attachments: filesOf(mail).map((a) => ({ filename: a.filename, content: Buffer.from(a.content), contentType: a.contentType ?? ("application/pdf" as const) })),
      // An email to a lead asks for its answer in this very mailbox, where the CRM reads it.
      ...(mail.lead ? { replyTo: row.from_email } : {}),
    });
  } catch (e) {
    console.error("[signroom-mail] mailbox send failed", scrubForLog(e, password, row.username));
    const failure = mapSmtpError(e, row.provider);
    if (isLoginFailure(failure.kind)) {
      try {
        await mark({ verified_at: null, last_error: failure.message });
      } catch (markErr) {
        console.error("[signroom-mail] could not record the refused password", markErr instanceof Error ? markErr.name : "error");
      }
      throw new AppError(MAILBOX_REFUSED_MESSAGE, 502);
    }
    throw new AppError(failure.kind === "unreachable" ? SERVER_UNREACHABLE_MESSAGE : MAILBOX_SEND_FAILED_MESSAGE, 502);
  } finally {
    open.transport.close();
  }
}

/** The plans whose email carries only the team's own name (the owner's choice): Advanced and Premium. */
const PAID_TIERS = ["advanced", "premium"];
const PLAN_MEMORY_MS = 5 * 60_000;
const planMemory = new Map<string, { paid: boolean; until: number }>();

/** True when the workspace's team is on Advanced or Premium: its email then carries only its own name. False when it cannot be told. */
async function onPaidPlan(d: MailDeps, workspaceId: string): Promise<boolean> {
  try {
    if (d.paidPlan) return await d.paidPlan(workspaceId);
    const known = planMemory.get(workspaceId);
    if (known && known.until > Date.now()) return known.paid;
    const owner = await d.sb.rpc("credit_owner", { p_org: null, p_workspace: workspaceId, p_user: null });
    if (owner.error || !owner.data) return false;
    const tier = await d.sb.rpc("credit_tier", { p_owner: owner.data });
    const paid = !tier.error && PAID_TIERS.includes(String(tier.data));
    planMemory.set(workspaceId, { paid, until: Date.now() + PLAN_MEMORY_MS });
    return paid;
  } catch {
    return false;
  }
}

/** The name people see beside a workspace's own address. */
export const workspaceSenderName = (ws: Workspace): string => senderName(ws);

/**
 * The name people see beside the platform's address: only "<Team>" on Advanced
 * and Premium; "<Team> via TaskCalendar" on Starter, Basic and the trial. A
 * window that says which sender an email goes from asks this too.
 */
export async function platformSenderName(d: MailDeps, ws: Workspace): Promise<string> {
  return (await onPaidPlan(d, ws.id)) ? senderName(ws) : `${senderName(ws)} via ${PRODUCT_NAME}`;
}

async function viaResend(d: MailDeps, ws: Workspace, mail: Words, from: string, deliveryId: string): Promise<void> {
  let status = 0;
  const name = await platformSenderName(d, ws);
  const files = filesOf(mail);
  try {
    const res = await d.fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${d.resendKey}`, "Content-Type": "application/json", "Idempotency-Key": deliveryId },
      body: JSON.stringify({
        from: `"${name}" <${from}>`,
        to: [mail.to],
        ...(ws.replyTo ? { reply_to: ws.replyTo } : {}),
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        ...(files.length
          ? { attachments: files.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64"), ...(a.contentType ? { content_type: a.contentType } : {}) })) }
          : {}),
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
    status = res.status;
    await res.text();
    if (res.ok) return;
  } catch (e) {
    // The server's own text can name the recipient: log only that it failed.
    console.error("[signroom-mail] Resend unreachable", e instanceof Error ? e.name : "error");
    throw new AppError(SEND_FAILED_MESSAGE, 502);
  }
  console.error("[signroom-mail] Resend refused", status);
  throw new AppError(SEND_FAILED_MESSAGE, 502);
}

/** Delivery bookkeeping after the outcome is known must never change that outcome. */
async function finish(store: Store, id: string, status: "sent" | "failed", error?: string): Promise<void> {
  try {
    await store.finishDelivery(id, status, error);
  } catch (e) {
    console.error("[signroom-mail] could not record the delivery", e instanceof Error ? e.name : "error");
  }
}

/**
 * An agreement email refused before sending (a limit, a connection that must
 * be reconnected, or no route at all) is still a failed delivery row, so the
 * sender sees "Delivery: failed" and can resend. Invoice emails keep their
 * rule: a refusal writes no row. The error is the refusal's own sentence,
 * which names no address or link.
 */
async function recordRefusal(deps: MailDeps, ws: Workspace, mail: Mail, route: Route, e: unknown): Promise<void> {
  try {
    await deps.store.insertDelivery({
      workspaceId: ws.id,
      agreementId: mail.agreementId,
      ...(mail.participantId ? { participantId: mail.participantId } : {}),
      recipient: mail.to,
      subject: mail.subject,
      purpose: mail.purpose,
      route,
      status: "failed",
      error: e instanceof AppError ? e.message : SEND_FAILED_MESSAGE,
    });
  } catch (insertErr) {
    console.error("[signroom-mail] could not record the refusal", insertErr instanceof Error ? insertErr.name : "error");
  }
}

/** Platform email can go out: the Resend key and a from address. (A workspace's own mailbox is a second way: deliveryAddress.) */
export const canSend = (d: Pick<MailDeps, "resendKey" | "from">): boolean => !!d.resendKey && !!d.from;

/**
 * `hooks.sending` runs after the route is chosen and the limit checks passed,
 * and before the delivery row and the send: the job runner stamps its live
 * attempt there. If it throws, nothing is sent and the error propagates. Every
 * refusal before the hook is definite (nothing was sent); a failure after it
 * is unclear, and the job runner holds such a job for review and never sends
 * it again. The workspace's sending limits are the same on every route.
 */
export async function sendMail(
  deps: MailDeps,
  ws: Workspace,
  mail: Mail,
  hooks: { sending?: (route: Route) => Promise<void> } = {},
): Promise<{ route: Route; mailbox?: MailboxRef; address?: string }> {
  const from = deps.from;
  let way: Way = { route: ROUTE };
  let words: Words;
  try {
    const settings = await settingsForSending(deps, ws.id);
    words = signed(mail, settings.signature);
    // Without the mail key no own mailbox could be used: nothing is looked up, and the email goes out through Resend.
    if (deps.key) way = await chooseWay(deps, ws.id, mail.fromMailbox, settings.defaultMailbox, (r) => (way = { route: r }));
    else if (mail.fromMailbox) throw new AppError(CHOSEN_MAILBOX_MESSAGE, 409);
    if (way.route === ROUTE && (!deps.resendKey || !from)) throw new AppError(UNAVAILABLE_MESSAGE, 503);
    await refuseSendLimits(deps, ws);
  } catch (e) {
    if (mail.agreementId) await recordRefusal(deps, ws, mail, way.route, e);
    throw e;
  }
  const route = way.route;
  if (hooks.sending) await hooks.sending(route);

  const delivery = await deps.store.insertDelivery({
    workspaceId: ws.id,
    ...(mail.invoiceId ? { invoiceId: mail.invoiceId } : {}),
    ...(mail.agreementId ? { agreementId: mail.agreementId } : {}),
    ...(mail.participantId ? { participantId: mail.participantId } : {}),
    ...(mail.jobId ? { jobId: mail.jobId } : {}),
    recipient: mail.to,
    subject: mail.subject,
    purpose: mail.purpose,
    route,
    status: "sending",
  });
  try {
    if (way.oauth) await viaProvider(deps, ws, words, way.oauth.conn, way.oauth.accessToken, delivery.id);
    else if (way.mailbox) await viaMailbox(deps, ws, words, way.mailbox.row, way.mailbox.password, way.mailbox.mark);
    else await viaResend(deps, ws, words, from as string, delivery.id);
  } catch (e) {
    await finish(deps.store, delivery.id, "failed", e instanceof AppError ? e.message : SEND_FAILED_MESSAGE);
    throw e;
  }
  await finish(deps.store, delivery.id, "sent");
  const address = way.oauth ? way.oauth.conn.email : way.mailbox?.row.from_email;
  return { route, ...(way.ref ? { mailbox: way.ref } : {}), ...(address ? { address } : {}) };
}

/** The route an email takes, and which CRM mailbox when it is one of the workspace's own. */
type Way = {
  route: Route;
  ref?: MailboxRef;
  oauth?: { conn: EmailOAuth; accessToken: string };
  mailbox?: { row: MailboxRow; password: string; mark: Marker };
};

/** The settings, or the defaults when they cannot be read: a failed read never stops an email. */
async function settingsForSending(d: MailDeps, workspaceId: string): Promise<CrmEmailSettings> {
  try {
    return await crmEmailSettings(d, workspaceId);
  } catch (e) {
    console.error("[signroom-mail] could not read the CRM email settings", e instanceof Error ? e.name : "error");
    return { ...DEFAULT_CRM_EMAIL_SETTINGS };
  }
}

/**
 * The purposes that are the app's own email, not the company's: codes, tests,
 * the notes a person gets about their own booking or agreement, and a
 * booking's confirmation. They go out in TaskCalendar's layout.
 */
const SERVICE_PURPOSES = ["otp", "billing-otp", "test", "booking-note", "booking-confirmation", "booking-reminder", "notice"];

/**
 * Whose email it is, for TaskCalendar's own mark (../_lib/appBrand):
 * `service` is the app's own email and gets the whole layout; `outreach` is
 * what a company writes to its leads, and `document` is everything else (an
 * agreement, an invoice, a receipt, a reminder of one): the company's words
 * and name come first, and one small line goes under them. An email with a
 * purpose that is not known here is a document, so a new kind of email is
 * never left without the line.
 */
export function brandKindOf(purpose: string): BrandKind {
  if (SERVICE_PURPOSES.includes(purpose)) return "service";
  if ((LEAD_PURPOSES as readonly string[]).includes(purpose)) return "outreach";
  return "document";
}

/** An email as it goes: always with a page version. `textOnly` says the page was made here from the text, for a mailbox that sends such an email as text alone. */
type Words = Mail & { html: string; textOnly: boolean };

/**
 * The words as they go: the signature under them (never on a code), then
 * "Sent with TaskCalendar" (once: brandText and brandHtml leave an email that
 * already has it alone), then the footer (an agent email's opt-out lines).
 * This is the one place every email of sendMail passes, so each of them
 * carries the mark without its writer having to remember it.
 */
function signed(mail: Mail, signature: string): Words {
  const sign = !!signature && !UNSIGNED_PURPOSES.includes(mail.purpose);
  const kind = brandKindOf(mail.purpose);
  const footer = mail.footer ?? "";
  const own = mail.text + (sign ? `\n\n${signature}` : "");
  const text = brandText(own, { kind }) + footer;
  let html = mail.html ? (sign ? signHtml(mail.html, signature) : mail.html) : htmlOf(own);
  html = brandHtml(html, { kind });
  if (footer.trim()) html = signHtml(html, footer.trim());
  // An email written as text alone still goes as text alone through Gmail or Microsoft, unless it is the app's own (the layout is a page).
  return { ...mail, text, html, textOnly: !mail.html && kind !== "service" };
}

/** One CRM mailbox as a route, or null when it cannot send. A Google or Microsoft row that must be signed in to again throws (reconnect). */
async function wayOf(d: MailDeps, workspaceId: string, ref: MailboxRef): Promise<Way | null> {
  if (ref === "oauth") {
    const oauth = await oauthRoute(d, await oauthRowOf(d, workspaceId));
    return oauth ? { route: MAILBOX_ROUTE, ref, oauth } : null;
  }
  if (ref === "main") {
    const main = await usableMailbox(d, workspaceId);
    return main ? { route: MAILBOX_ROUTE, ref, mailbox: { ...main, mark: (patch) => d.store.markMailbox(main.row, patch) } } : null;
  }
  const row = (await extraMailboxes(d, workspaceId)).find((r) => r.id === ref);
  const extra = row ? await usableExtra(d, row) : null;
  return extra ? { route: MAILBOX_ROUTE, ref, mailbox: extra } : null;
}

/**
 * The route, in this order: the mailbox chosen in From (refused when it
 * cannot send, never swapped for another), else the default mailbox when it
 * can send, else the rule of before: the Google or Microsoft connection, the
 * first mailbox, then the first extra mailbox that can send, then the
 * platform's address.
 */
async function chooseWay(
  d: MailDeps,
  workspaceId: string,
  chosen: MailboxRef | undefined,
  preferred: MailboxRef | null,
  /** Told the route before a step that may refuse, so a refusal is recorded against the right route. */
  trying: (route: Route) => void,
): Promise<Way> {
  if (chosen) {
    trying(MAILBOX_ROUTE);
    let way: Way | null = null;
    try {
      way = await wayOf(d, workspaceId, chosen);
    } catch (e) {
      if (!(e instanceof AppError) || e.status !== 409) throw e;
    }
    if (!way) throw new AppError(CHOSEN_MAILBOX_MESSAGE, 409);
    return way;
  }
  if (preferred) {
    const way = await wayOf(d, workspaceId, preferred);
    if (way) return way;
  }
  const conn = await oauthRowOf(d, workspaceId);
  // A Google or Microsoft row that has been the route stays the route: one that must be signed in to again refuses (409).
  if (isOAuthRoute(conn)) {
    trying(MAILBOX_ROUTE);
    return { route: MAILBOX_ROUTE, ref: "oauth", oauth: (await oauthRoute(d, conn))! };
  }
  const main = await wayOf(d, workspaceId, "main");
  if (main) return main;
  for (const row of await extraMailboxes(d, workspaceId)) {
    const extra = await usableExtra(d, row);
    if (extra) return { route: MAILBOX_ROUTE, ref: row.id, mailbox: extra };
  }
  return { route: ROUTE };
}
