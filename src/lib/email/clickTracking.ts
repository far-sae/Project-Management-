// Pure helpers for click tracking (migration 255). Same contract as the rest
// of src/lib/email: no Node built-ins, no Supabase, no network, no React, so
// the mail worker uses them as they are.
//
// A link in an email is sent through our own address first, which counts the
// click and then leads on to where the link goes. Only web links are tracked;
// the unsubscribe link never is, and the sender's own copy in their Sent
// folder keeps the links as they were written.
import { BRAND_LINK_MARK } from './appBrand';
import { isTrackableUrl } from './openTracking';

const ANCHOR_HREF = /(<a\b[^>]*?\bhref\s*=\s*)(["'])(.*?)\2/gi;

const decodeAttr = (v: string): string =>
  v.replace(/&amp;/gi, '&').replace(/&#38;/g, '&').replace(/&quot;/gi, '"').replace(/&#39;/g, "'");

const encodeAttr = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** Never tracked: our own unsubscribe link, and a link that is already tracked. */
const OURS = /\/api\/email\/(unsubscribe|click|open)\b/i;

/**
 * Never tracked either: the link of the "Sent with TaskCalendar" line, which
 * carries this mark (appBrand.ts). It is ours, not the sender's, so it is not
 * one of their clicks, and it stays a plain link to the site. A link to the
 * same address that the sender wrote themselves has no mark and is counted.
 */
const BRAND_LINK = new RegExp(`\\s${BRAND_LINK_MARK}\\b`, 'i');

/** The web links of a message, once each, written as a browser will open them. */
export function trackableLinks(html: string): string[] {
  const out: string[] = [];
  for (const match of html.matchAll(ANCHOR_HREF)) {
    const url = decodeAttr(match[3].trim());
    if (!isTrackableUrl(url) || OURS.test(url) || BRAND_LINK.test(match[1]) || out.includes(url)) continue;
    out.push(url);
  }
  return out;
}

/** Puts each tracked address in place of the link it stands for. */
export function rewriteLinks(html: string, tracked: Map<string, string>): string {
  return html.replace(ANCHOR_HREF, (whole, before: string, _quote: string, value: string) => {
    if (BRAND_LINK.test(before)) return whole;
    const to = tracked.get(decodeAttr(value.trim()));
    if (!to) return whole;
    return `${before}"${encodeAttr(to)}"`;
  });
}
