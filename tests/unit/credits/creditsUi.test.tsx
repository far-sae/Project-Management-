// Credits on screen: how many are left (side menu), and the card in Settings
// with the plan credits, the top-ups, when they fill up again and what things cost.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CreditsOverview } from '../../../api/_credits/shared/actions';

const state = vi.hoisted(() => ({ rpc: vi.fn(), topup: vi.fn(), go: vi.fn() }));
vi.mock('@/services/supabase/config', () => ({ supabase: { rpc: (...a: unknown[]) => state.rpc(...a) } }));
vi.mock('@/services/billing', () => ({ CHECKOUT_FAILED: 'The payment page could not be opened. Please try again.', startTopupCheckout: (...a: unknown[]) => state.topup(...a) }));

import { CreditsChip } from '@/components/credits/CreditsChip';
import { CreditsCard } from '@/components/credits/CreditsCard';
import { fetchCredits } from '@/services/credits';
import { creditsChanged } from '@/services/creditsSignal';

const overview = (over: Partial<CreditsOverview> = {}): CreditsOverview => ({
  plan: 4998.4, topup: 100, balance: 5098.4, planGrant: 5000, periodEnd: '2027-01-04T09:30:00Z', tier: 'advanced', unlimited: false, enforced: false,
  costs: {
    ai_short: 4, ai_big: 30, ai_agent_step: 6, meeting_minute: 1, email_sent: 0.1, email_check: 1, lead_found: 40, call_minute_home: 5, call_minute_abroad: 10,
    social_post: 1, social_ai: 4, social_research: 20, social_picture: 10, social_video_second: 20, phone_number_month_us: 300, phone_number_month_uk: 500,
  },
  ...over,
});
const answers = (value: CreditsOverview | null, error: unknown = null) => state.rpc.mockResolvedValue({ data: value, error });
const chip = () => render(<MemoryRouter><CreditsChip /></MemoryRouter>);
const card = () => render(<MemoryRouter><CreditsCard /></MemoryRouter>);

beforeEach(() => { state.rpc.mockReset(); });
afterEach(cleanup);

describe('reading the balance', () => {
  it("asks the database for the signed-in person's team", async () => {
    answers(overview());
    expect(await fetchCredits()).toMatchObject({ balance: 5098.4, tier: 'advanced' });
    expect(state.rpc).toHaveBeenCalledWith('my_credits');
  });

  it('is nothing while the database does not have credits yet, or cannot be reached', async () => {
    answers(null, { code: 'PGRST202', message: 'Could not find the function public.my_credits' });
    expect(await fetchCredits()).toBeNull();
    answers(null);
    expect(await fetchCredits()).toBeNull();
    state.rpc.mockRejectedValue(new Error('fetch failed'));
    expect(await fetchCredits()).toBeNull();
  });
});

