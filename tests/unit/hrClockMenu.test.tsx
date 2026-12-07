// The clock is always in the menu: "On the clock · 2h 14m" with a green dot
// while the person works, "Clock in" when they do not. It is not hidden in the
// Account panel any more. When the menu is folded away (the bar on a phone) it
// is an icon that says the same thing when pointed at.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => {
  const noop = () => undefined;
  return {
    time: {
      openEntry: null as null | { entryId: string; clockedInAt: Date },
      loading: false,
      clockIn: vi.fn(),
      clockOut: vi.fn(),
    },
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
    auth: { user: { userId: 'sam', displayName: 'Sam', email: 'sam@example.com' }, signOut: noop },
    organization: {
      isAdmin: false, isViewer: false, isOwner: false,
      areaLevel: () => 'none', canAccessPage: () => true,
    },
  };
});

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useOwnClock', () => ({ useOwnClock: () => h.time }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.organization }));
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ trialInfo: null, hasFeature: () => true }) }));
vi.mock('@/context/ProjectChromeContext', () => ({ useProjectChrome: () => ({ project: null }) }));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: [] }) }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({
  useSelectedWorkspace: () => ({ selectedId: 'ws-1', isAll: false, isUnassigned: false, menuPages: null }),
  ALL_WORKSPACES_ID: 'all',
}));
vi.mock('@/hooks/usePinnedProjects', () => ({ usePinnedProjects: () => ({ pinnedIds: [], isPinned: () => false, toggle: () => undefined }) }));
vi.mock('@/hooks/usePartOpen', () => ({ usePartOpen: () => () => true }));
vi.mock('@/components/sidebar/WorkspaceSwitcher', () => ({ WorkspaceSwitcher: () => null }));
vi.mock('@/components/sidebar/ThemeQuickToggle', () => ({ ThemeQuickToggle: () => null }));
vi.mock('@/components/notifications/NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('@/components/brand/TaskCalendarLogo', () => ({ TaskCalendarLogo: () => null }));
vi.mock('@/components/credits/CreditsChip', () => ({ CreditsChip: () => null }));

import { SidebarClock } from '@/components/time/SidebarClock';
import { Sidebar } from '@/components/sidebar/Sidebar';

const NOW = new Date(2031, 11, 7, 11, 14, 0);
const onTheClock = () => {
  h.time.openEntry = { entryId: 'e1', clockedInAt: new Date(2031, 11, 7, 9, 0, 0) };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  h.time.openEntry = null;
  h.time.clockIn.mockReset().mockResolvedValue({ entry: { entryId: 'e1', clockedInAt: NOW }, alreadyOpen: false });
  h.time.clockOut.mockReset().mockResolvedValue({ entryId: 'e1' });
  h.toast.success.mockReset();
  h.toast.info.mockReset();
  h.toast.error.mockReset();
  h.organization = { isAdmin: false, isViewer: false, isOwner: false, areaLevel: () => 'none', canAccessPage: () => true };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the clock in the menu', () => {
  it('says "Clock in" when the person is not on the clock, and clocks in on a press', async () => {
    render(<SidebarClock />);
    fireEvent.click(screen.getByRole('button', { name: 'Clock in' }));
    await waitFor(() => expect(h.time.clockIn).toHaveBeenCalled());
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Clocked in'));
  });

  it('shows "On the clock · 2h 14m" with a green dot while the person works', () => {
    onTheClock();
    const { container } = render(<SidebarClock />);
    expect(screen.getByText('On the clock · 2h 14m')).toBeTruthy();
    expect(container.querySelector('[data-clock-dot="on"]')).toBeTruthy();
  });

  it('clocks out only on the Clock out button', async () => {
    onTheClock();
    render(<SidebarClock />);
    fireEvent.click(screen.getByRole('button', { name: 'Clock out' }));
    await waitFor(() => expect(h.time.clockOut).toHaveBeenCalled());
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Clocked out'));
  });

  it('says kindly that a shift is already open', async () => {
    h.time.clockIn.mockResolvedValue({ entry: { entryId: 'e0', clockedInAt: new Date(2031, 11, 7, 8, 5, 0) }, alreadyOpen: true });
    render(<SidebarClock />);
    fireEvent.click(screen.getByRole('button', { name: 'Clock in' }));
    await waitFor(() => expect(h.toast.info).toHaveBeenCalledWith('You are already on the clock since 08:05.'));
    expect(h.toast.success).not.toHaveBeenCalled();
  });

  it('shows no raw error when the clock cannot be changed', async () => {
    h.time.clockIn.mockRejectedValue({ message: 'permission denied for table time_entries', code: '42501' });
    render(<SidebarClock />);
    fireEvent.click(screen.getByRole('button', { name: 'Clock in' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(String(h.toast.error.mock.calls[0][0])).not.toMatch(/permission denied for|time_entries/);
  });

  it('folded away, it is an icon that says the same thing', () => {
    onTheClock();
    const { container } = render(<SidebarClock compact />);
    const icon = screen.getByRole('button', { name: 'On the clock · 2h 14m' });
    expect(icon.getAttribute('title')).toBe('On the clock · 2h 14m');
    expect(container.querySelector('[data-clock-dot="on"]')).toBeTruthy();
    cleanup();
    h.time.openEntry = null;
    render(<SidebarClock compact />);
    expect(screen.getByRole('button', { name: 'Clock in' }).getAttribute('title')).toBe('Clock in');
  });
});

describe('the menu', () => {
  const renderSidebar = () => render(<MemoryRouter initialEntries={['/tasks']}><Sidebar /></MemoryRouter>);

  it('shows the clock without opening the Account panel', () => {
    onTheClock();
    renderSidebar();
    expect(screen.getByRole('button', { name: /Account/ }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getAllByText('On the clock · 2h 14m').length).toBeGreaterThan(0);
    // The bar on a phone has the icon too.
    expect(screen.getAllByRole('button', { name: 'On the clock · 2h 14m' }).length).toBeGreaterThan(0);
  });

  it('shows no clock to a viewer, who has no shifts', () => {
    h.organization = { ...h.organization, isViewer: true };
    renderSidebar();
    expect(screen.queryByText('Clock in')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clock in' })).toBeNull();
  });
});
