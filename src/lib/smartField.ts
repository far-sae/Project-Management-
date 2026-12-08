import { fieldKey } from '@/lib/crmFieldTypes';

/**
 * What a custom field holds, read from what was written in it: a social media
 * page, a website, an email address or a phone number. The page shows such a
 * value as something that can be pressed, and the form names the field by
 * itself. Ordinary words and figures are left alone (null).
 *
 * Only https/http, mailto and tel links are ever made, and a web link is
 * rebuilt from its parsed parts, so nothing written in a field can run code.
 */

export type SmartKind =
  | 'linkedin' | 'instagram' | 'facebook' | 'x' | 'tiktok' | 'youtube' | 'github' | 'telegram' | 'whatsapp'
  | 'website' | 'email' | 'phone';

export interface SmartValue {
  kind: SmartKind;
  /** The name of what it is: "LinkedIn", "Website", "Email". */
  label: string;
  /** What it is, in two words, for the form: "LinkedIn link", "Phone number". */
  hint: string;
  /** Where pressing it goes. */
  href: string;
  /** The short form shown on the page: "@northwind", "in/elena-rossi", "northwind.co.uk". */
  text: string;
}

const LABEL: Record<SmartKind, string> = {
  linkedin: 'LinkedIn', instagram: 'Instagram', facebook: 'Facebook', x: 'X', tiktok: 'TikTok', youtube: 'YouTube',
  github: 'GitHub', telegram: 'Telegram', whatsapp: 'WhatsApp', website: 'Website', email: 'Email', phone: 'Phone',
};

const hintOf = (kind: SmartKind): string =>
  kind === 'email' ? 'Email address' : kind === 'phone' ? 'Phone number' : `${LABEL[kind]} link`;

const make = (kind: SmartKind, href: string, text: string): SmartValue => ({ kind, label: LABEL[kind], hint: hintOf(kind), href, text });

/** The sites that are known by their address. */
const SITES: Array<[SmartKind, string[]]> = [
  ['linkedin', ['linkedin.com', 'lnkd.in']],
  ['instagram', ['instagram.com', 'instagr.am']],
  ['facebook', ['facebook.com', 'fb.com', 'fb.me']],
  ['x', ['x.com', 'twitter.com']],
  ['tiktok', ['tiktok.com']],
  ['youtube', ['youtube.com', 'youtu.be']],
  ['github', ['github.com']],
  ['telegram', ['t.me', 'telegram.me']],
  ['whatsapp', ['wa.me', 'whatsapp.com']],
];

/** The endings a bare address ("northwind.co.uk", with no https in front) may have. */
const ENDINGS = new Set([
  'com', 'co', 'org', 'net', 'io', 'ai', 'app', 'dev', 'me', 'info', 'biz', 'tv', 'xyz', 'shop', 'store', 'online', 'site',
  'tech', 'agency', 'studio', 'design', 'digital', 'media', 'cloud', 'blog', 'uk', 'us', 'ca', 'ie', 'au', 'nz', 'de', 'fr',
  'es', 'it', 'nl', 'be', 'ch', 'at', 'se', 'no', 'dk', 'fi', 'pl', 'pt', 'eu', 'in', 'pk', 'ae', 'sa', 'sg', 'hk', 'jp',
  'cn', 'za', 'ng', 'ke', 'br', 'mx', 'ar', 'tr', 'ru', 'edu', 'gov',
]);