describe('the credits in the side menu', () => {
  it('says how many credits are left, in whole credits, and leads to the plan in Settings', async () => {
    answers(overview({ balance: 1234.6 }));
    chip();
    const link = await screen.findByRole('link', { name: '1,234 credits left' });
    expect(link.textContent).toContain('1,234 credits');
    expect(link.getAttribute('href')).toBe('/settings?tab=subscription');
  });

  it('is words only, not a link, for a team member who cannot open the plan in Settings', async () => {
    answers(overview({ balance: 1234.6 }));
    render(<MemoryRouter><CreditsChip canManage={false} /></MemoryRouter>);
    const words = await screen.findByLabelText('1,234 credits left');
    expect(words.textContent).toContain('1,234 credits');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('says "No limit" for an account that never runs out', async () => {
    answers(overview({ unlimited: true }));
    chip();
    expect((await screen.findByRole('link', { name: 'Credits: no limit' })).textContent).toContain('No limit');
  });

  it('says one credit as one credit', async () => {
    answers(overview({ balance: 1.9 }));
    chip();
    expect(await screen.findByRole('link', { name: '1 credit left' })).toBeTruthy();
  });

  it('shows nothing at all before credits exist', async () => {
    answers(null, { code: 'PGRST202' });
    const { container } = chip();
    await waitFor(() => expect(state.rpc).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});

describe('the credits on every page, going down as they are used', () => {
  it('is read once for all the places that show it', async () => {
    answers(overview({ balance: 500 }));
    render(<MemoryRouter><CreditsChip /><CreditsChip canManage={false} /></MemoryRouter>);
    expect(await screen.findByRole('link', { name: '500 credits left' })).toBeTruthy();
    expect(screen.getAllByLabelText('500 credits left')).toHaveLength(2);
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });

  it('is read again straight after something was used, and says how much went', async () => {
    answers(overview({ balance: 500 }));
    chip();
    expect(await screen.findByRole('link', { name: '500 credits left' })).toBeTruthy();
    answers(overview({ balance: 496 }));
    creditsChanged();
    expect(await screen.findByRole('link', { name: '496 credits left' }, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText('−4')).toBeTruthy();
  });

  it('shows a small amount used as it is', async () => {
    answers(overview({ balance: 100 }));
    chip();
    expect(await screen.findByRole('link', { name: '100 credits left' })).toBeTruthy();
    answers(overview({ balance: 99.9 }));
    creditsChanged();
    expect(await screen.findByText('−0.1', undefined, { timeout: 3000 })).toBeTruthy();
  });
});

describe('the credits card in Settings', () => {
  it('shows the plan credits, the top-ups and when they fill up again', async () => {
    answers(overview());
    card();
    expect(await screen.findByRole('heading', { name: 'Credits' })).toBeTruthy();
    const numbers = screen.getByRole('group', { name: 'Your credits' });
    expect(within(numbers).getByText('Plan credits').parentElement?.textContent).toContain('4,998 of 5,000');
    expect(within(numbers).getByText('Top-up credits').parentElement?.textContent).toContain('100');
    expect(screen.getByText('Fills up again on 4 Jan 2027')).toBeTruthy();
    expect(screen.getByText(/Top-up credits never run out/)).toBeTruthy();
  });

  it('lists what things cost, one row for each thing, in plain words', async () => {
    answers(overview());
    card();
    const table = await screen.findByRole('table', { name: 'What things cost' });
    const rows = within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    // Meetings are free: meeting notes are not in the list, even while the database still has a price.
    expect(rows).toHaveLength(15);
    expect(rows.map((r) => r[0]).join(' ')).not.toMatch(/meeting/i);
    expect(rows).toContainEqual(['AI short writing (email, reply, summary)', '4']);
    expect(rows).toContainEqual(['One lead found', '40']);
    expect(rows).toContainEqual(['Call to the US or UK, per minute', '5']);
    expect(rows).toContainEqual(['AI video, per second', '20']);
    // A tenth of a credit is said the way a person counts it.
    expect(rows).toContainEqual(['Email sent', '1 per 10 emails']);
  });

  it('leaves out a thing the database has no price for', async () => {
    const o = overview();
    delete o.costs.social_picture;
    answers(o);
    card();
    const table = await screen.findByRole('table', { name: 'What things cost' });
    expect(within(table).getAllByRole('row')).toHaveLength(15);
    expect(within(table).queryByText('AI picture')).toBeNull();
  });

  it('says nothing about refusing while nothing is refused, and says so plainly once it is', async () => {
    answers(overview({ plan: 0, topup: 0, balance: 0 }));
    card();
    await screen.findByRole('heading', { name: 'Credits' });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText(/out of credits/i)).toBeNull();
    cleanup();

    answers(overview({ plan: 0, topup: 0, balance: 0, enforced: true }));
    card();
    expect((await screen.findByRole('status')).textContent).toBe('Your team is out of credits. Top up to continue.');
  });

  it('has no numbers to show for an account that never runs out', async () => {
    answers(overview({ unlimited: true }));
    card();
    await screen.findByRole('heading', { name: 'Credits' });
    expect(screen.getByText('This account has no limit. What it uses is still written down.')).toBeTruthy();
    expect(screen.queryByText('Plan credits')).toBeNull();
  });

  it('is not there at all before credits exist', async () => {
    answers(null, { code: 'PGRST202' });
    const { container } = card();
    await waitFor(() => expect(state.rpc).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('never names a provider, a table or an error', async () => {
    answers(overview());
    const { container } = card();
    await screen.findByRole('heading', { name: 'Credits' });
    expect(container.textContent).not.toMatch(/twilio|anthropic|claude|openai|whisper|runway|people data|millionverifier|post for me|credit_|rpc|sql|undefined|NaN/i);
  });
});

describe('buying more credits', () => {
  const buying = (props: Partial<React.ComponentProps<typeof CreditsCard>> = {}) =>
    render(<MemoryRouter><CreditsCard topUp={{ currency: 'gbp', symbol: '£', go: state.go }} {...props} /></MemoryRouter>);

  beforeEach(() => { state.topup.mockReset(); state.go.mockReset(); });

  it('offers the three packs with their price in the visitor’s currency', async () => {
    answers(overview());
    buying();
    const packs = await screen.findByRole('group', { name: 'Buy more credits' });
    const said = within(packs).getAllByRole('button').map((b) => b.textContent);
    expect(said).toEqual(['1,000 credits£12', '5,000 credits£50', '20,000 credits£180']);
    expect(within(packs).getByRole('button', { name: 'Buy 5,000 credits for £50' })).toBeTruthy();
    cleanup();
    answers(overview());
    render(<MemoryRouter><CreditsCard topUp={{ currency: 'inr', symbol: '₹', go: state.go }} /></MemoryRouter>);
    expect((await screen.findByRole('button', { name: 'Buy 1,000 credits for ₹1,299' })).textContent).toBe('1,000 credits₹1,299');
  });

  it('opens the payment page for the pack that was chosen, in that currency', async () => {
    answers(overview());
    state.topup.mockResolvedValue('https://pay.example/topup');
    buying();
    fireEvent.click(await screen.findByRole('button', { name: 'Buy 5,000 credits for £50' }));
    await waitFor(() => expect(state.go).toHaveBeenCalledWith('https://pay.example/topup'));
    expect(state.topup).toHaveBeenCalledWith('pack_5000', 'gbp');
  });

  it('says so when the payment page could not be opened', async () => {
    answers(overview());
    state.topup.mockRejectedValue(new Error('Only the owner or an admin can buy credits.'));
    buying();
    fireEvent.click(await screen.findByRole('button', { name: 'Buy 1,000 credits for £12' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Only the owner or an admin can buy credits.');
    expect(state.go).not.toHaveBeenCalled();
  });

  it('is not offered where it was not asked for (a member), nor to an account with no limit', async () => {
    answers(overview());
    card();
    await screen.findByRole('heading', { name: 'Credits' });
    expect(screen.queryByRole('group', { name: 'Buy more credits' })).toBeNull();
    cleanup();
    answers(overview({ unlimited: true }));
    buying();
    await screen.findByRole('heading', { name: 'Credits' });
    expect(screen.queryByRole('group', { name: 'Buy more credits' })).toBeNull();
  });

  it('thanks the person who comes back from paying, and reads the balance again', async () => {
    answers(overview());
    buying({ thanks: true });
    expect((await screen.findByRole('status')).textContent).toBe('Thank you. Your credits are added within a minute.');
    await waitFor(() => expect(state.rpc.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 4000 });
  });
});
