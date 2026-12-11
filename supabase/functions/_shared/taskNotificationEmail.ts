// Pure helpers for the `notification-emails` Edge Function (no remote imports
// so Vitest can load them): which notifications get an email, and what the
// email says — including the task's details from the task form.
//
// Two kinds of notice are emailed:
//   - a notice about a task (assigned, updated, due, a comment): the task
//     email, with the task's details and a button to the task;
//   - a reminder (a CRM follow-up, the morning summary, a lead who answered,
//     deals going cold…): the general email, with the notice's own words, the
//     lists it carries, one button to the page it is about and an honest line
//     about why it came.

import { type EmailGroup, type EmailTone, renderNotificationEmail, type RenderedEmail } from './emailTemplates.ts';

/** One row returned by the claim_notification_emails() database function. */
export interface ClaimedNotificationEmail {
  notification_id: string;
  type: string;
  title: string;
  message: string;
  task_id: string | null;
  project_id: string | null;
  recipient_email: string | null;
  recipient_name: string | null;
  prefs: Record<string, unknown> | null;
  timezone: string | null;
  task_title: string | null;
  task_due_date: string | null;
  task_priority: string | null;
  task_urgent: boolean | null;
  task_status_label: string | null;
  project_name: string | null;
  task_meeting_at: string | null;
  task_meeting_minutes: number | null;
  /** The page of the app the notice is about ("/crm/contacts/…"). Absent before migration 285. */
  link?: string | null;
  /** What the email lists under the message: { groups: [{ title, items: [{ text, link, note }], more }] }. */
  details?: unknown;
  /** The Settings switch the database names for this type (notification_email_types). Null for a task notice. */
  pref_key?: string | null;
}

/**
 * Notification types that are emailed, and the Settings switch that controls
 * each. Chat messages are left out on purpose — one email per chat message
 * would flood inboxes (they still chime and pop up in the app).
 */
const EMAIL_CATEGORY: Record<string, string> = {
  task_assigned: 'taskAssigned',
  task_completed: 'taskCompleted',
  task_updated: 'projectUpdates',
  task_reminder: 'projectUpdates',
  task_overdue: 'projectUpdates',
  comment_mention: 'projectUpdates',
  comment_added: 'projectUpdates',
};

/**
 * The reminder types and the Settings switch of each. The same list as
 * api/_reminders/shared/types.ts and the table notification_email_types
 * (migration 285); this file cannot import the first, so a test keeps the
 * three the same (tests/unit/reminderEmail.test.ts).
 */
export const REMINDER_EMAIL_CATEGORY: Record<string, string> = {
  crm_follow_up: 'crmReminders',
  crm_lead_reply: 'crmReminders',
  crm_lead_waiting: 'crmReminders',
  crm_deals_cold: 'crmReminders',
  daily_summary: 'dailySummary',
  crm_reminder: 'crmReminders',
  hr_reminder: 'hrReminders',
  money_alert: 'moneyAlerts',
  social_alert: 'socialAlerts',
};

/** The line under a reminder's email that says why it came, by switch. */
export const REMINDER_EMAIL_REASON: Record<string, string> = {
  crmReminders: "You're getting this because CRM reminders are on in your settings.",
  hrReminders: "You're getting this because HR reminders are on in your settings.",
  moneyAlerts: "You're getting this because money alerts are on in your settings.",
  socialAlerts: "You're getting this because social media alerts are on in your settings.",
  dailySummary: "You're getting this because the morning summary is on in your settings.",
};
const DEFAULT_REASON = "You're getting this because of your notification settings.";

/**
 * Notices that are always emailed, whatever the person's switches say:
 * without them the team stops working and nobody knows why ("Your team is
 * out of credits", migration 287). The same list as ALWAYS_SENT_TYPES in
 * api/_reminders/shared/types.ts; the database names them with the switch
 * ALWAYS_PREF_KEY, so one added there later is always emailed too.
 */
export const ALWAYS_EMAILED_TYPES: readonly string[] = ['credits_out'];
export const ALWAYS_PREF_KEY = 'always';
const ALWAYS_REASON = 'This notice is always sent: it is about something your team needs to keep working.';
const isAlwaysEmailed = (type: string, prefKey?: string | null): boolean => ALWAYS_EMAILED_TYPES.includes(type) || prefKey === ALWAYS_PREF_KEY;

