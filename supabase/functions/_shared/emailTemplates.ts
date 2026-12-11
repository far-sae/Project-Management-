// Pure email helpers for the `send-email` Edge Function (no remote imports so
// Vitest can load them). The function only ever sends these fixed templates —
// callers pass data, never raw HTML — so it can't be used as an open relay.
//
// The name and logo on top and the footer under the card come from appBrand.ts,
// the one place that says what TaskCalendar's own email looks like.

import { BRAND_BLUE, BRAND_TEXT_LINE, serviceEmailHtml } from './appBrand.ts';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only links back into the app (one of `allowedOrigins`) may appear in emails. */
export function isAllowedLink(url: string, allowedOrigins: string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const origin = parsed.origin.toLowerCase();
  return allowedOrigins.some((o) => o.trim().replace(/\/+$/, '').toLowerCase() === origin);
}

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/.test(value);
}

/** Label colours. Text colours are dark enough for WCAG AA on their tint. */
export type EmailTone = 'brand' | 'info' | 'warning' | 'danger' | 'success' | 'meeting' | 'neutral';
const TONES: Record<EmailTone, { fg: string; bg: string; bar: string }> = {
  brand: { fg: '#0a52cc', bg: '#eef4ff', bar: BRAND_BLUE },
  info: { fg: '#1d4ed8', bg: '#eff6ff', bar: '#3b82f6' },
  warning: { fg: '#b45309', bg: '#fffbeb', bar: '#f59e0b' },
  danger: { fg: '#b91c1c', bg: '#fef2f2', bar: '#ef4444' },
  success: { fg: '#15803d', bg: '#f0fdf4', bar: '#22c55e' },
  meeting: { fg: '#6d28d9', bg: '#f5f3ff', bar: '#8b5cf6' },
  neutral: { fg: '#374151', bg: '#f3f4f6', bar: '#9ca3af' },
};

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const BUTTON_BG = BRAND_BLUE; // the app's blue, dark enough for white text (AA)

interface LayoutOptions {
  heading: string;
  /** Inbox preview text (hidden in the body). */
  preheader?: string;
  eyebrow?: string;
  tone?: EmailTone;
  /** Already-escaped HTML paragraphs. */
  bodyHtml: string;
  details?: Array<[string, string]>;
  /** Named lists under the message (a reminder's things, each with its link). */
  groups?: EmailGroup[];
  button?: { label: string; url: string };
  footer?: string;
  settingsUrl?: string;
}

/** One line of a list in an email: words, the address it opens (already checked by the caller) and a few grey words after it. */
export interface EmailGroupItem {
  text: string;
  url?: string;
  note?: string;
}

/** A named list in an email ("Tasks due today"). `more`: how many are not listed. */
export interface EmailGroup {
  title: string;
  items: EmailGroupItem[];
  more?: number;
}

const moreLine = (more: number | undefined): string | null => (more && more > 0 ? `and ${more} more` : null);

function groupsHtml(groups: EmailGroup[]): string {
  return groups
    .filter((g) => g.items.length > 0)
    .map((g) => {
      const rows = g.items
        .map((item, i) => {
          const words = item.url
            ? `<a href="${escapeHtml(item.url)}" style="color:#0a52cc;font-weight:600;text-decoration:none">${escapeHtml(item.text)}</a>`
            : `<span style="color:#111827;font-weight:600">${escapeHtml(item.text)}</span>`;
          const note = item.note ? `<br><span style="color:#6b7280;font-size:13px">${escapeHtml(item.note)}</span>` : '';
          return `<tr><td style="padding:9px 16px;${i ? 'border-top:1px solid #eceef1;' : ''}font-size:14px;line-height:1.45;vertical-align:top">${words}${note}</td></tr>`;
        })
        .join('');
      const more = moreLine(g.more);
      const moreRow = more ? `<tr><td style="padding:9px 16px;border-top:1px solid #eceef1;font-size:13px;color:#6b7280">${escapeHtml(more)}</td></tr>` : '';
      return `<p style="margin:20px 0 6px;font-size:13px;font-weight:700;color:#111827">${escapeHtml(g.title)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:#f9fafb;border:1px solid #eceef1;border-radius:10px">${rows}${moreRow}</table>`;
    })
    .join('\n');
}

