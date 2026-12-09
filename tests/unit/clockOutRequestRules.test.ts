// @vitest-environment node
// Forgot to clock out: when the app asks, and what the person has to fill in.
import { describe, expect, it } from 'vitest';
import {
  REQUEST_MARK, STOP_NEEDED, WHY_NEEDED, WHY_TOO_LONG, clockOutRequestProblem, forgotClockOut,
} from '@/lib/clockOutRequest';
import { END_BEFORE_START, END_IN_FUTURE, SHIFT_TOO_LONG } from '@/lib/hrClock';

const TZ = 'Europe/London';
const at = (iso: string) => new Date(iso);

describe('forgotClockOut', () => {
  it('is false with no open shift, and for a shift of today', () => {
    expect(forgotClockOut(null, at('2026-12-08T09:00:00Z'), TZ)).toBe(false);
    expect(forgotClockOut({ clockedInAt: at('2026-12-08T09:00:00Z') }, at('2026-12-08T17:30:00Z'), TZ)).toBe(false);
  });

  it('is true the next morning for a shift of the day before', () => {
    // Clocked in Monday 09:00, back on Tuesday 08:30.
    expect(forgotClockOut({ clockedInAt: at('2026-12-07T09:00:00Z') }, at('2026-12-08T08:30:00Z'), TZ)).toBe(true);
    // An evening shift from 17:00, found the next morning at 08:30 (15.5 hours).
    expect(forgotClockOut({ clockedInAt: at('2026-12-07T17:00:00Z') }, at('2026-12-08T08:30:00Z'), TZ)).toBe(true);
  });

  it('leaves a night shift alone: over midnight is not "forgot"', () => {
    // 22:00 to 06:00 the next day.
    expect(forgotClockOut({ clockedInAt: at('2026-12-07T22:00:00Z') }, at('2026-12-08T06:00:00Z'), TZ)).toBe(false);
    expect(forgotClockOut({ clockedInAt: at('2026-12-07T22:00:00Z') }, at('2026-12-08T09:59:00Z'), TZ)).toBe(false);
  });

  it('is true for any shift open longer than 16 hours, also on the same day', () => {
    expect(forgotClockOut({ clockedInAt: at('2026-12-08T00:30:00Z') }, at('2026-12-08T16:29:00Z'), TZ)).toBe(false);
    expect(forgotClockOut({ clockedInAt: at('2026-12-08T00:30:00Z') }, at('2026-12-08T16:31:00Z'), TZ)).toBe(true);
  });

  it('counts the day on the company\'s clock, not the browser\'s', () => {
    // 23:30 in London on the 7th is already the 8th in Tokyo: 12.5 hours later it is the 8th in both.
    const start = at('2026-12-07T23:30:00Z');
    const now = at('2026-12-08T12:00:00Z');
    expect(forgotClockOut({ clockedInAt: start }, now, 'Europe/London')).toBe(true);
    expect(forgotClockOut({ clockedInAt: start }, now, 'Asia/Tokyo')).toBe(false);
  });
});

describe('clockOutRequestProblem', () => {
  const clockedInAt = at('2026-12-07T09:00:00Z');
  const now = at('2026-12-08T08:30:00Z');
  const ok = { clockedInAt, stoppedAt: at('2026-12-07T17:30:00Z'), reason: 'I left for the bus and did not press the button.', now };

  it('is null when the time and the reason are right', () => {
    expect(clockOutRequestProblem(ok)).toBeNull();
  });

  it('needs a time after the start, not in the future, 24 hours at most', () => {
    expect(clockOutRequestProblem({ ...ok, stoppedAt: null })).toBe(STOP_NEEDED);
    expect(clockOutRequestProblem({ ...ok, stoppedAt: new Date('nope') })).toBe(STOP_NEEDED);
    expect(clockOutRequestProblem({ ...ok, stoppedAt: at('2026-12-07T08:59:00Z') })).toBe(END_BEFORE_START);
    expect(clockOutRequestProblem({ ...ok, stoppedAt: at('2026-12-08T08:31:00Z') })).toBe(END_IN_FUTURE);
    expect(clockOutRequestProblem({ ...ok, now: at('2026-12-09T12:00:00Z'), stoppedAt: at('2026-12-08T09:01:00Z') })).toBe(SHIFT_TOO_LONG);
  });

  it('needs a reason in real words, 500 letters at most', () => {
    expect(clockOutRequestProblem({ ...ok, reason: '   ' })).toBe(WHY_NEEDED);
    expect(clockOutRequestProblem({ ...ok, reason: 'forgot' })).toBe(WHY_NEEDED);
    expect(clockOutRequestProblem({ ...ok, reason: 'x'.repeat(501) })).toBe(WHY_TOO_LONG);
    expect(clockOutRequestProblem({ ...ok, reason: 'x'.repeat(500) })).toBeNull();
  });
});

describe('REQUEST_MARK', () => {
  it('says each state in plain words', () => {
    expect(REQUEST_MARK.pending.label).toBe('Waiting for approval');
    expect(REQUEST_MARK.approved.label).toBe('Approved');
    expect(REQUEST_MARK.declined.label).toBe('Declined');
  });
});
