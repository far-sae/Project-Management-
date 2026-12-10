// Where the credits went, in Settings: what was used in the chosen time, by
// area and by person, and the last lines. For the owner and admins only.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const state = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/services/supabase/config', () => ({ supabase: { rpc: (...a: unknown[]) => state.rpc(...a) } }));

import { CreditsUsage } from '@/components/credits/CreditsUsage';
import { fetchCreditUsage, usageByArea, type CreditUsage } from '@/services/credits';

const SAM = '11111111-1111-4111-8111-111111111111';
const DANA = '22222222-2222-4222-8222-222222222222';
const GONE = '99999999-9999-4999-8999-999999999999';
const PEOPLE = [
  { userId: SAM, displayName: 'Sam', email: 'sam@northwind.example' },
  { userId: DANA, displayName: '', email: 'dana@northwind.example' },
];
const usage = (over: Partial<CreditUsage> = {}): CreditUsage => ({
  allowed: true, days: 30, used: 1272.4, owed: 0, bought: 1000,
  byAction: [
    { action: 'lead_found', credits: 800, units: 20, times: 20 },
    { action: 'phone_number_month_us', credits: 300, units: 1, times: 1 },
    { action: 'call_minute_home', credits: 100, units: 20, times: 6 },
    { action: 'ai_short', credits: 48, units: 12, times: 12 },
    { action: 'ai_big', credits: 30, units: 1, times: 1 },
    { action: 'email_sent', credits: 12.4, units: 124, times: 124 },
  ],
  byPerson: [{ userId: SAM, credits: 900 }, { userId: DANA, credits: 60 }, { userId: null, credits: 312.4 }, { userId: GONE, credits: 0.5 }],
  recent: [
    { at: '2026-12-04T09:30:00Z', kind: 'grant', action: null, credits: 1000, owed: 0, times: 1, userId: null, note: 'Top-up' },
    { at: '2026-12-04T09:10:00Z', kind: 'spend', action: 'email_sent', credits: 12.4, owed: 0, times: 124, userId: null, note: null },
    { at: '2026-12-04T09:00:00Z', kind: 'spend', action: 'lead_found', credits: 40, owed: 0, times: 1, userId: SAM, note: null },
    { at: '2026-12-03T16:00:00Z', kind: 'spend', action: 'phone_number_month_us', credits: 300, owed: 0, times: 1, userId: null, note: 'Phone number +14155550132' },
  ],
  ...over,
});
const answers = (value: unknown, error: unknown = null) => state.rpc.mockResolvedValue({ data: value, error });
const show = () => render(<CreditsUsage people={PEOPLE} />);

beforeEach(() => { state.rpc.mockReset(); });
afterEach(cleanup);

describe('reading the use', () => {
  it("asks the database for the signed-in person's team and the days chosen", async () => {
    answers(usage());
    expect(await fetchCreditUsage(30)).toMatchObject({ allowed: true, used: 1272.4 });
    expect(state.rpc).toHaveBeenCalledWith('my_credit_usage', { p_days: 30 });
  });

  it('is nothing while the database does not have it yet, cannot be reached, or says no', async () => {
    answers(null, { code: 'PGRST202', message: 'Could not find the function public.my_credit_usage' });
    expect(await fetchCreditUsage(30)).toBeNull();
    answers({ allowed: false });
    expect(await fetchCreditUsage(30)).toBeNull();
    state.rpc.mockRejectedValue(new Error('Failed to fetch'));
    expect(await fetchCreditUsage(30)).toBeNull();
  });

  it('puts each kind of use under its area, biggest first, and leaves out areas with no use', () => {
    expect(usageByArea(usage().byAction).map((a) => [a.label, a.credits, a.lines.map((l) => l.action)])).toEqual([
      ['Finding leads', 800, ['lead_found']],
      ['Phone numbers', 300, ['phone_number_month_us']],
      ['Calls', 100, ['call_minute_home']],
      ['AI', 78, ['ai_short', 'ai_big']],
      ['Email', 12.4, ['email_sent']],
    ]);
    // A kind of use this page does not know yet is still counted, under "Other".
    expect(usageByArea([{ action: 'new_thing', credits: 5, units: 1, times: 1 }])).toEqual([expect.objectContaining({ label: 'Other', credits: 5 })]);
  });
});

