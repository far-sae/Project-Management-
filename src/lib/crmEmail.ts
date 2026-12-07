/**
 * CRM Settings -> Email in the browser: what the documents server sends about
 * the CRM's mailboxes and settings, and the small rules the screens share
 * (which mailboxes the From choice offers, the hours and days, the words).
 * Pure: no React, no network.
 */
import type { CrmEmailView, MailboxView } from '../../api/_signroom/crmEmailActions';
import type { CrmEmailSettings } from '../../api/_signroom/crmEmailStore';

export type { CrmEmailView, MailboxView, CrmEmailSettings };

/** The mailboxes an email can go from: the ready ones, the default first. */
export function fromChoices(view: CrmEmailView | null): MailboxView[] {
  if (!view) return [];
  const ready = (Array.isArray(view.mailboxes) ? view.mailboxes : []).filter((m) => m.ready);
  return [...ready.filter((m) => m.isDefault), ...ready.filter((m) => !m.isDefault)];
}

/** The From choice is shown only when there is a real choice: two or more mailboxes that can send. */
export const showsFromChoice = (view: CrmEmailView | null): boolean => fromChoices(view).length >= 2;

/** The mailbox picked when the window opens: the default one. */
export const defaultFrom = (view: CrmEmailView | null): string => fromChoices(view)[0]?.id ?? '';

export const KIND_LABEL: Record<MailboxView['kind'], string> = { smtp: 'Password', google: 'Google', microsoft: 'Microsoft' };

export const DAY_LABELS: Array<{ day: number; short: string; long: string }> = [
  { day: 1, short: 'Mon', long: 'Monday' },
  { day: 2, short: 'Tue', long: 'Tuesday' },
  { day: 3, short: 'Wed', long: 'Wednesday' },
  { day: 4, short: 'Thu', long: 'Thursday' },
  { day: 5, short: 'Fri', long: 'Friday' },
  { day: 6, short: 'Sat', long: 'Saturday' },
  { day: 7, short: 'Sun', long: 'Sunday' },
];

/** "09:00" for 9; "24:00" is the end of the day. */
export const hourLabel = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

/** The time zones the browser knows, with the company's own first; a short list where the browser cannot list them. */
export function timeZones(current: string): string[] {
  let all: string[] = [];
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    all = supported ? supported('timeZone') : [];
  } catch {
    all = [];
  }
  if (!all.length) all = ['Europe/London', 'Europe/Dublin', 'Europe/Paris', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Karachi', 'Asia/Dubai', 'Asia/Kolkata', 'Australia/Sydney', 'UTC'];
  return [current, ...all.filter((z) => z !== current)];
}

/** One line on what a mailbox's reading of replies is doing. */
export function readingSentence(m: MailboxView): string {
  if (m.reading === 'on') return 'Replies show in the CRM inbox.';
  if (m.reading === 'error') return m.readingProblem || 'Replies could not be read the last time.';
  if (m.reading === 'reconnect') return 'Reconnect to see replies here.';
  return 'Replies go to this mailbox only. Add its reading details to see them in the CRM.';
}

/** The usual IMAP server of each password preset, for the reading form. */
export const IMAP_PRESETS: Record<string, string> = {
  gmail: 'imap.gmail.com',
  outlook: 'outlook.office365.com',
  ionos: 'imap.ionos.co.uk',
  yahoo: 'imap.mail.yahoo.com',
  zoho: 'imap.zoho.eu',
  godaddy: 'imap.secureserver.net',
  hostinger: 'imap.hostinger.com',
};
