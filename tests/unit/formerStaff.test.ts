import { describe, expect, it } from 'vitest';
import { formerStaffCheck, readShiftEnd, sinceText } from '@/lib/formerStaff';

describe('formerStaffCheck', () => {
  const members = [
    { userId: 'sam', status: 'active' },
    { userId: 'tom', status: 'active', addedAt: '2026-12-05T09:00:00Z' },
    { userId: 'dana', status: 'removed' },
    { userId: 'priya', status: 'active', addedAt: '2026-01-01T09:00:00Z' },
  ];
  const leavers = [
    { userId: 'priya', recordedAt: new Date('2026-12-01T10:00:00Z') },
    { userId: 'tom', recordedAt: new Date('2026-11-01T10:00:00Z') },
  ];
  const isFormer = formerStaffCheck(members, leavers);

  it('says who left: not in the team any more, or said to have left', () => {
    expect(isFormer('sam')).toBe(false);
    expect(isFormer('dana')).toBe(true);
    expect(isFormer('someone-else')).toBe(true);
    expect(isFormer('priya')).toBe(true);
  });

  it('counts somebody who joined again after leaving as staff', () => {
    expect(isFormer('tom')).toBe(false);
  });

  it('only trusts the list of leavers while the member list is not there yet', () => {
    const check = formerStaffCheck([], leavers);
    expect(check('sam')).toBe(false);
    expect(check('priya')).toBe(true);
  });
});

describe('readShiftEnd', () => {
  const start = new Date('2026-12-02T14:58:00Z');
  const now = new Date('2026-12-07T12:00:00Z');

  it('waits for a time and never fills one in', () => {
    expect(readShiftEnd('', start, 'UTC', now)).toEqual({ end: null, problem: null });
  });

  it('checks the time the way the database does', () => {
    expect(readShiftEnd('2026-12-02T18:00', start, 'UTC', now)).toEqual({ end: new Date('2026-12-02T18:00:00Z'), problem: null });
    expect(readShiftEnd('2026-12-02T10:00', start, 'UTC', now).problem).toBe('A shift must end after it starts.');
    expect(readShiftEnd('2026-12-04T09:00', start, 'UTC', now).problem).toBe('A shift can be 24 hours at most.');
    expect(readShiftEnd('2026-12-09T09:00', start, 'UTC', now).problem).toBe('A shift cannot end in the future.');
  });

  it('reads the time on the company clock', () => {
    expect(readShiftEnd('2026-12-02T23:00', start, 'Asia/Karachi', now).end).toEqual(new Date('2026-12-02T18:00:00Z'));
  });
});

describe('sinceText', () => {
  it('says the weekday and time, and the date when it was long ago', () => {
    const start = new Date('2026-12-02T14:58:00Z');
    expect(sinceText(start, 'UTC', new Date('2026-12-03T10:35:00Z'))).toBe('Wed 14:58');
    expect(sinceText(start, 'UTC', new Date('2026-12-20T10:35:00Z'))).toBe('Wed 2 Dec 14:58');
  });
});
