import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SequencePeople } from '@/components/email/SequencePeople';
import type { EmailEnrollment } from '@/lib/email/types';

// The clock stands still: a step due on 10 December is "Dec 10" on any day the tests run
// (on 10 December itself the page says the time instead).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const person = (id: string, name: string, over: Partial<EmailEnrollment> = {}): EmailEnrollment => ({
  id, sequenceId: 's1', organizationId: 'o1', contactId: null, toEmail: `${name.toLowerCase().split(' ')[0]}@northwind.example`,
  toName: name, mergeData: {}, accountId: null, currentStep: 0, nextDueAt: null, lastMessageId: null, status: 'active',
  stopReason: null, stoppedAt: null, createdAt: new Date('2026-11-01'), pinnedAt: null, pausedAt: null, ...over,
});

const PEOPLE = [
  person('e1', 'Sam', { currentStep: 1, nextDueAt: new Date('2026-12-10T09:00:00Z'), pinnedAt: new Date() }),
  person('e2', 'Dana', { status: 'paused' }),
  person('e3', 'Priya Nair', { status: 'stopped', stopReason: 'replied', pinnedAt: new Date() }),
  person('e4', 'Tom Okafor', { status: 'completed', pinnedAt: new Date() }),
];

const STEPS = [{ stepIndex: 0, kind: 'auto_email' as const, delayHours: 0 }, { stepIndex: 1, kind: 'call' as const, delayHours: 48 }];

function show(over: Partial<React.ComponentProps<typeof SequencePeople>> = {}) {
  const props = {
    enrollments: PEOPLE, steps: STEPS, loading: false, sequenceIsSending: true,
    onPause: vi.fn(async () => undefined), onResume: vi.fn(async () => undefined), onRemove: vi.fn(async () => undefined),
    ...over,
  };
  render(<SequencePeople {...props} />);
  return props;
}

describe('the People tab', () => {
  it('has a tab for each kind of person, with how many there are', () => {
    show();
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs).toEqual(['All 4', 'Active 1', 'Paused 1', 'Finished 1', 'Replied 1', 'Bounced 0', 'Unsubscribed 0', 'Not sent 1']);
  });

  it('shows only the people of the tab picked, and finds people by name or address', () => {
    show();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Replied 1' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Replied 1' }));
    expect(screen.getAllByRole('row').some((r) => r.textContent?.includes('Priya Nair'))).toBe(true);
    expect(screen.queryByText('Sam')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'All 4' }));
    fireEvent.change(screen.getByLabelText('Search people'), { target: { value: 'okafor' } });
    expect(screen.getByText('Tom Okafor')).toBeTruthy();
    expect(screen.queryByText('Dana')).toBeNull();
  });

  it('says where each person is and when the next step is', () => {
    show();
    const sam = screen.getAllByRole('row').find((r) => r.textContent?.includes('Sam'))!;
    expect(within(sam).getByText('Step 2 · Phone call')).toBeTruthy();
    expect(within(sam).getByText(/Dec 10/)).toBeTruthy();
  });

  it('shows 25 people at a time, with no day to choose, and starts again at page 1 on another tab', () => {
    const many = Array.from({ length: 30 }, (_, i) => person(`m${i}`, `Person ${String(i + 1).padStart(2, '0')}`));
    show({ enrollments: many });
    const rows = () => screen.getAllByRole('row').slice(1);
    expect(rows()).toHaveLength(25);
    expect(screen.queryByLabelText('Show a day')).toBeNull();
    // The tabs still count everybody.
    expect(screen.getByRole('tab', { name: 'All 30' })).toBeTruthy();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Pages of people' })).getByRole('button', { name: /Next/ }));
    expect(rows()).toHaveLength(5);
    expect(rows()[0].textContent).toContain('Person 26');
    fireEvent.click(screen.getByRole('tab', { name: 'Active 30' }));
    expect(rows()).toHaveLength(25);
    expect(rows()[0].textContent).toContain('Person 01');
  });

  it('pauses, picks up and removes the people ticked', async () => {
    const props = show();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pick Sam' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pick Dana' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(props.onPause).toHaveBeenCalledWith(['e1', 'e2']));

    fireEvent.click(screen.getByRole('checkbox', { name: 'Pick Dana' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick up' }));
    await waitFor(() => expect(props.onResume).toHaveBeenCalledWith(['e2']));

    fireEvent.click(screen.getByRole('checkbox', { name: 'Pick Sam' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    // Asked first: it cannot be taken back.
    expect(props.onRemove).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(props.onRemove).toHaveBeenCalledWith(['e1']));
  });
});