function groupsText(groups: EmailGroup[]): string[] {
  const lines: string[] = [];
  for (const g of groups) {
    if (g.items.length === 0) continue;
    lines.push(g.title);
    for (const item of g.items) lines.push(`- ${item.text}${item.note ? ` (${item.note})` : ''}${item.url ? `: ${item.url}` : ''}`);
    const more = moreLine(g.more);
    if (more) lines.push(more);
    lines.push('');
  }
  return lines;
}

function detailsTable(details: Array<[string, string]>): string {
  if (!details.length) return '';
  const rows = details
    .map(
      ([k, v], i) =>
        `<tr><td style="padding:10px 16px;${i ? 'border-top:1px solid #eceef1;' : ''}color:#6b7280;font-size:13px;width:96px;vertical-align:top;white-space:nowrap">${escapeHtml(k)}</td><td style="padding:10px 16px;${i ? 'border-top:1px solid #eceef1;' : ''}color:#111827;font-size:14px;font-weight:600;vertical-align:top">${escapeHtml(v)}</td></tr>`,
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:#f9fafb;border:1px solid #eceef1;border-radius:10px;margin:20px 0 4px">${rows}</table>`;
}

function buttonHtml(button: { label: string; url: string }): string {
  const url = escapeHtml(button.url);
  // Table-based "bulletproof" button: renders as a real button in Outlook too.
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 8px"><tr><td style="border-radius:8px;background:${BUTTON_BG}"><a href="${url}" style="display:inline-block;padding:12px 24px;font-family:${FONT};font-size:15px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(button.label)}</a></td></tr></table>
<p style="margin:0 0 4px;font-size:12px;line-height:1.5;color:#9ca3af">Button not working? Paste this link into your browser:<br><a href="${url}" style="color:#6b7280;word-break:break-all">${url}</a></p>`;
}

function layout(o: LayoutOptions): string {
  const tone = TONES[o.tone ?? 'brand'];
  const eyebrow = o.eyebrow
    ? `<p style="margin:0 0 12px"><span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${tone.bg};color:${tone.fg};font-size:12px;font-weight:700;letter-spacing:0.02em;text-transform:uppercase">${escapeHtml(o.eyebrow)}</span></p>`
    : '';
  // The shared layout draws the name and logo, the card and the footer; only the words in the card are made here.
  return serviceEmailHtml({
    title: o.heading,
    preheader: o.preheader,
    accent: tone.bar,
    contentHtml: `${eyebrow}<h1 style="margin:0 0 12px;font-size:21px;line-height:1.35;font-weight:700;color:#111827">${escapeHtml(o.heading)}</h1>
${o.bodyHtml}${detailsTable(o.details ?? [])}${groupsHtml(o.groups ?? [])}${o.button ? buttonHtml(o.button) : ''}`,
    reason: o.footer,
    links: o.settingsUrl ? [{ label: 'Email settings', url: o.settingsUrl }] : [],
  });
}

const para = (html: string) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#374151">${html}</p>`;

function textVersion(lines: Array<string | null | undefined>): string {
  return lines
    .filter((l): l is string => l !== null && l !== undefined)
    .filter((line, i, arr) => !(line === '' && arr[i - 1] === ''))
    .join('\n')
    .trim();
}

const article = (role: string) => (/^[aeiou]/i.test(role) ? 'an' : 'a');

/** The role in the whole team, in plain words (database file 260). */
const TEAM_ROLE_WORDS: Record<string, string> = {
  admin: 'an admin: you see and manage every project',
  member: 'a member: you see only the projects you are invited to',
  viewer: 'a viewer: you can look, but not change anything',
};
const TEAM_ROLE_NAMES: Record<string, string> = { admin: 'Admin of the whole team', member: 'Member', viewer: 'Viewer / client' };

