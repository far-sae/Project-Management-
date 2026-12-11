import { describe, expect, it } from 'vitest';
import {
  ALWAYS_EMAILED_TYPES,
  ALWAYS_PREF_KEY,
  renderGeneralNotificationEmail,
  renderNotificationEmailFor,
  REMINDER_EMAIL_CATEGORY,
  REMINDER_EMAIL_REASON,
  shouldEmailNotification,
  type ClaimedNotificationEmail,
} from '@/supabase-functions/_shared/taskNotificationEmail';
import { ALWAYS_PREF_KEY as SERVER_ALWAYS_KEY, ALWAYS_SENT_TYPES, REMINDER_PREFS, REMINDER_TYPES } from '../../api/_reminders/shared/types';

/**
 * The email of a notice that is not about a task (a reminder): its own words,
 * one button that opens the page the notice is about, an honest line about
 * why it came, and the lists the notice carries.
 */

const APP = 'https://taskcalendar.co.uk';

const reminder = (over: Partial<ClaimedNotificationEmail> = {}): ClaimedNotificationEmail => ({
  notification_id: 'n1',
  type: 'crm_follow_up',
  title: 'Follow-up due today: Call Elena Rossi',
  message: 'Due today at 15:00, about Elena Rossi.',
  task_id: null,
  project_id: null,
  recipient_email: 'sam@northwind.example',
  recipient_name: 'Sam',
  prefs: {},
  timezone: 'Europe/London',
  task_title: null,
  task_due_date: null,
  task_priority: null,
  task_urgent: null,
  task_status_label: null,
  project_name: null,
  task_meeting_at: null,
  task_meeting_minutes: null,
  link: '/crm/tasks?follow-up=0f000000-0000-4000-8000-000000000001',
  details: null,
  pref_key: 'crmReminders',
  ...over,
});

describe('which reminders are emailed', () => {
  it('knows every reminder type and its switch, exactly as the server and the database do', () => {
    expect(REMINDER_EMAIL_CATEGORY).toEqual({ ...REMINDER_TYPES });
    expect(REMINDER_EMAIL_REASON).toEqual(Object.fromEntries(Object.entries(REMINDER_PREFS).map(([key, p]) => [key, p.reason])));
  });

  it('emails a reminder unless the person switched email or that kind off', () => {
    for (const type of Object.keys(REMINDER_TYPES)) expect(shouldEmailNotification(type, {}), type).toBe(true);
    expect(shouldEmailNotification('crm_follow_up', { email: false })).toBe(false);
    expect(shouldEmailNotification('crm_follow_up', { crmReminders: false })).toBe(false);
    expect(shouldEmailNotification('crm_follow_up', { projectUpdates: false, dailySummary: false })).toBe(true);
    expect(shouldEmailNotification('daily_summary', { dailySummary: false })).toBe(false);
    expect(shouldEmailNotification('daily_summary', { crmReminders: false })).toBe(true);
    expect(shouldEmailNotification('hr_reminder', { hrReminders: false })).toBe(false);
    expect(shouldEmailNotification('money_alert', { moneyAlerts: false })).toBe(false);
  });

  it('takes the switch the database names for a type added later, and still emails nothing it does not know', () => {
    expect(shouldEmailNotification('something_new', {})).toBe(false);
    expect(shouldEmailNotification('something_new', {}, 'projectUpdates')).toBe(true);
    expect(shouldEmailNotification('something_new', { projectUpdates: false }, 'projectUpdates')).toBe(false);
    expect(shouldEmailNotification('something_new', { email: false }, 'projectUpdates')).toBe(false);
    expect(shouldEmailNotification('social_alert', { socialAlerts: false })).toBe(false);
    // The task types keep their own switches.
    expect(shouldEmailNotification('task_assigned', { taskAssigned: false })).toBe(false);
    expect(shouldEmailNotification('project_chat_message', {})).toBe(false);
  });

  it('always emails "out of credits", whatever the switches say, and says so honestly', () => {
    expect(ALWAYS_EMAILED_TYPES).toEqual([...ALWAYS_SENT_TYPES]);
    expect(ALWAYS_PREF_KEY).toBe(SERVER_ALWAYS_KEY);
    for (const prefs of [{}, { moneyAlerts: false }, { email: false }, { email: false, moneyAlerts: false, dailySummary: false }]) {
      expect(shouldEmailNotification('credits_out', prefs, 'always')).toBe(true);
      // A database that names another type as always sent is believed too.
      expect(shouldEmailNotification('something_new', prefs, 'always')).toBe(true);
    }
    // The 80% warning is a money alert like any other.
    expect(shouldEmailNotification('money_alert', { moneyAlerts: false }, 'moneyAlerts')).toBe(false);
    const e = renderGeneralNotificationEmail(reminder({ type: 'credits_out', pref_key: 'always', title: 'Your team is out of credits', message: 'Top up to continue.', link: '/settings?tab=subscription' }), APP);
    expect(e.subject).toBe('Your team is out of credits');
    expect(e.text).toContain('This notice is always sent: it is about something your team needs to keep working.');
    expect(e.text).not.toContain('are on in your settings');
    expect(e.html).toContain('href="https://taskcalendar.co.uk/settings?tab=subscription"');
  });
});

