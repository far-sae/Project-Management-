// Buying credits in an amount of one's own choosing: a slider that follows
// the hand in small round steps, with the numbers under it standing where
// those amounts really are, a box for any amount, the price worked out as it
// changes, and one button that opens the payment page.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CreditsOverview } from '../../../api/_credits/shared/actions';

const state = vi.hoisted(() => ({ rpc: vi.fn(), topup: vi.fn(), custom: vi.fn(), go: vi.fn() }));
vi.mock('@/services/supabase/config', () => ({ supabase: { rpc: (...a: unknown[]) => state.rpc(...a) } }));
vi.mock('@/services/billing', () => ({
  CHECKOUT_FAILED: 'The payment page could not be opened. Please try again.',
  startTopupCheckout: (...a: unknown[]) => state.topup(...a),
  startCreditsCheckout: (...a: unknown[]) => state.custom(...a),
}));

import { CreditsCard } from '@/components/credits/CreditsCard';
import { CREDIT_STOPS } from '../../../supabase/functions/_shared/plans';

const overview: CreditsOverview = {
  plan: 20, topup: 0, balance: 20, planGrant: 50, periodEnd: '2027-01-04T09:30:00Z', tier: 'starter', unlimited: false, enforced: true,
  costs: { ai_short: 4 } as CreditsOverview['costs'],
};

const show = async (currency: 'gbp' | 'inr' = 'gbp', symbol = '£') => {
  render(<MemoryRouter><CreditsCard topUp={{ currency, symbol, go: state.go }} /></MemoryRouter>);
  return screen.findByRole('group', { name: 'Choose your own amount' });
};
const slider = (own: HTMLElement) => within(own).getByRole('slider', { name: 'How many credits' }) as HTMLInputElement;
const box = (own: HTMLElement) => within(own).getByRole('textbox', { name: 'Credits' }) as HTMLInputElement;
const stop = (credits: number) => String(CREDIT_STOPS.indexOf(credits));

beforeEach(() => {
  for (const fn of Object.values(state)) fn.mockReset();
  state.rpc.mockResolvedValue({ data: overview, error: null });
});
afterEach(cleanup);

describe('choosing how many credits to buy', () => {
  it('starts on 2,500 credits, with their price and what 100 of them cost', async () => {
    const own = await show();
    expect(slider(own).getAttribute('aria-valuetext')).toBe('2,500 credits');
    expect(box(own).value).toBe('2,500');
    expect(within(own).getByRole('button', { name: 'Buy 2,500 credits for £26.25' })).toBeTruthy();
    expect(own.textContent).toContain('£1.05 for 100 credits');
  });

  it('the numbers under the line stand where those amounts are on it', async () => {
    const own = await show();
    const marks = [...own.querySelectorAll('[data-mark]')] as HTMLElement[];
    expect(marks.map((m) => m.textContent)).toEqual(['500', '5,000', '20,000', '100,000']);
    const last = CREDIT_STOPS.length - 1;
    for (const mark of marks) {
      const credits = Number(mark.getAttribute('data-mark'));
      // The share of the line the handle has gone when it stands on this amount.
      expect(Number(mark.getAttribute('data-at'))).toBeCloseTo(CREDIT_STOPS.indexOf(credits) / last, 3);
      fireEvent.change(slider(own), { target: { value: stop(credits) } });
      expect(slider(own).getAttribute('aria-valuetext')).toBe(`${mark.textContent} credits`);
      expect(Number(slider(own).value) / last).toBeCloseTo(Number(mark.getAttribute('data-at')), 3);
    }
    // 15,000 is to the left of the 20,000 mark, not on it.
    fireEvent.change(slider(own), { target: { value: stop(15000) } });
    const at20 = Number(marks[2].getAttribute('data-at'));
    expect(Number(slider(own).value) / last).toBeLessThan(at20 - 0.03);
    // The line is filled up to the handle.
    expect(slider(own).style.getPropertyValue('--fill')).toContain(String(Math.round((CREDIT_STOPS.indexOf(15000) / last) * 10000) / 10000));
  });

  it('follows the hand in small steps with the slider, and works the price out again', async () => {
    const own = await show();
    // More than a hundred stops over the whole line: the handle stays under the hand.
    expect(slider(own).max).toBe(String(CREDIT_STOPS.length - 1));
    expect(Number(slider(own).max)).toBeGreaterThanOrEqual(100);
    expect(slider(own).step).toBe('1');
    fireEvent.change(slider(own), { target: { value: String(Number(stop(2500)) + 1) } });
    expect(box(own).value).toBe('2,600');
    fireEvent.change(slider(own), { target: { value: stop(10000) } });
    expect(slider(own).getAttribute('aria-valuetext')).toBe('10,000 credits');
    expect(box(own).value).toBe('10,000');
    expect(within(own).getByRole('button', { name: 'Buy 10,000 credits for £93.33' })).toBeTruthy();
    fireEvent.change(slider(own), { target: { value: stop(100000) } });
    expect(within(own).getByRole('button', { name: 'Buy 100,000 credits for £900' })).toBeTruthy();
  });

  it('takes any amount typed in the box, and the slider goes to the nearest stop', async () => {
    const own = await show();
    fireEvent.change(box(own), { target: { value: '7300' } });
    expect(within(own).getByRole('button', { name: 'Buy 7,300 credits for £69.93' })).toBeTruthy();
    expect(slider(own).value).toBe(stop(7500));
  });

  it('rounds what was typed to hundreds, and keeps it between 500 and 100,000', async () => {
    const own = await show();
    fireEvent.change(box(own), { target: { value: '7,349' } });
    fireEvent.blur(box(own));
    expect(box(own).value).toBe('7,300');
    fireEvent.change(box(own), { target: { value: '12' } });
    // Not an amount that is sold yet: nothing can be bought until it is.
    expect((within(own).getByRole('button', { name: /^Buy / }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(own).getByText('From 500 to 100,000 credits, in hundreds.')).toBeTruthy();
    fireEvent.blur(box(own));
    expect(box(own).value).toBe('500');
    fireEvent.change(box(own), { target: { value: '999999999' } });
    fireEvent.blur(box(own));
    expect(box(own).value).toBe('100,000');
    expect(within(own).getByRole('button', { name: 'Buy 100,000 credits for £900' })).toBeTruthy();
  });

  it('opens the payment page for the amount that was chosen, in the visitor’s currency', async () => {
    state.custom.mockResolvedValue('https://pay.example/credits');
    const own = await show('inr', '₹');
    fireEvent.change(slider(own), { target: { value: stop(7500) } });
    fireEvent.click(within(own).getByRole('button', { name: /^Buy 7,500 credits for ₹/ }));
    await waitFor(() => expect(state.go).toHaveBeenCalledWith('https://pay.example/credits'));
    // Only the number of credits goes: the price is the server's to work out.
    expect(state.custom).toHaveBeenCalledWith(7500, 'inr');
    expect(state.topup).not.toHaveBeenCalled();
  });

  it('says so when the payment page could not be opened', async () => {
    state.custom.mockRejectedValue(new Error('Only the owner or an admin can buy credits.'));
    const own = await show();
    fireEvent.click(within(own).getByRole('button', { name: /^Buy 2,500 credits/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Only the owner or an admin can buy credits.');
    expect(state.go).not.toHaveBeenCalled();
  });

  it('is not offered to somebody who cannot buy credits', async () => {
    render(<MemoryRouter><CreditsCard /></MemoryRouter>);
    await screen.findByRole('heading', { name: 'Credits' });
    expect(screen.queryByRole('group', { name: 'Choose your own amount' })).toBeNull();
  });
});
