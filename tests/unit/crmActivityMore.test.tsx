// The Activity page: a page of events at a time, a day can be chosen, and what
// is older than the first 200 is fetched, so nothing is left out without a word.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => {
  const note = (i: number) => ({
    id: `a${i}`, type: i % 5 === 4 ? 'call' : 'note', description: `Note number ${i}`, dealId: null, contactId: null, companyId: null,
    createdAt: new Date(Date.UTC(2026, 10, 20, 10, 0, 0) - i * 60000),
  });
  return {
    total: 0,
    limits: [] as number[],
    asked: [] as Array<Record<string, unknown>>,
    all: () => Array.from({ length: h.total }, (_, i) => note(i)),
  };
});

vi.mock('@/hooks/useCrmHub', () => {
  const none = { items: [], loading: false, error: null, refresh: async () => {} };
  const cache = new Map<number, unknown>();
  return {
    useCrmActivities: (limit: number) => {
      h.limits.push(limit);
      const key = limit * 100000 + h.total;
      if (!cache.has(key)) cache.set(key, { ...none, items: h.all().slice(0, limit) });
      return cache.get(key);
    },
    useCrmContacts: () => none,
    useCrmCompanies: () => none,
    useCrmDeals: () => none,
    useWorkspaceForCreate: () => 'w',
  };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ organization: { organizationId: 'o' } }) }));
vi.mock('@/services/supabase/crmHub/activities', () => ({
  logActivity: vi.fn(),
  tryLogActivity: vi.fn(),
  // Like the database: newest first, what is older than a moment, or one day, and a limit.
  listActivities: async (_org: string, opts: { workspaceId?: string; limit?: number; before?: Date; from?: Date; to?: Date } = {}) => {
    h.asked.push(opts);
    let rows = h.all();
    if (opts.before) rows = rows.filter((a) => a.createdAt <= opts.before!);
    if (opts.from && opts.to) rows = rows.filter((a) => a.createdAt >= opts.from! && a.createdAt < opts.to!);
    return opts.limit ? rows.slice(0, opts.limit) : rows;
  },
}));

import { CrmActivityPage } from '@/pages/crmHub/Activity';

const open = () => render(<MemoryRouter><CrmActivityPage /></MemoryRouter>);
const pages = () => within(screen.getByRole('navigation', { name: 'Activity pages' }));

beforeEach(() => { h.total = 0; h.limits.length = 0; h.asked.length = 0; });
afterEach(cleanup);

describe('Activity page', () => {
  it('shows twenty-five events and the pages under them', () => {
    h.total = 60;
    open();
    expect(screen.getByText('Note number 24')).toBeTruthy();
    expect(screen.queryByText('Note number 25')).toBeNull();
    expect(pages().getByText('Page 1 of 3')).toBeTruthy();
    fireEvent.click(pages().getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Note number 25')).toBeTruthy();
    expect(screen.queryByText('Note number 24')).toBeNull();
    expect(pages().getByText('Page 2 of 3')).toBeTruthy();
  });

  it('fetches what is older than the first 200, so the last pages are real', async () => {
    h.total = 450;
    open();
    // 450 events, twenty-five to a page.
    expect(await pages().findByText('Page 1 of 18')).toBeTruthy();
    expect(h.limits.every((limit) => limit === 200)).toBe(true);
    expect(h.asked.filter((o) => o.before instanceof Date).every((o) => o.workspaceId === 'w' && o.limit === 200)).toBe(true);
    // The page no longer grows downwards to show more.
    expect(screen.queryByRole('button', { name: 'Show older activity' })).toBeNull();
    expect(screen.getByRole('heading', { name: '450 events' })).toBeTruthy();
  });

  it('has no page buttons when the whole history fits on one page', () => {
    h.total = 12;
    open();
    expect(screen.getByText('Note number 11')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Activity pages' })).toBeNull();
    expect(screen.getByLabelText('Show a day')).toBeTruthy();
  });

  it('pages one kind of event on its own', () => {
    h.total = 200;
    open();
    fireEvent.click(pages().getByRole('button', { name: 'Next' }));
    expect(pages().getByText('Page 2 of 8')).toBeTruthy();
    // Every fifth event is a call: forty of them.
    fireEvent.click(screen.getByRole('combobox', { name: 'Filter activity by type' }));
    fireEvent.click(screen.getByRole('option', { name: 'Call' }));
    expect(pages().getByText('Page 1 of 2')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '40 events' })).toBeTruthy();
  });

  it('says in plain words that nothing happened on an empty day, and goes back to every day', async () => {
    h.total = 60;
    open();
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-01-15' } });
    expect(await screen.findByText('Nothing happened on 15 Jan 2026.')).toBeTruthy();
    expect(screen.queryByText('Note number 0')).toBeNull();
    expect(h.asked.some((o) => o.from instanceof Date && o.to instanceof Date && o.workspaceId === 'w')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show all days' }));
    expect(screen.getByText('Note number 0')).toBeTruthy();
  });

  it('offers no day to choose while nothing has happened yet', () => {
    open();
    expect(screen.getByText('No activity yet.')).toBeTruthy();
    expect(screen.queryByLabelText('Show a day')).toBeNull();
  });
});
