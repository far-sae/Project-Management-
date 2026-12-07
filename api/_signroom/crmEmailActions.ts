import { randomUUID } from "node:crypto";
import { AppError, StoreError } from "./errors.js";
import { currentWorkspace, type SignedInUser } from "./context.js";
import { UNAVAILABLE_MESSAGE } from "./host/rateLimit.js";
import { setupSentence } from "./setupMessages.js";
import type { MailDeps } from "./mail.js";
import { extraMailboxes, isOAuthRoute } from "./mail.js";
import { crmEmailSettings, parseCrmEmailSettings, type CrmEmailSettings } from "./crmEmail.js";
import type { CrmMailboxRow, MailboxReadingRow, MailboxRef } from "./crmEmailStore.js";
import { isMailboxRef } from "./crmEmailStore.js";
import type { ImapLogin } from "./crmImap.js";
import { decryptPassword, encryptPassword, KEY_UNAVAILABLE_MESSAGE } from "./mailbox/crypto.js";
import { InputError, MAILBOX_MESSAGES, parseSaveInput, validHostname, type ProviderId } from "./mailbox/settings.js";
import { resolvePublic, systemLookup } from "./mailbox/ssrf.js";
import type { MailboxRow } from "./mailbox/store.js";
import { loginProblem, OWNER_ONLY_MESSAGE, PASSWORD_UNREADABLE_MESSAGE, refuseVerifyLimit } from "./emailConnection.js";
import { oauthCanRead } from "./oauthConnection.js";
import type { EmailOAuth } from "./store.js";

/**
 * CRM Settings -> Email, on the server: the CRM's mailboxes and their
 * default, more SMTP mailboxes, the IMAP details that let the CRM read the
 * answers, and the settings (signature, daily limit, sending hours).
 *
 * Every person of the workspace may see the list (the From choice needs it);
 * only an owner or admin may change anything or see the reading details.
 * The first mailbox and the Google or Microsoft sign-in keep being set up
 * where they always were (emailConnection.ts, the same panel, now on this
 * tab); this file adds what there can be more than one of.
 */

export type CrmEmailAction = "view" | "settings" | "add" | "check" | "remove" | "default" | "reading";

export type MailboxView = {
  id: MailboxRef;
  kind: "smtp" | "google" | "microsoft";
  email: string;
  /** It can send now. */
  ready: boolean;
  /** CRM email goes from it unless another is chosen in From. */
  isDefault: boolean;
  /** Why it cannot send, in a plain sentence. */
  problem?: string;
  /** "reconnect": a Google or Microsoft sign-in from before reading was asked for. */
  reading: "on" | "off" | "error" | "reconnect";
  readingProblem?: string;
  /** Owners and admins only. */
  imap?: { host: string; port: number; username: string; ownPassword: boolean };
};

export type CrmEmailView = {
  canChange: boolean;
  /** False while the server cannot use a workspace's own mailbox at all (no mail key): email goes from the app. */
  available: boolean;
  mailboxes: MailboxView[];
  settings: CrmEmailSettings;
};

export const MAX_EXTRA_MAILBOXES = 10;
export const NOT_READY_MESSAGE = "This mailbox can't send yet. Check it first.";
export const MAILBOX_NOT_FOUND_MESSAGE = "This mailbox was not found.";
export const TOO_MANY_MESSAGE = `A workspace can have up to ${MAX_EXTRA_MAILBOXES + 1} mailboxes.`;
export const READ_REFUSED_MESSAGE = "The mailbox refused that sign-in for reading replies. Check the user name and password.";
export const READ_UNREACHABLE_MESSAGE = "We couldn't reach that server to read replies. Check the server name and port.";
export const READ_HOST_MESSAGE = "Enter the mailbox's IMAP server, like imap.example.com.";
export const READ_PORT_MESSAGE = "Choose port 993 or 143.";
export const SIGN_IN_READS_MESSAGE = "A Google or Microsoft mailbox is read through its sign-in. Connect it again to allow it.";
const RECONNECT_SEND_MESSAGE = "Sign in again to send from this mailbox.";

/** The usual IMAP server of each SMTP preset: what the reading form starts with. */
export const IMAP_PRESETS: Record<Exclude<ProviderId, "custom">, string> = {
  gmail: "imap.gmail.com",
  outlook: "outlook.office365.com",
  ionos: "imap.ionos.co.uk",
  yahoo: "imap.mail.yahoo.com",
  zoho: "imap.zoho.eu",
  godaddy: "imap.secureserver.net",
  hostinger: "imap.hostinger.com",
};

