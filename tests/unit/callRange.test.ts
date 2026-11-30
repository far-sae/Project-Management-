// The dates and times the Calls page is narrowed to: what is typed in the
// boxes, as the two moments the server is asked for.
import { describe, expect, it } from 'vitest';
import { EMPTY_WHEN, presetWhen, rangeOf } from '@/lib/callRange';

const local = (text: string) => new Date(text).toISOString();

describe('the chosen dates and times', () => {
  it('are nothing when the boxes are empty', () => {
    expect(rangeOf(EMPTY_WHEN)).toEqual({});
  });

  it('cover whole days when no time is given, the last day included', () => {
    expect(rangeOf({ fromDate: '2026-11-20', fromTime: '', toDate: '2026-11-22', toTime: '' })).toEqual({
      from: local('2026-11-20T00:00'),
      to: local('2026-11-23T00:00'),
    });
  });

  it('start and end at the times given, the last minute included', () => {
    expect(rangeOf({ fromDate: '2026-11-20', fromTime: '09:00', toDate: '2026-11-20', toTime: '17:30' })).toEqual({
      from: local('2026-11-20T09:00'),
      to: local('2026-11-20T17:31'),
    });
  });

  it('may be open at one end', () => {
    expect(rangeOf({ ...EMPTY_WHEN, fromDate: '2026-11-20' })).toEqual({ from: local('2026-11-20T00:00') });
    expect(rangeOf({ ...EMPTY_WHEN, toDate: '2026-11-20', toTime: '12:00' })).toEqual({ to: local('2026-11-20T12:01') });
  });

  it('take a time without a date on the day of the other end', () => {
    expect(rangeOf({ fromDate: '', fromTime: '09:00', toDate: '2026-11-20', toTime: '12:00' })).toEqual({
      from: local('2026-11-20T09:00'),
      to: local('2026-11-20T12:01'),
    });
  });

  it('take times alone as today', () => {
    const now = new Date('2026-11-30T15:00');
    expect(rangeOf({ fromDate: '', fromTime: '09:00', toDate: '', toTime: '12:00' }, now)).toEqual({
      from: local('2026-11-30T09:00'),
      to: local('2026-11-30T12:01'),
    });
  });

  it('say so when the end comes before the start', () => {
    expect(rangeOf({ fromDate: '2026-11-22', fromTime: '', toDate: '2026-11-20', toTime: '' })).toEqual({ problem: 'The end is before the start.' });
    expect(rangeOf({ fromDate: '2026-11-20', fromTime: '17:00', toDate: '2026-11-20', toTime: '09:00' })).toEqual({ problem: 'The end is before the start.' });
  });
});

describe('the quick choices', () => {
  const now = new Date('2026-11-30T15:00');

  it('fill the boxes with whole days', () => {
    expect(presetWhen('today', now)).toEqual({ fromDate: '2026-11-30', fromTime: '', toDate: '2026-11-30', toTime: '' });
    expect(presetWhen('yesterday', now)).toEqual({ fromDate: '2026-11-29', fromTime: '', toDate: '2026-11-29', toTime: '' });
    expect(presetWhen('week', now)).toEqual({ fromDate: '2026-11-24', fromTime: '', toDate: '2026-11-30', toTime: '' });
    expect(presetWhen('month', now)).toEqual({ fromDate: '2026-11-01', fromTime: '', toDate: '2026-11-30', toTime: '' });
  });
});
