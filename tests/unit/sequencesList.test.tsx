import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const svc = vi.hoisted(() => ({
  listSequences: vi.fn(),
  listSequenceStats: vi.fn(),
  updateSequence: vi.fn(),
  listStepCounts: vi.fn(),
  listEnrollmentCounts: vi.fn(),
  listSequenceDeliveryCounts: vi.fn(),
  countStepsWaitingOnPausedMailbox: vi.fn(),
  createSequence: vi.fn(),
}));
vi.mock('@/services/supabase/emailSequences', () => svc);
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/email/SequenceEditor', () => ({
  SequenceEditor: ({ startReview }: { startReview?: boolean }) => <div>Editor open{startReview ? ' for review' : ''}</div>,
}));

import { SequencesTab } from '@/components/email/SequencesTab';

const seq = (id: string, name: string, status: string) => ({
  id, organizationId: 'o1', workspaceId: 'w1', createdBy: 'u1', name, status,
  createdAt: new Date('2026-11-01'), updatedAt: new Date('2026-11-01'),
});

beforeEach(() => {
  Object.values(svc).forEach((f) => f.mockReset());
  svc.listSequences.mockResolvedValue([seq('s1', 'Autumn outreach', 'active'), seq('s2', 'Northwind follow-up', 'draft')]);
  svc.listSequenceStats.mockResolvedValue({
    s1: { steps: 3, people: 10, active: 4, paused: 1, finished: 2, replied: 1, bounced: 1, unsubscribed: 1, stopped: 0, sent: 20, delivered: 20, opened: 5, clicked: 2, repliedMessages: 3 },
  });
  svc.countStepsWaitingOnPausedMailbox.mockResolvedValue(0);
  svc.updateSequence.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('a long list of sequences', () => {
  // Newest first, one a day at noon: 30 November down to 1 November.
  const MANY = Array.from({ length: 30 }, (_, i) => ({
    ...seq(`s${i}`, `Sequence ${String(30 - i).padStart(2, '0')}`, 'paused'),
    createdAt: new Date(2026, 10, 30 - i, 12, 0),
  }));
  const rows = () => screen.getAllByRole('row').slice(1);

  it('shows 25 at a time, with a day to choose', async () => {
    svc.listSequences.mockResolvedValue(MANY);
    render(<SequencesTab orgId="o1" workspaceId="w1" />);
    await screen.findByText('Sequence 30');
    expect(rows()).toHaveLength(25);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Pages of sequences' })).getByRole('button', { name: /Next/ }));
    expect(rows()).toHaveLength(5);
    expect(rows()[4].textContent).toContain('Sequence 01');
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-11-03' } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain('Sequence 03');
  });

  it('pages what the search finds, from its first page', async () => {
    svc.listSequences.mockResolvedValue(MANY);
    render(<SequencesTab orgId="o1" workspaceId="w1" />);
    await screen.findByText('Sequence 30');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Pages of sequences' })).getByRole('button', { name: /Next/ }));
    fireEvent.change(screen.getByLabelText('Search sequences'), { target: { value: 'Sequence 1' } });
    expect(rows().map((r) => within(r).getAllByRole('button')[0].textContent)).toEqual([
      'Sequence 19', 'Sequence 18', 'Sequence 17', 'Sequence 16', 'Sequence 15', 'Sequence 14', 'Sequence 13', 'Sequence 12', 'Sequence 11', 'Sequence 10',
    ]);
    expect(screen.queryByRole('navigation', { name: 'Pages of sequences' })).toBeNull();
  });
});

describe('the list of sequences', () => {
  it('shows one row per sequence with the columns Apollo has', async () => {
    render(<SequencesTab orgId="o1" workspaceId="w1" />);
    const row = await screen.findByRole('row', { name: /Autumn outreach/ });
    for (const header of ['Name', 'Steps', 'Active', 'Paused', 'Finished', 'Bounced', 'Replied', 'Open rate', 'Click rate', 'Reply rate', 'On']) {
      expect(screen.getByRole('columnheader', { name: header })).toBeTruthy();
    }
    const cells = within(row).getAllByRole('cell').map((c) => c.textContent);
    expect(cells).toEqual(expect.arrayContaining(['3', '4', '1', '2', '25%', '10%', '15%']));
  });

  it('pauses a sequence from its switch', async () => {
    render(<SequencesTab orgId="o1" workspaceId="w1" />);
    const sw = await screen.findByRole('switch', { name: 'Autumn outreach on' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    await waitFor(() => expect(svc.updateSequence).toHaveBeenCalledWith('s1', { status: 'paused' }));
  });

  it('opens the check before a draft is switched on', async () => {
    render(<SequencesTab orgId="o1" workspaceId="w1" />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Northwind follow-up on' }));
    expect(await screen.findByText('Editor open for review')).toBeTruthy();
    expect(svc.updateSequence).not.toHaveBeenCalled();
  });

  it('falls back to the older counts when the numbers cannot be read', async () => {
    svc.listSequenceStats.mockResolvedValue(null);
    svc.listStepCounts.mockResolvedValue({ s1: 2 });
    svc.listEnrollmentCounts.mockResolvedValue({ s1: { active: 7, replied: 0, stopped: 0, completed: 0 } });
    svc.listSequenceDeliveryCounts.mockResolvedValue({});
    render(<SequencesTab orgId="o1" workspaceId="w1" />);
    const row = await screen.findByRole('row', { name: /Autumn outreach/ });
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(expect.arrayContaining(['2', '7']));
  });
});