const EMAIL = /^[^\s@<>"']+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
const BARE_ADDRESS = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i;
const HANDLE = /^@?[a-z0-9][a-z0-9._-]{1,39}$/i;
const PHONE = /^\+?[\d\s().-]{7,24}$/;

const siteOf = (host: string): SmartKind | null => {
  for (const [kind, hosts] of SITES) {
    if (hosts.some((h) => host === h || host.endsWith(`.${h}`))) return kind;
  }
  return null;
};

/** A field name that says where a handle is: "Instagram", "TikTok handle", "LinkedIn profile". */
function placeOf(name: string): SmartKind | null {
  const key = fieldKey(name);
  if (/\b(instagram|insta|ig)\b/.test(key)) return 'instagram';
  if (/\blinked ?in\b/.test(key)) return 'linkedin';
  if (/\btik ?tok\b/.test(key)) return 'tiktok';
  if (/\b(twitter|x)\b/.test(key)) return 'x';
  if (/\b(facebook|fb)\b/.test(key)) return 'facebook';
  if (/\byou ?tube\b/.test(key)) return 'youtube';
  if (/\bgit ?hub\b/.test(key)) return 'github';
  if (/\btelegram\b/.test(key)) return 'telegram';
  return null;
}

const HANDLE_PAGE: Partial<Record<SmartKind, (handle: string) => string>> = {
  instagram: (h) => `https://instagram.com/${h}`,
  linkedin: (h) => `https://www.linkedin.com/in/${h}`,
  tiktok: (h) => `https://www.tiktok.com/@${h}`,
  x: (h) => `https://x.com/${h}`,
  facebook: (h) => `https://www.facebook.com/${h}`,
  youtube: (h) => `https://www.youtube.com/@${h}`,
  github: (h) => `https://github.com/${h}`,
  telegram: (h) => `https://t.me/${h}`,
};

const clip = (text: string, max = 48): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The short form of a page on a known site. */
function siteText(kind: SmartKind, url: URL, host: string): string {
  const parts = url.pathname.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const first = parts[0] ?? '';
  const handle = first ? `@${first.replace(/^@/, '')}` : host;
  switch (kind) {
    case 'linkedin': return parts.length > 0 ? clip(parts.slice(0, 2).join('/')) : host;
    case 'facebook': return first || host;
    case 'youtube': return first.startsWith('@') ? first : clip(`${host}${parts.length ? `/${parts.join('/')}` : ''}`);
    case 'whatsapp': {
      const digits = (first || url.searchParams.get('phone') || '').replace(/\D/g, '');
      return digits.length >= 7 ? `+${digits}` : host;
    }
    default: return handle;
  }
}

function readAddress(value: string): SmartValue | null {
  const withScheme = /^https?:\/\//i.test(value);
  if (!withScheme && (/^[a-z][a-z0-9+.-]*:/i.test(value) || !BARE_ADDRESS.test(value))) return null;
  let url: URL;
  try { url = new URL(withScheme ? value : `https://${value}`); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  const labels = host.split('.');
  const ending = labels[labels.length - 1] ?? '';
  // A real address has a dot and letters at the end. Without https in front, the ending must be one that is known.
  if (labels.length < 2 || !/^[a-z]{2,}$/.test(ending)) return null;
  if (!withScheme && !/^www\./i.test(value) && !ENDINGS.has(ending)) return null;
  const bare = host.replace(/^(www|m|mobile)\./, '');
  const site = siteOf(bare);
  if (site) return make(site, url.href, siteText(site, url, bare));
  const path = url.pathname.replace(/\/+$/, '');
  return make('website', url.href, clip(`${bare}${path}`));
}

/**
 * What `value` is, or null for ordinary words. `name` is the field's name: it
 * settles what a handle ("@northwind" in a field named Instagram) or a plain
 * number ("020 7946 0958" in a field named Office phone) is.
 */
export function readSmartValue(value: string | null | undefined, name = ''): SmartValue | null {
  const text = String(value ?? '').trim();
  if (!text || text.length > 500) return null;
  const key = fieldKey(name);

  if (!/\s/.test(text)) {
    if (EMAIL.test(text)) return make('email', `mailto:${text}`, text);
    // A handle in a field named after the place, before anything else: "northwind.studio" on Instagram is a handle, not a website.
    const place = placeOf(name);
    const strong = place !== 'x' || text.startsWith('@');
    if (place && strong && HANDLE.test(text) && !/^www\./i.test(text)) {
      const handle = text.replace(/^@/, '');
      const page = HANDLE_PAGE[place];
      if (page) return make(place, page(handle), place === 'linkedin' ? `in/${handle}` : `@${handle}`);
    }
    const address = readAddress(text);
    if (address) return address;
  }

  const digits = text.replace(/\D/g, '');
  if (PHONE.test(text) && digits.length >= 7 && digits.length <= 15) {
    const dial = `${text.startsWith('+') ? '+' : ''}${digits}`;
    if (/\bwhats ?app\b/.test(key)) return make('whatsapp', text.startsWith('+') ? `https://wa.me/${digits}` : `tel:${dial}`, text);
    // A plain number is a phone only when it starts with + or the field says it is one: a budget is a number too.
    if (text.startsWith('+') || /\b(phone|mobile|tel|telephone|cell|landline|fax)\b/.test(key)) return make('phone', `tel:${dial}`, text);
  }
  return null;
}

/**
 * The name for a field nobody named, from what was put in it: "LinkedIn",
 * "Website". The lead has an Email and a Phone of its own, so those become
 * "Other email" and "Other phone". A name the lead already uses counts on:
 * "LinkedIn 2". Null when the value is ordinary words.
 */
export function smartFieldName(value: string, taken: string[]): string | null {
  const read = readSmartValue(value);
  if (!read) return null;
  const base = read.kind === 'email' ? 'Other email' : read.kind === 'phone' ? 'Other phone' : read.label;
  const used = new Set(taken.map(fieldKey));
  if (!used.has(fieldKey(base))) return base;
  for (let n = 2; n < 100; n += 1) {
    if (!used.has(fieldKey(`${base} ${n}`))) return `${base} ${n}`;
  }
  return base;
}
