import { describe, expect, it } from 'vitest';
import { scheduleProblem, scheduleSummary, timeZoneOf, winnerOf } from '@/lib/email/sequenceView';

describe('a person\'s own time zone', () => {
  it('is read from the list, under any usual name, only when it is a real zone', () => {
    expect(timeZoneOf({ time_zone: 'Europe/London' })).toBe('Europe/London');
    expect(timeZoneOf({ Timezone: 'America/New_York' })).toBe('America/New_York');
    expect(timeZoneOf({ 'time zone': ' Asia/Tokyo ' })).toBe('Asia/Tokyo');
    expect(timeZoneOf({ time_zone: 'Mars/Olympus' })).toBeNull();
    expect(timeZoneOf({})).toBeNull();
    expect(timeZoneOf(undefined)).toBeNull();
  });
});

describe('sending days and hours', () => {
  const base = { scheduleEnabled: true, sendDays: [1, 2, 3, 4, 5], sendStartHour: 9, sendEndHour: 17, timeZone: 'Europe/London', usePersonTimeZone: true };

  it('says in one line when a sequence sends', () => {
    expect(scheduleSummary(base)).toBe("Mon, Tue, Wed, Thu, Fri, 9:00 to 17:00, in each person's time zone (else Europe/London)");
    expect(scheduleSummary({ ...base, usePersonTimeZone: false, sendDays: [6, 7] })).toBe('Sat, Sun, 9:00 to 17:00, Europe/London time');
    expect(scheduleSummary({ ...base, scheduleEnabled: false })).toBe('Any day and time the team\'s own sending hours allow');
  });

  it('refuses a schedule that could never send', () => {
    expect(scheduleProblem({ ...base, sendDays: [] })).toBe('Pick at least one day.');
    expect(scheduleProblem({ ...base, sendStartHour: 17, sendEndHour: 9 })).toBe('The start must be before the end.');
    expect(scheduleProblem({ ...base, timeZone: 'Nowhere/Here' })).toBe('Pick a real time zone.');
    expect(scheduleProblem(base)).toBeNull();
    expect(scheduleProblem({ ...base, scheduleEnabled: false, sendDays: [] })).toBeNull();
  });
});

describe('picking the A/B winner', () => {
  it('names the version with the better reply rate, then open rate, only once both have been sent enough', () => {
    const n = (sent: number, replied: number, opened: number) => ({ sent, delivered: sent, opened, openedAuto: 0, clicked: 0, replied, bounced: 0, unsubscribed: 0 });
    expect(winnerOf(n(50, 5, 20), n(50, 2, 30))).toBe('a');
    expect(winnerOf(n(50, 2, 20), n(50, 2, 30))).toBe('b');
    expect(winnerOf(n(5, 1, 2), n(50, 2, 30))).toBeNull();
    expect(winnerOf(n(50, 2, 20), n(50, 2, 20))).toBeNull();
  });
});
