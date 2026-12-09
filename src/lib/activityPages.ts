/**
 * A timeline (a lead's, a company's, a deal's) is shown a page at a time, so
 * it never grows down the screen without end, and a day can be chosen to see
 * only what happened then. The rules of both are here; no screen, no database.
 */
import { format } from 'date-fns';

/** How many entries one page shows. */
export const ACTIVITY_PAGE_SIZE = 10;

/** How many pages `total` entries make. An empty list is still one page. */
export const pageCount = (total: number, size: number = ACTIVITY_PAGE_SIZE): number =>
  Math.max(1, Math.ceil(Math.max(0, total) / size));

/** The page, kept between the first and the last one there is. */
export const clampPage = (page: number, total: number, size: number = ACTIVITY_PAGE_SIZE): number =>
  Math.min(Math.max(1, Number.isFinite(page) ? Math.floor(page) : 1), pageCount(total, size));

/** The rows of one page (the last page when `page` is past the end). */
export function pageRows<T>(rows: T[], page: number, size: number = ACTIVITY_PAGE_SIZE): T[] {
  const p = clampPage(page, rows.length, size);
  return rows.slice((p - 1) * size, p * size);
}

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A chosen day ("2026-12-03", as a date box gives it) as the person's own
 * midnight to the next midnight. Null when it is not a real day.
 */
export function dayBounds(ymd: string): { from: Date; to: Date } | null {
  const m = YMD.exec(ymd);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const from = new Date(year, month - 1, day);
  // 31 February rolls over to March: not a day anybody chose.
  if (from.getFullYear() !== year || from.getMonth() !== month - 1 || from.getDate() !== day) return null;
  return { from, to: new Date(year, month - 1, day + 1) };
}

/** Only what happened on the chosen day. Everything when no (real) day is chosen. */
export function rowsOfDay<T extends { createdAt: Date }>(rows: T[], ymd: string): T[] {
  const bounds = dayBounds(ymd);
  if (!bounds) return rows;
  const [from, to] = [bounds.from.getTime(), bounds.to.getTime()];
  return rows.filter((r) => {
    const at = r.createdAt.getTime();
    return at >= from && at < to;
  });
}

/** The chosen day in plain words ("3 Dec 2026"), or nothing when it is not a day. */
export const dayWords = (ymd: string): string => {
  const bounds = dayBounds(ymd);
  return bounds ? format(bounds.from, 'd MMM yyyy') : '';
};

/** Today as a date box writes it, in the person's own time: the latest day that can be chosen. */
export const todayYmd = (now: Date = new Date()): string => format(now, 'yyyy-MM-dd');

/**
 * Two lists as one: each entry once (the copy from `first` wins), newest
 * first. For joining older entries to the newest ones already on the page.
 */
export function mergeNewestFirst<T extends { id: string; createdAt: Date }>(first: T[], second: T[]): T[] {
  const byId = new Map<string, T>();
  for (const row of first) if (!byId.has(row.id)) byId.set(row.id, row);
  for (const row of second) if (!byId.has(row.id)) byId.set(row.id, row);
  return [...byId.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}
