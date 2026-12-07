import { AppError, StoreError } from "./errors.js";
import type { MailDeps } from "./mail.js";
import { extraMailboxes, isOAuthRoute } from "./mail.js";
import type { MailboxRef, OpenLeadEmail } from "./crmEmailStore.js";
import { plainWords, type FoundReply, type WantedAnswer } from "./crmImap.js";
import { imapLogin, imapRefused, READ_REFUSED_MESSAGE, READ_UNREACHABLE_MESSAGE } from "./crmEmailActions.js";
import { decryptPassword } from "./mailbox/crypto.js";
import { accessFor, oauthCanRead } from "./oauthConnection.js";
import { setupSentence } from "./setupMessages.js";
import { providerFetch } from "./workEmail.js";

/**
 * Reads the answers to CRM email in the CRM's own mailboxes and records them
 * (record_crm_mailbox_reply, migration 244): in the CRM inbox and on the
 * lead's timeline.
 *
 * Where it runs: the documents server's scheduled run (ops/run, every five
 * minutes, worker.ts runOps). That server holds the mailbox secrets and renews
 * the Google and Microsoft sign-ins already; the mail worker reads only the
 * Email page's mailboxes and never sees a CRM mailbox.
 *
 * What it reads: for each CRM mailbox that sent lead emails still waiting for
 * an answer (last thirty days), it asks the mailbox only for messages FROM
 * those addresses, each since its first email. An SMTP mailbox is read over
 * IMAP (when IMAP details were given); a Google or Microsoft mailbox through
 * its own API, when its sign-in allowed reading. Nothing else of the mailbox
 * is listed, opened or kept.
 */

export const LOOKBACK_DAYS = 30;
/** Addresses asked about in one mailbox per run. */
export const ADDRESSES_PER_RUN = 50;
const PER_ADDRESS = 5;
export const READ_BUDGET_MS = 60_000;

const nowOf = (d: MailDeps) => (d.now ? d.now() : new Date());

/** The messages that answer: from an address the CRM wrote to, after its first email there. */
function answers(found: FoundReply[], open: OpenLeadEmail[]): FoundReply[] {
  const since = new Map(open.map((o) => [o.address, Date.parse(o.sentAt)]));
  return found.filter((f) => {
    const from = f.from.trim().toLowerCase();
    const t = Date.parse(f.at);
    return since.has(from) && Number.isFinite(t) && t >= (since.get(from) as number);
  });
}

/** An SMTP mailbox's answers over IMAP; null when it has no reading details. Throws a plain sentence when it cannot be read. */
async function readImap(d: MailDeps, workspaceId: string, mailbox: MailboxRef, wanted: WantedAnswer[]): Promise<FoundReply[] | null> {
  if (!d.key || !d.imap) return null;
  const reading = (await d.store.listMailboxReading(workspaceId)).find((r) => r.mailbox === mailbox);
  if (!reading?.imap_host) return null;
  const row = mailbox === "main" ? await d.store.getMailbox(workspaceId) : (await extraMailboxes(d, workspaceId)).find((r) => r.id === mailbox);
  if (!row) return null;
  const password = decryptPassword(d.key, workspaceId, reading.imap_password_enc ?? row.password_enc);
  if (password === null) throw new AppError("Enter the mailbox password again to read replies.");
  const login = await imapLogin(d, reading.imap_host, reading.imap_port ?? 993, reading.imap_username ?? row.username, password);
  try {
    return await d.imap.findReplies(login, wanted);
  } catch (e) {
    throw new AppError(imapRefused(e) ? READ_REFUSED_MESSAGE : READ_UNREACHABLE_MESSAGE);
  }
}

type Header = { name?: string; value?: string };
type GmailPart = { mimeType?: string; filename?: string; body?: { data?: string }; parts?: GmailPart[]; headers?: Header[] };

