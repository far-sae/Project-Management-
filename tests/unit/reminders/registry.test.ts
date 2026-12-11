import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALWAYS_PREF_KEY, ALWAYS_SENT_TYPES, groupOf, isAlwaysSent, isReminderType, REMINDER_PREF_KEYS, REMINDER_PREFS, REMINDER_TYPES, reminderPrefOf } from '../../../api/_reminders/shared/types';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  isEmailDeliveryAllowed,
  isInAppNotificationAllowed,
  normalizeNotificationPreferences,
} from '@/lib/notificationPreferences';
import type { NotificationType } from '@/types/notification';
import { notificationTarget } from '@/lib/notificationLink';

/**
 * The reminder types and their switches are written down in four places (the
 * server, the app, the email function and the database). They must say the
 * same; tests/sql/reminders.test.ts and tests/unit/reminderEmail.test.ts hold
 * the database and the email function to this list, this file holds the app.
 */
describe('the reminder types and their switches', () => {
  it('every type belongs to one of the five switches', () => {
    expect([...REMINDER_PREF_KEYS]).toEqual(['crmReminders', 'hrReminders', 'moneyAlerts', 'socialAlerts', 'dailySummary']);
    for (const [type, key] of Object.entries(REMINDER_TYPES)) {
      expect(REMINDER_PREF_KEYS, type).toContain(key);
      expect(reminderPrefOf(type)).toBe(key);
      expect(isReminderType(type)).toBe(true);
    }
    expect(reminderPrefOf('task_assigned')).toBeNull();
    expect(isReminderType('toString')).toBe(false);
  });

  it('each switch has a plain label, one line, and an honest reason for the email', () => {
    for (const key of REMINDER_PREF_KEYS) {
      const p = REMINDER_PREFS[key];
      expect(p.label.length, key).toBeGreaterThan(3);
      expect(p.desc.length, key).toBeLessThanOrEqual(100);
      expect(p.reason, key).toMatch(/^You're getting this because .+ in your settings\.$/);
    }
  });

  it('the database files list the same types under the same switches', () => {
    // 285 has the first eight; 287 adds the social media alerts and the notice that is always sent.
    const listed = ['285_reminders.sql', '287_more_reminders.sql'].flatMap((file) => {
      const sql = readFileSync(join(process.cwd(), 'supabase', 'migrations', file), 'utf8');
      return [...sql.matchAll(/^\s*\('([a-z_]+)', '([a-zA-Z]+)'\)[,]?\s*$/gm)].map((m) => [m[1], m[2]]);
    });
    expect(Object.fromEntries(listed)).toEqual({ ...REMINDER_TYPES, ...Object.fromEntries(ALWAYS_SENT_TYPES.map((type) => [type, ALWAYS_PREF_KEY])) });
  });

  it('a notice that is always sent is not a reminder type: it stands under no switch a person has', () => {
    for (const type of ALWAYS_SENT_TYPES) {
      expect(isReminderType(type), type).toBe(false);
      expect(isAlwaysSent(type), type).toBe(true);
    }
    expect(isAlwaysSent('money_alert')).toBe(false);
    expect(REMINDER_PREF_KEYS as readonly string[]).not.toContain(ALWAYS_PREF_KEY);
  });

  it('groupOf cuts a list to what an email shows and counts the rest', () => {
    const items = Array.from({ length: 13 }, (_, i) => ({ text: `Thing ${i + 1}` }));
    expect(groupOf('Things', items.slice(0, 3))).toEqual({ title: 'Things', items: items.slice(0, 3) });
    expect(groupOf('Things', items)).toEqual({ title: 'Things', items: items.slice(0, 10), more: 3 });
  });
});

describe('the app knows the new switches', () => {
  it('they are on for somebody who never chose', () => {
    expect(DEFAULT_NOTIFICATION_PREFERENCES).toMatchObject({ crmReminders: true, hrReminders: true, moneyAlerts: true, socialAlerts: true, dailySummary: true });
    expect(normalizeNotificationPreferences(null)).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    // Saved before the switches were there: a missing key counts as on.
    expect(normalizeNotificationPreferences({ email: true, taskAssigned: false })).toMatchObject({ taskAssigned: false, crmReminders: true, dailySummary: true });
  });

  it('a choice that was saved is kept when the settings are read and written again', () => {
    const saved = normalizeNotificationPreferences({ crmReminders: false, dailySummary: false, hrReminders: true });
    expect(saved).toMatchObject({ crmReminders: false, dailySummary: false, hrReminders: true, moneyAlerts: true, email: true });
    expect(normalizeNotificationPreferences(saved)).toEqual(saved);
  });

  it('each reminder type obeys its own switch, in the bell and by email', () => {
    for (const [type, key] of Object.entries(REMINDER_TYPES) as Array<[NotificationType, keyof typeof DEFAULT_NOTIFICATION_PREFERENCES]>) {
      const off = { ...DEFAULT_NOTIFICATION_PREFERENCES, [key]: false };
      expect(isInAppNotificationAllowed(DEFAULT_NOTIFICATION_PREFERENCES, type), type).toBe(true);
      expect(isInAppNotificationAllowed(off, type), type).toBe(false);
      expect(isEmailDeliveryAllowed(off, type), type).toBe(false);
      expect(isEmailDeliveryAllowed({ ...DEFAULT_NOTIFICATION_PREFERENCES, email: false }, type), type).toBe(false);
      // Another switch changes nothing for it.
      expect(isInAppNotificationAllowed({ ...DEFAULT_NOTIFICATION_PREFERENCES, projectUpdates: false, taskAssigned: false }, type), type).toBe(true);
    }
    expect(isInAppNotificationAllowed({ ...DEFAULT_NOTIFICATION_PREFERENCES, crmReminders: false }, 'task_reminder')).toBe(true);
  });
});

describe('the switches in Settings', () => {
  const page = readFileSync(join(process.cwd(), 'src', 'pages', 'Settings.tsx'), 'utf8');

  it('shows one switch for each reminder switch, with the label and the line of the shared list', () => {
    expect(page).toContain('REMINDER_PREF_KEYS.map((key) => {');
    expect(page).toContain('const { label, desc } = REMINDER_PREFS[key];');
    expect(page).toContain('onCheckedChange={(checked) => handleNotificationChange(key, checked)}');
  });

  it('"Pause all" and "Enable all" move the reminder switches too', () => {
    const bulk = page.slice(page.indexOf('const handleNotificationsBulk'), page.indexOf('setNotifications(next);', page.indexOf('const handleNotificationsBulk')));
    for (const key of REMINDER_PREF_KEYS) expect(bulk, key).toContain(`${key}: checked`);
  });
});

describe('where a reminder leads', () => {
  it('opens the page its link names', () => {
    expect(notificationTarget({ link: '/crm/tasks?follow-up=0f000000-0000-4000-8000-000000000001' })).toBe('/crm/tasks?follow-up=0f000000-0000-4000-8000-000000000001');
    expect(notificationTarget({ link: '/crm/contacts/0f000000-0000-4000-8000-000000000002' })).toBe('/crm/contacts/0f000000-0000-4000-8000-000000000002');
    expect(notificationTarget({ link: '/email?tab=inbox' })).toBe('/email?tab=inbox');
    expect(notificationTarget({ link: '/tasks' })).toBe('/tasks');
    expect(notificationTarget({ link: 'https://elsewhere.example' })).toBeNull();
  });
});
