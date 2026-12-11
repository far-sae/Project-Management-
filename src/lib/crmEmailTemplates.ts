// What the CRM sends can start from a template: an invoice, a receipt, an agreement,
// an email to a lead and a meeting invite. A template has fill-in words such as
// {{name}} or {{total}}; the screen fills them in when the template is chosen, so the
// person sending sees the finished words and can still change every one of them.

export type EmailTemplateKind = 'invoice' | 'receipt' | 'agreement' | 'lead' | 'meeting';

export const TEMPLATE_KINDS: Array<{ kind: EmailTemplateKind; label: string }> = [
  { kind: 'invoice', label: 'Invoice' },
  { kind: 'receipt', label: 'Receipt' },
  { kind: 'agreement', label: 'Agreement' },
  { kind: 'lead', label: 'Email to a lead' },
  { kind: 'meeting', label: 'Meeting invite' },
];

export const kindLabel = (kind: EmailTemplateKind): string => TEMPLATE_KINDS.find((k) => k.kind === kind)?.label ?? kind;

/**
 * The sender's own booking link (their page in the workspace, set up on /booking).
 * Somebody with no page has no link: the word is then left out (leaveOut), it
 * is never shown as something still to fill in.
 */
export const BOOKING_LINK = 'booking_link';

/** The fill-in words each kind of email knows, and what each one becomes. */
export const TEMPLATE_FIELDS: Record<EmailTemplateKind, Array<{ key: string; label: string }>> = {
  invoice: [
    { key: 'name', label: 'Customer name' },
    { key: 'contact', label: 'Contact name' },
    { key: 'number', label: 'Invoice number' },
    { key: 'total', label: 'Invoice total' },
    { key: 'balance', label: 'Amount still to pay' },
    { key: 'due_date', label: 'Due date' },
    { key: 'company', label: 'Your company' },
  ],
  receipt: [
    { key: 'name', label: 'Customer name' },
    { key: 'contact', label: 'Contact name' },
    { key: 'number', label: 'Receipt number' },
    { key: 'invoice_number', label: 'Invoice number' },
    { key: 'amount_paid', label: 'Amount paid' },
    { key: 'paid_on', label: 'Date paid' },
    { key: 'balance', label: 'Amount still to pay' },
    { key: 'company', label: 'Your company' },
  ],
  agreement: [
    { key: 'name', label: 'Client name' },
    { key: 'title', label: 'Agreement title' },
    { key: 'company', label: 'Your company' },
  ],
  lead: [
    { key: 'first_name', label: 'First name' },
    { key: 'name', label: 'Full name' },
    { key: 'lead_company', label: 'Their company' },
    { key: 'company', label: 'Your company' },
    { key: BOOKING_LINK, label: 'Your booking link' },
  ],
  meeting: [
    { key: 'first_name', label: 'First name' },
    { key: 'name', label: 'Full name' },
    { key: 'title', label: 'Meeting title' },
    { key: 'when', label: 'Date and time' },
    { key: 'company', label: 'Your company' },
    { key: BOOKING_LINK, label: 'Your booking link' },
  ],
};

/** The kinds of email whose templates may carry the sender's booking link. */
export const usesBookingLink = (kind: EmailTemplateKind): boolean => TEMPLATE_FIELDS[kind].some((f) => f.key === BOOKING_LINK);

/** The words a new email of each kind starts with, before any template is chosen. */
export const DEFAULT_EMAIL: Record<EmailTemplateKind, { subject: string; body: string }> = {
  invoice: {
    subject: 'Invoice {{number}} from {{company}}',
    body: 'Hello {{contact}},\n\nPlease find invoice {{number}} for {{total}}, due on {{due_date}}.\n\nThank you,\n{{company}}',
  },
  receipt: {
    subject: 'Receipt {{number}} from {{company}}',
    body: 'Hello {{contact}},\n\nThank you for your payment of {{amount_paid}} on {{paid_on}} for invoice {{invoice_number}}. Your receipt {{number}} is here.\n\nKind regards,\n{{company}}',
  },
  agreement: {
    subject: 'Please sign: {{title}}',
    body: 'Hello {{name}},\n\nPlease review and sign {{title}}.\n\nThank you,\n{{company}}',
  },
  lead: { subject: '', body: 'Hello {{first_name}},\n\n\n\nKind regards,\n{{company}}' },
  // The meeting, its time and the Join link are added under these words by the server.
  meeting: {
    subject: 'Invitation: {{title}}, {{when}}',
    body: 'Hello {{first_name}},\n\nI would like to invite you to a video meeting. The time and the link to join are below.\n\nKind regards,\n{{company}}',
  },
};

/**
 * A document sent only to read ("No signature needed"): it uses the agreement
 * templates, but a new one must not start with "please sign".
 */
export const READ_EMAIL: { subject: string; body: string } = {
  subject: 'For you to read: {{title}}',
  body: 'Hello {{name}},\n\nPlease find {{title}} attached.\n\nThank you,\n{{company}}',
};

/**
 * Fills the fill-in words with what is known. A word with no value, or one this
 * kind does not know, stays as it is, so the person sending sees what is missing.
 */
export function fillTemplate(text: string, values: Record<string, string | null | undefined>): string {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (whole, key: string) => {
    const value = values[key];
    return typeof value === 'string' && value.trim() ? value : whole;
  });
}

/**
 * Takes a fill-in word out of a text for good, for a word that has no value
 * and never will (a booking link for somebody with no booking page). In the
 * words of an email the whole line goes with it ("Pick a time: {{booking_link}}"
 * says nothing without the link) and the gap it leaves is closed; in a subject
 * (`wholeLine: false`) only the word goes.
 */
export function leaveOut(text: string, key: string, opts: { wholeLine?: boolean } = {}): string {
  const word = new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`);
  if (!word.test(text)) return text;
  if (opts.wholeLine === false) return text.replace(new RegExp(word.source, 'g'), '').replace(/[ \t]{2,}/g, ' ').trim();
  return text
    .split('\n')
    .filter((line) => !word.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The fill-in words still left in a text, once each: "{{due_date}}". */
export function leftBlanks(text: string): string[] {
  return Array.from(new Set(text.match(/\{\{\s*[a-z_]+\s*\}\}/g) ?? []));
}

/**
 * The other way round, for saving what was written as a template: each known value
 * in the text becomes its fill-in word again ("Elena Rossi" → "{{contact}}"). The
 * longest values go first, so a name inside a longer one is not cut in two; values
 * shorter than three letters are left alone, they would match too much.
 */
export function unfillTemplate(text: string, values: Record<string, string | null | undefined>): string {
  const pairs = Object.entries(values)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim().length >= 3)
    .sort((a, b) => b[1].length - a[1].length);
  let out = text;
  for (const [key, value] of pairs) out = out.split(value).join(`{{${key}}}`);
  return out;
}