/** The plain text of a Gmail message, else its HTML as words. */
function gmailWords(part: GmailPart | undefined): string {
  const find = (p: GmailPart | undefined, type: string): string | null => {
    if (!p) return null;
    if (p.mimeType === type && !p.filename && p.body?.data) return Buffer.from(p.body.data, "base64url").toString("utf8");
    for (const child of p.parts ?? []) {
      const got = find(child, type);
      if (got !== null) return got;
    }
    return null;
  };
  const plain = find(part, "text/plain");
  if (plain !== null) return plainWords(plain, false);
  const html = find(part, "text/html");
  return html !== null ? plainWords(html, true) : "";
}

const addressIn = (value: string): string => {
  const m = /<([^<>]+)>\s*$/.exec(value);
  return (m ? m[1] : value).trim().toLowerCase();
};

async function json(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok) throw new AppError(response.status === 401 || response.status === 403 ? "Reconnect to see replies here." : READ_UNREACHABLE_MESSAGE);
  const data = (await response.json().catch(() => null)) as unknown;
  return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
}

async function readGmail(d: MailDeps, token: string, wanted: WantedAnswer[]): Promise<FoundReply[]> {
  const out: FoundReply[] = [];
  const auth = { headers: { Authorization: "Bearer " + token } };
  for (const w of wanted) {
    const q = `from:${w.address} after:${Math.floor(Date.parse(w.since) / 1000)}`;
    const list = await json(await providerFetch(d.fetch, `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(q)}&maxResults=${PER_ADDRESS}`, auth));
    const ids = (Array.isArray(list.messages) ? list.messages : []).map((m) => String((m as { id?: unknown }).id ?? "")).filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id));
    for (const id of ids) {
      const msg = await json(await providerFetch(d.fetch, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`, auth));
      const payload = msg.payload as GmailPart | undefined;
      const header = (name: string) => String(payload?.headers?.find((h) => String(h.name).toLowerCase() === name)?.value ?? "");
      const at = new Date(Number(msg.internalDate));
      if (!Number.isFinite(at.getTime())) continue;
      out.push({ from: addressIn(header("from")), subject: header("subject"), at: at.toISOString(), text: gmailWords(payload) });
    }
  }
  return out;
}

async function readGraph(d: MailDeps, token: string, wanted: WantedAnswer[]): Promise<FoundReply[]> {
  const out: FoundReply[] = [];
  const init = { headers: { Authorization: "Bearer " + token, Prefer: 'outlook.body-content-type="text"' } };
  for (const w of wanted) {
    const filter = `from/emailAddress/address eq '${w.address.replace(/'/g, "''")}' and receivedDateTime ge ${new Date(w.since).toISOString()}`;
    const url = `https://graph.microsoft.com/v1.0/me/messages?$filter=${encodeURIComponent(filter)}&$select=from,subject,receivedDateTime,body&$top=${PER_ADDRESS}`;
    const list = await json(await providerFetch(d.fetch, url, init));
    for (const m of Array.isArray(list.value) ? list.value : []) {
      const msg = m as { from?: { emailAddress?: { address?: string } }; subject?: string; receivedDateTime?: string; body?: { contentType?: string; content?: string } };
      const at = new Date(String(msg.receivedDateTime ?? ""));
      if (!Number.isFinite(at.getTime())) continue;
      out.push({
        from: String(msg.from?.emailAddress?.address ?? "").toLowerCase(),
        subject: String(msg.subject ?? ""),
        at: at.toISOString(),
        text: plainWords(String(msg.body?.content ?? ""), msg.body?.contentType === "html"),
      });
    }
  }
  return out;
}

/** A Google or Microsoft mailbox's answers; null when its sign-in does not allow reading (the Email tab asks to connect again). */
async function readProvider(d: MailDeps, workspaceId: string, wanted: WantedAnswer[]): Promise<FoundReply[] | null> {
  const conn = await d.store.getEmailOAuth(workspaceId);
  if (!conn || !isOAuthRoute(conn) || !oauthCanRead(conn, d.key ?? null)) return null;
  const token = await accessFor(d, conn);
  return conn.provider === "google" ? readGmail(d, token, wanted) : readGraph(d, token, wanted);
}