type Body = Record<string, unknown>;
type Mailboxes = { oauth: EmailOAuth | null; main: MailboxRow | null; extras: CrmMailboxRow[]; reading: MailboxReadingRow[]; settings: CrmEmailSettings };

const nowIso = (d: MailDeps) => (d.now ? d.now() : new Date()).toISOString();

function needKey(d: MailDeps): Buffer {
  if (!d.key) throw new AppError(KEY_UNAVAILABLE_MESSAGE, 503);
  return d.key;
}

/** Reads that fail because 244 is not run yet read as empty, so the first mailbox can still be set up. */
async function orEmpty<T>(read: Promise<T>, empty: T): Promise<T> {
  try {
    return await read;
  } catch (e) {
    if (e instanceof StoreError && setupSentence(e.message)) return empty;
    throw e;
  }
}

async function load(d: MailDeps, workspaceId: string): Promise<Mailboxes> {
  const [oauth, main, extras, reading, settings] = await Promise.all([
    d.store.getEmailOAuth(workspaceId),
    d.store.getMailbox(workspaceId),
    extraMailboxes(d, workspaceId),
    orEmpty(d.store.listMailboxReading(workspaceId), [] as MailboxReadingRow[]),
    crmEmailSettings(d, workspaceId),
  ]);
  return { oauth, main, extras, reading, settings };
}

/** The mailbox CRM email goes from unless another is chosen: the same rule as sendMail's (mail.ts chooseWay). */
function effectiveDefault(list: MailboxView[], b: Mailboxes): MailboxRef | null {
  const ready = (id: MailboxRef) => list.some((m) => m.id === id && m.ready);
  if (b.settings.defaultMailbox && ready(b.settings.defaultMailbox)) return b.settings.defaultMailbox;
  if (isOAuthRoute(b.oauth)) return "oauth";
  return list.find((m) => m.kind === "smtp" && m.ready)?.id ?? null;
}

function viewOf(d: MailDeps, b: Mailboxes, owner: boolean): CrmEmailView {
  const keyed = !!d.key;
  const readingOf = (id: MailboxRef) => b.reading.find((r) => r.mailbox === id);
  const smtp = (id: MailboxRef, row: MailboxRow): MailboxView => {
    const r = readingOf(id);
    const on = !!r?.imap_host;
    return {
      id,
      kind: "smtp",
      email: row.from_email,
      ready: keyed && !!row.verified_at,
      isDefault: false,
      ...(row.last_error && !row.verified_at ? { problem: row.last_error } : {}),
      reading: !on ? "off" : r?.last_error ? "error" : "on",
      ...(on && r?.last_error ? { readingProblem: r.last_error } : {}),
      ...(owner && on && r ? { imap: { host: r.imap_host ?? "", port: r.imap_port ?? 993, username: r.imap_username ?? row.username, ownPassword: !!r.imap_password_enc } } : {}),
    };
  };
  const list: MailboxView[] = [];
  if (b.oauth) {
    const r = readingOf("oauth");
    const canRead = oauthCanRead(b.oauth, d.key ?? null);
    list.push({
      id: "oauth",
      kind: b.oauth.provider,
      email: b.oauth.email,
      ready: keyed && b.oauth.status === "verified",
      isDefault: false,
      ...(b.oauth.status === "reconnect" ? { problem: RECONNECT_SEND_MESSAGE } : {}),
      reading: !canRead ? "reconnect" : r?.last_error ? "error" : "on",
      ...(canRead && r?.last_error ? { readingProblem: r.last_error } : {}),
    });
  }
  if (b.main) list.push(smtp("main", b.main));
  for (const row of b.extras) list.push(smtp(row.id, row));
  const chosen = keyed ? effectiveDefault(list, b) : null;
  for (const m of list) m.isDefault = m.id === chosen;
  return { canChange: owner, available: keyed, mailboxes: list, settings: b.settings };
}

/** An SMTP mailbox of the workspace, by its id ('main' or an extra one's). */
function smtpRow(b: Mailboxes, id: unknown): { row: MailboxRow; extra: CrmMailboxRow | null } {
  if (id === "main" && b.main) return { row: b.main, extra: null };
  const extra = typeof id === "string" ? b.extras.find((r) => r.id === id) : undefined;
  if (extra) return { row: extra, extra };
  throw new AppError(MAILBOX_NOT_FOUND_MESSAGE, 404);
}