export function renderInvitationEmail(p: {
  toEmail: string;
  inviterName: string;
  projectName: string;
  inviteLink: string;
  role: string;
  /** The role in the whole team: admin, member or viewer. Left out by older callers. */
  teamRole?: string;
}): RenderedEmail {
  const subject = `Invitation to join ${p.projectName}`;
  const teamWords = p.teamRole ? TEAM_ROLE_WORDS[p.teamRole] : undefined;
  const intro = teamWords
    ? `${p.inviterName} has invited you to join "${p.projectName}".`
    : `${p.inviterName} has invited you to join "${p.projectName}" as ${article(p.role)} ${p.role}.`;
  const roleLines = teamWords
    ? [
        `In the whole team you are ${teamWords}.`,
        `In the project "${p.projectName}" you are ${article(p.role)} ${p.role}.`,
      ]
    : [];
  const expiry = 'This invitation expires in 7 days.';
  const html = layout({
    heading: subject,
    preheader: intro,
    eyebrow: 'Invitation',
    tone: 'brand',
    bodyHtml:
      para(escapeHtml(intro)) +
      roleLines.map((line) => para(escapeHtml(line))).join('') +
      para(escapeHtml('TaskCalendar is where your team plans work, tracks tasks and meets.')),
    details: teamWords
      ? [
          ['Project', p.projectName],
          ['Role in the team', TEAM_ROLE_NAMES[p.teamRole as string]],
          ['Role in the project', p.role],
          ['Invited by', p.inviterName],
        ]
      : [
          ['Project', p.projectName],
          ['Role', p.role],
          ['Invited by', p.inviterName],
        ],
    button: { label: 'Accept invitation', url: p.inviteLink },
    footer: `${expiry} If you weren't expecting this, you can ignore it.`,
  });
  const text = textVersion([
    'Hi,',
    '',
    intro,
    ...roleLines,
    '',
    `Accept the invitation here: ${p.inviteLink}`,
    '',
    expiry,
    '',
    BRAND_TEXT_LINE,
  ]);
  return { subject, html, text };
}

export function renderNotificationEmail(p: {
  title: string;
  body: string;
  actionUrl?: string;
  /** Defaults to the title. */
  subject?: string;
  /** Label/value rows shown under the message (e.g. a task's project, due date). */
  details?: Array<[string, string]>;
  actionLabel?: string;
  footer?: string;
  /** Small coloured label above the heading, e.g. "Overdue". */
  eyebrow?: string;
  tone?: EmailTone;
  /** Inbox preview line; defaults to the body. */
  preheader?: string;
  settingsUrl?: string;
  /** Named lists under the message, each line with the address it opens. */
  groups?: EmailGroup[];
}): RenderedEmail {
  const details = (p.details ?? []).filter(([, v]) => v);
  const groups = p.groups ?? [];
  const html = layout({
    heading: p.title,
    preheader: p.preheader ?? p.body,
    eyebrow: p.eyebrow,
    tone: p.tone,
    bodyHtml: p.body ? para(escapeHtml(p.body).replace(/\r?\n/g, '<br>')) : '',
    details,
    groups,
    button: p.actionUrl ? { label: p.actionLabel || 'Open in TaskCalendar', url: p.actionUrl } : undefined,
    footer: p.footer,
    settingsUrl: p.settingsUrl,
  });
  const text = textVersion([
    p.body,
    '',
    ...details.map(([k, v]) => `${k}: ${v}`),
    details.length ? '' : null,
    ...groupsText(groups),
    p.actionUrl ? `Open: ${p.actionUrl}` : null,
    p.footer ?? null,
    p.settingsUrl ? `Email settings: ${p.settingsUrl}` : null,
    '',
    BRAND_TEXT_LINE,
  ]);
  return { subject: p.subject || p.title, html, text };
}
