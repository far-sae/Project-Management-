// A list that is all on the page already (the notes of a lead or a company)
// is shown a page at a time, with a day to choose, like the timelines.
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { usePagedList } from '@/hooks/usePagedList';

type Note = { id: string; at: Date };
/** Notes newest first: n1 is the newest, one a day going back from 20 Dec 2026, at noon. */
const notes = (n: number): Note[] => Array.from({ length: n }, (_, i) => ({ id: `n${i + 1}`, at: new Date(2026, 11, 20 - i, 12, 0, 0) }));
const use = (rows: Note[], key = 'lead-1', size?: number) =>
  renderHook(({ rows, key }) => usePagedList(rows, { key, at: (r) => r.at, size }), { initialProps: { rows, key } });

describe('a list shown a page at a time', () => {
  it('shows ten at a time, newest first, and says how many pages there are', () => {
    const { result } = use(notes(23));
    expect(result.current.shown.map((r) => r.id)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'n10']);
    expect(result.current).toMatchObject({ page: 1, pages: 3, total: 23, count: 23, any: true });
    act(() => result.current.setPage(3));
    expect(result.current.shown.map((r) => r.id)).toEqual(['n21', 'n22', 'n23']);
    // Past the end is the last page; before the start is the first.
    act(() => result.current.setPage(9));
    expect(result.current.page).toBe(3);
    act(() => result.current.setPage(0));
    expect(result.current.page).toBe(1);
  });

  it('is one page, with nothing to turn, for a short list and for an empty one', () => {
    expect(use(notes(4)).result.current).toMatchObject({ page: 1, pages: 1, total: 4, any: true });
    expect(use([]).result.current).toMatchObject({ page: 1, pages: 1, total: 0, any: false, shown: [] });
  });

  it('shows only the chosen day, from page 1, and everything again when the day is cleared', () => {
    const { result } = use(notes(23));
    act(() => result.current.setPage(2));
    act(() => result.current.setDay('2026-12-18'));
    expect(result.current.shown.map((r) => r.id)).toEqual(['n3']);
    expect(result.current).toMatchObject({ page: 1, pages: 1, total: 1, count: 23, day: '2026-12-18' });
    act(() => result.current.setDay('2026-01-05'));
    expect(result.current).toMatchObject({ total: 0, any: true, shown: [] });
    act(() => result.current.setDay(''));
    expect(result.current).toMatchObject({ page: 1, total: 23 });
  });

  it('starts again for another lead or company', () => {
    const { result, rerender } = use(notes(23));
    act(() => result.current.setPage(2));
    act(() => result.current.setDay('2026-12-18'));
    rerender({ rows: notes(15), key: 'lead-2' });
    expect(result.current).toMatchObject({ page: 1, day: '', total: 15, pages: 2 });
  });

  it('stays on the page when the list grows, and steps back when its page is gone', () => {
    const { result, rerender } = use(notes(21));
    act(() => result.current.setPage(3));
    rerender({ rows: notes(22), key: 'lead-1' });
    expect(result.current.page).toBe(3);
    rerender({ rows: notes(20), key: 'lead-1' });
    expect(result.current.page).toBe(2);
  });

  it('takes another page size, and never waits or fails: the list is on the page already', () => {
    const { result } = use(notes(7), 'lead-1', 5);
    expect(result.current).toMatchObject({ pages: 2, dayBusy: false, problem: null, capped: false });
    expect(result.current.shown).toHaveLength(5);
  });
});
