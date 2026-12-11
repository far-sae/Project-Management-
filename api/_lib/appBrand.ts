// TaskCalendar's own mark on the emails the product sends.
//
// Pure, and it imports nothing: no React, no Supabase, no network, no Node
// built-ins. Three runtimes send email and none of them can import from
// another, so this file lives three times, the same letter for letter:
//
//   src/lib/email/appBrand.ts               the app and the mail worker
//   api/_lib/appBrand.ts                    the Vercel functions
//   supabase/functions/_shared/appBrand.ts  the Supabase functions
//
// tests/unit/emailAppBrand.test.ts fails when one of them differs. Change one,
// then copy it over the other two.
//
// What an email gets depends on whose email it is:
//
//   service   the app's own email (an invitation, a code, a notification, a
//             booking): the whole layout, with the name and the logo on top
//             and a footer under the words.
//   document  a customer's agreement, invoice, quote or receipt: their words
//             and their name come first; one small line goes under them.
//   outreach  what a customer writes to their own leads from their own
//             mailbox: the message stays as written; one short line with one
//             link goes under it. No image, nothing that counts opens.
//
// Nothing is ever added twice: an email that already says "Sent with
// TaskCalendar" (an answer that quotes our earlier email, a page already in
// the layout) is left as it is.
//
// A switch per plan or per workspace would be one more field of BrandOptions,
// read at the top of brandText and brandHtml.

export const BRAND_NAME = 'TaskCalendar';
export const BRAND_SITE = 'taskcalendar.co.uk';
export const BRAND_URL = 'https://taskcalendar.co.uk';
/** public/logo.png, as the live site serves it. */
export const BRAND_LOGO_URL = 'https://taskcalendar.co.uk/logo.png';
/** The app's blue in light mode (src/index.css --primary): 4.8:1 against white. */
export const BRAND_BLUE = '#0866FF';
/** The line as plain text. Always these words: nothing writes it anew. */
export const BRAND_TEXT_LINE = `Sent with ${BRAND_NAME}: ${BRAND_URL}`;
/** On the link of our own line, so click counting leaves it alone (clickTracking.ts). */
export const BRAND_LINK_MARK = 'data-tc-brand';

export type BrandKind = 'service' | 'document' | 'outreach';

