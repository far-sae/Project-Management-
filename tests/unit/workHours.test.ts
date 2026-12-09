// "Hours worked per person per day": the one count that Attendance, Time
// tracking and Payroll all use. A shift over midnight is split at midnight in
// the company time zone; a shift with no clock-out counts up to now and says
// it is open.
import { describe, expect, it } from 'vitest';
import { hoursPerPersonPerDay, openShiftText, splitOvertime } from '@/lib/workHours';

const shift = (userId: string, inIso: string, outIso: string | null) => ({
  userId,
  clockedInAt: new Date(inIso),
  clockedOutAt: outIso ? new Date(outIso) : null,
});

const NOW = new Date('2026-12-03T12:00:00Z');

describe('hoursPerPersonPerDay', () => {
  it('adds up the shifts of one person on one day', () => {
    const rows = hoursPerPersonPerDay(
      [
        shift('sam', '2026-12-01T09:00:00Z', '2026-12-01T12:30:00Z'),
        shift('sam', '2026-12-01T13:30:00Z', '2026-12-01T14:00:00Z'),
        shift('dana', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z'),
      ],
      { timeZone: 'UTC', now: NOW },
    );
    expect(rows).toEqual([
      { userId: 'dana', day: '2026-12-01', seconds: 3600, open: false },
      { userId: 'sam', day: '2026-12-01', seconds: 4 * 3600, open: false },
    ]);
  });

  it('splits a night shift at midnight in the company time zone', () => {
    // 22:00 to 06:00 in London (GMT in December).
    const rows = hoursPerPersonPerDay([shift('priya', '2026-12-01T22:00:00Z', '2026-12-02T06:00:00Z')], {
      timeZone: 'Europe/London',
      now: NOW,
    });
    expect(rows).toEqual([
      { userId: 'priya', day: '2026-12-01', seconds: 2 * 3600, open: false },
      { userId: 'priya', day: '2026-12-02', seconds: 6 * 3600, open: false },
    ]);
  });

  it('uses the company day, not the UTC day', () => {
    // 20:00–23:00 UTC is 01:30–04:30 the next morning in Kolkata.
    const rows = hoursPerPersonPerDay([shift('tom', '2026-12-01T20:00:00Z', '2026-12-01T23:00:00Z')], {
      timeZone: 'Asia/Kolkata',
      now: NOW,
    });
    expect(rows).toEqual([{ userId: 'tom', day: '2026-12-02', seconds: 3 * 3600, open: false }]);
  });

  it('counts a shift with no clock-out up to now and marks it open', () => {
    const rows = hoursPerPersonPerDay([shift('sam', '2026-12-02T20:00:00Z', null)], { timeZone: 'UTC', now: NOW });
    expect(rows).toEqual([
      { userId: 'sam', day: '2026-12-02', seconds: 4 * 3600, open: true },
      { userId: 'sam', day: '2026-12-03', seconds: 12 * 3600, open: true },
    ]);
  });

  it('a day with one open and one closed shift is open', () => {
    const rows = hoursPerPersonPerDay(
      [shift('sam', '2026-12-03T08:00:00Z', '2026-12-03T09:00:00Z'), shift('sam', '2026-12-03T10:00:00Z', null)],
      { timeZone: 'UTC', now: NOW },
    );
    expect(rows).toEqual([{ userId: 'sam', day: '2026-12-03', seconds: 3 * 3600, open: true }]);
  });

  it('ignores shifts that end before they start', () => {
    const rows = hoursPerPersonPerDay([shift('sam', '2026-12-03T10:00:00Z', '2026-12-03T09:00:00Z')], {
      timeZone: 'UTC',
      now: NOW,
    });
    expect(rows).toEqual([]);
  });

  it('a day with the clocks going forward is 23 hours long', () => {
    // UK, 29 Mar 2026: midnight to midnight is 23 hours.
    const rows = hoursPerPersonPerDay([shift('sam', '2026-03-28T23:00:00Z', '2026-03-30T01:00:00Z')], {
      timeZone: 'Europe/London',
      now: NOW,
    });
    expect(rows).toEqual([
      { userId: 'sam', day: '2026-03-28', seconds: 3600, open: false },
      { userId: 'sam', day: '2026-03-29', seconds: 23 * 3600, open: false },
      { userId: 'sam', day: '2026-03-30', seconds: 2 * 3600, open: false },
    ]);
  });
});

describe('splitOvertime', () => {
  const day = (d: string, hours: number) => ({ day: d, seconds: hours * 3600 });

  it('counts overtime per week, not over the whole period', () => {
    // Two weeks: 30 h in the first, 50 h in the second. Over the period that
    // is 80 h, under 2 × 40 h, but the second week has 10 h overtime.
    const days = [
      day('2026-11-30', 10), day('2026-12-01', 10), day('2026-12-02', 10),
      day('2026-12-07', 10), day('2026-12-08', 10), day('2026-12-09', 10), day('2026-12-10', 10), day('2026-12-11', 10),
    ];
    expect(splitOvertime(days, { weeklyLimitHours: 40, from: '2026-11-30', to: '2026-12-13' })).toEqual({
      regularHours: 70,
      overtimeHours: 10,
    });
  });

  it('uses the weekly limit given', () => {
    const days = [day('2026-11-30', 8), day('2026-12-01', 8), day('2026-12-02', 8), day('2026-12-03', 8)];
    expect(splitOvertime(days, { weeklyLimitHours: 30, from: '2026-11-30', to: '2026-12-06' })).toEqual({
      regularHours: 30,
      overtimeHours: 2,
    });
  });

  it('counts the whole week for the limit, but pays only the days in the period', () => {
    // The week runs Mon 30 Nov – Sun 6 Dec; the period starts Thu 3 Dec.
    // 36 h before the period, then 10 h in it: 4 h regular, 6 h overtime.
    const days = [day('2026-11-30', 12), day('2026-12-01', 12), day('2026-12-02', 12), day('2026-12-03', 10)];
    expect(splitOvertime(days, { weeklyLimitHours: 40, from: '2026-12-03', to: '2026-12-16' })).toEqual({
      regularHours: 4,
      overtimeHours: 6,
    });
  });

  it('falls back to 40 hours when no limit is set', () => {
    const days = [day('2026-11-30', 45)];
    expect(splitOvertime(days, { weeklyLimitHours: 0, from: '2026-11-30', to: '2026-12-06' })).toEqual({
      regularHours: 40,
      overtimeHours: 5,
    });
  });

  it('rounds to two decimals', () => {
    const days = [{ day: '2026-11-30', seconds: 3600 + 20 }];
    expect(splitOvertime(days, { weeklyLimitHours: 40, from: '2026-11-30', to: '2026-11-30' })).toEqual({
      regularHours: 1.01,
      overtimeHours: 0,
    });
  });
});

describe('openShiftText', () => {
  it('says so when the end of the shift waits for approval, or was declined', () => {
    const at = new Date('2026-12-01T09:00:00Z');
    expect(openShiftText('Sam', at, 'UTC', 'pending')).toBe('Sam has a clock-out waiting for approval (Tue 1 Dec). Approve it first or it will not be paid.');
    expect(openShiftText('Sam', at, 'UTC', 'declined')).toBe('Sam has a declined clock-out (Tue 1 Dec). Approve it first or it will not be paid.');
  });

  it('names the person and the day, in plain words', () => {
    expect(openShiftText('Priya Nair', new Date('2026-12-01T09:00:00Z'), 'UTC')).toBe(
      'Priya Nair has a shift with no clock-out (Tue 1 Dec). Fix it first or it will not be paid.',
    );
  });
});
