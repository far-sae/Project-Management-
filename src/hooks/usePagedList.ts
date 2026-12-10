// A list that is all on the page already (the notes of a lead or a company),
// shown a page at a time with a day to choose, like the timelines
// (useActivityPages). Nothing is loaded here: the rows are given, newest first.
import { useEffect, useMemo, useState } from 'react';
import { ACTIVITY_PAGE_SIZE, clampPage, dayBounds, pageCount, pageRows } from '@/lib/activityPages';

export interface PagedList<T> {
  /** The rows of the page on screen. */
  shown: T[];
  /** How many rows there are for the chosen day (all of them when no day is chosen). */
  total: number;
  /** How many rows there are, whatever day is chosen. */
  count: number;
  /** Whether there is any row at all. */
  any: boolean;
  page: number;
  pages: number;
  setPage: (page: number) => void;
  /** The chosen day ("2026-12-03"), or "" for every day. */
  day: string;
  setDay: (day: string) => void;
  /** Always false: nothing is loaded. There so the same bars can be drawn as for a timeline. */
  dayBusy: false;
  problem: null;
  capped: false;
}

export interface PagedListOptions<T> {
  /** What the list belongs to (the lead's id, say): another one starts again at page 1 with no day chosen. */
  key: string;
  /** When a row happened. Left out for a list with no day to choose (people): pages only. */
  at?: (row: T) => Date;
  /** Rows on one page. */
  size?: number;
}

export function usePagedList<T>(rows: T[], opts: PagedListOptions<T>): PagedList<T> {
  const { key, at, size = ACTIVITY_PAGE_SIZE } = opts;
  const [page, setPageState] = useState(1);
  const [day, setDayState] = useState('');

  // Another lead or company: back to the start.
  useEffect(() => {
    setPageState(1);
    setDayState('');
  }, [key]);

  const ofDay = useMemo(() => {
    const bounds = day && at ? dayBounds(day) : null;
    if (!bounds || !at) return rows;
    const [from, to] = [bounds.from.getTime(), bounds.to.getTime()];
    return rows.filter((row) => {
      const when = at(row).getTime();
      return when >= from && when < to;
    });
    // `at` is a reader of a row, not a value that changes what is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, day]);

  const current = clampPage(page, ofDay.length, size);
  // A page that is gone (rows were deleted) is forgotten, so "Next" starts from where the person is.
  useEffect(() => {
    if (current !== page) setPageState(current);
  }, [current, page]);

  return {
    shown: pageRows(ofDay, current, size),
    total: ofDay.length,
    count: rows.length,
    any: rows.length > 0,
    page: current,
    pages: pageCount(ofDay.length, size),
    setPage: (next) => setPageState(clampPage(next, ofDay.length, size)),
    day,
    setDay: (next) => { setDayState(next); setPageState(1); },
    dayBusy: false,
    problem: null,
    capped: false,
  };
}

export default usePagedList;
