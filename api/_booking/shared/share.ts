/**
 * "Email this link" on the Booking page: what the window and the server both
 * know. The addresses somebody types, the email the window starts with, how
 * its two fill-in words become one person's own email, and how many emails go
 * at once.
 *
 * Nothing is imported here: the page and the server both read this file.
 */

/**
 * The most people one press emails at once, each with their own email. It is
 * what one workspace may send in a minute (MAIL_MINUTE_LIMIT, mailLimits.ts;
 * a test holds the two together). More people than this is a campaign: the
 * Email page sends it a few at a time, with its own limits and warm-up.
 */
export const SHARE_AT_ONCE_MAX = 20;
/** The most addresses read from what somebody typed or pasted. */
export const SHARE_TYPED_MAX = 2000;
export const SHARE_SUBJECT_MAX = 200;
export const SHARE_BODY_MAX = 5000;

/** The two words that are filled in for each person. */
export const SHARE_WORDS = ["first_name", "booking_link"] as const;

const ADDRESS = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/;
const ADDRESS_MAX = 254;

/** One plain email address. */
export const isAddress = (v: unknown): v is string => typeof v === "string" && v.length <= ADDRESS_MAX && ADDRESS.test(v);

/**
 * The addresses in what somebody typed or pasted: one a line, or with commas,
 * semicolons or spaces between; "Name <address>" gives its address. Each is
 * kept once, in small letters. What is not an address is handed back as it was
 * typed, to be shown as plain text and never sent to.
 */
export function readAddresses(text: string): { emails: string[]; invalid: string[]; doubles: number } {
  const emails: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  let doubles = 0;
  for (const line of String(text ?? "").split(/[\n,;]+/)) {
    const named = /<([^<>\s]+)>\s*$/.exec(line.trim());
    const parts = named && isAddress(named[1].toLowerCase()) ? [named[1]] : line.trim().split(/\s+/);
    for (const part of parts) {
      if (!part) continue;
      const address = part.toLowerCase();
      if (!isAddress(address)) {
        if (invalid.length < 50) invalid.push(part.slice(0, 80));
        continue;
      }
      if (seen.has(address)) {
        doubles += 1;
        continue;
      }
      if (emails.length >= SHARE_TYPED_MAX) continue;
      seen.add(address);
      emails.push(address);
    }
  }
  return { emails, invalid, doubles };
}

/** The email the window opens with: short, and the person changes it as they like. */
export function defaultShareEmail(title: string, hostName: string): { subject: string; body: string } {
  const name = hostName.trim();
  return {
    subject: `Book a time: ${title.trim() || "Meeting"}`,
    body: ["Hi {{first_name}},", "", "Please pick a time that suits you here:", "{{booking_link}}", "", "You will see the times that are free.", ...(name ? ["", name] : [])].join("\n"),
  };
}

const LINK_WORD = /\{\{\s*booking_link\s*\}\}/gi;
const NAME_WORD = /\{\{\s*first_name\s*\}\}/gi;
/** The first-name word with the space before it: taken out whole for somebody whose name is not known ("Hi {{first_name}}," reads "Hi,"). */
const NAME_WORD_WITH_SPACE = /[ \t]*\{\{\s*first_name\s*\}\}/gi;

/**
 * One person's own email: the link put in, and their first name when it is
 * known. A name is data of the CRM: it is put in last and on one line, so it
 * can bring in neither a fill-in word nor a line of its own.
 */
export function fillShare(text: string, who: { firstName?: string | null; link: string }): string {
  const name = (who.firstName ?? "").replace(/\s+/g, " ").trim();
  const linked = text.replace(LINK_WORD, () => who.link);
  return name ? linked.replace(NAME_WORD, () => name) : linked.replace(NAME_WORD_WITH_SPACE, "");
}

/** The fill-in words in a text that are not filled in here, each once, in small letters. */
export function unknownWords(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)) {
    const word = m[1].toLowerCase();
    if (!(SHARE_WORDS as readonly string[]).includes(word)) found.add(word.slice(0, 40));
  }
  return [...found];
}

/** Why this email cannot be sent as it is, in one sentence; null when it can. */
export function shareProblem(subject: string, body: string): string | null {
  if (!subject.trim()) return "Give the email a subject.";
  if (!body.trim()) return "Write the email first.";
  if (body.length > SHARE_BODY_MAX) return `Keep the email to ${SHARE_BODY_MAX.toLocaleString("en-GB")} characters.`;
  const unknown = unknownWords(`${subject}\n${body}`);
  if (unknown.length > 0) return `{{${unknown[0]}}} is not filled in here. Only {{first_name}} and {{booking_link}} are.`;
  LINK_WORD.lastIndex = 0;
  if (!LINK_WORD.test(body)) return "Keep {{booking_link}} in the message: it becomes your booking link.";
  return null;
}

const escape = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The same words as the body of a campaign (the Email page writes pages): one
 * paragraph for each block of lines. Everything typed is plain text there; the
 * fill-in words stay as they are, for the campaign to fill in.
 */
export function campaignBody(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${escape(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** Why somebody is left out, as the server names it. */
export type LeftOutWhy = "unsubscribed" | "bounced" | "complaint" | "manual" | "do_not_contact" | "no_address";

/** "left out: 2 (asked not to be emailed)": the reasons in a person's words, the most common first. */
export function leftOutWords(why: LeftOutWhy[]): string {
  if (why.length === 0) return "";
  const asked = why.filter((w) => w === "unsubscribed" || w === "complaint" || w === "manual" || w === "do_not_contact").length;
  const bounced = why.filter((w) => w === "bounced").length;
  const none = why.filter((w) => w === "no_address").length;
  const parts = [
    ...(asked ? [`${asked === why.length ? "" : `${asked} `}asked not to be emailed`] : []),
    ...(bounced ? [`${bounced === why.length ? "" : `${bounced} `}an earlier email bounced`] : []),
    ...(none ? [`${none === why.length ? "" : `${none} `}no email address`] : []),
  ];
  return `left out: ${why.length} (${parts.join(", ")})`;
}

/** What the window is told about who sends: the app's own sender (used only when no CRM mailbox is connected), and what the person may do. */
export type ShareSender = {
  /** The name people see beside the address. */
  name: string;
  /** The app's own sender, when it can send: the address, and where an answer goes (null: nowhere the team reads). */
  app: { address: string; name: string; replyTo: string | null } | null;
  /** False when a workspace's own mailbox cannot be used on this server at all. */
  mailboxes: boolean;
  /** The person's own link, as the server makes it; null while their page is off or not there. */
  link: string | null;
  /** Emailing leads is open for this person (the part "Email button"). */
  canEmail: boolean;
  /** They may pick leads of the workspace (they have the CRM). */
  canPickLeads: boolean;
  atOnce: number;
};

export type ShareCheck = {
  /** Who is left out, by address. */
  leftOut: Array<{ email: string; why: LeftOutWhy }>;
  /** True when an email to a lead goes now; else `when` says when the waiting ones go. */
  now: boolean;
  when: string;
};

export type ShareResult = {
  sent: number;
  /** Emails to leads that wait for the sending hours or tomorrow's limit. */
  queued: number;
  when: string;
  leftOut: Array<{ email: string; why: LeftOutWhy }>;
  /** People nothing was sent to because the run stopped or they could not wait. */
  notSent: number;
  /** Why the others were not sent, in one sentence. */
  problem: string | null;
};
