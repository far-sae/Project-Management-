// A timeline is shown a page at a time, and a day can be chosen: the rules
// behind both, without a screen.
import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_PAGE_SIZE, clampPage, dayBounds, dayWords, mergeNewestFirst, pageCount, pageRows, rowsOfDay, todayYmd,
} from '@/lib/activityPages';

const at = (id: string, iso: string) => ({ id, createdAt: new Date(iso) });

describe('activity pages', () => {
  it('shows ten entries on a page', () => {
    expect(ACTIVITY_PAGE_SIZE).toBe(10);
  });

  it('counts the pages, and an empty list is still one page', () => {
    expect(pageCount(0)).toBe(1);
    expect(pageCount(10)).toBe(1);
    expect(pageCount(11)).toBe(2);
    expect(pageCount(65)).toBe(7);
    expect(pageCount(50, 25)).toBe(2);
  });

  it('keeps the page inside what there is', () => {
    expect(clampPage(0, 30)).toBe(1);
    expect(clampPage(2, 30)).toBe(2);
    expect(clampPage(9, 30)).toBe(3);
    expect(clampPage(Number.NaN, 30)).toBe(1);
  });

  it('hands out the rows of one page', () => {
    const rows = Array.from({ length: 23 }, (_, i) => i);
    expect(pageRows(rows, 1)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(pageRows(rows, 3)).toEqual([20, 21, 22]);
    // A page that is not there shows the last one.
    expect(pageRows(rows, 8)).toEqual([20, 21, 22]);
  });
});

describe('choosing a day', () => {
  it('reads a day as the person’s own midnight to the next one', () => {
    const bounds = dayBounds('2026-12-03');
    expect(bounds).not.toBeNull();
    expect(bounds!.from.getFullYear()).toBe(2026);
    expect(bounds!.from.getMonth()).toBe(11);
    expect(bounds!.from.getDate()).toBe(3);
    expect(bounds!.from.getHours()).toBe(0);
    expect(bounds!.to.getDate()).toBe(4);
    expect(bounds!.to.getHours()).toBe(0);
  });

  it('does not read what is not a day', () => {
    expect(dayBounds('')).toBeNull();
    expect(dayBounds('03/12/2026')).toBeNull();
    expect(dayBounds('2026-02-31')).toBeNull();
    expect(dayBounds('2026-13-01')).toBeNull();
  });

  it('keeps only what happened on that day', () => {
    const day = dayBounds('2026-12-03')!;
    const rows = [
      at('late', new Date(day.to.getTime() + 60_000).toISOString()),
      at('evening', new Date(day.to.getTime() - 60_000).toISOString()),
      at('morning', new Date(day.from.getTime()).toISOString()),
      at('before', new Date(day.from.getTime() - 1).toISOString()),
    ];
    expect(rowsOfDay(rows, '2026-12-03').map((r) => r.id)).toEqual(['evening', 'morning']);
    // No day chosen: everything.
    expect(rowsOfDay(rows, '').map((r) => r.id)).toEqual(['late', 'evening', 'morning', 'before']);
  });

  it('writes the day in plain words', () => {
    expect(dayWords('2026-12-03')).toBe('3 Dec 2026');
    expect(dayWords('nonsense')).toBe('');
  });

  it('knows today, for the latest day that can be chosen', () => {
    expect(todayYmd(new Date(2026, 11, 9, 23, 30))).toBe('2026-12-09');
    expect(todayYmd(new Date(2026, 0, 5, 0, 10))).toBe('2026-01-05');
  });
});

describe('older entries joined to the newest', () => {
  it('keeps each entry once, newest first', () => {
    const newest = [at('c', '2026-12-03T10:00:00Z'), at('b', '2026-12-02T10:00:00Z')];
    const older = [at('b', '2026-12-02T10:00:00Z'), at('a', '2026-12-01T10:00:00Z')];
    expect(mergeNewestFirst(newest, older).map((r) => r.id)).toEqual(['c', 'b', 'a']);
  });

  it('takes the newer copy of an entry that is in both', () => {
    const fresh = { ...at('b', '2026-12-02T10:00:00Z'), description: 'new words' };
    const stale = { ...at('b', '2026-12-02T10:00:00Z'), description: 'old words' };
    expect(mergeNewestFirst([fresh], [stale])[0].description).toBe('new words');
  });
});
