/**
 * The label of a reply: what the page and the server both know.
 *
 * A reply to an email we sent gets one label, from the AI (when the workspace
 * switched that on, or a person pressed Label) or from a person by hand. The
 * hand label wins and is kept. They are stored in email_reply_labels
 * (migration 276) under exactly the names below.
 *
 * Pure: no database, no network, nothing of Node.
 */

export const REPLY_LABELS = ["interested", "question", "not_now", "not_interested", "out_of_office", "unsubscribe", "wrong_person", "other"] as const;
export type ReplyLabel = (typeof REPLY_LABELS)[number];

export const REPLY_LABEL_WORDS: Record<ReplyLabel, string> = {
  interested: "Interested",
  question: "Question",
  not_now: "Not now",
  not_interested: "Not interested",
  out_of_office: "Out of office",
  unsubscribe: "Unsubscribe",
  wrong_person: "Wrong person",
  other: "Other",
};

export const isReplyLabel = (value: unknown): value is ReplyLabel => typeof value === "string" && (REPLY_LABELS as readonly string[]).includes(value);

/** Where a reply is kept: an answer to a campaign or sequence email (email_inbox_events), or to an email written on a lead's page (crm_email_replies). */
export type ReplySource = "campaign" | "crm";
export const isReplySource = (value: unknown): value is ReplySource => value === "campaign" || value === "crm";

/** One reply's label, as the page gets it. */
export type ReplyLabelView = {
  source: ReplySource;
  replyId: string;
  label: ReplyLabel;
  /** Who chose it: the AI, or a person by hand. */
  setBy: "ai" | "person";
  /** For "Interested": the words of the reply that show it. Null when there are none. */
  quote: string | null;
  /** When the address was put on the do-not-email list because of this reply. */
  suppressedAt: string | null;
  labelledAt: string;
  /** When the reply came. */
  replyAt: string | null;
  contactId: string | null;
};

/** The switch of one workspace, as the page gets it. */
export type ReplyLabelSettings = {
  /** False until migration 276 is run: the switch then cannot be used. */
  ready: boolean;
  enabled: boolean;
};

export const QUOTE_MAX = 500;
/** Shorter than this a quote says nothing ("Hi", "Yes"). */
const QUOTE_MIN = 6;

const flat = (text: string): string => text.replace(/\s+/g, " ").trim();
/** The prompt writes &, < and > another way so that a reply cannot close its tag; the AI may copy them like that. */
const plain = (text: string): string => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const unquoted = (text: string): string => text.replace(/^[\s"'“”‘’«»]+/, "").replace(/[\s"'“”‘’«»]+$/, "");

/**
 * The quote the AI gave, when it really is in the reply; null when it is not.
 * Line breaks and runs of spaces do not count. What comes back is cut out of
 * the reply itself, so nothing the AI wrote is ever kept as the person's words.
 */
export function verifiedQuote(quote: unknown, replyBody: string): string | null {
  if (typeof quote !== "string") return null;
  const body = flat(replyBody);
  for (const candidate of [flat(quote), flat(plain(quote)), unquoted(flat(quote)), unquoted(flat(plain(quote)))]) {
    if (candidate.length < QUOTE_MIN) continue;
    const at = body.indexOf(candidate);
    if (at >= 0) return body.slice(at, at + Math.min(candidate.length, QUOTE_MAX));
  }
  return null;
}

const QUOTED_FROM = [
  /^on .{0,300}wrote:\s*$/i,
  /^-{2,}\s*original message\s*-{2,}\s*$/i,
  /^-{2,}\s*forwarded message\s*-{2,}\s*$/i,
];

/**
 * The part of a reply the person wrote themselves: without the email they
 * answered, which most mail programs put underneath. The whole text when
 * nothing would be left.
 */
export function ownWords(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (QUOTED_FROM.some((mark) => mark.test(line))) break;
    // Outlook: "From: ..." followed closely by "Sent:" or "Subject:" opens the quoted email.
    if (/^from:\s/i.test(line) && lines.slice(i + 1, i + 5).some((next) => /^(sent|date|subject|to):\s/i.test(next.trim()))) break;
    if (line.startsWith(">")) continue;
    kept.push(lines[i]);
  }
  const own = kept.join("\n").trim();
  return own || text.trim();
}
