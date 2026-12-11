// An agent's email that waits for a person's yes is an AI draft: when the
// person opens it to review, it is checked against what the business offers.
// The check only points sentences out; approving stays the person's own act.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Approval } from '../../api/_automation/shared/types';

const h = vi.hoisted(() => ({ check: vi.fn(), call: vi.fn() }));
vi.mock('@/services/drafts', () => ({ checkDraft: h.check }));
vi.mock('@/hooks/useAutomation', () => ({ useAutomation: () => ({ client: { call: h.call }, workspaceId: 'ws-1', workspaceName: 'Studio' }) }));
vi.mock('@/services/supabase/config', () => ({ supabase: {} }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ApprovalList } from '@/components/automation/ApprovalReview';

const approval = (over: Partial<Approval> = {}): Approval => ({
  id: 'a1', runId: 'r1', agentName: 'Writer', what: 'Send the first email to Elena Rossi', about: 'Harbour Dental',
  action: { type: 'send_email', subject: 'A website for Harbour Dental', body: 'Hi Elena, we guarantee twice as many bookings. Tom Okafor' },
  status: 'pending', created: new Date().toISOString(), canDecide: true, stepN: 3, to: 'elena@harbour.example', checkTicket: 'ticket-1', ...over,
});

const show = (a: Approval) => render(<MemoryRouter><ApprovalList approvals={[a]} onDecided={() => undefined} /></MemoryRouter>);

beforeEach(() => {
  h.check.mockReset();
  h.call.mockReset();
  h.check.mockResolvedValue({ status: 'checked', claims: [{ quote: 'we guarantee twice as many bookings.', reason: 'Your facts show no guarantee.' }] });
  h.call.mockResolvedValue({});
});
afterEach(cleanup);

describe('reviewing an agent’s email', () => {
  it('checks the agent’s words when the review opens, and shows what to look at again', async () => {
    show(approval());
    expect(h.check).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Review: Send the first email to Elena Rossi' }));
    expect(await screen.findByText('Check this claim')).toBeTruthy();
    expect(h.check).toHaveBeenCalledWith('ws-1', { subject: 'A website for Harbour Dental', body: 'Hi Elena, we guarantee twice as many bookings. Tom Okafor', ticket: 'ticket-1' });
    expect(screen.getByText('Your facts show no guarantee.')).toBeTruthy();
  });

  it('never stands in the way of the person’s decision', async () => {
    h.check.mockRejectedValue(new Error('down'));
    show(approval());
    fireEvent.click(screen.getByRole('button', { name: 'Review: Send the first email to Elena Rossi' }));
    expect(await screen.findByText('This draft could not be checked just now. Read it with care.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(h.call).toHaveBeenCalledWith('approvals/a1/approve', expect.anything()));
  });

  it('asks nothing for an email without a ticket, or for another kind of action', async () => {
    const first = show(approval({ checkTicket: undefined }));
    fireEvent.click(screen.getByRole('button', { name: /^Review:/ }));
    await screen.findByLabelText('Subject');
    first.unmount();
    show(approval({ action: { type: 'add_note', text: 'Called, no answer.' }, what: 'Add a note', to: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Review: Add a note' }));
    await screen.findByText(/Called, no answer\./);
    expect(h.check).not.toHaveBeenCalled();
  });
});
