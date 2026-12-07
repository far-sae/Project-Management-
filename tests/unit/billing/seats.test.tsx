// Seats, as the team sees them: how many are used, what waits, and what to do
// when the plan is full. And the sentences a person reads when the database
// refuses one more person, project or mailbox.
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({ rpc: vi.fn(), session: { access_token: 't' } as { access_token: string } | null }));
vi.mock('@/services/supabase/config', () => ({
  supabase: {
    rpc: (...a: unknown[]) => state.rpc(...a),
    auth: { getSession: async () => ({ data: { session: state.session } }) },
  },
}));

import { SeatsCard } from '@/components/team/SeatsCard';
import { fetchPlan, seatsFor, teamIsFull, type PlanUsage } from '@/services/plan';
import { acceptInvitation } from '@/services/supabase/invitations';
import {
  MAILBOXES_FULL_MESSAGE, PROJECTS_FULL_MESSAGE, SEATS_FULL_MESSAGE, TEAM_FULL_MESSAGE, publicMessage, publicText,
} from '@/lib/publicError';

const plan = (over: Partial<PlanUsage['seats']> = {}, tier = 'advanced', unlimited = false): PlanUsage => ({
  tier, unlimited,
  seats: { limit: 10, extra: 0, used: 7, pending: 1, left: 2, ...over },
  projects: { limit: null, used: 4 },
  mailboxes: { limit: 5, used: 1 },
});
const card = (p: PlanUsage | null, props: Partial<React.ComponentProps<typeof SeatsCard>> = {}) =>
  render(<MemoryRouter><SeatsCard plan={p} canManage seatPrice="£4.99" onBuySeat={vi.fn()} {...props} /></MemoryRouter>);

beforeEach(() => { state.rpc.mockReset(); state.session = { access_token: 't' }; });
afterEach(cleanup);

describe('the sentences for a full plan', () => {
  it('are what a person reads, whatever the database said around its word for it', () => {
    expect(SEATS_FULL_MESSAGE).toBe('Your plan has no free seats. Buy a seat or move to a bigger plan to add more people.');
    expect(PROJECTS_FULL_MESSAGE).toBe('Your plan has no more projects. Move to a bigger plan to add more.');
    expect(MAILBOXES_FULL_MESSAGE).toBe('Your plan has no more mailboxes. Move to a bigger plan to add another.');
    expect(publicText('seat_limit')).toBe(SEATS_FULL_MESSAGE);
    expect(publicMessage({ code: 'P0001', message: 'project_limit' })).toBe(PROJECTS_FULL_MESSAGE);
    expect(publicMessage(new Error('mailbox_limit'))).toBe(MAILBOXES_FULL_MESSAGE);
    expect(publicText('ERROR: seat_limit (SQLSTATE P0001)')).toBe(SEATS_FULL_MESSAGE);
    // A word that only looks like it is left alone.
    expect(publicText('The seat_limits page is new.')).toBe('The seat_limits page is new.');
  });
});

describe('reading the plan', () => {
  it("asks the database for the signed-in person's team", async () => {
    state.rpc.mockResolvedValue({ data: plan(), error: null });
    expect(await fetchPlan()).toMatchObject({ tier: 'advanced', seats: { limit: 10, used: 7, left: 2 } });
    expect(state.rpc).toHaveBeenCalledWith('my_plan');
  });

  it('is nothing while the database does not have plans yet', async () => {
    state.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    expect(await fetchPlan()).toBeNull();
    state.rpc.mockRejectedValue(new Error('fetch failed'));
    expect(await fetchPlan()).toBeNull();
  });

  it('says whether this many more people fit', () => {
    expect(seatsFor(plan(), 2)).toBe(true);
    expect(seatsFor(plan(), 3)).toBe(false);
    expect(seatsFor(plan({ limit: null, left: null }), 500)).toBe(true);
    // Not known: the server decides when the invitation is made.
    expect(seatsFor(null, 3)).toBe(true);
  });
});

