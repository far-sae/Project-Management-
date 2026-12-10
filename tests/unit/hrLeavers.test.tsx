// "Has left": the owner says a person no longer works in the team. The person
// is kept in HR's list of former staff (name, last day, note), and then taken
// out of the team the same way the Team page does it. Their payslips, hours
// and documents still open from there by name. Nothing of theirs is deleted.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  isOwner: true,
  hrAccess: 'manage' as string,
  refreshOrganization: vi.fn(),
  listHrLeavers: vi.fn(),
  markAsLeft: vi.fn(),
  listPayslipsOf: vi.fn(),
  listMyShifts: vi.fn(),
  listMyDocuments: vi.fn(),
  rpc: vi.fn(),
  removeOrganizationMember: vi.fn(),
  findOpenShift: vi.fn(),
  fixTimeEntry: vi.fn(),
  /** More people in the team, for a long list. */
  moreMembers: [] as unknown[],
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'olivia', displayName: 'Olivia' } }) }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    organization: {
      organizationId: 'o1',
      members: [
        { userId: 'olivia', displayName: 'Olivia', email: 'olivia@example.com', status: 'active', role: 'owner' },
        { userId: 'sam', displayName: 'Sam', email: 'sam@example.com', status: 'active', role: 'member' },
        { userId: 'tom', displayName: 'Tom Okafor', email: 'tom@example.com', status: 'active', role: 'admin' },
        ...h.moreMembers,
      ],
    },
    isOwner: h.isOwner,
    hrAccess: h.hrAccess,
    refreshOrganization: h.refreshOrganization,
  }),
}));
vi.mock('@/hooks/useSelectedWorkspace', () => {
  const scope = { selectedId: '__ALL_WORKSPACES__', selected: null, isAll: true, isUnassigned: false, workspaces: [] };
  return { useSelectedWorkspace: () => scope };
});
vi.mock('@/services/supabase/hrWorkspaces', () => ({
  subscribeToPersonWorkspaces: (_org: string, cb: (r: { available: boolean; assignments: unknown[] }) => void) => {
    cb({ available: false, assignments: [] });
    return () => {};
  },
  setPersonWorkspace: vi.fn(),
  assignPeopleToWorkspace: vi.fn(),
}));
vi.mock('@/hooks/useEmployees', () => ({
  useEmployees: () => ({ profilesByUserId: new Map(), loading: false, upsert: vi.fn(), remove: vi.fn(), canManage: h.isOwner, canView: true }),
}));
vi.mock('@/hooks/useLeave', () => ({
  useLeave: () => ({
    requests: [], allowances: [], holidays: [], holidayDates: [],
    allowanceFor: (userId: string) => ({ userId, annualDays: 20, sickDays: 10 }),
    canDecide: () => true, me: null, loading: false, setupMissing: false, error: null,
    refresh: vi.fn(), create: vi.fn(), decide: vi.fn(), remove: vi.fn(), saveAllowance: vi.fn(), addHoliday: vi.fn(), removeHoliday: vi.fn(),
  }),
}));
vi.mock('@/hooks/useEmployeeDocuments', () => ({
  useEmployeeDocuments: () => ({ documents: [], loading: false, setupMissing: false, error: null, refresh: vi.fn(), upload: vi.fn(), remove: vi.fn(), open: vi.fn() }),
}));
vi.mock('@/hooks/useOrgCurrency', () => ({ useOrgCurrency: () => 'GBP' }));
vi.mock('@/hooks/useFormatMoney', () => ({ useFormatMoney: () => (n: number, c = 'GBP') => `${c} ${n.toFixed(2)}` }));
vi.mock('@/components/hr/TimeFixRequestsBox', () => ({ TimeFixRequestsBox: () => null }));
vi.mock('@/components/hr/ClockOutRequestsBox', () => ({ ClockOutRequestsBox: () => null }));
vi.mock('@/components/myHr/MyHrPanel', () => ({ MyHrPanel: () => <p>my-own-hr</p> }));
vi.mock('@/pages/TimeTracking', () => ({ TimeTracking: () => <p>time-tracking-screen</p> }));
vi.mock('@/pages/Payroll', () => ({ Payroll: () => <p>payroll-screen</p> }));
vi.mock('@/pages/Expenses', () => ({ Expenses: () => <p>expenses-screen</p> }));
vi.mock('@/pages/Income', () => ({ Income: () => <p>income-screen</p> }));
vi.mock('@/services/supabase/auditLog', () => ({ recordAuditEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/services/supabase/timeEntries', async (orig) => ({
  ...(await orig<typeof import('@/services/supabase/timeEntries')>()),
  subscribeToTimeEntries: (_org: string, cb: (e: unknown[]) => void) => { cb([]); return () => {}; },
}));
vi.mock('@/services/supabase/myHr', () => ({ listMyShifts: h.listMyShifts, listMyDocuments: h.listMyDocuments }));

