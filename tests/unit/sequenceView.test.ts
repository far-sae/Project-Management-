import { describe, expect, it } from 'vitest';
import {
  dayNumbers, percent, peopleTab, PEOPLE_TABS, stepKindLabel, stepTitle, matchesPeopleTab, rateOf,
} from '@/lib/email/sequenceView';
import type { EmailEnrollment } from '@/lib/email/types';

const person = (over: Partial<EmailEnrollment> = {}): EmailEnrollment => ({
  id: 'e1', sequenceId: 's1', organizationId: 'o1', contactId: null, toEmail: 'sam@northwind.example',
  toName: 'Sam', mergeData: {}, accountId: null, currentStep: 0, nextDueAt: null, lastMessageId: null,
  status: 'active', stopReason: null, stoppedAt: null, createdAt: new Date(0), pinnedAt: null, pausedAt: null,
  ...over,
});

describe('the day each step happens on', () => {
  it('starts on day 1 and adds the waits, in whole days', () => {
    expect(dayNumbers([0, 48, 96])).toEqual([1, 3, 7]);
    expect(dayNumbers([0, 5, 24])).toEqual([1, 1, 2]);
    expect(dayNumbers([])).toEqual([]);
  });

  it('names a step the way Apollo does', () => {
    expect(stepTitle(3, 'call')).toBe('Day 3 · Phone call');
    expect(stepKindLabel('auto_email')).toBe('Automatic email');
    expect(stepKindLabel('manual_email')).toBe('Manual email');
    expect(stepKindLabel('todo')).toBe('To-do');
    expect(stepKindLabel('linkedin')).toBe('LinkedIn reminder');
  });
});

describe('rates', () => {
  it('are whole percents and zero when nothing went out', () => {
    expect(percent(1, 3)).toBe('33%');
    expect(percent(0, 0)).toBe('0%');
    expect(rateOf(2, 4)).toBe(50);
  });
});

describe('the People tab', () => {
  it('has the tabs Apollo has', () => {
    expect(PEOPLE_TABS.map((t) => t.label)).toEqual(['All', 'Active', 'Paused', 'Finished', 'Replied', 'Bounced', 'Unsubscribed', 'Not sent']);
  });

  it('puts each person under the right tab', () => {
    expect(peopleTab(person())).toBe('active');
    expect(peopleTab(person({ status: 'paused' }))).toBe('paused');
    expect(peopleTab(person({ status: 'completed' }))).toBe('finished');
    expect(peopleTab(person({ status: 'stopped', stopReason: 'replied' }))).toBe('replied');
    expect(peopleTab(person({ status: 'stopped', stopReason: 'bounced' }))).toBe('bounced');
    expect(peopleTab(person({ status: 'stopped', stopReason: 'unsubscribed' }))).toBe('unsubscribed');
    expect(peopleTab(person({ status: 'stopped', stopReason: 'manual' }))).toBe('stopped');
  });

  it('counts somebody still waiting for a first email as not sent', () => {
    expect(matchesPeopleTab(person(), 'not_sent')).toBe(true);
    expect(matchesPeopleTab(person({ pinnedAt: new Date() }), 'not_sent')).toBe(false);
    expect(matchesPeopleTab(person({ status: 'completed' }), 'not_sent')).toBe(false);
    expect(matchesPeopleTab(person({ status: 'stopped', stopReason: 'manual' }), 'all')).toBe(true);
  });
});