export interface BrandOptions {
  kind: BrandKind;
  /** service only: the line that says why the person got this email. */
  reason?: string;
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MUTED = '#6b7280';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** True when the words are already there, as text or as a page. */
export function hasBranding(body: string): boolean {
  return /Sent with(?:\s|&nbsp;|<[^>]*>)+TaskCalendar/i.test(body);
}

/** The plain-text part with the line as its last one. */
export function brandText(text: string, o: BrandOptions): string {
  if (hasBranding(text)) return text;
  const words = text.replace(/\s+$/, '');
  const reason = o.kind === 'service' && o.reason && o.reason.trim() ? `${o.reason.trim()}\n` : '';
  return `${words}${words ? '\n\n' : ''}${reason}${BRAND_TEXT_LINE}`;
}

const link = (label: string): string =>
  `<a ${BRAND_LINK_MARK}="1" href="${BRAND_URL}" style="color:${MUTED};text-decoration:underline">${label}</a>`;

/** "Sent with TaskCalendar", the name being the one link. */
const smallLine = (): string => `Sent with ${link(BRAND_NAME)}`;

/** The name and the logo. The name is real text, so it shows when images are blocked. */
function headerHtml(): string {
  return (
    `<a href="${BRAND_URL}" style="text-decoration:none">` +
    `<img src="${BRAND_LOGO_URL}" width="32" height="32" alt="${BRAND_NAME}" style="display:inline-block;vertical-align:middle;border:0;border-radius:50%">` +
    `<span class="tc-name" style="display:inline-block;vertical-align:middle;margin-left:10px;font-family:${FONT};font-size:18px;font-weight:700;color:#111827">${BRAND_NAME}</span>` +
    `</a>`
  );
}

type FooterLink = { label: string; url: string };

/** The reason, then our own line with the site's address. */
function footerHtml(reason: string | undefined, links: FooterLink[]): string {
  const first = [
    reason && reason.trim() ? escapeHtml(reason.trim()) : '',
    ...links.map((l) => `<a href="${escapeHtml(l.url)}" style="color:${MUTED};text-decoration:underline">${escapeHtml(l.label)}</a>`),
  ]
    .filter(Boolean)
    .join(' &middot; ');
  return `${first ? `${first}<br>` : ''}Sent with ${BRAND_NAME} &middot; ${link(BRAND_SITE)}`;
}

export interface ServiceEmail {
  /** The words of the email, as HTML that is already safe to send. */
  contentHtml: string;
  /** The page's title; left out, the product's name. */
  title?: string;
  /** The line an inbox shows next to the subject. */
  preheader?: string;
  /** Why the person got this email. */
  reason?: string;
  /** Links for the footer, before our own line (the email settings). */
  links?: FooterLink[];
  /** The colour of the bar on top of the card; left out, the app's blue. */
  accent?: string;
}

/**
 * An email of the app itself, as a whole page: the name and the logo, the
 * words in a card, the footer. Tables with the styles written on each part, so
 * it holds in Gmail, Outlook and Apple Mail; at most 600 wide, and it narrows
 * on a phone. In dark mode the page around the card goes dark and the card
 * stays light, so the words in it keep the colours they were written with.
 */
export function serviceEmailHtml(e: ServiceEmail): string {
  const accent = e.accent && /^#[0-9a-fA-F]{3,8}$/.test(e.accent) ? e.accent : BRAND_BLUE;
  const preheader = e.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${escapeHtml(e.preheader)}${'&#8204;&nbsp;'.repeat(20)}</div>\n`
    : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(e.title || BRAND_NAME)}</title>
<style>
@media (max-width:620px){.tc-card{padding:24px 20px !important}}
@media (prefers-color-scheme: dark){.tc-page{background:#111318 !important}.tc-name{color:#f3f4f6 !important}.tc-foot,.tc-foot a{color:#9ca3af !important}}
</style></head>
<body class="tc-page" style="margin:0;padding:0;background:#f3f4f6;-webkit-text-size-adjust:100%">
${preheader}<table role="presentation" class="tc-page" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6"><tr><td align="center" style="padding:28px 12px">
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;font-family:${FONT};color:#111827">
<tr><td align="center" style="padding:0 4px 20px">${headerHtml()}</td></tr>
<tr><td class="tc-card" style="background:#ffffff;border:1px solid #e5e7eb;border-top:4px solid ${accent};border-radius:12px;padding:32px 32px 28px;font-size:15px;line-height:1.6;color:#1f2937">
${e.contentHtml}
</td></tr>
<tr><td class="tc-foot" align="center" style="padding:20px 8px 0;font-size:12px;line-height:1.6;color:${MUTED}">${footerHtml(e.reason, e.links ?? [])}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
}

const BODY_OPEN = /<body\b[^>]*>/i;

/** Puts a block last inside the page's body; at the very end when the HTML is only a piece of a page. */
function atBodyEnd(html: string, block: string): string {
  const at = html.toLowerCase().lastIndexOf('</body>');
  return at === -1 ? html + block : html.slice(0, at) + block + html.slice(at);
}

/**
 * The page version with our mark.
 *
 * document and outreach: the small line, under everything that was written.
 * service: the layout. A piece of a page is put inside it; a whole page keeps
 * its own card and gets the name on top and the footer under it.
 */
export function brandHtml(html: string, o: BrandOptions): string {
  if (hasBranding(html)) return html;
  const page = BODY_OPEN.exec(html);

  if (o.kind !== 'service') {
    const style = `font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:${MUTED}`;
    if (!page) return `${html}<p style="margin:24px 0 0;${style}">${smallLine()}</p>`;
    return atBodyEnd(
      html,
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:0 12px 24px;${style}">${smallLine()}</td></tr></table>\n`,
    );
  }

  if (!page) return serviceEmailHtml({ contentHtml: html, reason: o.reason });
  const top = `\n<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px 0">${headerHtml()}</td></tr></table>`;
  const foot = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:0 16px 28px;font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED}">${footerHtml(o.reason, [])}</td></tr></table>\n`;
  const open = page.index + page[0].length;
  return atBodyEnd(html.slice(0, open) + top + html.slice(open), foot);
}