describe('where the credits went', () => {
  it('says how much was used in the time chosen, and what was bought', async () => {
    answers(usage());
    show();
    expect(await screen.findByRole('heading', { name: 'Where your credits went' })).toBeTruthy();
    expect(screen.getByText('1,272.4 credits used in the last 30 days')).toBeTruthy();
    expect(screen.getByText('1,000 credits bought')).toBeTruthy();
    expect(screen.queryByText(/not paid for/)).toBeNull();
  });

  it('tells an Org admin that it is the use of the workspace they run, with nothing bought on it', async () => {
    answers(usage({ used: 120, bought: 0, workspaceId: '0a000000-0000-4000-8000-000000000001' }));
    show();
    expect(await screen.findByText('120 credits used in the last 30 days')).toBeTruthy();
    expect(screen.getByText(/credits used in the workspace you run/)).toBeTruthy();
    expect(screen.queryByText(/credits bought/)).toBeNull();
  });

  it('an Org admin with several workspaces reads the use of all of them; with none, it still says whose figures these are', async () => {
    answers(usage({ used: 300, bought: 0, workspaceId: '0a000000-0000-4000-8000-000000000001', workspaceIds: ['0a000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000002'] }));
    const page = show();
    expect(await screen.findByText(/credits used in the workspaces you run/)).toBeTruthy();
    page.unmount();
    answers(usage({ used: 0, bought: 0, workspaceId: null, workspaceIds: [] }));
    show();
    expect(await screen.findByText(/credits used in the workspaces you run/)).toBeTruthy();
    expect(screen.queryByText(/credits bought/)).toBeNull();
  });

  it('says nothing about a workspace to the owner, who reads the whole team', async () => {
    answers(usage());
    show();
    await screen.findByText('1,272.4 credits used in the last 30 days');
    expect(screen.queryByText(/workspace you run/)).toBeNull();
  });

  it('shows the use by area with its share, and what each area is made of', async () => {
    answers(usage());
    show();
    const areas = within(await screen.findByRole('table', { name: 'Use by area' })).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(areas[0]).toContain('Finding leads');
    expect(areas[0]).toContain('800');
    expect(areas[0]).toContain('63%');
    expect(areas[0]).toContain('One lead found');
    expect(areas[3]).toContain('AI');
    expect(areas[3]).toContain('78');
    expect(areas[3]).toContain('AI short writing (email, reply, summary)');
    expect(areas[4]).toContain('Email');
    expect(areas[4]).toContain('12');
  });

  it('shows the use by person, by name: an automatic job and somebody who left are said as that', async () => {
    answers(usage());
    show();
    const people = within(await screen.findByRole('table', { name: 'Use by person' })).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(people).toEqual([
      expect.stringContaining('Sam900'),
      expect.stringContaining('Automatic (no person)312'),
      expect.stringContaining('dana@northwind.example60'),
      expect.stringContaining('Somebody not in this team'),
    ]);
  });

  it('lists the last lines in words: what was bought and what was used, the emails of a day as one line', async () => {
    answers(usage());
    show();
    const lines = within(await screen.findByRole('list', { name: 'Last lines' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(lines[0]).toContain('Top-up');
    expect(lines[0]).toContain('+1,000');
    expect(lines[1]).toContain('Email sent × 124');
    expect(lines[1]).toContain('−12.4');
    expect(lines[2]).toContain('One lead found');
    expect(lines[2]).toContain('−40');
    expect(lines[2]).toContain('Sam');
    expect(lines[3]).toContain('US phone number, per month');
    expect(lines[3]).toContain('Phone number +14155550132');
    expect(lines[3]).toContain('−300');
  });

  it('marks a line that was used and not paid for, and never shows it as credits that came in', async () => {
    answers(usage({ used: 19, owed: 9, recent: [
      { at: '2026-12-04T09:00:00Z', kind: 'spend', action: 'ai_short', credits: 4, owed: 4, times: 1, userId: SAM, note: null },
      { at: '2026-12-04T08:00:00Z', kind: 'spend', action: 'call_minute_home', credits: 15, owed: 5, times: 1, userId: SAM, note: null },
    ] }));
    show();
    const lines = within(await screen.findByRole('list', { name: 'Last lines' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(lines[0]).toContain('−4');
    expect(lines[0]).toContain('not paid for');
    expect(lines[1]).toContain('−15');
    expect(lines[1]).toContain('5 not paid for');
    expect(lines.join(' ')).not.toContain('+');
    expect(screen.getByText('19 credits used in the last 30 days')).toBeTruthy();
    expect(screen.getByText('9 of them were not paid for: the team was out of credits.')).toBeTruthy();
  });

  it('keeps what it showed when another time could not be read', async () => {
    answers(usage());
    show();
    await screen.findByRole('heading', { name: 'Where your credits went' });
    answers(null, { code: '57014' });
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '90' } });
    await waitFor(() => expect(state.rpc).toHaveBeenLastCalledWith('my_credit_usage', { p_days: 90 }));
    expect(screen.getByText('1,272.4 credits used in the last 30 days')).toBeTruthy();
  });

  it('asks again for the time that is chosen', async () => {
    answers(usage());
    show();
    await screen.findByRole('heading', { name: 'Where your credits went' });
    answers(usage({ days: 7, used: 40 }));
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '7' } });
    await waitFor(() => expect(state.rpc).toHaveBeenLastCalledWith('my_credit_usage', { p_days: 7 }));
    expect(await screen.findByText('40 credits used in the last 7 days')).toBeTruthy();
  });

  it('says so when nothing was used', async () => {
    answers(usage({ used: 0, bought: 0, byAction: [], byPerson: [], recent: [] }));
    show();
    expect(await screen.findByText('Nothing was used in this time.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows nothing at all to somebody who may not see it, or while credits do not exist yet', async () => {
    answers({ allowed: false });
    const { container } = show();
    await waitFor(() => expect(state.rpc).toHaveBeenCalled());
    expect(container.textContent).toBe('');
    cleanup();
    answers(null, { code: 'PGRST202' });
    const again = show();
    await waitFor(() => expect(state.rpc).toHaveBeenCalledTimes(2));
    expect(again.container.textContent).toBe('');
  });

  it('never shows a raw line the server wrote about the inside of the product', async () => {
    answers(usage({ recent: [{ at: '2026-12-04T09:00:00Z', kind: 'spend', action: 'mystery_action', credits: 3, owed: 0, times: 1, userId: null, note: 'relation "x" does not exist' }] }));
    show();
    const line = within(await screen.findByRole('list', { name: 'Last lines' })).getByRole('listitem');
    expect(line.textContent).toContain('Other use');
    expect(line.textContent).not.toMatch(/relation|mystery_action/);
  });
});

describe('where it is shown', () => {
  it('is in Settings under the balance, inside the part only the owner and admins see', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/pages/Settings.tsx', 'utf8');
    const panel = src.slice(src.indexOf('<TabsContent value="subscription"'));
    // The panel is wrapped so that only the owner and admins get it.
    expect(src.slice(0, src.indexOf('<TabsContent value="subscription"')).trimEnd().endsWith('{canManageSettings && (')).toBe(true);
    expect(panel.indexOf('<CreditsCard')).toBeGreaterThan(-1);
    expect(panel.indexOf('<CreditsUsage')).toBeGreaterThan(panel.indexOf('<CreditsCard'));
    expect(panel.slice(0, panel.indexOf('</TabsContent>'))).toContain('<CreditsUsage people={organization?.members ?? []} />');
  });
});
