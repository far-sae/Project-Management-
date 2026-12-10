// HR → Attendance: the clock-outs that were decided. After "Approve" a
// request leaves the box of things to decide; here it stays to be read: who
// forgot, what they said, and who approved or declined it and when.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('@/services/supabase/clockOutRequests', () => ({ listDecidedClockOutRequests: h.list }));

import { ClockOutHistory } from '@/components/hr/ClockOutHistory';

const decided = (over: Record<string, unknown> = {}) => ({
  id: 'r1', organizationId: 'org1', userId: 'sam', userName: 'Sam', entryId: 'e1',
  clockedInAt: new Date('2026-12-07T09:00:00Z'), statedOutAt: new Date('2026-12-07T17:30:00Z'),
  reason: 'I left for the bus and did not press the button.', status: 'approved',
  decidedBy: 'priya', decidedByName: 'Priya Nair', decidedAt: new Date('2026-12-08T09:05:00Z'), decisionNote: null,
  finalOutAt: new Date('2026-12-07T17:30:00Z'), createdAt: new Date('2026-12-08T08:31:00Z'),
  ...over,
});

const show = (props: Partial<React.ComponentProps<typeof ClockOutHistory>> = {}) =>
  render(<ClockOutHistory organizationId="org1" timeZone="Europe/London" {...props} />);
const rows = async () => within(await screen.findByRole('region', { name: 'Decided clock-outs' })).getAllByRole('listitem');

beforeEach(() => {
  h.list.mockReset().mockResolvedValue([decided()]);
});
afterEach(cleanup);

describe('the clock-outs that were decided', () => {
  it('shows who forgot, what they said, and who approved it and when', async () => {
    show();
    const [row] = await rows();
    expect(h.list).toHaveBeenCalledWith('org1');
    expect(row.textContent).toContain('Sam');
    expect(row.textContent).toContain('Mon 7 Dec');
    expect(row.textContent).toContain('Clocked in 09:00, said they stopped at 17:30');
    expect(row.textContent).toContain('I left for the bus and did not press the button.');
    expect(within(row).getByText('Approved')).toBeTruthy();
    expect(row.textContent).toContain('Approved by Priya Nair on Tue 8 Dec at 09:05');
  });

  it('says so when it was approved with another time than the person gave, and shows the note', async () => {
    h.list.mockResolvedValue([decided({ finalOutAt: new Date('2026-12-07T17:00:00Z'), decisionNote: 'The door log says 17:00.' })]);
    show();
    const [row] = await rows();
    expect(row.textContent).toContain('The shift ends at 17:00, the time Priya Nair set.');
    expect(row.textContent).toContain('The door log says 17:00.');
  });

  it('finds the clock-outs of one person by name', async () => {
    h.list.mockResolvedValue([decided(), decided({ id: 'r2', userId: 'dana', userName: 'Dana' })]);
    show();
    const region = await screen.findByRole('region', { name: 'Decided clock-outs' });
    fireEvent.change(within(region).getByLabelText('Search by name'), { target: { value: 'DANA' } });
    const list = within(region).getAllByRole('listitem');
    expect(list).toHaveLength(1);
    expect(list[0].textContent).toContain('Dana');
  });

  it('a declined one says who declined it and why', async () => {
    h.list.mockResolvedValue([decided({ status: 'declined', finalOutAt: null, decisionNote: 'You were seen leaving at 15:00.' })]);
    show();
    const [row] = await rows();
    expect(within(row).getByText('Declined')).toBeTruthy();
    expect(row.textContent).toContain('Declined by Priya Nair on Tue 8 Dec at 09:05');
    expect(row.textContent).toContain('You were seen leaving at 15:00.');
    expect(row.textContent).not.toContain('The shift ends at');
  });

  it('when the name of who decided is not known, it still says when', async () => {
    h.list.mockResolvedValue([decided({ decidedByName: null })]);
    show();
    expect((await rows())[0].textContent).toContain('Approved on Tue 8 Dec at 09:05');
  });

  it('shows ten on a page, the newest decision first, with a day to choose', async () => {
    h.list.mockResolvedValue(Array.from({ length: 12 }, (_, i) => decided({
      id: `r${i}`, userName: `Person ${i}`, decidedAt: new Date(Date.UTC(2026, 11, 1 + i, 9, 0)),
    })));
    show();
    const first = await rows();
    expect(first).toHaveLength(10);
    expect(first[0].textContent).toContain('Person 11');
    const pages = screen.getByRole('navigation', { name: 'Pages of decided clock-outs' });
    expect(pages.textContent).toContain('Page 1 of 2');
    fireEvent.click(within(pages).getByRole('button', { name: /Next/ }));
    expect(await rows()).toHaveLength(2);
    // One day only.
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-12-03' } });
    const onDay = await rows();
    expect(onDay).toHaveLength(1);
    expect(onDay[0].textContent).toContain('Person 2');
  });

  it('in a workspace, only the people of that workspace', async () => {
    h.list.mockResolvedValue([decided(), decided({ id: 'r2', userId: 'tom', userName: 'Tom Okafor' })]);
    show({ inScope: (userId) => userId === 'tom' });
    const list = await rows();
    expect(list).toHaveLength(1);
    expect(list[0].textContent).toContain('Tom Okafor');
  });

  it('is not there while nothing was decided, or when it cannot be read', async () => {
    h.list.mockResolvedValue([]);
    const none = show();
    await waitFor(() => expect(h.list).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Decided clock-outs' })).toBeNull();
    none.unmount();
    h.list.mockRejectedValue(new Error('permission denied for table hr_clock_out_requests'));
    show();
    await waitFor(() => expect(h.list).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('region', { name: 'Decided clock-outs' })).toBeNull();
    expect(document.body.textContent).not.toContain('permission denied');
  });

  it('reads again after a request was decided in the box above', async () => {
    const page = show({ reloadKey: 0 });
    await rows();
    h.list.mockResolvedValue([decided(), decided({ id: 'r2', userName: 'Dana', decidedAt: new Date('2026-12-09T10:00:00Z') })]);
    page.rerender(<ClockOutHistory organizationId="org1" timeZone="Europe/London" reloadKey={1} />);
    await waitFor(async () => expect(await rows()).toHaveLength(2));
    expect((await rows())[0].textContent).toContain('Dana');
  });
});
