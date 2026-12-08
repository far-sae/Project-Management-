import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SequenceScheduleCard, SequenceStopRulesCard } from '@/components/email/SequenceSettingsCards';

afterEach(cleanup);

const schedule = { scheduleEnabled: false, sendDays: [1, 2, 3, 4, 5], sendStartHour: 9, sendEndHour: 17, timeZone: 'Europe/London', usePersonTimeZone: true };

describe('sending days and hours', () => {
  it('switches a schedule on, picks the days, and saves', async () => {
    const onSave = vi.fn(async () => undefined);
    render(<SequenceScheduleCard value={schedule} onSave={onSave} />);
    expect(screen.getByText("Any day and time the team's own sending hours allow")).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Send only on chosen days and hours' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fri' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save sending times' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ ...schedule, scheduleEnabled: true, sendDays: [1, 2, 3, 4, 6] }));
  });

  it('will not save days that could never send', () => {
    const onSave = vi.fn(async () => undefined);
    render(<SequenceScheduleCard value={{ ...schedule, scheduleEnabled: true, sendDays: [1] }} onSave={onSave} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mon' }));
    expect(screen.getByText('Pick at least one day.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save sending times' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('stop rules', () => {
  it('always stops on a reply, a bounce and an unsubscribe, and lets the rest be chosen', async () => {
    const onSave = vi.fn(async () => undefined);
    render(<SequenceStopRulesCard value={{ onMeeting: false, onLeadStatuses: [] }} onSave={onSave} />);
    for (const always of ['They reply', 'The email bounces', 'They unsubscribe']) {
      const sw = screen.getByRole('switch', { name: always });
      expect(sw.getAttribute('aria-checked')).toBe('true');
      expect((sw as HTMLButtonElement).disabled).toBe(true);
    }
    fireEvent.click(screen.getByRole('switch', { name: 'A meeting is booked with them' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Unqualified' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save stop rules' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ onMeeting: true, onLeadStatuses: ['unqualified'] }));
  });
});
