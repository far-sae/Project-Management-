/**
 * Reminders: what the page and the servers both know.
 *
 * A reminder is a notification of one of the types below. Each type belongs
 * to one switch of the person's own settings (Settings, Notifications). A
 * switch that is off stops the notice in the app and its email; a switch that
 * was never touched counts as on.
 *
 * The same list is in three more places, and a test keeps them the same
 * (tests/unit/reminders/registry.test.ts):
 *   - the database: table notification_email_types (migration 285), which
 *     decides which notices are emailed and under which switch;
 *   - supabase/functions/_shared/taskNotificationEmail.ts, which writes the
 *     email (it cannot import this file);
 *   - src/lib/notificationPreferences.ts, the app's own check.
 *
 * To add a type: add it here, add its row to notification_email_types in a
 * new database file, and send it with notifyPerson() (api/_reminders/core.ts).
 *
 * Pure: no database, no network, nothing of Node.
 */

/** The switches for reminders in a person's notification settings. */
export const REMINDER_PREF_KEYS = ["crmReminders", "hrReminders", "moneyAlerts", "socialAlerts", "dailySummary"] as const;
export type ReminderPrefKey = (typeof REMINDER_PREF_KEYS)[number];

/** Each switch as Settings shows it, and the line under an email that says why it came. */
export const REMINDER_PREFS: Record<ReminderPrefKey, { label: string; desc: string; reason: string }> = {
  crmReminders: {
    label: "CRM reminders",
    desc: "Follow-ups and meetings, a lead who answered or is waiting, cold deals, approvals that wait",
    reason: "You're getting this because CRM reminders are on in your settings.",
  },
  hrReminders: {
    label: "HR reminders",
    desc: "Leave, clock and document reminders, and requests that wait for you",
    reason: "You're getting this because HR reminders are on in your settings.",
  },
  moneyAlerts: {
    label: "Money alerts",
    desc: "Fees not received, credits, phone numbers and your plan",
    reason: "You're getting this because money alerts are on in your settings.",
  },
  socialAlerts: {
    label: "Social media alerts",
    desc: "A post that was not posted, an account to connect again, posts that wait for a yes",
    reason: "You're getting this because social media alerts are on in your settings.",
  },
  dailySummary: {
    label: "Morning summary",
    desc: "One email at 8 in the morning with what is due today, only when there is something",
    reason: "You're getting this because the morning summary is on in your settings.",
  },
};

/**
 * Every reminder type and its switch. The first five each say one thing; the
 * last four are the type of every other reminder of their area (a meeting
 * soon, a document that expires, a fee not received, a post that failed).
 */
export const REMINDER_TYPES = {
  /** A CRM follow-up: due today, due in a few minutes, or the morning line about overdue ones. */
  crm_follow_up: "crmReminders",
  /** A lead answered an email. */
  crm_lead_reply: "crmReminders",
  /** A lead still waits: no answer to their reply after a day, or a new lead nobody contacted. */
  crm_lead_waiting: "crmReminders",
  /** The weekly line about a person's deals that went cold. */
  crm_deals_cold: "crmReminders",
  /** The morning summary. */
  daily_summary: "dailySummary",
  /** Any other CRM reminder. */
  crm_reminder: "crmReminders",
  hr_reminder: "hrReminders",
  money_alert: "moneyAlerts",
  social_alert: "socialAlerts",
} as const satisfies Record<string, ReminderPrefKey>;

/**
 * Notices that are always sent, in the bell and by email, whatever the
 * person's switches say: without them the team stops working and nobody
 * knows why. Today: "Your team is out of credits" (migration 287). In
 * notification_email_types they stand under ALWAYS_PREF_KEY, a key no person
 * has in their settings.
 */
export const ALWAYS_SENT_TYPES = ["credits_out"] as const;
export const ALWAYS_PREF_KEY = "always";
export const isAlwaysSent = (type: unknown): boolean => (ALWAYS_SENT_TYPES as readonly unknown[]).includes(type);

export type ReminderType = keyof typeof REMINDER_TYPES;

export const isReminderType = (value: unknown): value is ReminderType => typeof value === "string" && Object.prototype.hasOwnProperty.call(REMINDER_TYPES, value);

/** The switch a reminder type belongs to, or null for a type that is not a reminder. */
export const reminderPrefOf = (type: string): ReminderPrefKey | null => (isReminderType(type) ? REMINDER_TYPES[type] : null);

/** One thing an email lists under its message: a line of words, and the page of this app it opens. */
export type NoticeItem = {
  text: string;
  /** A path inside this app ("/crm/deals/…"). Anything else is shown without a link. */
  link?: string;
  /** A few words after the line, in grey: the workspace, a date. */
  note?: string;
};

/** A named list of things in an email ("Tasks due today"). */
export type NoticeGroup = {
  title: string;
  items: NoticeItem[];
  /** How many more there are than the ones listed. */
  more?: number;
};

/** What a notice carries for its email beyond the title and the message (notifications.details). */
export type NoticeDetails = { groups?: NoticeGroup[] };

/** The most items of one group an email lists; the rest become "and N more". */
export const GROUP_LIMIT = 10;

/** A list cut to what an email shows, with the count of what was left out. */
export function groupOf(title: string, items: NoticeItem[], limit: number = GROUP_LIMIT): NoticeGroup {
  const more = Math.max(0, items.length - limit);
  return more > 0 ? { title, items: items.slice(0, limit), more } : { title, items };
}