/**
 * True when this notice is emailed to this person. `prefKey` is the switch
 * the database names for the type (claim_notification_emails.pref_key): a
 * type added to notification_email_types later is emailed with no change
 * here.
 */
export function shouldEmailNotification(type: string, prefs: Record<string, unknown> | null | undefined, prefKey?: string | null): boolean {
  // No switch stops these (not the one for all email either).
  if (isAlwaysEmailed(type, prefKey)) return true;
  const category = EMAIL_CATEGORY[type] ?? REMINDER_EMAIL_CATEGORY[type] ?? (prefKey || undefined);
  if (!category) return false;
  const p = prefs ?? {};
  return p.email !== false && p[category] !== false;
}

function fmt(iso: string, timeZone: string | null, opts: Intl.DateTimeFormatOptions): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: timeZone || 'UTC' }).format(d);
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(d);
  }
}

const DATE: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' };
const DATE_TIME: Intl.DateTimeFormatOptions = { ...DATE, hour: '2-digit', minute: '2-digit', hour12: false };

const PRIORITY_LABEL: Record<string, string> = { high: 'High', medium: 'Medium', low: 'Low' };

/** The small coloured label above the heading. */
export function emailLabel(row: Pick<ClaimedNotificationEmail, 'type' | 'title'>): { eyebrow: string; tone: EmailTone } {
  const title = (row.title || '').toLowerCase();
  if (title.includes('meeting')) return { eyebrow: 'Meeting', tone: 'meeting' };
  if (title.includes('urgent')) return { eyebrow: 'Urgent', tone: 'danger' };
  switch (row.type) {
    case 'task_assigned':
      return { eyebrow: 'Assigned', tone: 'brand' };
    case 'task_overdue':
      return { eyebrow: 'Overdue', tone: 'danger' };
    case 'task_reminder':
      return { eyebrow: 'Due soon', tone: 'warning' };
    case 'task_completed':
      return { eyebrow: 'Completed', tone: 'success' };
    case 'comment_mention':
      return { eyebrow: 'Mention', tone: 'info' };
    case 'comment_added':
      return { eyebrow: 'Comment', tone: 'info' };
    default:
      return { eyebrow: 'Update', tone: 'neutral' };
  }
}

export function renderTaskNotificationEmail(row: ClaimedNotificationEmail, appUrl: string): RenderedEmail {
  const details: Array<[string, string]> = [];
  if (row.task_title) details.push(['Task', row.task_title]);
  if (row.project_name) details.push(['Project', row.project_name]);
  if (row.task_status_label) details.push(['Status', row.task_status_label]);
  const due = row.task_due_date ? fmt(row.task_due_date, row.timezone, DATE) : null;
  if (due) details.push(['Due', due]);
  if (row.task_priority) details.push(['Priority', PRIORITY_LABEL[row.task_priority] ?? row.task_priority]);
  if (row.task_urgent) details.push(['Urgent', 'Yes 🚨']);
  const meeting = row.task_meeting_at ? fmt(row.task_meeting_at, row.timezone, DATE_TIME) : null;
  if (meeting) details.push(['Meeting', `${meeting} · ${row.task_meeting_minutes || 30} min`]);

  const base = appUrl.replace(/\/+$/, '');
  const actionUrl = row.project_id
    ? `${base}/project/${row.project_id}${row.task_id ? `?taskId=${row.task_id}` : ''}`
    : base;

  const title = row.title || 'TaskCalendar update';
  const subject =
    row.task_title && !title.includes(row.task_title) ? `${title}: ${row.task_title}` : title;
  const { eyebrow, tone } = emailLabel(row);
  const preheader = [row.task_title, row.project_name, due ? `due ${due}` : null]
    .filter(Boolean)
    .join(' · ');

  return renderNotificationEmail({
    title,
    subject,
    body: row.message || '',
    details,
    eyebrow,
    tone,
    preheader: preheader || row.message || title,
    actionUrl,
    actionLabel: meeting && eyebrow === 'Meeting' ? 'Open task to join' : row.task_id ? 'Open task' : undefined,
    footer: "You're getting this because you're on this task.",
    settingsUrl: `${base}/settings`,
  });
}

// ── reminders ──────────────────────────────────────────────────────────

