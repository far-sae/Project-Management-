// The words and checks of the HR clock: what the menu says, which fixes of a
// shift are refused, and how one change of a shift is told in the fix dialog.
import { describe, expect, it } from 'vitest';
import {
  clockStatusLabel,
  describeTimeChange,
  shortDuration,
  timeFixProblem,
} from '@/lib/hrClock';

const at = (day: number, hour: number, minute = 0) => new Date(2031, 11, day, hour, minute, 0);

describe('shortDuration', () => {
  it('says hours and minutes, or minutes alone', () => {
    expect(shortDuration(2 * 3600 + 14 * 60 + 33)).toBe('2h 14m');
    expect(shortDuration(14 * 60 + 5)).toBe('14m');
    expect(shortDuration(20)).toBe('0m');
  });

  it('never goes below nothing when the device clock is behind the server', () => {
    expect(shortDuration(-300)).toBe('0m');
  });
});

describe('clockStatusLabel', () => {
  it('says "On the clock" with the time so far', () => {
    expect(clockStatusLabel({ clockedInAt: at(7, 9, 0) }, at(7, 11, 14))).toBe('On the clock · 2h 14m');
  });

  it('says "just now" for the first minute, never a bare "0m"', () => {
    expect(clockStatusLabel({ clockedInAt: at(7, 9, 0) }, at(7, 9, 0))).toBe('On the clock · just now');
    expect(clockStatusLabel({ clockedInAt: at(7, 9, 0) }, new Date(at(7, 9, 0).getTime() + 59_000))).toBe('On the clock · just now');
    expect(clockStatusLabel({ clockedInAt: at(7, 9, 0) }, at(7, 9, 1))).toBe('On the clock · 1m');
  });

  it('says "Clock in" when the person is not on the clock', () => {
    expect(clockStatusLabel(null, at(7, 11))).toBe('Clock in');
  });
});

describe('timeFixProblem', () => {
  const now = at(7, 20);
  const ok = { clockedInAt: at(7, 9), clockedOutAt: at(7, 18, 30), wasOpen: false, reason: 'forgot to clock out', now };

  it('lets a good fix through', () => {
    expect(timeFixProblem(ok)).toBeNull();
  });

  it('needs a reason', () => {
    expect(timeFixProblem({ ...ok, reason: '   ' })).toBe('Please say why you are changing the time.');
  });

  it('refuses an end in the future', () => {
    expect(timeFixProblem({ ...ok, clockedOutAt: at(7, 21) })).toBe('A shift cannot end in the future.');
  });

  it('refuses a start in the future', () => {
    expect(timeFixProblem({ ...ok, clockedInAt: at(7, 21), clockedOutAt: null, wasOpen: true })).toBe('A shift cannot start in the future.');
  });

  it('refuses an end before the start', () => {
    expect(timeFixProblem({ ...ok, clockedOutAt: at(7, 8) })).toBe('A shift must end after it starts.');
    expect(timeFixProblem({ ...ok, clockedOutAt: at(7, 9) })).toBe('A shift must end after it starts.');
  });

  it('refuses a shift longer than 24 hours', () => {
    expect(timeFixProblem({ ...ok, clockedInAt: at(5, 9), clockedOutAt: at(6, 9, 1) })).toBe('A shift can be 24 hours at most.');
    expect(timeFixProblem({ ...ok, clockedInAt: at(5, 9), clockedOutAt: at(6, 9) })).toBeNull();
  });

  it('keeps a closed shift closed, and lets an open one stay open', () => {
    expect(timeFixProblem({ ...ok, clockedOutAt: null })).toBe('Enter the time the shift ended.');
    expect(timeFixProblem({ ...ok, clockedOutAt: null, wasOpen: true })).toBeNull();
  });

  it('needs a real start time', () => {
    expect(timeFixProblem({ ...ok, clockedInAt: new Date('nonsense') })).toBe('Enter the time the shift started.');
  });
});

describe('describeTimeChange', () => {
  const base = {
    changedByName: 'Sam',
    changedAt: at(7, 21),
    oldClockedInAt: at(7, 9),
    newClockedInAt: at(7, 9),
    oldClockedOutAt: at(7, 17),
    newClockedOutAt: at(7, 18, 30),
    reason: 'forgot to clock out',
  };

  it('tells a new end time the way the owner reads it', () => {
    expect(describeTimeChange(base)).toBe('Changed by Sam on 7 Dec: 17:00 → 18:30 (forgot to clock out)');
  });

  it('says which time moved when the start changed', () => {
    expect(describeTimeChange({ ...base, newClockedInAt: at(7, 8, 30), newClockedOutAt: base.oldClockedOutAt }))
      .toBe('Changed by Sam on 7 Dec: start 09:00 → 08:30 (forgot to clock out)');
    expect(describeTimeChange({ ...base, newClockedInAt: at(7, 8, 30) }))
      .toBe('Changed by Sam on 7 Dec: start 09:00 → 08:30, end 17:00 → 18:30 (forgot to clock out)');
  });

  it('tells a forgotten clock-out that was never set', () => {
    expect(describeTimeChange({ ...base, oldClockedOutAt: null }))
      .toBe('Changed by Sam on 7 Dec: not clocked out → 18:30 (forgot to clock out)');
  });

  it('names nobody it does not know', () => {
    expect(describeTimeChange({ ...base, changedByName: null })).toMatch(/^Changed by someone on 7 Dec:/);
  });
});
