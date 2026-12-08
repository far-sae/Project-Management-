// "Number requests" on the admin page, for the people who run the site: every
// team's request for a phone number, with the business details, and Approve or
// Refuse (with a reason the team sees). When the exact number was taken
// meanwhile, a similar number in the same area can be bought instead.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { NumberReviewItem } from '../../api/_voice/shared/types';

const h = vi.hoisted(() => ({
  numberRequests: vi.fn(), approveNumberRequest: vi.fn(), refuseNumberRequest: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/voice/client', () => {
  class VoiceError extends Error {
    gone = false;
    constructor(message: string, readonly status: number) { super(message); }
  }
  return {
    VoiceError,
    numberRequests: h.numberRequests, approveNumberRequest: h.approveNumberRequest, refuseNumberRequest: h.refuseNumberRequest,
    errorSentence: (error: unknown) => (error instanceof Error ? error.message : 'The request could not be completed. Please try again.'),
  };
});

import { NumberRequests } from '@/pages/admin/NumberRequests';
import { VoiceError } from '@/services/voice/client';

const item = (over: Partial<NumberReviewItem> = {}): NumberReviewItem => ({
  id: 'r-1', number: '+14155550132', display: '+1 (415) 555-0132', country: 'US', place: 'San Francisco, CA', status: 'waiting', reason: null, boughtDisplay: null,
  askedAt: '2026-12-04T10:00:00.000Z', decidedAt: null, organizationName: 'Northwind Studio',
  details: {
    businessName: 'Northwind Studio LLC', contactName: 'Dana Smith', email: 'dana@northwind.example', phone: '+1 415 555 0100', website: 'northwind.example',
    businessType: 'company', street: '1 Market Street', city: 'San Francisco', region: 'CA', postalCode: '94105', country: 'US', useCase: 'Calling customers back',
  },
  ...over,
});

async function open(items: NumberReviewItem[] = [item()]) {
  h.numberRequests.mockResolvedValue({ requests: items });
  render(<NumberRequests />);
  await screen.findByRole('list', { name: 'Number requests' });
}

beforeEach(() => {
  for (const f of [h.numberRequests, h.approveNumberRequest, h.refuseNumberRequest, h.toast.success, h.toast.error]) f.mockReset();
});
afterEach(cleanup);

describe('number requests', () => {
  it('lists each request with the team and the business details', async () => {
    await open();
    const row = within(screen.getByRole('list', { name: 'Number requests' })).getByRole('listitem');
    for (const text of ['Northwind Studio', '+1 (415) 555-0132', 'San Francisco, CA', 'Waiting for approval', 'Northwind Studio LLC', 'Company', 'Dana Smith',
      'dana@northwind.example', '+1 415 555 0100', 'northwind.example', '1 Market Street, San Francisco, CA, 94105, United States', 'Calling customers back']) {
      expect(row.textContent, text).toContain(text);
    }
  });

  it('says so when there are none', async () => {
    h.numberRequests.mockResolvedValue({ requests: [] });
    render(<NumberRequests />);
    expect(await screen.findByText('No number requests yet.')).toBeTruthy();
  });

  it('approve: buys the number for the team and shows the list again', async () => {
    h.approveNumberRequest.mockResolvedValue({ requests: [item({ status: 'approved', decidedAt: '2026-12-04T11:00:00.000Z' })] });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Approve +1 (415) 555-0132' }));
    await waitFor(() => expect(h.approveNumberRequest).toHaveBeenCalledWith('r-1', false));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Approved. The number was bought for Northwind Studio.'));
    expect(screen.getByRole('list', { name: 'Number requests' }).textContent).toContain('Approved');
  });

  it('offers a similar number in the same area when the exact one was taken', async () => {
    const gone = new VoiceError('Someone else took this exact number. Buy a similar number in the same area, or refuse.', 409);
    gone.gone = true;
    h.approveNumberRequest.mockRejectedValueOnce(gone).mockResolvedValueOnce({ requests: [item({ status: 'approved', boughtDisplay: '+1 (415) 555-0177' })] });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Approve +1 (415) 555-0132' }));
    expect(await screen.findByText('Someone else took this exact number. Buy a similar number in the same area, or refuse.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Buy a similar number in the same area' }));
    await waitFor(() => expect(h.approveNumberRequest).toHaveBeenLastCalledWith('r-1', true));
    expect((await screen.findByRole('list', { name: 'Number requests' })).textContent).toContain('+1 (415) 555-0177');
  });

  it('refuse: needs a short reason, which is sent', async () => {
    h.refuseNumberRequest.mockResolvedValue({ requests: [item({ status: 'refused', reason: 'Please give the full legal name.' })] });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Refuse +1 (415) 555-0132' }));
    const send = screen.getByRole('button', { name: 'Refuse request' });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason (the team sees it)'), { target: { value: 'Please give the full legal name.' } });
    fireEvent.click(send);
    await waitFor(() => expect(h.refuseNumberRequest).toHaveBeenCalledWith('r-1', 'Please give the full legal name.'));
    expect((await screen.findByRole('list', { name: 'Number requests' })).textContent).toContain('Refused: Please give the full legal name.');
  });

  it('shows the server\'s sentence when the list cannot be loaded', async () => {
    h.numberRequests.mockRejectedValue(new Error('Only the people who run TaskCalendar can do this.'));
    render(<NumberRequests />);
    expect((await screen.findByRole('alert')).textContent).toBe('Only the people who run TaskCalendar can do this.');
  });
});
