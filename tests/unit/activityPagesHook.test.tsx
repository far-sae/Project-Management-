// The timeline of a lead, a company or a deal: a page at a time, a day can be
// chosen, and what is older than the first load is fetched, not left out.
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { ACTIVITY_MOST, useActivityPages, type ActivityFetch } from '@/hooks/useActivityPages';
import { dayBounds } from '@/lib/activityPages';
import type { CrmActivity } from '@/types/crmHub';

/** Entry number `n`: one hour older than the one before it, starting on 3 December 2026 at noon. */
const NOON = new Date(2026, 11, 3, 12, 0, 0).getTime();
const entry = (n: number, type: CrmActivity['type'] = 'note'): CrmActivity => ({
  id: `a${n}`, organizationId: 'org-1', workspaceId: 'ws-1', userId: 'u1', type, description: `Entry ${n}`,
  contactId: 'lead-1', companyId: null, dealId: null, taskId: null, metadata: {}, createdAt: new Date(NOON - n * 3_600_000),
});
const entries = (from: number, count: number): CrmActivity[] => Array.from({ length: count }, (_, i) => entry(from + i));
const nothing: ActivityFetch = async () => [];

describe('timeline pages', () => {
  it('shows ten entries, newest first, and says how many pages there are', () => {
    const { result } = renderHook(() => useActivityPages(entries(0, 23), { key: 'lead-1', batch: 100, fetch: nothing }));
    expect(result.current.shown.map((a) => a.id)).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']);
    expect(result.current.page).toBe(1);
    expect(result.current.pages).toBe(3);
    expect(result.current.total).toBe(23);
  });

  it('goes to another page, and never past the last', () => {
    const { result } = renderHook(() => useActivityPages(entries(0, 23), { key: 'lead-1', batch: 100, fetch: nothing }));
    act(() => result.current.setPage(3));
    expect(result.current.shown.map((a) => a.id)).toEqual(['a20', 'a21', 'a22']);
    act(() => result.current.setPage(9));
    expect(result.current.page).toBe(3);
  });

  it('goes back to the first page when the kind of entry shown changes', () => {
    const rows = [...entries(0, 30), ...Array.from({ length: 12 }, (_, i) => entry(100 + i, 'call'))];
    const { result, rerender } = renderHook(
      ({ kind }: { kind: string }) => useActivityPages(rows, {
        key: 'lead-1', batch: 100, fetch: nothing, onlyKey: kind, only: kind === 'all' ? undefined : (a) => a.type === kind,
      }),
      { initialProps: { kind: 'all' } },
    );
    act(() => result.current.setPage(4));
    expect(result.current.page).toBe(4);
    rerender({ kind: 'call' });
    expect(result.current.page).toBe(1);
    expect(result.current.total).toBe(12);
    expect(result.current.pages).toBe(2);
  });
});

