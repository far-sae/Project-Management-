// The "Phone numbers" window on the Calls page: the team's own numbers, what
// each costs, looking for one and buying it, the address a United Kingdom
// number needs, and giving a number back.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { NumbersOverview, TeamNumber } from '../../api/_voice/shared/types';

const h = vi.hoisted(() => ({
  teamNumbers: vi.fn(), searchTeamNumbers: vi.fn(), buyTeamNumber: vi.fn(), saveNumberAddress: vi.fn(), releaseTeamNumber: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/voice/client', () => ({
  teamNumbers: h.teamNumbers, searchTeamNumbers: h.searchTeamNumbers, buyTeamNumber: h.buyTeamNumber,
  saveNumberAddress: h.saveNumberAddress, releaseTeamNumber: h.releaseTeamNumber,
  errorSentence: (error: unknown) => (error instanceof Error ? error.message : 'The request could not be completed. Please try again.'),
}));

import { PhoneNumbersDialog } from '@/components/crmHub/PhoneNumbersDialog';

const WS = '11111111-1111-4111-8111-111111111111';
const number = (over: Partial<TeamNumber> = {}): TeamNumber => ({
  id: 'n-1', number: '+14155550132', display: '+1 (415) 555-0132', country: 'US', status: 'active', included: true, cost: 0,
  paidUntil: '2027-01-04T10:00:00.000Z', keptUntil: null, ...over,
});
const overview = (over: Partial<NumbersOverview> = {}): NumbersOverview => ({
  numbers: [], included: 1, held: 0, mayBuy: true, canRelease: true, cost: { US: 300, GB: 500 }, max: 10, address: null, ...over,
});
const OFFERED = [
  { number: '+14155550140', display: '+1 (415) 555-0140', place: 'San Francisco, CA' },
  { number: '+14155550141', display: '+1 (415) 555-0141', place: 'Oakland, CA' },
];
const onOpenChange = vi.fn();
async function open(now: NumbersOverview = overview()) {
  h.teamNumbers.mockResolvedValue(now);
  render(<MemoryRouter><PhoneNumbersDialog open workspaceId={WS} onOpenChange={onOpenChange} /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Your numbers' });
}
const search = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('list', { name: 'Numbers you can buy' });
};

beforeEach(() => {
  for (const f of [h.teamNumbers, h.searchTeamNumbers, h.buyTeamNumber, h.saveNumberAddress, h.releaseTeamNumber, h.toast.success, h.toast.error, onOpenChange]) f.mockReset();
  h.searchTeamNumbers.mockResolvedValue({ numbers: OFFERED });
});
afterEach(cleanup);

describe('the team\'s numbers', () => {
  it('are listed with what each costs: nothing for one of the plan, credits a month for the rest', async () => {
    await open(overview({
      held: 2,
      numbers: [number(), number({ id: 'n-2', number: '+442079460958', display: '+44 20 7946 0958', country: 'GB', included: false, cost: 500, paidUntil: '2026-12-20T10:00:00.000Z' })],
    }));
    expect(h.teamNumbers).toHaveBeenCalledWith(WS);
    const rows = within(screen.getByRole('list', { name: 'Your numbers' })).getAllByRole('listitem');
    expect(rows[0].textContent).toContain('+1 (415) 555-0132');
    expect(rows[0].textContent).toContain('United States');
    expect(rows[0].textContent).toContain('Included in your plan');
    expect(rows[1].textContent).toContain('+44 20 7946 0958');
    expect(rows[1].textContent).toContain('500 credits a month');
    expect(rows[1].textContent).toContain('Paid until 20 Dec 2026');
    expect(screen.getByText('Your plan includes 1 number. Each one more costs 300 credits a month in the United States and 500 in the United Kingdom.')).toBeTruthy();
  });

  it('say so when there are none yet', async () => {
    await open();
    expect(screen.getByText('Your team has no number of its own yet.')).toBeTruthy();
  });

  it('show a number that was not paid for as paused, with the day it is given back', async () => {
    await open(overview({ held: 1, numbers: [number({ status: 'unpaid', included: false, cost: 300, keptUntil: '2026-12-11T10:00:00.000Z' })] }));
    const row = within(screen.getByRole('list', { name: 'Your numbers' })).getByRole('listitem');
    expect(row.textContent).toContain('Paused: it is not paid for.');
    expect(row.textContent).toContain('It is given back on 11 Dec 2026 unless your team has the credits by then.');
  });

  it('tell a team whose plan sells no numbers which plans do, and offer nothing to buy', async () => {
    await open(overview({ mayBuy: false, included: 0 }));
    expect(screen.getByText('Phone numbers come with the Advanced and Premium plans.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See plans' }).getAttribute('href')).toBe('/pricing');
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
  });

  it('say what went wrong in plain words when they cannot be loaded', async () => {
    h.teamNumbers.mockRejectedValue(new Error('Only the owner and admins can manage phone numbers.'));
    render(<MemoryRouter><PhoneNumbersDialog open workspaceId={WS} onOpenChange={onOpenChange} /></MemoryRouter>);
    expect((await screen.findByRole('alert')).textContent).toBe('Only the owner and admins can manage phone numbers.');
  });
});

