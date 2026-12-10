// HR → Attendance: the asks to fix a time that were put right. After "Mark
// done" an ask leaves the box of things to do; here it stays to be read: who
// asked, for which day, what they wrote, and who marked it done and when.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('@/services/supabase/myHr', () => ({ listDoneTimeFixRequests: h.list }));

import { TimeFixHistory } from '@/components/hr/TimeFixHistory';

const NAMES: Record<string, string> = { sam: 'Sam', dana: 'Dana', priya: 'Priya Nair' };
const done = (over: Record<string, unknown> = {}) => ({
  id: 'f1', userId: 'sam', entryId: 'e1', workDate: '2026-12-07', note: 'I clocked in at 10:00 but started at 09:00.',
  status: 'done', createdAt: new Date('2026-12-07T18:00:00Z'), resolvedBy: 'priya', resolvedAt: new Date('2026-12-08T09:05:00Z'),
  ...over,
});

const show = (props: Partial<React.ComponentProps<typeof TimeFixHistory>> = {}) =>
  render(<TimeFixHistory organizationId="org1" timeZone="Europe/London" nameOf={(id) => NAMES[id] ?? 'Someone'} {...props} />);
const box = async () => screen.findByRole('region', { name: 'Fixed times' });

beforeEach(() => {
  h.list.mockReset().mockResolvedValue([done()]);
});
afterEach(cleanup);

describe('the asks to fix a time that were done', () => {
  it('shows who asked, for which day, what they wrote, and who marked it done and when', async () => {
    show();
    const [row] = within(await box()).getAllByRole('listitem');
    expect(h.list).toHaveBeenCalledWith('org1');
    expect(row.textContent).toContain('Sam');
    expect(row.textContent).toContain('Mon 7 Dec');
    expect(row.textContent).toContain('I clocked in at 10:00 but started at 09:00.');
    expect(row.textContent).toContain('Marked done by Priya Nair on Tue 8 Dec at 09:05');
  });

  it('newest first, a page of ten at a time, with a day to choose', async () => {
    h.list.mockResolvedValue(Array.from({ length: 12 }, (_, i) => done({
      id: `f${i}`, userId: i % 2 ? 'dana' : 'sam', resolvedAt: new Date(Date.UTC(2026, 11, 1 + i, 10, 0)),
    })));
    show();
    const region = await box();
    expect(within(region).getAllByRole('listitem')).toHaveLength(10);
    expect(within(region).getAllByRole('listitem')[0].textContent).toContain('Sat 12 Dec');
    fireEvent.click(within(region).getByRole('button', { name: /Next/ }));
    expect(within(region).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.change(within(region).getByLabelText('Show a day'), { target: { value: '2026-12-03' } });
    expect(within(region).getAllByRole('listitem')).toHaveLength(1);
  });

  it('finds the asks of one person by name', async () => {
    h.list.mockResolvedValue([done(), done({ id: 'f2', userId: 'dana' }), done({ id: 'f3', userId: 'dana' })]);
    show();
    const region = await box();
    fireEvent.change(within(region).getByLabelText('Search by name'), { target: { value: 'dan' } });
    const rows = within(region).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.textContent?.includes('Dana'))).toBe(true);
    fireEvent.change(within(region).getByLabelText('Search by name'), { target: { value: 'zz' } });
    expect(within(region).queryAllByRole('listitem')).toHaveLength(0);
    expect(within(region).getByText('Nobody with that name.')).toBeTruthy();
  });

  it('in a workspace, only its people', async () => {
    h.list.mockResolvedValue([done(), done({ id: 'f2', userId: 'dana' })]);
    show({ inScope: (id) => id === 'dana' });
    const rows = within(await box()).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Dana');
  });

  it('is not there while nothing was done, or when it cannot be read', async () => {
    h.list.mockResolvedValue([]);
    show();
    await vi.waitFor(() => expect(h.list).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Fixed times' })).toBeNull();
    cleanup();
    h.list.mockRejectedValue(new Error('permission denied'));
    show();
    await vi.waitFor(() => expect(h.list).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('region', { name: 'Fixed times' })).toBeNull();
  });

  it('is read again when an ask was marked done above it', async () => {
    const { rerender } = show({ reloadKey: 0 });
    await box();
    rerender(<TimeFixHistory organizationId="org1" timeZone="Europe/London" nameOf={(id) => NAMES[id] ?? 'Someone'} reloadKey={1} />);
    await vi.waitFor(() => expect(h.list).toHaveBeenCalledTimes(2));
  });
});
