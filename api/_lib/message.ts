import { substitutePlaceholders } from './substitute';
import { ensureUnsubscribeLink } from './unsubscribe';
import { brandHtml, brandText, type BrandOptions } from './appBrand';

// Copy of the shared message builder — see tests/unit/emailApiParity.test.ts
// for why api/ may not import across its own boundary. The only edit to the
// body is this type: the original imports CampaignKind from ./types, a module
// of browser-side domain interfaces the routes never touch, so the one member
// used here is declared locally rather than dragging that file in too.
export type CampaignKind = 'single' | 'bulk';

export interface BuildMessageInput {
  kind: CampaignKind;
  subject: string;
  bodyHtml: string;
  bodyText?: string;
  mergeData: Record<string, unknown>;
  /** Required for bulk; ignored for single (transactional mail is exempt). */
  unsubscribeUrl?: string;
  /**
   * False leaves out the "Sent with TaskCalendar" line. Only for showing an
   * email inside the app: every email that is sent carries it.
   */
  brand?: boolean;
}

/** A customer's own email to their own leads: the small line, nothing more. */
const OUTREACH: BrandOptions = { kind: 'outreach' };

export interface BuiltMessage {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
}

function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildMessage(input: BuildMessageInput): BuiltMessage {
  const subject = substitutePlaceholders(input.subject, input.mergeData);
  const body = substitutePlaceholders(input.bodyHtml, input.mergeData);
  const branded = input.brand !== false;
  const headers: Record<string, string> = {};

  // "Sent with TaskCalendar": one short line under the message and its
  // signature, and above the unsubscribe link. Added after the fields are
  // filled in, so nothing a lead's record holds can change it.
  let html = branded ? brandHtml(body, OUTREACH) : body;

  // Gmail and Yahoo require one-click unsubscribe from bulk senders. Single
  // sends are transactional and must not carry it.
  if (input.kind !== 'single' && input.unsubscribeUrl) {
    html = ensureUnsubscribeLink(html, input.unsubscribeUrl);
    headers['List-Unsubscribe'] = `<${input.unsubscribeUrl}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  // The text is made from the message alone. Made from the finished page it
  // would hold our line without its address, and the bare word "Unsubscribe"
  // with nothing to act on: both are written out below with their addresses.
  let text = input.bodyText
    ? substitutePlaceholders(input.bodyText, input.mergeData)
    : htmlToText(body);
  if (branded) text = brandText(text, OUTREACH);

  if (input.kind !== 'single' && input.unsubscribeUrl && !text.includes(input.unsubscribeUrl)) {
    text = `${text}

Unsubscribe: ${input.unsubscribeUrl}`;
  }

  return { subject, html, text, headers };
}