describe('getting a number', () => {
  it('looks for numbers in the country and area given', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Area code (optional)'), { target: { value: '415' } });
    await search();
    expect(h.searchTeamNumbers).toHaveBeenCalledWith(WS, 'US', '415');
    const offered = within(screen.getByRole('list', { name: 'Numbers you can buy' })).getAllByRole('listitem');
    expect(offered.map((li) => li.textContent)).toEqual([expect.stringContaining('+1 (415) 555-0140San Francisco, CA'), expect.stringContaining('+1 (415) 555-0141Oakland, CA')]);
  });

  it('says a number of the plan costs nothing, asks once more, then buys it', async () => {
    h.buyTeamNumber.mockResolvedValue(overview({ held: 1, numbers: [number({ number: '+14155550140', display: '+1 (415) 555-0140' })] }));
    await open();
    await search();
    fireEvent.click(screen.getByRole('button', { name: 'Buy +1 (415) 555-0140' }));
    expect(h.buyTeamNumber).not.toHaveBeenCalled();
    expect(screen.getByText('Buy +1 (415) 555-0140? It is included in your plan.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, buy it' }));
    await waitFor(() => expect(h.buyTeamNumber).toHaveBeenCalledWith(WS, '+14155550140', 'US'));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('+1 (415) 555-0140 is yours.'));
    expect(within(screen.getByRole('list', { name: 'Your numbers' })).getByRole('listitem').textContent).toContain('+1 (415) 555-0140');
    // The offers are gone: one of them was just bought.
    expect(screen.queryByRole('list', { name: 'Numbers you can buy' })).toBeNull();
  });

  it('says what a number beyond the plan costs before it is bought', async () => {
    await open(overview({ held: 1, numbers: [number()] }));
    await search();
    fireEvent.click(screen.getByRole('button', { name: 'Buy +1 (415) 555-0141' }));
    expect(screen.getByText('Buy +1 (415) 555-0141? It costs 300 credits now and 300 credits each month.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    expect(screen.queryByRole('button', { name: 'Yes, buy it' })).toBeNull();
    expect(h.buyTeamNumber).not.toHaveBeenCalled();
  });

  it('shows the server\'s sentence when buying was refused, and keeps the offers', async () => {
    h.buyTeamNumber.mockRejectedValue(new Error('Your team is out of credits. Top up to continue.'));
    await open(overview({ held: 1, numbers: [number()] }));
    await search();
    fireEvent.click(screen.getByRole('button', { name: 'Buy +1 (415) 555-0140' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, buy it' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('Your team is out of credits. Top up to continue.'));
    expect(screen.getByRole('list', { name: 'Numbers you can buy' })).toBeTruthy();
  });

  it('says so when no number was found', async () => {
    h.searchTeamNumbers.mockResolvedValue({ numbers: [] });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('No number was found. Try another area.')).toBeTruthy();
  });

  it('stops offering more when the team holds as many as it can', async () => {
    await open(overview({ held: 10 }));
    expect(screen.getByText('Your team has 10 numbers, the most it can have. Give one back to buy another.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
  });
});

describe('a United Kingdom number', () => {
  const choose = () => fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'GB' } });
  const ADDRESS = { businessName: 'Northwind Studio Ltd', street: '1 Harbour Road', city: 'London', region: 'Greater London', postalCode: 'E1 6AN' };

  it('asks for the business name and address first, once, and then lets the person search', async () => {
    h.saveNumberAddress.mockResolvedValue(overview({ address: ADDRESS }));
    await open();
    choose();
    expect(screen.getByText('A United Kingdom number needs your business name and address. You give it once.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
    for (const [label, value] of [['Business name', ADDRESS.businessName], ['Street', ADDRESS.street], ['Town or city', ADDRESS.city], ['County', ADDRESS.region], ['Postcode', ADDRESS.postalCode]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    await waitFor(() => expect(h.saveNumberAddress).toHaveBeenCalledWith(WS, ADDRESS));
    fireEvent.change(await screen.findByLabelText('First digits, for example 020 (optional)'), { target: { value: '020' } });
    await search();
    expect(h.searchTeamNumbers).toHaveBeenCalledWith(WS, 'GB', '020');
  });

  it('shows the address that is on file, and the higher price', async () => {
    await open(overview({ address: ADDRESS, held: 1, numbers: [number()] }));
    choose();
    expect(screen.getByText('Northwind Studio Ltd, 1 Harbour Road, London, Greater London, E1 6AN')).toBeTruthy();
    await search();
    fireEvent.click(screen.getByRole('button', { name: 'Buy +1 (415) 555-0140' }));
    expect(screen.getByText('Buy +1 (415) 555-0140? It costs 500 credits now and 500 credits each month.')).toBeTruthy();
  });

  it('says what is wrong with the address in the server\'s words', async () => {
    h.saveNumberAddress.mockRejectedValue(new Error('This address could not be checked. Correct it, then try again.'));
    await open();
    choose();
    fireEvent.change(screen.getByLabelText('Business name'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('This address could not be checked. Correct it, then try again.'));
  });
});

describe('giving a number back', () => {
  it('is asked twice, says it cannot be undone, and takes the number off the list', async () => {
    h.releaseTeamNumber.mockResolvedValue(overview());
    await open(overview({ held: 1, numbers: [number()] }));
    fireEvent.click(screen.getByRole('button', { name: 'Give back +1 (415) 555-0132' }));
    expect(h.releaseTeamNumber).not.toHaveBeenCalled();
    expect(screen.getByText('Give +1 (415) 555-0132 back? This cannot be undone: the number is gone for good, and people who call it will not reach you.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, give it back' }));
    await waitFor(() => expect(h.releaseTeamNumber).toHaveBeenCalledWith(WS, 'n-1'));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('+1 (415) 555-0132 was given back.'));
    expect(screen.getByText('Your team has no number of its own yet.')).toBeTruthy();
  });

  it('is not offered to somebody who is not the owner', async () => {
    await open(overview({ held: 1, canRelease: false, numbers: [number()] }));
    expect(screen.queryByRole('button', { name: /Give back/ })).toBeNull();
  });
});