async function mark(d: MailDeps, workspaceId: string, mailbox: MailboxRef, error: string | null): Promise<void> {
  try {
    await d.store.markMailboxReading(workspaceId, mailbox, { checked_at: nowOf(d).toISOString(), last_error: error ? error.slice(0, 300) : null });
  } catch (e) {
    console.error("[signroom-crm-replies] could not record the read", e instanceof Error ? e.name : "error");
  }
}

/** One mailbox: null when it is not read at all, else how many answers were recorded. */
async function readOne(d: MailDeps, workspaceId: string, mailbox: MailboxRef, since: string): Promise<number | null> {
  const open = await d.store.openLeadEmails(workspaceId, mailbox, since, ADDRESSES_PER_RUN);
  if (!open.length) return null;
  const wanted = open.map((o) => ({ address: o.address, since: o.sentAt }));
  let found: FoundReply[] | null;
  try {
    found = mailbox === "oauth" ? await readProvider(d, workspaceId, wanted) : await readImap(d, workspaceId, mailbox, wanted);
  } catch (e) {
    // Only our own sentences are kept; anything else is "could not be reached".
    console.error("[signroom-crm-replies] mailbox not read", e instanceof AppError ? e.status : e instanceof Error ? e.name : "error");
    await mark(d, workspaceId, mailbox, e instanceof AppError ? e.message : READ_UNREACHABLE_MESSAGE);
    return 0;
  }
  if (found === null) return null;
  let recorded = 0;
  for (const f of answers(found, open)) {
    const id = await d.store.recordCrmMailboxReply({ workspaceId, mailbox, address: f.from.trim().toLowerCase(), at: f.at, subject: f.subject.slice(0, 500), body: f.text });
    if (id) recorded++;
  }
  await mark(d, workspaceId, mailbox, null);
  return recorded;
}

/** The scheduled read of every CRM mailbox with answers to wait for. Never throws. */
export async function readCrmReplies(d: MailDeps, opts: { budgetMs?: number } = {}): Promise<{ mailboxes: number; recorded: number }> {
  const result = { mailboxes: 0, recorded: 0 };
  if (!d.key) return result;
  const started = Date.now();
  const since = new Date(nowOf(d).getTime() - LOOKBACK_DAYS * 86_400_000).toISOString();
  let targets: Array<{ workspaceId: string; mailbox: MailboxRef }>;
  try {
    targets = await d.store.crmReadTargets(since);
  } catch (e) {
    // Before migration 244 there is nothing to read.
    if (!(e instanceof StoreError && setupSentence(e.message))) console.error("[signroom-crm-replies] could not list the mailboxes", e instanceof Error ? e.name : "error");
    return result;
  }
  for (const t of targets) {
    if (Date.now() - started > (opts.budgetMs ?? READ_BUDGET_MS)) break;
    try {
      const n = await readOne(d, t.workspaceId, t.mailbox, since);
      if (n === null) continue;
      result.mailboxes++;
      result.recorded += n;
    } catch (e) {
      console.error("[signroom-crm-replies] read failed", e instanceof Error ? e.name : "error");
    }
  }
  return result;
}

/** Whether the answers to email from this CRM mailbox are read (IMAP details, or a Google or Microsoft sign-in that allowed it). Never throws. */
export async function readsReplies(d: MailDeps, workspaceId: string, mailbox: MailboxRef): Promise<boolean> {
  try {
    if (!d.key) return false;
    if (mailbox === "oauth") {
      const conn = await d.store.getEmailOAuth(workspaceId);
      return !!conn && oauthCanRead(conn, d.key);
    }
    if (!d.imap) return false;
    return (await d.store.listMailboxReading(workspaceId)).some((r) => r.mailbox === mailbox && !!r.imap_host);
  } catch {
    return false;
  }
}
