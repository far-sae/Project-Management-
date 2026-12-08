// The "Phone numbers" window on the Calls page: the team's own numbers, what
// each costs, looking for one and buying it (or asking for it, when the people
// who run the site check it first), the business details a number needs, the
// team's requests, and giving a number back.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { NumberDetails, NumberRequestView, NumbersOverview, TeamNumber } from '../../api/_voice/shared/types';

const h = vi.hoisted(() => ({
  teamNumbers: vi.fn(), searchTeamNumbers: vi.fn(), buyTeamNumber: vi.fn(), saveNumberDetails: vi.fn(), releaseTeamNumber: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/voice/client', () => ({
  teamNumbers: h.teamNumbers, searchTeamNumbers: h.searchTeamNumbers, buyTeamNumber: h.buyTeamNumber,
  saveNumberDetails: h.saveNumberDetails, releaseTeamNumber: h.releaseTeamNumber,
  errorSentence: (error: unknown) => (error instanceof Error ? error.message : 'The request could not be completed. Please try again.'),
}));

import { PhoneNumbersDialog } from '@/components/crmHub/PhoneNumbersDialog';

const WS = '11111111-1111-4111-8111-111111111111';
const number = (over: Partial<TeamNumber> = {}): TeamNumber => ({
  id: 'n-1', number: '+14155550132', display: '+1 (415) 555-0132', country: 'US', status: 'active', included: true, cost: 0,
  paidUntil: '2027-01-04T10:00:00.000Z', keptUntil: null, ...over,
});
const US_DETAILS: NumberDetails = {
  businessName: 'Northwind Studio LLC', contactName: 'Dana Smith', email: 'dana@northwind.example', phone: '+1 415 555 0100', website: '',
  businessType: 'company', street: '1 Market Street', city: 'San Francisco', region: 'CA', postalCode: '94105', country: 'US', useCase: 'Calling customers back',
};
const UK_DETAILS: NumberDetails = {
  businessName: 'Northwind Studio Ltd', contactName: 'Priya Nair', email: 'priya@northwind.example', phone: '020 7946 0000', website: '',
  businessType: 'company', street: '1 Harbour Road', city: 'London', region: 'Greater London', postalCode: 'E1 6AN', country: 'GB', useCase: 'Sales calls',
};
const overview = (over: Partial<NumbersOverview> = {}): NumbersOverview => ({
  numbers: [], included: 1, held: 0, mayBuy: true, canRelease: true, cost: { US: 300, GB: 500 }, max: 10,
  details: { US: US_DETAILS, GB: null }, detailsDone: { US: true, GB: false }, needsApproval: false, requests: [], ...over,
});
const request = (over: Partial<NumberRequestView> = {}): NumberRequestView => ({
  id: 'r-1', number: '+14155550140', display: '+1 (415) 555-0140', country: 'US', place: 'San Francisco, CA', status: 'waiting', reason: null, boughtDisplay: null,
  askedAt: '2026-12-04T10:00:00.000Z', decidedAt: null, ...over,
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
  for (const f of [h.teamNumbers, h.searchTeamNumbers, h.buyTeamNumber, h.saveNumberDetails, h.releaseTeamNumber, h.toast.success, h.toast.error, onOpenChange]) f.mockReset();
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

  it('tell a team that may not buy numbers so plainly, name no plan, and offer nothing to buy', async () => {
    await open(overview({ mayBuy: false, included: 0 }));
    expect(screen.getByText('Phone numbers cannot be bought for this team.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'See plans' })).toBeNull();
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
    h.buyTeamNumber.mockResolvedValue({ ...overview({ held: 1, numbers: [number({ number: '+14155550140', display: '+1 (415) 555-0140' })] }), outcome: 'bought' });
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

describe('the business details', () => {
  const choose = () => fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'GB' } });
  const fill = (x: NumberDetails, region: string, postal: string) => {
    for (const [label, value] of [
      ['Legal business name', x.businessName], ['Contact name', x.contactName], ['Email', x.email], ['Phone', x.phone], ['Website (optional)', x.website],
      ['Street', x.street], ['Town or city', x.city], [region, x.region], [postal, x.postalCode], ['What will you use the number for?', x.useCase],
    ]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.change(screen.getByLabelText('Type of business'), { target: { value: x.businessType } });
    fireEvent.change(screen.getByLabelText('Country of the business'), { target: { value: x.country } });
  };

  it('are asked for a United Kingdom number first, once, and then the person can search', async () => {
    h.saveNumberDetails.mockResolvedValue(overview({ details: { US: US_DETAILS, GB: UK_DETAILS }, detailsDone: { US: true, GB: true } }));
    await open();
    choose();
    expect(screen.getByText('A United Kingdom number needs your business details. You give them once.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
    fill(UK_DETAILS, 'County', 'Postcode');
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(h.saveNumberDetails).toHaveBeenCalledWith(WS, 'GB', UK_DETAILS));
    fireEvent.change(await screen.findByLabelText('First digits, for example 020 (optional)'), { target: { value: '020' } });
    await search();
    expect(h.searchTeamNumbers).toHaveBeenCalledWith(WS, 'GB', '020');
  });

  it('are asked for a United States number too, with a state and a ZIP code', async () => {
    h.saveNumberDetails.mockResolvedValue(overview());
    await open(overview({ details: { US: null, GB: null }, detailsDone: { US: false, GB: false } }));
    expect(screen.getByText('A United States number needs your business details. You give them once.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
    fill(US_DETAILS, 'State', 'ZIP code');
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(h.saveNumberDetails).toHaveBeenCalledWith(WS, 'US', US_DETAILS));
    expect(await screen.findByRole('button', { name: 'Search' })).toBeTruthy();
  });

  it('given before only in part are shown again to finish', async () => {
    await open(overview({ details: { US: US_DETAILS, GB: { ...UK_DETAILS, contactName: '', useCase: '' } }, detailsDone: { US: true, GB: false } }));
    choose();
    expect((screen.getByLabelText('Legal business name') as HTMLInputElement).value).toBe('Northwind Studio Ltd');
    expect((screen.getByLabelText('Contact name') as HTMLInputElement).value).toBe('');
  });

  it('on file are shown in one line, with the higher price of a United Kingdom number', async () => {
    await open(overview({ details: { US: US_DETAILS, GB: UK_DETAILS }, detailsDone: { US: true, GB: true }, held: 1, numbers: [number()] }));
    choose();
    expect(screen.getByText('Northwind Studio Ltd, 1 Harbour Road, London, Greater London, E1 6AN')).toBeTruthy();
    await search();
    fireEvent.click(screen.getByRole('button', { name: 'Buy +1 (415) 555-0140' }));
    expect(screen.getByText('Buy +1 (415) 555-0140? It costs 500 credits now and 500 credits each month.')).toBeTruthy();
  });

  it('that are not accepted: the server\'s words are shown', async () => {
    h.saveNumberDetails.mockRejectedValue(new Error('Write a valid email address.'));
    await open();
    choose();
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('Write a valid email address.'));
  });
});

describe('asking for a number, when it is checked first', () => {
  it('says nothing is charged until it is approved, then sends the request', async () => {
    h.buyTeamNumber.mockResolvedValue({ ...overview({ needsApproval: true, requests: [request()] }), outcome: 'requested' });
    await open(overview({ needsApproval: true }));
    await search();
    fireEvent.click(screen.getByRole('button', { name: 'Ask for +1 (415) 555-0140' }));
    expect(screen.getByText('Ask for +1 (415) 555-0140? We check every number first. Nothing is charged until it is approved. It is included in your plan.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send request' }));
    await waitFor(() => expect(h.buyTeamNumber).toHaveBeenCalledWith(WS, '+14155550140', 'US'));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Request sent. We will tell you when it is approved.'));
    const rows = within(screen.getByRole('list', { name: 'Your requests' })).getAllByRole('listitem');
    expect(rows[0].textContent).toContain('Waiting for approval');
  });

  it('shows each request: waiting, approved, or refused with the reason and Ask again', async () => {
    h.buyTeamNumber.mockResolvedValue({ ...overview({ needsApproval: true }), outcome: 'requested' });
    await open(overview({
      needsApproval: true,
      requests: [
        request(),
        request({ id: 'r-2', number: '+14155550141', display: '+1 (415) 555-0141', status: 'approved' }),
        request({ id: 'r-3', number: '+14155550142', display: '+1 (415) 555-0142', status: 'approved', boughtDisplay: '+1 (415) 555-0177' }),
        request({ id: 'r-4', number: '+442079460958', display: '+44 20 7946 0958', country: 'GB', status: 'refused', reason: 'Please give the full legal name.' }),
      ],
    }));
    const rows = within(screen.getByRole('list', { name: 'Your requests' })).getAllByRole('listitem');
    expect(rows[0].textContent).toContain('Waiting for approval');
    expect(rows[1].textContent).toContain('Approved. The number is active.');
    expect(rows[2].textContent).toContain('Approved. That number was taken, so you got +1 (415) 555-0177.');
    expect(rows[3].textContent).toContain('Refused: Please give the full legal name.');
    fireEvent.click(within(rows[3]).getByRole('button', { name: 'Ask again' }));
    await waitFor(() => expect(h.buyTeamNumber).toHaveBeenCalledWith(WS, '+442079460958', 'GB'));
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