function mark(d: MailDeps, target: { row: MailboxRow; extra: CrmMailboxRow | null }, patch: { verified_at: string | null; last_error: string | null }): Promise<boolean> {
  return target.extra ? d.store.markCrmMailbox(target.extra, patch) : d.store.markMailbox(target.row, patch);
}

/** Signs in with the row and records the result on that very row. */
async function checkLogin(d: MailDeps, target: { row: MailboxRow; extra: CrmMailboxRow | null }, password: string): Promise<{ verified: boolean; error?: string }> {
  const error = await loginProblem(d, target.row, password);
  await mark(d, target, error === null ? { verified_at: nowIso(d), last_error: null } : { verified_at: null, last_error: error });
  return error === null ? { verified: true } : { verified: false, error };
}

/** The reading details of a save, checked: a public IMAP server, port 993 or 143, the user (default: the SMTP one). */
function readingInput(body: Body, row: MailboxRow): { host: string; port: number; username: string; password: string | null } {
  const typed = typeof body.host === "string" ? body.host.trim().toLowerCase().replace(/\.+$/, "") : "";
  const host = typed || (row.provider !== "custom" ? IMAP_PRESETS[row.provider] : "");
  if (!validHostname(host)) throw new AppError(READ_HOST_MESSAGE);
  const port = body.port === undefined || body.port === "" ? 993 : Number(body.port);
  if (port !== 993 && port !== 143) throw new AppError(READ_PORT_MESSAGE);
  const username = (typeof body.username === "string" ? body.username.trim() : "") || row.username;
  if (username.length > 254 || /\p{Cc}/u.test(username)) throw new AppError(MAILBOX_MESSAGES.username);
  const raw = typeof body.password === "string" ? body.password : "";
  if (/[\r\n\0]/.test(raw)) throw new AppError(MAILBOX_MESSAGES.passwordLineBreak);
  if (raw.length > 256) throw new AppError(MAILBOX_MESSAGES.passwordLong);
  return { host, port, username, password: raw ? raw : null };
}

/** The sign-in for reading a mailbox's answers, pinned to the server's public address. Throws a plain sentence when it cannot be made. */
export async function imapLogin(d: MailDeps, host: string, port: number, user: string, password: string): Promise<ImapLogin> {
  const target = await resolvePublic(host, d.lookup ?? systemLookup);
  if (target.ok === false) throw new AppError(target.message);
  return { host, address: target.address, port, secure: port === 993, user, password };
}

/** True for an IMAP refusal of the user name or password (imapflow marks it), false for anything else (the server could not be reached). */
export const imapRefused = (e: unknown): boolean => !!e && typeof e === "object" && (e as { authenticationFailed?: unknown }).authenticationFailed === true;