describe('the email of a reminder', () => {
  it('has the notice\'s own words, one button to its page, the honest reason and the settings link', () => {
    const e = renderGeneralNotificationEmail(reminder(), APP);
    expect(e.subject).toBe('Follow-up due today: Call Elena Rossi');
    expect(e.html).toContain('Follow-up due today: Call Elena Rossi');
    expect(e.html).toContain('Due today at 15:00, about Elena Rossi.');
    expect(e.html).toContain('href="https://taskcalendar.co.uk/crm/tasks?follow-up=0f000000-0000-4000-8000-000000000001"');
    expect(e.html).toContain("You&#39;re getting this because CRM reminders are on in your settings.");
    expect(e.html).toContain('href="https://taskcalendar.co.uk/settings?tab=notifications"');
    expect(e.html).toContain('Email settings');
    // Not the task email: no task footer, no button to the site root.
    expect(e.html).not.toContain("you&#39;re on this task");
    expect(e.html).not.toContain('Open task');
    expect(e.text).toContain('Due today at 15:00, about Elena Rossi.');
    expect(e.text).toContain('Open: https://taskcalendar.co.uk/crm/tasks?follow-up=0f000000-0000-4000-8000-000000000001');
    expect(e.text).toContain("You're getting this because CRM reminders are on in your settings.");
    expect(e.text).toContain('Email settings: https://taskcalendar.co.uk/settings?tab=notifications');
  });

  it('says why it came for each switch', () => {
    const reasonOf = (type: string, pref_key: string | null) => renderGeneralNotificationEmail(reminder({ type, pref_key }), APP).text;
    expect(reasonOf('daily_summary', 'dailySummary')).toContain("You're getting this because the morning summary is on in your settings.");
    expect(reasonOf('hr_reminder', 'hrReminders')).toContain("You're getting this because HR reminders are on in your settings.");
    expect(reasonOf('money_alert', 'moneyAlerts')).toContain("You're getting this because money alerts are on in your settings.");
    // Older database (no pref_key yet): the type still says which switch.
    expect(reasonOf('crm_deals_cold', null)).toContain('CRM reminders are on');
    // A type nobody told the email about: a true line all the same.
    expect(reasonOf('something_new', 'projectUpdates')).toContain("You're getting this because of your notification settings.");
    expect(reasonOf('social_alert', 'socialAlerts')).toContain("You're getting this because social media alerts are on in your settings.");
  });

  it('lists what the notice carries, grouped, each with its link and its note', () => {
    const e = renderGeneralNotificationEmail(
      reminder({
        type: 'daily_summary',
        pref_key: 'dailySummary',
        title: 'Your day: 2 tasks, 1 meeting',
        message: '2 tasks due today. 1 meeting today.',
        link: '/tasks',
        details: {
          groups: [
            { title: 'Tasks due today', items: [{ text: 'Send the quote', link: '/project/p1?taskId=t1', note: 'Harbour Dental website · Studio' }, { text: 'Write the brief', link: '/project/p2?taskId=t2' }], more: 3 },
            { title: 'Meetings today', items: [{ text: '10:30 Kick-off', link: '/calendar', note: 'Studio' }] },
          ],
        },
      }),
      APP,
    );
    expect(e.html).toContain('Tasks due today');
    expect(e.html).toContain('<a href="https://taskcalendar.co.uk/project/p1?taskId=t1"');
    expect(e.html).toContain('Send the quote');
    expect(e.html).toContain('Harbour Dental website · Studio');
    expect(e.html).toContain('and 3 more');
    expect(e.html).toContain('Meetings today');
    expect(e.html).toContain('<a href="https://taskcalendar.co.uk/calendar"');
    expect(e.text).toContain('Tasks due today');
    expect(e.text).toContain('- Send the quote (Harbour Dental website · Studio): https://taskcalendar.co.uk/project/p1?taskId=t1');
    expect(e.text).toContain('- Write the brief: https://taskcalendar.co.uk/project/p2?taskId=t2');
    expect(e.text).toContain('and 3 more');
    expect(e.text).toContain('- 10:30 Kick-off (Studio): https://taskcalendar.co.uk/calendar');
  });

  it('shows words from outside as text, never as HTML', () => {
    const e = renderGeneralNotificationEmail(
      reminder({
        type: 'crm_lead_reply',
        title: '<img src=x onerror=alert(1)> answered',
        message: '“<script>alert(1)</script> Hello”',
        details: { groups: [{ title: '<b>Leads</b>', items: [{ text: '<i>Elena</i>', note: '"quoted" & more', link: '/crm/contacts/abc' }] }] },
      }),
      APP,
    );
    expect(e.html).not.toContain('<img src=x');
    expect(e.html).not.toContain('<script>');
    expect(e.html).not.toContain('<b>Leads</b>');
    expect(e.html).not.toContain('<i>Elena</i>');
    expect(e.html).toContain('&lt;img src=x onerror=alert(1)&gt; answered');
    expect(e.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; Hello');
    expect(e.html).toContain('&quot;quoted&quot; &amp; more');
  });

  it('only ever links into the app', () => {
    for (const link of ['https://elsewhere.example/steal', '//elsewhere.example', 'javascript:alert(1)', '/\\elsewhere.example', 'crm/tasks', '/crm tasks', null]) {
      const e = renderGeneralNotificationEmail(reminder({ link, details: { groups: [{ title: 'Things', items: [{ text: 'A thing', link: link ?? undefined }] }] } }), APP);
      expect(e.html, String(link)).not.toContain('elsewhere.example');
      expect(e.html, String(link)).not.toContain('javascript:');
      // The button then opens the app itself.
      expect(e.html, String(link)).toContain('href="https://taskcalendar.co.uk"');
      expect(e.html, String(link)).toContain('A thing');
      expect(e.html, String(link)).not.toMatch(/<a href="[^"]*"[^>]*>A thing/);
    }
    // A site address with a slash at the end gives no double slash.
    expect(renderGeneralNotificationEmail(reminder(), 'https://taskcalendar.co.uk/').html).toContain('href="https://taskcalendar.co.uk/crm/tasks?follow-up=');
  });

  it('is not broken by details that are not what they should be', () => {
    for (const details of [null, undefined, 'text', 42, [], { groups: 'no' }, { groups: [null, 7, { title: 5, items: 'no' }, { title: 'Empty', items: [] }, { title: 'Half', items: [null, { text: 9 }, { text: 'Good one' }] }] }]) {
      const e = renderGeneralNotificationEmail(reminder({ details }), APP);
      expect(e.html).toContain('Follow-up due today');
      expect(e.html).not.toContain('undefined');
      expect(e.html).not.toContain('Empty');
    }
    expect(renderGeneralNotificationEmail(reminder({ details: { groups: [{ title: 'Half', items: [null, { text: 'Good one' }] }] } }), APP).html).toContain('Good one');
    // A very long list is cut: an email is not a page.
    const many = { groups: [{ title: 'Tasks', items: Array.from({ length: 80 }, (_, i) => ({ text: `Task number ${i + 1}` })) }] };
    const e = renderGeneralNotificationEmail(reminder({ details: many }), APP);
    expect(e.html).toContain('Task number 25');
    expect(e.html).not.toContain('Task number 26');
    expect(e.html).toContain('and 55 more');
  });

  it('carries the name, the logo and the line of TaskCalendar as every email of the app does', () => {
    const e = renderGeneralNotificationEmail(reminder(), APP);
    expect(e.html).toContain('TaskCalendar');
    expect(e.html).toContain('https://taskcalendar.co.uk/logo.png');
    expect(e.text).toContain('Sent with TaskCalendar: https://taskcalendar.co.uk');
  });
});

describe('choosing the email for a notice', () => {
  it('a task notice keeps the task email; a reminder gets its own', () => {
    const task = renderNotificationEmailFor(reminder({ type: 'task_reminder', title: 'Due today', message: '"Fix login" in Website is due today.', task_id: 't1', project_id: 'p1', task_title: 'Fix login', project_name: 'Website', link: null, pref_key: null }), APP);
    expect(task.subject).toBe('Due today: Fix login');
    expect(task.html).toContain('https://taskcalendar.co.uk/project/p1?taskId=t1');
    expect(task.html).toContain("You&#39;re getting this because you&#39;re on this task.");

    const followUp = renderNotificationEmailFor(reminder(), APP);
    expect(followUp.html).toContain('CRM reminders are on in your settings');
    expect(followUp.html).not.toContain("you&#39;re on this task");
  });

  it('an old follow-up notice (typed as a task reminder, with a page and no task) opens its page, not the site root', () => {
    const e = renderNotificationEmailFor(reminder({ type: 'task_reminder', title: 'Follow-up due', message: '“Call Elena” is due today.', link: '/crm/tasks?follow-up=abc', pref_key: null }), APP);
    expect(e.html).toContain('href="https://taskcalendar.co.uk/crm/tasks?follow-up=abc"');
    expect(e.html).not.toContain("you&#39;re on this task");
  });
});