describe('markAsLeft (the service)', () => {
  beforeEach(() => {
    vi.resetModules();
    h.rpc.mockReset();
    h.removeOrganizationMember.mockReset();
    h.fixTimeEntry.mockReset();
  });

  const load = async () => {
    vi.doMock('@/services/supabase/config', () => ({ supabase: { rpc: h.rpc } }));
    vi.doMock('@/services/supabase/organizations', () => ({ removeOrganizationMember: h.removeOrganizationMember }));
    vi.doMock('@/services/supabase/timeEntries', () => ({ fixTimeEntry: h.fixTimeEntry }));
    return (await vi.importActual<typeof import('@/services/supabase/hrLeavers')>('@/services/supabase/hrLeavers'));
  };

  it('keeps the leaver first, then takes them out of the team the way the Team page does', async () => {
    const order: string[] = [];
    h.rpc.mockImplementation(async () => { order.push('record'); return { data: {}, error: null }; });
    h.removeOrganizationMember.mockImplementation(async () => { order.push('remove'); return { projects: 2 }; });
    const { markAsLeft } = await load();
    await markAsLeft('o1', 'sam', { leftOn: '2026-12-04', note: 'Moved abroad' });
    expect(h.rpc).toHaveBeenCalledWith('record_hr_leaver', { p_org: 'o1', p_user: 'sam', p_left_on: '2026-12-04', p_note: 'Moved abroad' });
    expect(h.removeOrganizationMember).toHaveBeenCalledWith('o1', 'sam');
    expect(order).toEqual(['record', 'remove']);
  });

  it('takes nobody out when the leaver could not be kept', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Only the owner can say that somebody has left.' } });
    const { markAsLeft } = await load();
    await expect(markAsLeft('o1', 'sam', { leftOn: '2026-12-04', note: '' })).rejects.toThrow(/only the owner/i);
    expect(h.removeOrganizationMember).not.toHaveBeenCalled();
  });

  // Dana clocked in on Wednesday at 14:58 and never clocked out.
  const openShift = {
    entryId: 'e-dana',
    clockedInAt: new Date(2026, 11, 2, 14, 58),
    clockedOutAt: new Date(2026, 11, 2, 18, 0),
  };

  it('closes a shift that is still open first, at the time the owner chose, then keeps the leaver, then takes them out', async () => {
    const order: string[] = [];
    h.fixTimeEntry.mockImplementation(async () => { order.push('fix'); return {}; });
    h.rpc.mockImplementation(async () => { order.push('record'); return { data: {}, error: null }; });
    h.removeOrganizationMember.mockImplementation(async () => { order.push('remove'); return { projects: 0 }; });
    const { markAsLeft } = await load();
    await markAsLeft('o1', 'dana', { leftOn: '2026-12-02', note: '', openShift });
    expect(h.fixTimeEntry).toHaveBeenCalledWith('o1', 'e-dana', {
      clockedInAt: openShift.clockedInAt,
      clockedOutAt: openShift.clockedOutAt,
      reason: 'Left the company',
    });
    expect(order).toEqual(['fix', 'record', 'remove']);
  });

  it('does nothing else when the shift could not be closed', async () => {
    h.fixTimeEntry.mockRejectedValue(new Error('A shift can be 24 hours at most.'));
    const { markAsLeft } = await load();
    await expect(markAsLeft('o1', 'dana', { leftOn: '2026-12-02', note: '', openShift })).rejects.toThrow('A shift can be 24 hours at most.');
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.removeOrganizationMember).not.toHaveBeenCalled();
  });

  it('closes no shift when there is none open', async () => {
    h.rpc.mockResolvedValue({ data: {}, error: null });
    h.removeOrganizationMember.mockResolvedValue({ projects: 0 });
    const { markAsLeft } = await load();
    await markAsLeft('o1', 'sam', { leftOn: '2026-12-04', note: '' });
    expect(h.fixTimeEntry).not.toHaveBeenCalled();
  });
});

vi.mock('@/services/supabase/hrLeavers', () => ({
  listHrLeavers: h.listHrLeavers,
  markAsLeft: h.markAsLeft,
  listPayslipsOf: h.listPayslipsOf,
  findOpenShift: h.findOpenShift,
}));