describe('timeline: what is older than the first load', () => {
  it('fetches the entries before the oldest one when the first load came back full', async () => {
    const fetch = vi.fn<ActivityFetch>(async (o) => (o.before ? entries(100, 35) : []));
    const { result } = renderHook(() => useActivityPages(entries(0, 100), { key: 'lead-1', batch: 100, fetch }));
    await waitFor(() => expect(result.current.total).toBe(135));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toEqual({ before: entry(99).createdAt, limit: 100 });
    expect(result.current.pages).toBe(14);
    expect(result.current.capped).toBe(false);
  });

  it('keeps fetching while the batches come back full, and stops at a shorter one', async () => {
    const fetch = vi.fn<ActivityFetch>(async (o) => {
      const before = o.before?.getTime() ?? 0;
      if (before === entry(99).createdAt.getTime()) return entries(100, 100);
      if (before === entry(199).createdAt.getTime()) return entries(200, 4);
      return [];
    });
    const { result } = renderHook(() => useActivityPages(entries(0, 100), { key: 'lead-1', batch: 100, fetch }));
    await waitFor(() => expect(result.current.total).toBe(204));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('asks for nothing when the first load was not full', async () => {
    const fetch = vi.fn<ActivityFetch>(async () => []);
    renderHook(() => useActivityPages(entries(0, 40), { key: 'lead-1', batch: 100, fetch }));
    await act(async () => { await Promise.resolve(); });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stops when a batch brings nothing new, so it cannot go round for ever', async () => {
    const fetch = vi.fn<ActivityFetch>(async () => entries(0, 100));
    const { result } = renderHook(() => useActivityPages(entries(0, 100), { key: 'lead-1', batch: 100, fetch }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.current.total).toBe(100);
  });

  it('stops at the most it keeps on the page, and says so', async () => {
    const fetch = vi.fn<ActivityFetch>(async (o) => {
      const oldest = Math.round((NOON - (o.before?.getTime() ?? NOON)) / 3_600_000);
      return entries(oldest + 1, 500);
    });
    const { result } = renderHook(() => useActivityPages(entries(0, 500), { key: 'lead-1', batch: 500, fetch }));
    await waitFor(() => expect(result.current.capped).toBe(true));
    expect(result.current.total).toBe(ACTIVITY_MOST);
    expect(fetch).toHaveBeenCalledTimes(ACTIVITY_MOST / 500 - 1);
  });

  it('starts again for another lead', async () => {
    const fetch = vi.fn<ActivityFetch>(async () => []);
    const { result, rerender } = renderHook(
      ({ id, rows }: { id: string; rows: CrmActivity[] }) => useActivityPages(rows, { key: id, batch: 100, fetch }),
      { initialProps: { id: 'lead-1', rows: entries(0, 30) } },
    );
    act(() => { result.current.setPage(3); result.current.setDay('2026-12-03'); });
    rerender({ id: 'lead-2', rows: entries(500, 5) });
    expect(result.current.page).toBe(1);
    expect(result.current.day).toBe('');
    expect(result.current.total).toBe(5);
  });
});

describe('timeline: one chosen day', () => {
  it('shows only that day, and asks the database for it so nothing older is missed', async () => {
    const dayBefore = entry(400);
    const fetch = vi.fn<ActivityFetch>(async (o) => (o.from ? [dayBefore] : []));
    const { result } = renderHook(() => useActivityPages(entries(0, 30), { key: 'lead-1', batch: 100, fetch }));
    const ymd = '2026-11-16';
    expect(dayBounds(ymd)!.from.getTime()).toBeLessThanOrEqual(dayBefore.createdAt.getTime());
    act(() => result.current.setDay(ymd));
    expect(result.current.day).toBe(ymd);
    await waitFor(() => expect(result.current.shown.map((a) => a.id)).toEqual(['a400']));
    expect(fetch).toHaveBeenCalledWith({ from: dayBounds(ymd)!.from, to: dayBounds(ymd)!.to });
    expect(result.current.total).toBe(1);
    expect(result.current.pages).toBe(1);
  });

  it('shows what is already on the page for that day at once', () => {
    const { result } = renderHook(() => useActivityPages(entries(0, 30), { key: 'lead-1', batch: 100, fetch: () => new Promise(() => {}) }));
    act(() => { result.current.setPage(2); result.current.setDay('2026-12-03'); });
    // Entries 0 to 12 are from noon back to midnight of 3 December.
    expect(result.current.total).toBe(13);
    expect(result.current.page).toBe(1);
    expect(result.current.dayBusy).toBe(true);
  });

  it('has nothing for a day when nothing happened', async () => {
    const { result } = renderHook(() => useActivityPages(entries(0, 30), { key: 'lead-1', batch: 100, fetch: nothing }));
    act(() => result.current.setDay('2026-10-01'));
    await waitFor(() => expect(result.current.dayBusy).toBe(false));
    expect(result.current.shown).toEqual([]);
    expect(result.current.total).toBe(0);
    // There is activity, only not on that day.
    expect(result.current.any).toBe(true);
  });

  it('shows everything again when the day is cleared', async () => {
    const { result } = renderHook(() => useActivityPages(entries(0, 30), { key: 'lead-1', batch: 100, fetch: nothing }));
    act(() => result.current.setDay('2026-10-01'));
    act(() => result.current.setDay(''));
    expect(result.current.total).toBe(30);
    expect(result.current.dayBusy).toBe(false);
  });

  it('says so in plain words when the day could not be loaded, and keeps what it has', async () => {
    const fetch = vi.fn<ActivityFetch>(async () => { throw new Error('relation "crm_activities" does not exist'); });
    const { result } = renderHook(() => useActivityPages(entries(0, 30), { key: 'lead-1', batch: 100, fetch }));
    act(() => result.current.setDay('2026-12-03'));
    await waitFor(() => expect(result.current.problem).toBe('The activity of that day could not be loaded. Please try again.'));
    expect(result.current.total).toBe(13);
  });
});
