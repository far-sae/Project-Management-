/**
 * A timeline (a lead's, a company's, a deal's, the CRM's own) shown a page at
 * a time, with a day that can be chosen.
 *
 * The page itself loads the newest entries, as it always did. When that first
 * load came back full there may be older ones: they are fetched here, a batch
 * at a time, so the last pages are real and nothing is left out without a
 * word. A chosen day is also asked from the database, so a day older than
 * everything on the page still shows what happened then.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { publicMessage } from '@/lib/publicError';
import { ACTIVITY_PAGE_SIZE, clampPage, dayBounds, mergeNewestFirst, pageCount, pageRows, rowsOfDay } from '@/lib/activityPages';
import type { CrmActivity } from '@/types/crmHub';

/** More of the same timeline: what is older than `before`, or what happened from `from` up to `to`. */
export type ActivityFetch = (o: { before?: Date; from?: Date; to?: Date; limit?: number }) => Promise<CrmActivity[]>;

/** The most entries kept on the page. Past it, a chosen day still shows what is older. */
export const ACTIVITY_MOST = 2000;
export const DAY_PROBLEM_MESSAGE = 'The activity of that day could not be loaded. Please try again.';

export interface ActivityPagesOptions {
  /** What the timeline belongs to (the lead's id, say): another one starts again. */
  key: string;
  /** How many entries the page loads at first. A first load that full means there may be older ones. */
  batch: number;
  fetch: ActivityFetch;
  /** Which entries are shown (a tab of the page), and a name for that choice: a new choice goes back to page 1. */
  only?: (a: CrmActivity) => boolean;
  onlyKey?: string;
  /** Entries on one page. */
  size?: number;
}

export interface ActivityPages {
  /** The entries of the page on screen. */
  shown: CrmActivity[];
  /** How many entries there are for the tab and the chosen day. */
  total: number;
  /** How many entries the tab has, whatever day is chosen. */
  count: number;
  /** Whether the tab has any entry at all, whatever day is chosen. */
  any: boolean;
  page: number;
  pages: number;
  setPage: (page: number) => void;
  /** The chosen day ("2026-12-03"), or "" for every day. */
  day: string;
  setDay: (day: string) => void;
  /** The chosen day is still being read. */
  dayBusy: boolean;
  /** The chosen day could not be read: a sentence for the person. */
  problem: string | null;
  /** Older entries than the ones here exist and are not on the page: a chosen day still shows them. */
  capped: boolean;
}

export function useActivityPages(rows: CrmActivity[], opts: ActivityPagesOptions): ActivityPages {
  const { key, batch, only, onlyKey = '', size = ACTIVITY_PAGE_SIZE } = opts;
  const fetchRef = useRef(opts.fetch);
  fetchRef.current = opts.fetch;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const [older, setOlder] = useState<CrmActivity[]>([]);
  const [capped, setCapped] = useState(false);
  const [day, setDayState] = useState('');
  const [dayRows, setDayRows] = useState<CrmActivity[]>([]);
  const [dayBusy, setDayBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pageState, setPageState] = useState(1);

  // Another lead (or company, or deal): nothing of the one before is kept.
  const [forKey, setForKey] = useState(key);
  if (forKey !== key) {
    setForKey(key);
    setOlder([]);
    setCapped(false);
    setDayState('');
    setDayRows([]);
    setDayBusy(false);
    setProblem(null);
    setPageState(1);
  }
  // Another kind of entry (a tab): from its first page.
  const [forOnly, setForOnly] = useState(onlyKey);
  if (forOnly !== onlyKey) {
    setForOnly(onlyKey);
    setPageState(1);
  }

  // What is older than the first load, when that load came back full.
  const full = rows.length >= batch;
  useEffect(() => {
    if (!full) return;
    let alive = true;
    void (async () => {
      let all = mergeNewestFirst(rowsRef.current, []);
      while (alive && all.length < ACTIVITY_MOST) {
        const oldest = all[all.length - 1]?.createdAt;
        if (!oldest) return;
        let got: CrmActivity[];
        try {
          got = await fetchRef.current({ before: oldest, limit: batch });
        } catch {
          // The older entries are not here: said on the page, and a chosen day still asks for them.
          if (alive) setCapped(true);
          return;
        }
        if (!alive) return;
        const merged = mergeNewestFirst(all, got);
        // Nothing new came: the end, or the same entries again.
        if (merged.length === all.length) return;
        all = merged.slice(0, ACTIVITY_MOST);
        setOlder(all);
        if (got.length < batch) return;
      }
      if (alive) setCapped(true);
    })();
    return () => { alive = false; };
  }, [key, full, batch]);

  const setDay = useCallback((next: string) => {
    const real = dayBounds(next) !== null;
    setDayState(real ? next : '');
    setDayRows([]);
    setProblem(null);
    setDayBusy(real);
    setPageState(1);
  }, []);

  // The chosen day, from the database: read again when something new arrives on the page.
  const newest = rows[0]?.id ?? '';
  useEffect(() => {
    const bounds = dayBounds(day);
    if (!bounds) return;
    let alive = true;
    setDayBusy(true);
    fetchRef.current({ from: bounds.from, to: bounds.to })
      .then((got) => { if (alive) { setDayRows(got); setProblem(null); } })
      .catch((err: unknown) => { if (alive) setProblem(publicMessage(err, DAY_PROBLEM_MESSAGE)); })
      .finally(() => { if (alive) setDayBusy(false); });
    return () => { alive = false; };
  }, [day, key, newest, rows.length]);

  const all = useMemo(() => mergeNewestFirst(rows, older), [rows, older]);
  const mine = only ? all.filter(only) : all;
  const ofDay = day
    ? mergeNewestFirst(rowsOfDay(all, day), rowsOfDay(dayRows, day)).filter((a) => (only ? only(a) : true))
    : mine;

  const total = ofDay.length;
  const totalRef = useRef(total);
  totalRef.current = total;
  const setPage = useCallback((next: number) => setPageState(clampPage(next, totalRef.current, size)), [size]);
  const page = clampPage(pageState, total, size);

  return {
    shown: pageRows(ofDay, page, size),
    total,
    count: mine.length,
    any: mine.length > 0,
    page,
    pages: pageCount(total, size),
    setPage,
    day,
    setDay,
    dayBusy: Boolean(day) && dayBusy,
    problem: day ? problem : null,
    capped,
  };
}
