import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const svc = vi.hoisted(() => ({
  getSequence: vi.fn(), saveStep: vi.fn(), deleteStep: vi.fn(), updateSequence: vi.fn(), countStepMessages: vi.fn(),
  enroll: vi.fn(), listEnrollments: vi.fn(), listStepStats: vi.fn(), pauseEnrollments: vi.fn(), resumeEnrollments: vi.fn(),
  removeEnrollments: vi.fn(), pickWinner: vi.fn(),
}));
vi.mock('@/services/supabase/emailSequences', () => svc);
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
});