import { HR } from '@/pages/HR';
import { FormerStaffList } from '@/components/hr/leavers/FormerStaff';

const renderPeople = () => render(<MemoryRouter initialEntries={['/hr?tab=people']}><HR /></MemoryRouter>);
const rowOf = (name: string) => screen.getAllByRole('row').find((r) => within(r).queryByText(name)) as HTMLElement;

beforeAll(() => {
  const g = globalThis as unknown as { ResizeObserver?: unknown };
  g.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
  h.isOwner = true;
  h.hrAccess = 'manage';
  for (const f of [h.toast.success, h.toast.error, h.refreshOrganization, h.listHrLeavers, h.markAsLeft, h.listPayslipsOf, h.listMyShifts, h.listMyDocuments, h.findOpenShift]) f.mockReset();
  h.findOpenShift.mockResolvedValue(null);
  h.listHrLeavers.mockResolvedValue([]);
  h.markAsLeft.mockResolvedValue({ projects: 1 });
  h.listPayslipsOf.mockResolvedValue([]);
  h.listMyShifts.mockResolvedValue([]);
  h.listMyDocuments.mockResolvedValue([]);
  h.moreMembers = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Has left (HR → People)', () => {
  it('is on the row of a member and of an admin for the owner, never on the owner’s own', async () => {
    renderPeople();
    expect(within(rowOf('Sam')).getByRole('button', { name: 'Sam has left' })).toBeTruthy();
    expect(within(rowOf('Tom Okafor')).getByRole('button', { name: 'Tom Okafor has left' })).toBeTruthy();
    expect(within(rowOf('Olivia')).queryByRole('button', { name: /has left/ })).toBeNull();
  });

  it('is not there for somebody with HR who is not the owner', () => {
    h.isOwner = false;
    renderPeople();
    expect(screen.queryByRole('button', { name: /has left/ })).toBeNull();
  });

  it('asks first, says what happens, and then keeps the leaver and takes them out of the team', async () => {
    renderPeople();
    fireEvent.click(within(rowOf('Sam')).getByRole('button', { name: 'Sam has left' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Sam has left')).toBeTruthy();
    expect(dialog.textContent).toContain('This takes away their access to your team and frees their seat.');
    expect(dialog.textContent).toContain('the law asks you to keep payroll records');
    expect(dialog.textContent).toContain('invite them again if they come back');
    const day = within(dialog).getByLabelText('Last working day') as HTMLInputElement;
    expect(day.value).toBe('2026-12-07');
    fireEvent.change(day, { target: { value: '2026-12-04' } });
    fireEvent.change(within(dialog).getByLabelText('Note (optional)'), { target: { value: 'Moved abroad' } });
    const yes = within(dialog).getByRole('button', { name: 'Yes, Sam has left' }) as HTMLButtonElement;
    // It first looks for a shift that is still open.
    await waitFor(() => expect(yes.disabled).toBe(false));
    expect(within(dialog).queryByLabelText('Shift ended at')).toBeNull();
    fireEvent.click(yes);
    await waitFor(() => expect(h.markAsLeft).toHaveBeenCalledWith('o1', 'sam', { leftOn: '2026-12-04', note: 'Moved abroad' }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalled());
    expect(h.refreshOrganization).toHaveBeenCalled();
    expect(h.listHrLeavers).toHaveBeenCalledTimes(2);
  });

  it('says what went wrong in plain words and keeps the window open', async () => {
    h.markAsLeft.mockRejectedValue(new Error('relation "hr_leavers" does not exist'));
    renderPeople();
    fireEvent.click(within(rowOf('Sam')).getByRole('button', { name: 'Sam has left' }));
    const dialog = await screen.findByRole('dialog');
    const yes = within(dialog).getByRole('button', { name: 'Yes, Sam has left' }) as HTMLButtonElement;
    await waitFor(() => expect(yes.disabled).toBe(false));
    fireEvent.click(yes);
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(String(h.toast.error.mock.calls[0][0])).not.toMatch(/relation|hr_leavers/);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

// Sam clocked in on Wednesday at 14:58 and never clocked out. Nothing ever
// closes a shift by itself: the owner says when it ended, or nothing happens.
describe('Has left, while the person is still on the clock', () => {
  const clockedInAt = new Date(2026, 11, 2, 14, 58); // Wed 2 Dec
  const openDialog = async () => {
    renderPeople();
    fireEvent.click(within(rowOf('Sam')).getByRole('button', { name: 'Sam has left' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByLabelText('Shift ended at');
    return dialog;
  };

  beforeEach(() => {
    vi.setSystemTime(new Date(2026, 11, 3, 10, 35)); // Thu, 19h 37m later
    h.findOpenShift.mockResolvedValue({ entryId: 'e-sam', clockedInAt });
  });

  it('asks when that shift ended, with nothing filled in, and waits for an answer', async () => {
    const dialog = await openDialog();
    expect(h.findOpenShift).toHaveBeenCalledWith('o1', 'sam');
    expect(dialog.textContent).toContain('Sam is still on the clock since Wed 14:58. When did that shift end?');
    expect((within(dialog).getByLabelText('Shift ended at') as HTMLInputElement).value).toBe('');
    const yes = within(dialog).getByRole('button', { name: 'Yes, Sam has left' }) as HTMLButtonElement;
    expect(yes.disabled).toBe(true);
    fireEvent.click(yes);
    expect(h.markAsLeft).not.toHaveBeenCalled();
  });

  it('closes the shift at the chosen time as part of saying they left', async () => {
    const dialog = await openDialog();
    fireEvent.change(within(dialog).getByLabelText('Shift ended at'), { target: { value: '2026-12-02T18:00' } });
    const yes = within(dialog).getByRole('button', { name: 'Yes, Sam has left' }) as HTMLButtonElement;
    expect(yes.disabled).toBe(false);
    fireEvent.click(yes);
    await waitFor(() =>
      expect(h.markAsLeft).toHaveBeenCalledWith('o1', 'sam', {
        leftOn: '2026-12-03',
        note: '',
        openShift: { entryId: 'e-sam', clockedInAt, clockedOutAt: new Date(2026, 11, 2, 18, 0) },
      }),
    );
  });

  it('says the database’s own sentence for a shift over 24 hours and lets the owner pick again', async () => {
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0)); // the next Monday
    const dialog = await openDialog();
    const end = within(dialog).getByLabelText('Shift ended at');
    const yes = within(dialog).getByRole('button', { name: 'Yes, Sam has left' }) as HTMLButtonElement;
    fireEvent.change(end, { target: { value: '2026-12-04T09:00' } });
    expect(within(dialog).getByText('A shift can be 24 hours at most.')).toBeTruthy();
    expect(yes.disabled).toBe(true);
    fireEvent.change(end, { target: { value: '2026-12-02T23:30' } });
    expect(within(dialog).queryByText('A shift can be 24 hours at most.')).toBeNull();
    expect(yes.disabled).toBe(false);
  });

  it('keeps the window open with the reason when the shift could not be closed', async () => {
    h.markAsLeft.mockRejectedValue(new Error('A shift cannot end in the future.'));
    const dialog = await openDialog();
    fireEvent.change(within(dialog).getByLabelText('Shift ended at'), { target: { value: '2026-12-02T18:00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, Sam has left' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('A shift cannot end in the future.'));
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(h.refreshOrganization).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('lets nobody confirm when it cannot tell if the person is still on the clock', async () => {
    h.findOpenShift.mockRejectedValue(new Error('Failed to fetch'));
    renderPeople();
    fireEvent.click(within(rowOf('Sam')).getByRole('button', { name: 'Sam has left' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Could not check if they are still on the clock/)).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'Yes, Sam has left' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Former staff (HR → People)', () => {
  const leaver = (o: Record<string, unknown>) => ({
    id: `l-${o.userId}`, organizationId: 'o1', email: null, jobTitle: null, note: null, recordedAt: new Date('2026-12-01'), ...o,
  });

  it('lists the people who left with their last day, and never somebody who is in the team again', async () => {
    h.listHrLeavers.mockResolvedValue([
      leaver({ userId: 'priya', displayName: 'Priya Nair', jobTitle: 'Designer', leftOn: '2026-11-30', note: 'Moved abroad' }),
      leaver({ userId: 'sam', displayName: 'Sam', leftOn: '2026-10-01' }),
    ]);
    renderPeople();
    fireEvent.click(await screen.findByRole('button', { name: 'Former staff (1)' }));
    const table = screen.getByRole('table', { name: 'Former staff' });
    expect(within(table).getByText('Priya Nair')).toBeTruthy();
    expect(within(table).getByText('Designer')).toBeTruthy();
    expect(within(table).getByText('30 Nov 2026')).toBeTruthy();
    expect(within(table).queryByText('Sam')).toBeNull();
  });

  it('opens their payslips, hours and documents by name', async () => {
    h.listHrLeavers.mockResolvedValue([leaver({ userId: 'priya', displayName: 'Priya Nair', leftOn: '2026-11-30' })]);
    h.listPayslipsOf.mockResolvedValue([
      { itemId: 'i1', runId: 'r1', periodStart: '2026-11-01', periodEnd: '2026-11-30', payDate: '2026-11-30', status: 'paid', grossPay: 3000, netPay: 2400, currency: 'GBP' },
    ]);
    h.listMyShifts.mockResolvedValue([
      { entryId: 'e1', projectName: null, notes: null, clockedInAt: new Date(2026, 10, 27, 9, 0), clockedOutAt: new Date(2026, 10, 27, 17, 0), durationSeconds: 8 * 3600, editedAt: null },
    ]);
    h.listMyDocuments.mockResolvedValue([
      { id: 'd1', organizationId: 'o1', userId: 'priya', title: 'Contract', category: 'contract', fileName: 'c.pdf', filePath: 'o1/priya/c.pdf', fileSize: 1, fileType: null, expiresOn: null, uploadedBy: 'olivia', createdAt: new Date(2026, 0, 5) },
    ]);
    renderPeople();
    fireEvent.click(await screen.findByRole('button', { name: 'Former staff (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Priya Nair' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Priya Nair')).toBeTruthy();
    expect(await within(dialog).findByText('GBP 2400.00')).toBeTruthy();
    expect(h.listPayslipsOf).toHaveBeenCalledWith('o1', 'priya');

    const showTab = (name: string) => {
      const tab = within(dialog).getByRole('tab', { name });
      fireEvent.mouseDown(tab);
      fireEvent.click(tab);
    };
    showTab('Hours');
    expect(await within(dialog).findByText('8h')).toBeTruthy();
    expect(h.listMyShifts).toHaveBeenCalledWith('o1', 'priya', expect.any(Date));
    showTab('Documents');
    expect(await within(dialog).findByText('Contract')).toBeTruthy();
    expect(h.listMyDocuments).toHaveBeenCalledWith('o1', 'priya');
  });

  it('shows no pay to somebody with HR without pay', async () => {
    h.isOwner = false;
    h.hrAccess = 'use';
    h.listHrLeavers.mockResolvedValue([leaver({ userId: 'priya', displayName: 'Priya Nair', leftOn: '2026-11-30' })]);
    renderPeople();
    fireEvent.click(await screen.findByRole('button', { name: 'Former staff (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Priya Nair' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('tab', { name: 'Payslips' })).toBeNull();
    expect(h.listPayslipsOf).not.toHaveBeenCalled();
    expect(await within(dialog).findByRole('tab', { name: 'Hours' })).toBeTruthy();
  });
});

describe('Long lists on the People tab come a page at a time', () => {
  const bodyRows = () => screen.getAllByRole('row').slice(1);
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }));

  it('current staff: twenty to a page, Next shows the rest, no day to choose', () => {
    h.moreMembers = Array.from({ length: 20 }, (_, i) => ({
      userId: `p${i}`, displayName: `Person ${String(i + 1).padStart(2, '0')}`, email: `p${i}@example.com`, status: 'active', role: 'member',
    }));
    renderPeople();
    // Olivia, Sam, Tom Okafor and 20 more: 23 people.
    expect(bodyRows()).toHaveLength(20);
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    expect(screen.queryByLabelText('Show a day')).toBeNull();
    next();
    expect(bodyRows()).toHaveLength(3);
  });

  it('former staff: twenty to a page, newest last day first, and one day can be chosen', () => {
    // 23 people, each leaving a day later than the one before, from 1 October 2026.
    const leavers = Array.from({ length: 23 }, (_, i) => ({
      id: `l${i}`, organizationId: 'o1', userId: `gone${i}`, displayName: `Leaver ${i + 1}`, email: null, jobTitle: null, note: null,
      leftOn: `2026-10-${String(i + 1).padStart(2, '0')}`, recordedAt: new Date(2026, 9, i + 1),
    }));
    render(<FormerStaffList leavers={leavers} loading={false} onOpen={() => {}} />);
    expect(bodyRows()).toHaveLength(20);
    expect(within(bodyRows()[0]).getByText('Leaver 23')).toBeTruthy();
    next();
    expect(bodyRows()).toHaveLength(3);
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-10-09' } });
    expect(bodyRows()).toHaveLength(1);
    expect(within(bodyRows()[0]).getByText('Leaver 9')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-11-15' } });
    expect(screen.getByText('Nobody left on 15 Nov 2026.')).toBeTruthy();
  });
});
