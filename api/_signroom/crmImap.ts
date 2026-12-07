import { ImapFlow } from "imapflow";

/**
 * Reading the answers to CRM email in an SMTP mailbox, over IMAP. The only
 * file of the documents server that speaks IMAP; everything that decides what
 * to do with a message is in crmReplies.ts, and tests hand it a fake reader.
 *
 * Privacy: the server is only ever asked for messages FROM the addresses the
 * CRM wrote to (IMAP SEARCH FROM ... SINCE ...). No other message of the
 * mailbox is listed, opened or kept.
 */

/** One IMAP sign-in. `address` is the public address the name resolved to (the connection is pinned to it). */
export type ImapLogin = { host: string; address?: string; port: number; secure: boolean; user: string; password: string };
/** One message from an address the CRM wrote to: who wrote, the subject, when it arrived, and its words as plain text. */
export type FoundReply = { from: string; subject: string; at: string; text: string };
/** The addresses to look for, each with the time of the first email the CRM sent it (nothing older is an answer). */
export type WantedAnswer = { address: string; since: string };

export interface ImapReader {
  /** Signs in and out, sending and reading nothing. Throws when it cannot. */
  check(login: ImapLogin): Promise<void>;
  /** The messages in INBOX from those addresses since their time. Throws when it cannot sign in. */
  findReplies(login: ImapLogin, wanted: WantedAnswer[]): Promise<FoundReply[]>;
}

/** The most messages read from one address in one run, and the most of one message that is downloaded. */
const PER_ADDRESS = 5;
const BODY_BYTES = 200_000;
const TIMEOUT_MS = 20_000;

type Part = { type?: string; part?: string; disposition?: string; childNodes?: Part[] };

/** The part that holds what the person wrote: the plain text, else the HTML; never an attachment. */
export function textPartOf(structure: Part | null | undefined): { part: string; html: boolean } | null {
  const found: { plain: string | null; html: string | null } = { plain: null, html: null };
  const walk = (node: Part | null | undefined): void => {
    if (!node) return;
    const type = String(node.type ?? "").toLowerCase();
    if (String(node.disposition ?? "").toLowerCase() === "attachment") return;
    if (type === "text/plain" && found.plain === null) found.plain = node.part ?? "1";
    else if (type === "text/html" && found.html === null) found.html = node.part ?? "1";
    for (const child of node.childNodes ?? []) walk(child);
  };
  walk(structure);
  if (found.plain !== null) return { part: found.plain, html: false };
  if (found.html !== null) return { part: found.html, html: true };
  return null;
}

/** The words of an answer as plain text: an HTML answer is turned into its words, so nothing of it can run where it is shown. */
export function plainWords(raw: string, isHtml: boolean): string {
  let text = String(raw ?? "");
  if (isHtml)
    text = text
      .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 50_000);
}

function client(login: ImapLogin): ImapFlow {
  return new ImapFlow({
    host: login.address ?? login.host,
    port: login.port,
    secure: login.secure,
    // The certificate is checked against the name that was typed, not the address it was pinned to.
    tls: { servername: login.host },
    auth: { user: login.user, pass: login.password },
    logger: false,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
}

async function close(c: ImapFlow): Promise<void> {
  try {
    await c.logout();
  } catch {
    c.close();
  }
}

/** The real reader, with imapflow. */
export const imapflowReader: ImapReader = {
  async check(login) {
    const c = client(login);
    try {
      await c.connect();
    } finally {
      await close(c);
    }
  },

  async findReplies(login, wanted) {
    const c = client(login);
    const out: FoundReply[] = [];
    try {
      await c.connect();
      const lock = await c.getMailboxLock("INBOX");
      try {
        for (const w of wanted) {
          const since = new Date(w.since);
          // The server compares FROM as text and SINCE by day: both are checked again below.
          const found = await c.search({ from: w.address, since }, { uid: true });
          const uids = (Array.isArray(found) ? found : []).slice(-PER_ADDRESS);
          for (const uid of uids) {
            const msg = await c.fetchOne(String(uid), { uid: true, envelope: true, internalDate: true, bodyStructure: true }, { uid: true });
            if (!msg) continue;
            const from = String(msg.envelope?.from?.[0]?.address ?? "").trim().toLowerCase();
            const at = msg.internalDate instanceof Date ? msg.internalDate : new Date(String(msg.internalDate ?? ""));
            if (from !== w.address || !Number.isFinite(at.getTime()) || at < since) continue;
            const part = textPartOf(msg.bodyStructure as Part | undefined);
            let text = "";
            if (part) {
              const { content } = await c.download(String(uid), part.part, { uid: true, maxBytes: BODY_BYTES });
              const chunks: Buffer[] = [];
              for await (const chunk of content) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
              text = plainWords(Buffer.concat(chunks).toString("utf8"), part.html);
            }
            out.push({ from, subject: String(msg.envelope?.subject ?? ""), at: at.toISOString(), text });
          }
        }
      } finally {
        lock.release();
      }
    } finally {
      await close(c);
    }
    return out;
  },
};
