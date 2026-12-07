// The clock in the menu is on every page, so it follows only the person's own
// open shift. It never loads the whole team's time.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  open: { entryId: 'e1', clockedInAt: new Date(2031, 11, 7, 9, 0, 0) } as null | { entryId: string; clockedInAt: Date },
  getOpenEntryForUser: vi.fn(),
  subscribeToOwnShifts: vi.fn(),
  subscribeToTimeEntries: vi.fn(),
  getOrganizationTimeEntries: vi.fn(),
  clockIn: vi.fn(),
  clockOut: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'sam', displayName: 'Sam', email: 'sam@example.com' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ organization: { organizationId: 'org1' } }) }));
vi.mock('@/services/supabase/timeEntries', () => ({
  getOpenEntryForUser: h.getOpenEntryForUser,
  subscribeToOwnShifts: h.subscribeToOwnShifts,
  subscribeToTimeEntries: h.subscribeToTimeEntries,
  getOrganizationTimeEntries: h.getOrganizationTimeEntries,
  clockIn: h.clockIn,
  clockOut: h.clockOut,
}));

import { useOwnClock } from '@/hooks/useOwnClock';

beforeEach(() => {
  h.getOpenEntryForUser.mockReset().mockImplementation(async () => h.open);
  h.subscribeToOwnShifts.mockReset().mockReturnValue(h.unsubscribe);
  h.subscribeToTimeEntries.mockReset();
  h.getOrganizationTimeEntries.mockReset();
  h.clockOut.mockReset().mockResolvedValue({ entryId: 'e1' });
  h.unsubscribe.mockReset();
});
afterEach(cleanup);

describe('useOwnClock', () => {
  it('loads and follows only the person\'s own open shift', async () => {
    const { result, unmount } = renderHook(() => useOwnClock());
    await waitFor(() => expect(result.current.openEntry?.entryId).toBe('e1'));
    expect(h.getOpenEntryForUser).toHaveBeenCalledWith('org1', 'sam');
    expect(h.subscribeToOwnShifts).toHaveBeenCalledWith('org1', 'sam', expect.any(Function));
    expect(h.subscribeToTimeEntries).not.toHaveBeenCalled();
    expect(h.getOrganizationTimeEntries).not.toHaveBeenCalled();
    unmount();
    expect(h.unsubscribe).toHaveBeenCalled();
  });

  it('ends the open shift on Clock out', async () => {
    const { result } = renderHook(() => useOwnClock());
    await waitFor(() => expect(result.current.openEntry).not.toBeNull());
    await act(async () => {
      await result.current.clockOut();
    });
    expect(h.clockOut).toHaveBeenCalledWith('org1', 'e1', undefined);
    expect(result.current.openEntry).toBeNull();
  });
});
