// The clock is in the top bar of the pages (AppHeader), not in the menu: a
// small "Clock in" button, or a green dot and "2h 14m" while the person
// works, with Clock out behind it. On a phone it is an icon with the same
// states, in the fixed phone bar. A viewer has no shifts and no clock. On a
// project page the owner's switch "Clock in and out" (project part) still decides.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    } as Record<string, unknown>,
    chrome: { project: null as null | { projectId: string; name: string } },
    closed: new Set<string>(),
  };
});

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useOwnClock', () => ({ useOwnClock: () => h.time }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.organization }));
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ trialInfo: null, hasFeature: () => true }) }));
vi.mock('@/context/ProjectChromeContext', () => ({ useProjectChrome: () => h.chrome }));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: [] }) }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({
  useSelectedWorkspace: () => ({ selectedId: 'ws-1', isAll: false, isUnassigned: false, menuPages: null }),
  ALL_WORKSPACES_ID: 'all',
}));
vi.mock('@/hooks/usePinnedProjects', () => ({ usePinnedProjects: () => ({ pinnedIds: [], isPinned: () => false, toggle: () => undefined }) }));
vi.mock('@/hooks/usePartOpen', () => ({ usePartOpen: () => (key: string) => !h.closed.has(key) }));
vi.mock('@/components/sidebar/WorkspaceSwitcher', () => ({ WorkspaceSwitcher: () => null }));
vi.mock('@/components/sidebar/ThemeQuickToggle', () => ({ ThemeQuickToggle: () => null }));
vi.mock('@/components/notifications/NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('@/components/brand/TaskCalendarLogo', () => ({ TaskCalendarLogo: () => null }));
vi.mock('@/components/credits/CreditsChip', () => ({ CreditsChip: () => null }));

import { AppHeader } from '@/components/layout/AppHeader';
import { Sidebar } from '@/components/sidebar/Sidebar';

const NOW = new Date(2031, 11, 7, 11, 14, 0);
const onTheClock = () => {
  h.time.openEntry = { entryId: 'e1', clockedInAt: new Date(2031, 11, 7, 9, 0, 0) };
};
const header = (right?: React.ReactNode) => render(<MemoryRouter><AppHeader left={<h1>My Tasks</h1>} right={right} /></MemoryRouter>);
const sidebar = () => render(<MemoryRouter initialEntries={['/tasks']}><Sidebar /></MemoryRouter>);
const pill = () => document.querySelector('[data-clock="pill"]') as HTMLElement | null;
const icon = () => document.querySelector('[data-clock="icon"]') as HTMLElement | null;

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
  h.chrome = { project: null };
  h.closed = new Set();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the clock in the top bar', () => {
  it('says "Clock in" when the person is not on the clock, and clocks in on a press', async () => {
    header();
    fireEvent.click(within(pill()!).getByRole('button', { name: 'Clock in' }));
    await waitFor(() => expect(h.time.clockIn).toHaveBeenCalledWith({}));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Clocked in'));
  });

  it('says what the time is of, and "just now" straight after clocking in: never a bare "0m"', () => {
    // Clocked in at the very moment the tests' clock stands at.
    h.time.openEntry = { entryId: 'e1', clockedInAt: new Date() };
    header();
    const button = within(pill()!).getByRole('button', { name: 'On the clock · just now' });
    expect(button.textContent).toBe('On the clock · just now');
    expect(button.textContent).not.toContain('0m');
  });

  it('shows a green dot and "2h 14m" while the person works, and Clock out behind it', async () => {
    onTheClock();
    header();
    const button = within(pill()!).getByRole('button', { name: 'On the clock · 2h 14m' });
    expect(button.textContent).toContain('2h 14m');
    expect(pill()!.querySelector('[data-clock-dot="on"]')).toBeTruthy();
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: 'Clock out' }));
    await waitFor(() => expect(h.time.clockOut).toHaveBeenCalled());
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Clocked out'));
  });

  it('is next to the search and help, with what the page puts on the right', () => {
    header(<button type="button">Filter</button>);
    expect(pill()).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keyboard shortcuts and help' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filter' })).toBeTruthy();
  });

  it('says kindly that a shift is already open', async () => {
    h.time.clockIn.mockResolvedValue({ entry: { entryId: 'e0', clockedInAt: new Date(2031, 11, 7, 8, 5, 0) }, alreadyOpen: true });
    header();
    fireEvent.click(within(pill()!).getByRole('button', { name: 'Clock in' }));
    await waitFor(() => expect(h.toast.info).toHaveBeenCalledWith('You are already on the clock since 08:05.'));
    expect(h.toast.success).not.toHaveBeenCalled();
  });

  it('shows no raw error when the clock cannot be changed', async () => {
    h.time.clockIn.mockRejectedValue({ message: 'permission denied for table time_entries', code: '42501' });
    header();
    fireEvent.click(within(pill()!).getByRole('button', { name: 'Clock in' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(String(h.toast.error.mock.calls[0][0])).not.toMatch(/permission denied for|time_entries/);
  });

  it('on a phone it is an icon with the same states, in the phone bar (not in the top row of the page)', async () => {
    onTheClock();
    header();
    expect(icon()).toBeNull();
    cleanup();
    sidebar();
    const button = within(icon()!).getByRole('button', { name: 'On the clock · 2h 14m' });
    expect(button.getAttribute('title')).toBe('On the clock · 2h 14m');
    expect(icon()!.querySelector('[data-clock-dot="on"]')).toBeTruthy();
    cleanup();
    h.time.openEntry = null;
    sidebar();
    expect(within(icon()!).getByRole('button', { name: 'Clock in' }).getAttribute('title')).toBe('Clock in');
  });

  it('on a project page it notes the project, and follows the owner\'s "Clock in and out" switch', async () => {
    h.chrome = { project: { projectId: 'p-web', name: 'Website' } };
    header();
    fireEvent.click(within(pill()!).getByRole('button', { name: 'Clock in' }));
    await waitFor(() => expect(h.time.clockIn).toHaveBeenCalledWith({ projectId: 'p-web', projectName: 'Website' }));
    cleanup();
    h.closed = new Set(['project_clock']);
    header();
    expect(pill()).toBeNull();
    expect(icon()).toBeNull();
    // Off a project page the switch of the project page says nothing.
    cleanup();
    h.chrome = { project: null };
    header();
    expect(pill()).toBeTruthy();
  });

  it('shows no clock to a viewer, who has no shifts', () => {
    h.organization = { ...h.organization, isViewer: true };
    header();
    expect(pill()).toBeNull();
    expect(icon()).toBeNull();
    expect(screen.queryByText('Clock in')).toBeNull();
  });
});

describe('the menu', () => {
  it('has no clock row any more: only the icon in the phone bar', () => {
    onTheClock();
    sidebar();
    expect(screen.queryByText('Clock in')).toBeNull();
    expect(screen.queryByText(/On the clock/)).toBeNull();
    expect(pill()).toBeNull();
    expect(document.querySelectorAll('[data-clock="icon"]')).toHaveLength(1);
  });
});
