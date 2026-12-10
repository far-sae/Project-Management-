// A list that is all on the page already (the notes of a lead or a company),
// shown a page at a time with a day to choose, like the timelines
// (useActivityPages). Nothing is loaded here: the rows are given, newest first.
import { useEffect, useMemo, useState } from 'react';
import { ACTIVITY_PAGE_SIZE, clampPage, dayBounds, pageCount, pageRows, todayYmd } from '@/lib/activityPages';

/** A quick choice of dates: everything, today, or the 7 or 30 days back (or ahead) from today. */
export type Period = 'all' | 'today' | '7' | '30';

/** The time a quick choice covers, from the person's own midnight. Null for "all". */
export function periodBounds(period: Period, ahead = false, now: Date = new Date()): { from: Date; to: Date } | null {
  if (period === 'all') return null;
  const today = dayBounds(todayYmd(now));
  if (!today) return null;
  const days = period === 'today' ? 1 : Number(period);
  const shift = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  return ahead
    ? { from: today.from, to: shift(today.from, days) }
    : { from: shift(today.to, -days), to: today.to };
}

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
  /** A quick choice of dates; a chosen day takes its place. */
  period: Period;
  /** `ahead`: the days from today on (holidays, leave), not the days before. */
  setPeriod: (period: Period, ahead?: boolean) => void;
  /** Whether the quick choice looks ahead. */
  ahead: boolean;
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
  const [period, setPeriodState] = useState<Period>('all');
  const [ahead, setAhead] = useState(false);

  // Another lead or company: back to the start.
  useEffect(() => {
    setPageState(1);
    setDayState('');
    setPeriodState('all');
  }, [key]);

  const ofDay = useMemo(() => {
    const bounds = !at ? null : day ? dayBounds(day) : periodBounds(period, ahead);
    if (!bounds || !at) return rows;
    const [from, to] = [bounds.from.getTime(), bounds.to.getTime()];
    return rows.filter((row) => {
      const when = at(row).getTime();
      return when >= from && when < to;
    });
    // `at` is a reader of a row, not a value that changes what is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, day, period, ahead]);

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
    setDay: (next) => { setDayState(next); setPeriodState('all'); setPageState(1); },
    period,
    setPeriod: (next, forward = false) => { setPeriodState(next); setAhead(forward); setDayState(''); setPageState(1); },
    ahead,
    dayBusy: false,
    problem: null,
    capped: false,
  };
}

export default usePagedList;
