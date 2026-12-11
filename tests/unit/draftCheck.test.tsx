// The check of an AI draft, as a person sees it with the draft: a small line
// that says nothing unsupported was found, or the sentences to look at again.
// It never blocks and never changes the draft.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock('@/services/drafts', () => ({ checkDraft: h.check }));

import { DraftCheckResult, useDraftCheck, type DraftToCheck } from '@/components/email/DraftCheck';

let run: (draft: DraftToCheck) => Promise<void>;
let clear: () => void;
const Harness: React.FC = () => {
  const check = useDraftCheck('ws-1');
  run = check.run;
  clear = check.clear;
  return <MemoryRouter><DraftCheckResult state={check.state} /></MemoryRouter>;
};

const DRAFT: DraftToCheck = { subject: 'A website for your practice', body: 'We guarantee twice as many bookings.', ticket: 'ticket-1' };

beforeEach(() => { h.check.mockReset(); });
afterEach(cleanup);

describe('the check of an AI draft', () => {
  it('shows nothing until a draft is checked', () => {
    const { container } = render(<Harness />);
    expect(container.textContent).toBe('');
  });

  it('says it is checking, then that nothing unsupported was found', async () => {
    let done: (v: unknown) => void = () => undefined;
    h.check.mockReturnValue(new Promise((resolve) => { done = resolve; }));
    render(<Harness />);
    act(() => { void run(DRAFT); });
    expect(screen.getByRole('status').textContent).toContain('Checking the claims');
    expect(h.check).toHaveBeenCalledWith('ws-1', { subject: DRAFT.subject, body: DRAFT.body, ticket: 'ticket-1' });
    await act(async () => { done({ status: 'checked', claims: [] }); });
    expect(await screen.findByText('Checked: nothing unsupported found')).toBeTruthy();
    expect(screen.queryByText('Checking the claims')).toBeNull();
  });

  it('lists the flagged sentences with the reason, as plain text, and says the person decides', async () => {
    h.check.mockResolvedValue({
      status: 'checked',
      claims: [
        { quote: 'We guarantee twice as many bookings.', reason: 'Your facts show no guarantee.' },
        { quote: 'Harbour Dental <b>won</b> an award.', reason: 'Your facts name no award.' },
      ],
    });
    render(<Harness />);
    await act(async () => { await run(DRAFT); });
    expect(screen.getByText('Check these 2 claims')).toBeTruthy();
    expect(screen.getByText('“We guarantee twice as many bookings.”')).toBeTruthy();
    expect(screen.getByText('Your facts show no guarantee.')).toBeTruthy();
    // A sentence is shown as it is written, never as markup.
    expect(screen.getByText('“Harbour Dental <b>won</b> an award.”')).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();
    expect(screen.getByText(/You decide/)).toBeTruthy();
    // What was found comes in one after another.
    expect(document.querySelectorAll('li.ai-rise-sm')).toHaveLength(2);
  });

  it('says "this claim" for one', async () => {
    h.check.mockResolvedValue({ status: 'checked', claims: [{ quote: 'We won 12 awards.', reason: 'Your facts name no award.' }] });
    render(<Harness />);
    await act(async () => { await run(DRAFT); });
    expect(screen.getByText('Check this claim')).toBeTruthy();
  });

  it('with no facts on record, says where to add them instead of checking against nothing', async () => {
    h.check.mockResolvedValue({ status: 'no_facts' });
    render(<Harness />);
    await act(async () => { await run(DRAFT); });
    expect(screen.getByText(/to have drafts checked/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Email, Settings' }).getAttribute('href')).toBe('/email?tab=settings');
  });

  it('shows nothing when the check is switched off, and for a draft with no ticket asks nothing', async () => {
    h.check.mockResolvedValue({ status: 'off' });
    const { container } = render(<Harness />);
    await act(async () => { await run(DRAFT); });
    expect(container.textContent).toBe('');
    h.check.mockClear();
    await act(async () => { await run({ ...DRAFT, ticket: null }); });
    expect(h.check).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });

  it('never stands in the way: a check that failed is one quiet line', async () => {
    h.check.mockRejectedValue(new Error('column "x" does not exist'));
    render(<Harness />);
    await act(async () => { await run(DRAFT); });
    const line = screen.getByText('This draft could not be checked just now. Read it with care.');
    expect(line).toBeTruthy();
    expect(document.body.textContent).not.toContain('column');
  });

  it('forgets the result when the draft is cleared, and an old answer never lands on a new draft', async () => {
    let first: (v: unknown) => void = () => undefined;
    h.check.mockReturnValueOnce(new Promise((resolve) => { first = resolve; }));
    h.check.mockResolvedValueOnce({ status: 'checked', claims: [] });
    render(<Harness />);
    act(() => { void run(DRAFT); });
    await act(async () => { await run({ ...DRAFT, body: 'Other words.', ticket: 'ticket-2' }); });
    await act(async () => { first({ status: 'checked', claims: [{ quote: 'We guarantee twice as many bookings.', reason: 'Old.' }] }); });
    await waitFor(() => expect(screen.getByText('Checked: nothing unsupported found')).toBeTruthy());
    expect(screen.queryByText('Old.')).toBeNull();
    act(() => clear());
    expect(screen.queryByText('Checked: nothing unsupported found')).toBeNull();
  });
});