describe('the seats on the Team page', () => {
  it('say how many are used and how many invitations wait', () => {
    card(plan());
    expect(screen.getByText('7 of 10 seats used')).toBeTruthy();
    expect(screen.getByText('1 invitation waiting')).toBeTruthy();
    expect(screen.queryByText(SEATS_FULL_MESSAGE)).toBeNull();
    cleanup();
    card(plan({ pending: 3, left: 0 }));
    expect(screen.getByText('3 invitations waiting')).toBeTruthy();
  });

  it('count bought seats in', () => {
    card(plan({ limit: 12, extra: 2, used: 11, pending: 0, left: 1 }));
    expect(screen.getByText('11 of 12 seats used')).toBeTruthy();
    expect(screen.getByText('2 of them bought as extra seats')).toBeTruthy();
  });

  it('with no seat left: say so, and offer a seat on the plans that sell them', () => {
    const onBuySeat = vi.fn();
    card(plan({ used: 10, pending: 0, left: 0 }), { onBuySeat });
    expect(screen.getByRole('status').textContent).toBe(SEATS_FULL_MESSAGE);
    fireEvent.click(screen.getByRole('button', { name: 'Buy a seat for £4.99 a month' }));
    expect(onBuySeat).toHaveBeenCalledTimes(1);
    cleanup();
    // The plans that sell no extra seats lead to the bigger plans instead.
    card(plan({ limit: 3, used: 3, pending: 0, left: 0 }, 'basic'));
    expect(screen.queryByRole('button', { name: /Buy a seat/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'See plans' }).getAttribute('href')).toBe('/pricing');
  });

  it('offer nothing to buy to somebody who cannot manage the plan', () => {
    card(plan({ used: 10, pending: 0, left: 0 }), { canManage: false });
    expect(screen.getByRole('status').textContent).toBe('Your plan has no free seats. Ask the owner to add a seat.');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('say "No limit" for an account that has none, and nothing at all when the plan is not known', () => {
    card(plan({ limit: null, left: null, used: 43 }, 'premium', true));
    expect(screen.getByText('43 people. No limit.')).toBeTruthy();
    cleanup();
    const { container } = card(null);
    expect(container.textContent).toBe('');
  });
});

describe('an invitation to a team whose plan is full', () => {
  it('says so in words for the person who was invited', async () => {
    state.rpc.mockImplementation(async (name: string) =>
      name === 'accept_invitation' ? { data: { ok: false, error: 'internal_error' }, error: null } : { data: true, error: null });
    await expect(acceptInvitation('inv-1', 'org-1', 'Dana', '')).rejects.toThrow(TEAM_FULL_MESSAGE);
    expect(state.rpc).toHaveBeenCalledWith('team_is_full', { p_organization: 'org-1' });
  });

  it('keeps its own failure when the team is not full', async () => {
    state.rpc.mockImplementation(async (name: string) =>
      name === 'accept_invitation' ? { data: { ok: false, error: 'internal_error' }, error: null } : { data: false, error: null });
    await expect(acceptInvitation('inv-1', 'org-1', 'Dana', '')).rejects.toThrow('internal_error');
    await waitFor(() => expect(state.rpc).toHaveBeenCalledWith('team_is_full', { p_organization: 'org-1' }));
  });

  it('asks nothing more when the invitation went through', async () => {
    state.rpc.mockResolvedValue({ data: { ok: true }, error: null });
    await acceptInvitation('inv-1', 'org-1', 'Dana', '');
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(await teamIsFull('org-1')).toBe(false);
  });
});

describe('the checks a page makes before it asks the database', () => {
  it('a project: refused on the free plan once it has three, whoever in the team asks', async () => {
    const { checkProjectLimit } = await import('@/services/supabase/database');
    state.rpc.mockResolvedValue({ data: { ...plan(), tier: 'starter', projects: { limit: 3, used: 3 } }, error: null });
    expect(await checkProjectLimit('u-member', 'org-1')).toEqual({ allowed: false, current: 3, max: 3, message: PROJECTS_FULL_MESSAGE });
    state.rpc.mockResolvedValue({ data: { ...plan(), tier: 'starter', projects: { limit: 3, used: 2 } }, error: null });
    expect((await checkProjectLimit('u-owner', 'org-1')).allowed).toBe(true);
    state.rpc.mockResolvedValue({ data: plan(), error: null });
    expect(await checkProjectLimit('u-member', 'org-1')).toMatchObject({ allowed: true, max: null });
  });

  it('people: the whole batch has to fit in the seats that are left', async () => {
    const { checkTeamMemberLimit } = await import('@/services/supabase/database');
    state.rpc.mockResolvedValue({ data: plan(), error: null }); // two seats left
    expect(await checkTeamMemberLimit('u-owner', 2, 'org-1')).toMatchObject({ allowed: true });
    expect(await checkTeamMemberLimit('u-owner', 3, 'org-1')).toEqual({ allowed: false, max: 10, message: SEATS_FULL_MESSAGE });
  });

  it('people who hold a seat already are not counted again: somebody of the team, somebody who waits', async () => {
    const { checkTeamMemberLimit } = await import('@/services/supabase/database');
    const emails = ['sam@northwind.example', 'elena@northwind.example', 'new@northwind.example'];
    state.rpc.mockImplementation(async (name: string) => (name === 'my_plan_new_people' ? { data: 1, error: null } : { data: plan({ left: 1 }), error: null }));
    expect(await checkTeamMemberLimit('u-owner', emails, 'org-1')).toMatchObject({ allowed: true });
    expect(state.rpc).toHaveBeenCalledWith('my_plan_new_people', { p_emails: emails });
    // Nobody new among them: they fit in a plan that is full.
    state.rpc.mockImplementation(async (name: string) => (name === 'my_plan_new_people' ? { data: 0, error: null } : { data: plan({ left: 0 }), error: null }));
    expect(await checkTeamMemberLimit('u-owner', emails, 'org-1')).toMatchObject({ allowed: true });
    // When it cannot be told, each address is taken to be a new person.
    state.rpc.mockImplementation(async (name: string) => (name === 'my_plan_new_people' ? { data: null, error: { code: 'PGRST202' } } : { data: plan({ left: 1 }), error: null }));
    expect(await checkTeamMemberLimit('u-owner', emails, 'org-1')).toMatchObject({ allowed: false });
  });

  it('the Team page counts people, not addresses, and offers a seat to buy to the owner only', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/pages/Team.tsx'), 'utf8');
    expect(src).toMatch(/checkTeamMemberLimit\(\s*user\.userId,\s*filtered,/);
    expect(src).toContain('canManage={isOwner}');
    expect(src).not.toContain('canManage={isAdmin}');
    // The same in the notice that the plan is full.
    expect(src).toMatch(/isOwner && \(currentTier === 'advanced' \|\| currentTier === 'premium'\)/);
  });

  it('refuse nothing while the plan cannot be read: the database decides', async () => {
    const { checkProjectLimit, checkTeamMemberLimit } = await import('@/services/supabase/database');
    state.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    expect((await checkProjectLimit('u', 'org-1')).allowed).toBe(true);
    expect((await checkTeamMemberLimit('u', 40, 'org-1')).allowed).toBe(true);
  });
});