/** The small coloured label of a reminder's email. */
const REMINDER_LABEL: Record<string, { eyebrow: string; tone: EmailTone }> = {
  crm_follow_up: { eyebrow: 'Follow-up', tone: 'warning' },
  crm_lead_reply: { eyebrow: 'A lead answered', tone: 'success' },
  crm_lead_waiting: { eyebrow: 'A lead is waiting', tone: 'warning' },
  crm_deals_cold: { eyebrow: 'Deals', tone: 'warning' },
  daily_summary: { eyebrow: 'Your day', tone: 'brand' },
  crm_reminder: { eyebrow: 'CRM', tone: 'info' },
  hr_reminder: { eyebrow: 'HR', tone: 'info' },
  money_alert: { eyebrow: 'Money', tone: 'warning' },
  social_alert: { eyebrow: 'Social media', tone: 'warning' },
  credits_out: { eyebrow: 'Credits', tone: 'danger' },
};

/** A path inside the app ("/crm/tasks?follow-up=…"), or null. The same rule as the bell's own (src/lib/notificationLink.ts). */
export function appPathOf(link: unknown): string | null {
  if (typeof link !== 'string' || link.length < 2 || link.length > 300) return null;
  if (!link.startsWith('/') || link.startsWith('//') || link.includes('\\')) return null;
  return /^[!-~]+$/.test(link) ? link : null;
}

const MAX_GROUPS = 12;
const MAX_ITEMS = 25;
const clip = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/** The lists a notice carries, as far as they are what they should be. Everything in them is shown as text. */
export function emailGroupsOf(details: unknown, base: string): EmailGroup[] {
  const raw = details && typeof details === 'object' ? (details as { groups?: unknown }).groups : null;
  if (!Array.isArray(raw)) return [];
  const groups: EmailGroup[] = [];
  for (const g of raw.slice(0, MAX_GROUPS)) {
    if (!g || typeof g !== 'object') continue;
    const { title, items, more } = g as { title?: unknown; items?: unknown; more?: unknown };
    if (typeof title !== 'string' || !Array.isArray(items)) continue;
    const good = items.filter((i): i is { text: string; link?: unknown; note?: unknown } => !!i && typeof i === 'object' && typeof (i as { text?: unknown }).text === 'string' && (i as { text: string }).text.trim() !== '');
    if (good.length === 0) continue;
    const shown = good.slice(0, MAX_ITEMS).map((i) => {
      const path = appPathOf(i.link);
      return { text: clip(i.text, 200), url: path ? `${base}${path}` : undefined, note: typeof i.note === 'string' && i.note ? clip(i.note, 200) : undefined };
    });
    const left = good.length - shown.length + (typeof more === 'number' && more > 0 ? Math.floor(more) : 0);
    groups.push({ title: clip(title, 120), items: shown, more: left > 0 ? left : undefined });
  }
  return groups;
}

/**
 * The email of a notice that is not about a task: its title and message, the
 * lists it carries, one button that opens the page it is about, the reason it
 * came and the link to the email settings.
 */
export function renderGeneralNotificationEmail(row: ClaimedNotificationEmail, appUrl: string): RenderedEmail {
  const base = appUrl.replace(/\/+$/, '');
  const path = appPathOf(row.link);
  const prefKey = REMINDER_EMAIL_CATEGORY[row.type] ?? row.pref_key ?? '';
  const label = REMINDER_LABEL[row.type] ?? { eyebrow: 'Reminder', tone: 'neutral' as EmailTone };
  const title = row.title || 'TaskCalendar reminder';
  return renderNotificationEmail({
    title,
    subject: title,
    body: row.message || '',
    groups: emailGroupsOf(row.details, base),
    eyebrow: label.eyebrow,
    tone: label.tone,
    preheader: row.message || title,
    actionUrl: path ? `${base}${path}` : base,
    actionLabel: 'Open in TaskCalendar',
    footer: isAlwaysEmailed(row.type, row.pref_key) ? ALWAYS_REASON : REMINDER_EMAIL_REASON[prefKey] ?? DEFAULT_REASON,
    settingsUrl: `${base}/settings?tab=notifications`,
  });
}

/**
 * The email for any queued notice. One about a task (it names a task or a
 * project) gets the task email; every other one gets the general email, so
 * its button opens its own page and its footer says the truth.
 */
export function renderNotificationEmailFor(row: ClaimedNotificationEmail, appUrl: string): RenderedEmail {
  const aboutTask = !!EMAIL_CATEGORY[row.type] && (!!row.task_id || !!row.project_id || !appPathOf(row.link));
  return aboutTask ? renderTaskNotificationEmail(row, appUrl) : renderGeneralNotificationEmail(row, appUrl);
}
