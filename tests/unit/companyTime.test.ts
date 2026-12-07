// The company time zone: where a day starts and ends for hours, payroll and
// leave. Every date below is written as a UTC instant so the test runner's
// own zone never matters.
import { describe, expect, it } from 'vitest';
import {
  browserTimeZone,
  companyTimeZone,
  formatInZone,
  instantFromZonedInput,
  isValidTimeZone,
  mondayOf,
  shortDayText,
  startOfDayInZone,
  timeZoneChoices,
  ymdInZone,
  zonedInputValue,
} from '@/lib/companyTime';

describe('isValidTimeZone', () => {
  it('knows real zones and refuses the rest', () => {
    expect(isValidTimeZone('Europe/London')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
  });
});

describe('companyTimeZone', () => {
  it('uses the zone the owner saved', () => {
    expect(companyTimeZone({ companyTimeZone: 'Asia/Karachi' })).toBe('Asia/Karachi');
  });
  it("falls back to the browser's zone when none is saved or the saved one is wrong", () => {
    expect(companyTimeZone({})).toBe(browserTimeZone());
    expect(companyTimeZone(null)).toBe(browserTimeZone());
    expect(companyTimeZone({ companyTimeZone: 'Nowhere/Land' })).toBe(browserTimeZone());
  });
});

describe('ymdInZone', () => {
  it('gives the day in the company zone, not in UTC', () => {
    // 23:30 UTC on 2 Dec is already 3 Dec in Kolkata (+5:30) …
    expect(ymdInZone(new Date('2026-12-02T23:30:00Z'), 'Asia/Kolkata')).toBe('2026-12-03');
    // … and still 2 Dec in New York.
    expect(ymdInZone(new Date('2026-12-02T23:30:00Z'), 'America/New_York')).toBe('2026-12-02');
    expect(ymdInZone(new Date('2026-12-03T03:00:00Z'), 'America/New_York')).toBe('2026-12-02');
  });
});

describe('startOfDayInZone', () => {
  it('is midnight in the company zone', () => {
    expect(startOfDayInZone('2026-12-03', 'Asia/Kolkata').toISOString()).toBe('2026-12-02T18:30:00.000Z');
    expect(startOfDayInZone('2026-12-03', 'America/New_York').toISOString()).toBe('2026-12-03T05:00:00.000Z');
    expect(startOfDayInZone('2026-07-01', 'Europe/London').toISOString()).toBe('2026-06-30T23:00:00.000Z');
    expect(startOfDayInZone('2026-12-03', 'UTC').toISOString()).toBe('2026-12-03T00:00:00.000Z');
  });
  it('copes with the clocks changing', () => {
    // UK clocks go forward on 29 Mar 2026 at 01:00 and back on 25 Oct 2026.
    expect(startOfDayInZone('2026-03-29', 'Europe/London').toISOString()).toBe('2026-03-29T00:00:00.000Z');
    expect(startOfDayInZone('2026-03-30', 'Europe/London').toISOString()).toBe('2026-03-29T23:00:00.000Z');
    expect(startOfDayInZone('2026-10-26', 'Europe/London').toISOString()).toBe('2026-10-26T00:00:00.000Z');
  });
});

describe('mondayOf', () => {
  it('gives the Monday that starts the week', () => {
    expect(mondayOf('2026-12-03')).toBe('2026-11-30'); // Thursday
    expect(mondayOf('2026-11-30')).toBe('2026-11-30'); // Monday
    expect(mondayOf('2026-12-06')).toBe('2026-11-30'); // Sunday
  });
});

describe('date and time text in the company zone', () => {
  it('writes a short day like "Tue 3 Dec"', () => {
    expect(shortDayText(new Date('2026-12-03T10:00:00Z'), 'UTC')).toBe('Thu 3 Dec');
    expect(shortDayText(new Date('2026-12-02T23:30:00Z'), 'Asia/Kolkata')).toBe('Thu 3 Dec');
  });
  it('formats a time in the zone', () => {
    expect(formatInZone(new Date('2026-12-03T14:05:00Z'), 'Asia/Kolkata')).toBe('Dec 3, 7:35 PM');
  });
  it('turns an edit box value into a moment in the company zone and back', () => {
    const at = instantFromZonedInput('2026-12-03T09:15', 'America/New_York');
    expect(at?.toISOString()).toBe('2026-12-03T14:15:00.000Z');
    expect(zonedInputValue(at!, 'America/New_York')).toBe('2026-12-03T09:15');
    expect(instantFromZonedInput('', 'UTC')).toBeNull();
    expect(instantFromZonedInput('rubbish', 'UTC')).toBeNull();
  });
});

describe('timeZoneChoices', () => {
  it('lists real zones and always has UTC and the one asked for', () => {
    const list = timeZoneChoices('Asia/Karachi');
    expect(list).toContain('UTC');
    expect(list).toContain('Asia/Karachi');
    expect(list).toContain('Europe/London');
    expect(new Set(list).size).toBe(list.length);
  });
});
