import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const svc = vi.hoisted(() => ({
  getSequence: vi.fn(), saveStep: vi.fn(), deleteStep: vi.fn(), updateSequence: vi.fn(), countStepMessages: vi.fn(),
  enroll: vi.fn(), listEnrollments: vi.fn(), listStepStats: vi.fn(), pauseEnrollments: vi.fn(), resumeEnrollments: vi.fn(),
  removeEnrollments: vi.fn(), pickWinner: vi.fn(),
}));
vi.mock('@/services/supabase/emailSequences', () => svc);
const ab = vi.hoisted(() => ({ interestedByVersion: vi.fn(), saveShareB: vi.fn() }));
vi.mock('@/services/supabase/emailAbTest', () => ab);
vi.mock('@/services/drafts', () => ({ writeVersionB: vi.fn(), checkDraft: vi.fn(), textToHtml: (t: string) => t }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: { costs: { ai_short: 4 } }, drop: null, refresh: () => undefined }) }));
vi.mock('@/services/supabase/email', () => ({
  listAccounts: async () => [], listMailboxStatus: async () => [], listSuppressions: async () => [],
}));
vi.mock('@/components/email/AudiencePicker', () => ({ AudiencePicker: () => <div>Audience</div> }));
vi.mock('@/components/email/TemplatePickerDialog', () => ({ TemplatePickerDialog: () => null }));
vi.mock('@/components/email/RichTextEditor', () => ({
  RichTextEditor: ({ value }: { value: string }) => <textarea aria-label="Body" readOnly value={value} />,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SequenceEditor } from '@/components/email/SequenceEditor';

const step = (i: number, over: Record<string, unknown> = {}) => ({
  id: `st${i}`, sequenceId: 's1', stepIndex: i, delayHours: i === 0 ? 0 : 48, subject: i === 0 ? 'Hello from Northwind' : '',
  bodyHtml: '<p>Hi</p>', campaignId: `c${i}`, createdAt: new Date(), kind: 'auto_email', note: '',
  subjectB: null, bodyHtmlB: null, campaignBId: null, abWinner: null, ...over,
});

const n = (sent: number) => ({ sent, delivered: sent, opened: 3, openedAuto: 1, clicked: 1, replied: 1, bounced: 0, unsubscribed: 0 });

beforeEach(() => {
  Object.values(svc).forEach((f) => f.mockReset());
  Object.values(ab).forEach((f) => f.mockReset());
  // No reply of the test has a label, unless a test says otherwise.
  ab.interestedByVersion.mockResolvedValue(null);
  ab.saveShareB.mockResolvedValue(undefined);
  svc.getSequence.mockResolvedValue({
    sequence: { id: 's1', organizationId: 'o1', workspaceId: 'w1', createdBy: 'u1', name: 'Autumn outreach', status: 'active', createdAt: new Date(), updatedAt: new Date() },
    steps: [
      step(0, { subjectB: 'A quicker hello', bodyHtmlB: '<p>Hey</p>', campaignBId: 'cb0' }),
      step(1, { kind: 'call', subject: '', bodyHtml: '', campaignId: null, note: 'Ask about the launch' }),
    ],
  });
  svc.countStepMessages.mockResolvedValue({ c0: 10, cb0: 10 });
  svc.listStepStats.mockResolvedValue({ 0: { total: n(20), a: n(10), b: n(10) } });
  svc.listEnrollments.mockResolvedValue([]);
  svc.pickWinner.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('the steps of a sequence', () => {
  it('reads as a timeline: the day and the kind of each step', async () => {
    render(<SequenceEditor sequenceId="s1" orgId="o1" workspaceId="w1" onBack={() => undefined} />);
    expect(await screen.findByText('Day 1 · Automatic email')).toBeTruthy();
    expect(screen.getByText('Day 3 · Phone call')).toBeTruthy();
    // A task step shows its note on the timeline line, not a subject.
    expect(screen.getByText('Ask about the launch')).toBeTruthy();
  });

  it('shows each version of an A/B step on its own, and picks the winner', async () => {
    render(<SequenceEditor sequenceId="s1" orgId="o1" workspaceId="w1" onBack={() => undefined} />);
    expect(await screen.findByLabelText('Step 1 version A')).toBeTruthy();
    expect(screen.getByLabelText('Step 1 version B')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pick B as winner' }));
    await waitFor(() => expect(svc.pickWinner).toHaveBeenCalledWith('st0', 'b'));
  });

  it('says it is too early to say which version wins while few emails have gone', async () => {
    render(<SequenceEditor sequenceId="s1" orgId="o1" workspaceId="w1" onBack={() => undefined} />);
    const verdict = await screen.findByRole('status', { name: 'Step 1: which version wins' });
    expect(verdict.textContent).toBe('Too few emails to say yet. Each version needs at least 30 delivered emails: A has 10, B has 10.');
    // No share is kept on this step: half and half, as before.
    expect(screen.getByText(/Half the people get version A, half get version B\. You pick the winner\./)).toBeTruthy();
  });

  it('says which version wins in plain words, with Interested replies first when replies have labels', async () => {
    const numbers = (replied: number) => ({ sent: 300, delivered: 300, opened: 120, openedAuto: 0, clicked: 0, replied, bounced: 0, unsubscribed: 0 });
    svc.listStepStats.mockResolvedValue({ 0: { total: numbers(70), a: numbers(40), b: numbers(30) } });
    ab.interestedByVersion.mockResolvedValue({ a: 6, b: 24 });
    svc.getSequence.mockResolvedValue({
      sequence: { id: 's1', organizationId: 'o1', workspaceId: 'w1', createdBy: 'u1', name: 'Autumn outreach', status: 'active', createdAt: new Date(), updatedAt: new Date() },
      steps: [step(0, { subjectB: 'A quicker hello', bodyHtmlB: '<p>Hey</p>', campaignBId: 'cb0', abShareB: 10 })],
    });
    render(<SequenceEditor sequenceId="s1" orgId="o1" workspaceId="w1" onBack={() => undefined} />);
    await waitFor(() => expect(screen.getByRole('status', { name: 'Step 1: which version wins' }).textContent)
      .toBe('Version B is winning: 8% answered with interest (24 of 300), against 2% for version A (6 of 300).'));
    expect(ab.interestedByVersion).toHaveBeenCalledWith('c0', 'cb0');
    expect(screen.getByText(/90 in 100 people get version A, 10 in 100 get version B\. You pick the winner\./)).toBeTruthy();
  });

  it('judges on replies and opens alone when no reply has a label', async () => {
    const numbers = (replied: number) => ({ sent: 200, delivered: 200, opened: 80, openedAuto: 0, clicked: 0, replied, bounced: 0, unsubscribed: 0 });
    svc.listStepStats.mockResolvedValue({ 0: { total: numbers(40), a: numbers(10), b: numbers(30) } });
    render(<SequenceEditor sequenceId="s1" orgId="o1" workspaceId="w1" onBack={() => undefined} />);
    await waitFor(() => expect(screen.getByRole('status', { name: 'Step 1: which version wins' }).textContent)
      .toBe('Version B is winning: 15% replied (30 of 200), against 5% for version A (10 of 200).'));
  });
});

describe('the share of people who get version B', () => {
  const withShare = (abShareB: number | null | undefined, over: Record<string, unknown> = {}) => svc.getSequence.mockResolvedValue({
    sequence: { id: 's1', organizationId: 'o1', workspaceId: 'w1', createdBy: 'u1', name: 'Autumn outreach', status: 'draft', createdAt: new Date(), updatedAt: new Date() },
    steps: [step(0, { subjectB: 'A quicker hello', bodyHtmlB: '<p>Hey</p>', campaignBId: 'cb0', ...(abShareB === undefined ? {} : { abShareB }), ...over })],
  });
  beforeEach(() => {
    svc.countStepMessages.mockResolvedValue({});
    svc.listStepStats.mockResolvedValue({});
  });

  it('is saved with the step when the person changes it', async () => {
    withShare(null);
    svc.saveStep.mockResolvedValue(step(0, { campaignBId: 'cb0', abShareB: null }));
    render(<SequenceEditor sequenceId="s1" orgId="o1" workspaceId="w1" onBack={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const save = screen.getByRole('button', { name: 'Save step' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Version B goes to'), { target: { value: '10' } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(ab.saveShareB).toHaveBeenCalledWith('st0', 10));
    expect(svc.saveStep).toHaveBeenCalledWith(expect.objectContaining({ versionB: { subject: 'A quicker hello', bodyHtml: '<p>Hey</p>' } }));
  });

  it('cannot be chosen, and is never written, before the database keeps it', async () => {
    withShare(undefined);
    render(<SequenceEditor sequenceId="s1" orgId="o1" workspaceId="w1" onBack={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.queryByLabelText('Version B goes to')).toBeNull();
    expect(screen.getByText(/Half the people get version A, half get version B\./)).toBeTruthy();
    expect(ab.saveShareB).not.toHaveBeenCalled();
  });
});