async function run(d: MailDeps, workspaceId: string, owner: boolean, action: CrmEmailAction, body: Body): Promise<unknown> {
  let b = await load(d, workspaceId);
  const view = async () => viewOf(d, (b = await load(d, workspaceId)), owner);
  if (action === "view") return viewOf(d, b, owner);
  if (!owner) throw new AppError(OWNER_ONLY_MESSAGE, 403);

  if (action === "settings") {
    const next = parseCrmEmailSettings(body, b.settings);
    await d.store.saveCrmEmailSettings(workspaceId, next);
    return view();
  }

  if (action === "default") {
    const current = viewOf(d, b, owner).mailboxes.find((m) => m.id === body.id);
    if (!current) throw new AppError(MAILBOX_NOT_FOUND_MESSAGE, 404);
    if (!current.ready) throw new AppError(NOT_READY_MESSAGE);
    await d.store.saveCrmEmailSettings(workspaceId, { ...b.settings, defaultMailbox: current.id });
    return view();
  }

  if (action === "remove") {
    const id = body.id;
    if (!isMailboxRef(id)) throw new AppError(MAILBOX_NOT_FOUND_MESSAGE, 404);
    if (id === "oauth") {
      if (!b.oauth) throw new AppError(MAILBOX_NOT_FOUND_MESSAGE, 404);
      await d.store.deleteEmailOAuth(workspaceId);
    } else if (id === "main") {
      if (!b.main) throw new AppError(MAILBOX_NOT_FOUND_MESSAGE, 404);
      await d.store.deleteMailbox(workspaceId);
    } else {
      if (!b.extras.some((r) => r.id === id)) throw new AppError(MAILBOX_NOT_FOUND_MESSAGE, 404);
      await d.store.deleteCrmMailbox(workspaceId, id);
    }
    await orEmpty(d.store.deleteMailboxReading(workspaceId, id), undefined);
    if (b.settings.defaultMailbox === id) await d.store.saveCrmEmailSettings(workspaceId, { ...b.settings, defaultMailbox: null });
    return view();
  }

  if (action === "add") {
    const input = parseSaveInput(body);
    if (input.password === null) throw new InputError(MAILBOX_MESSAGES.password);
    const key = needKey(d);
    if (b.extras.length >= MAX_EXTRA_MAILBOXES) throw new AppError(TOO_MANY_MESSAGE);
    await refuseVerifyLimit(d, workspaceId);
    const row: CrmMailboxRow = {
      id: randomUUID(),
      workspace_id: workspaceId,
      provider: input.provider,
      host: input.host,
      port: input.port,
      security: input.security,
      username: input.username,
      from_email: input.fromEmail,
      password_enc: encryptPassword(key, workspaceId, input.password),
      verified_at: null,
      last_error: null,
      created_at: nowIso(d),
    };
    await d.store.insertCrmMailbox({ ...row, updated_at: row.created_at });
    const login = await checkLogin(d, { row, extra: row }, input.password);
    return { ...login, view: await view() };
  }

  if (action === "check") {
    const key = needKey(d);
    const target = smtpRow(b, body.id);
    const password = decryptPassword(key, workspaceId, target.row.password_enc);
    if (password === null) {
      await mark(d, target, { verified_at: null, last_error: PASSWORD_UNREADABLE_MESSAGE });
      return { verified: false, error: PASSWORD_UNREADABLE_MESSAGE, view: await view() };
    }
    await refuseVerifyLimit(d, workspaceId);
    const login = await checkLogin(d, target, password);
    return { ...login, view: await view() };
  }

  if (action === "reading") {
    if (body.id === "oauth") throw new AppError(SIGN_IN_READS_MESSAGE);
    const target = smtpRow(b, body.id);
    const id = body.id as MailboxRef;
    if (body.off === true) {
      await d.store.deleteMailboxReading(workspaceId, id);
      return view();
    }
    const key = needKey(d);
    if (!d.imap) throw new AppError(UNAVAILABLE_MESSAGE, 503);
    const input = readingInput(body, target.row);
    const password = input.password ?? decryptPassword(key, workspaceId, target.row.password_enc);
    if (password === null) throw new AppError(PASSWORD_UNREADABLE_MESSAGE);
    await refuseVerifyLimit(d, workspaceId);
    const login = await imapLogin(d, input.host, input.port, input.username, password);
    try {
      await d.imap.check(login);
    } catch (e) {
      // Only whether it was refused: an IMAP error's text can carry the user name.
      console.error("[signroom-crm-email] reading check failed", imapRefused(e) ? "refused" : "unreachable");
      throw new AppError(imapRefused(e) ? READ_REFUSED_MESSAGE : READ_UNREACHABLE_MESSAGE);
    }
    await d.store.saveMailboxReading({
      workspace_id: workspaceId,
      mailbox: id,
      imap_host: input.host,
      imap_port: input.port,
      imap_username: input.username,
      imap_password_enc: input.password === null ? null : encryptPassword(key, workspaceId, input.password),
      checked_at: nowIso(d),
      last_error: null,
    });
    return view();
  }

  throw new AppError("This action was not found.", 404);
}

/**
 * One action of CRM Settings -> Email. Before migration 244 is run, changing
 * anything answers with the sentence naming the set-up file; the list still
 * shows the first mailbox and the Google or Microsoft sign-in.
 */
export async function crmEmailAction(d: MailDeps, user: SignedInUser, action: CrmEmailAction, body: Body = {}): Promise<unknown> {
  const { workspace, role } = await currentWorkspace(d.store, user);
  try {
    return await run(d, workspace.id, role === "Owner", action, body);
  } catch (e) {
    if (e instanceof InputError) throw new AppError(e.message, 400);
    if (e instanceof StoreError) {
      const setup = setupSentence(e.message);
      if (setup) throw new AppError(setup, 503);
      console.error("[signroom-crm-email] database", e.name);
      throw new AppError(UNAVAILABLE_MESSAGE, 503);
    }
    throw e;
  }
}
