// HR › Attendance: the asks to fix a time that people sent from My HR, with
// "Mark done" once the time has been put right.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ list: vi.fn(), done: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/supabase/myHr', () => ({ listOpenTimeFixRequests: h.list, markTimeFixDone: h.done }));

import { TimeFixRequestsBox } from '@/components/hr/TimeFixRequestsBox';

beforeEach(() => {
  h.list.mockReset();
  h.done.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('Asks to fix a time', () => {
  it('lists the open asks with the person\'s name and closes one', async () => {
    h.list.mockResolvedValue([
      { id: 'f1', userId: 'sam', entryId: 'e1', workDate: '2026-12-07', note: 'I left at 18:00', status: 'open', createdAt: new Date() },
    ]);
    render(<TimeFixRequestsBox organizationId="org-1" nameOf={(id) => (id === 'sam' ? 'Sam' : 'Someone')} />);
    expect(await screen.findByText('I left at 18:00')).toBeTruthy();
    expect(screen.getByText(/Sam/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Mark done/ }));
    await waitFor(() => expect(h.done).toHaveBeenCalledWith('f1'));
    await waitFor(() => expect(screen.queryByText('I left at 18:00')).toBeNull());
  });

  it('shows nothing when there is nothing to fix, or when the list cannot be read', async () => {
    h.list.mockResolvedValue([]);
    const { container } = render(<TimeFixRequestsBox organizationId="org-1" nameOf={() => 'Someone'} />);
    await waitFor(() => expect(h.list).toHaveBeenCalled());
    expect(container.textContent).toBe('');
    cleanup();
    h.list.mockRejectedValue(new Error('relation "hr_time_fix_requests" does not exist'));
    const second = render(<TimeFixRequestsBox organizationId="org-1" nameOf={() => 'Someone'} />);
    await waitFor(() => expect(h.list).toHaveBeenCalledTimes(2));
    expect(second.container.textContent).toBe('');
  });
});
