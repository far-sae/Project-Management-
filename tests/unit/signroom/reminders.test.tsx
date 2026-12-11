// Automatic reminders on the screens: the tick in a send window, the box on a
// document's page, and the workspace's choice in Document settings.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReminderView, Workspace } from '../../../api/_signroom/shared/types';

const sr = vi.hoisted(() => {
  const call = vi.fn();
  return { call, state: { client: { call, pdf: vi.fn(), upload: vi.fn() }, workspaceId: 'w' as string | null } };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => sr.state }));
vi.mock('sonner', () => ({ toast }));

import { ReminderBox, ReminderTick, REMINDERS_SETUP_HINT, reminderTickLabel, useReminderSetup } from '@/components/signroom/Reminders';
import { RemindersCard } from '@/components/signroom/branding/RemindersCard';
import { setInternalsVisible } from '@/lib/publicError';
import { SignroomError } from '@/services/signroom/client';

const view = (over: Partial<ReminderView> = {}): ReminderView => ({
  ready: true, on: true, note: 'One reminder goes 2 days before the deadline and one on the day, in the morning (time zone: Europe/London), unless it is signed first.',
  lines: [
    { kind: 'before', state: 'sent', text: 'Reminder sent 12 Dec, 09:02 to elena@harbourdental.example' },
    { kind: 'due', state: 'planned', text: 'Reminder planned for 14 Dec' },
  ],
  repeatDays: 0, hasDeadline: true, canStop: true, canStart: false, ...over,
});
const PATH = 'agreements/a1/reminders';
const box = (props: Partial<React.ComponentProps<typeof ReminderBox>> = {}) =>
  render(<ReminderBox what="agreement" path={PATH} to="Elena Rossi" name="NDA for Harbour Dental" {...props} />);
const posted = () => sr.call.mock.calls.filter((c) => c[1] !== undefined).map((c) => [c[0], c[1]]);

beforeEach(() => {
  sr.call.mockReset();
  sr.state.workspaceId = 'w';
  Object.values(toast).forEach((fn) => fn.mockReset());
  setInternalsVisible(false);
});
afterEach(cleanup);

describe('the tick in a send window', () => {
  const tick = (props: Partial<React.ComponentProps<typeof ReminderTick>> = {}) => {
    const onChange = vi.fn();
    render(<ReminderTick what="agreement" ready checked onChange={onChange} to="Elena Rossi, Tom Okafor" {...props} />);
    return onChange;
  };

  it('says exactly what is sent and to whom, for an agreement', () => {
    const onChange = tick();
    const input = screen.getByRole('checkbox', { name: /Send reminders automatically: 2 days before the deadline and on the day/ }) as HTMLInputElement;
    expect(input.checked).toBe(true);
    expect(screen.getByText(/Each signer who has not signed \(Elena Rossi, Tom Okafor\) gets one short email with the signing link 2 days before the deadline, and one on the deadline day\./)).toBeTruthy();
    fireEvent.click(input);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('says so for an invoice, with the due date and the amount', () => {
    tick({ what: 'invoice', to: 'elena@harbourdental.example' });
    expect(screen.getByRole('checkbox', { name: /Send reminders automatically: 2 days before the due date and on the day/ })).toBeTruthy();
    expect(screen.getByText(/If it is not marked paid, elena@harbourdental\.example gets one short email 2 days before the due date and one on the day, with the amount still to pay\./)).toBeTruthy();
    expect(reminderTickLabel('invoice')).toBe('Send reminders automatically: 2 days before the due date and on the day');
  });

  it('asks for a deadline when the agreement has none', () => {
    tick({ hasDeadline: false });
    expect(screen.getByText('Add a deadline to have reminders sent.')).toBeTruthy();
  });

  it('says nothing goes when it is unticked', () => {
    tick({ checked: false });
    expect(screen.getByText('No reminders are sent for this one.')).toBeTruthy();
  });

  it('is not shown until reminders are set up; only the person who runs the site reads why', () => {
    const first = render(<ReminderTick what="invoice" ready={null} checked onChange={() => undefined} to="x" />);
    expect(first.container.textContent).toBe('');
    first.unmount();
    const customer = render(<ReminderTick what="invoice" ready={false} checked onChange={() => undefined} to="x" />);
    expect(customer.container.textContent).toBe('');
    customer.unmount();
    setInternalsVisible(true);
    render(<ReminderTick what="invoice" ready={false} checked onChange={() => undefined} to="x" />);
    expect(screen.getByText(REMINDERS_SETUP_HINT)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

describe('how the tick starts', () => {
  const Probe: React.FC = () => {
    const setup = useReminderSetup();
    return <p>{String(setup.ready)}|{String(setup.startOn)}</p>;
  };
  const session = (workspace: Partial<Workspace>, remindersReady?: boolean) =>
    sr.call.mockResolvedValue({ workspace: { id: 'w', name: 'Northwind Studio', ...workspace }, ...(remindersReady === undefined ? {} : { remindersReady }) });

  it('is on unless the workspace switched it off, and unknown until the server answers', async () => {
    session({}, true);
    render(<Probe />);
    expect(screen.getByText('null|true')).toBeTruthy();
    expect(await screen.findByText('true|true')).toBeTruthy();
    expect(sr.call).toHaveBeenCalledWith('session');
    cleanup();
    session({ autoReminders: false }, true);
    render(<Probe />);
    expect(await screen.findByText('true|false')).toBeTruthy();
  });

  it('is not ready on a server that does not say so, or that cannot be asked', async () => {
    session({});
    render(<Probe />);
    expect(await screen.findByText('false|true')).toBeTruthy();
    cleanup();
    sr.call.mockRejectedValue(new SignroomError('Not found.', 404));
    render(<Probe />);
    await waitFor(() => expect(sr.call).toHaveBeenCalled());
    expect(screen.getByText('null|true')).toBeTruthy();
  });
});

describe('the Reminders box on a document', () => {
  it('shows what went and what is planned, in the server\'s words', async () => {
    sr.call.mockResolvedValue(view());
    box();
    const list = await screen.findByRole('list', { name: 'Reminders' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Reminder sent 12 Dec, 09:02 to elena@harbourdental.example',
      'Reminder planned for 14 Dec',
    ]);
    expect(screen.getByText(/in the morning \(time zone: Europe\/London\)/)).toBeTruthy();
    expect(sr.call).toHaveBeenCalledWith(PATH);
    expect(screen.queryByRole('button', { name: /Send reminders automatically/ })).toBeNull();
  });

  it('shows why one was not sent', async () => {
    sr.call.mockResolvedValue(view({ lines: [{ kind: 'before', state: 'skipped', text: 'Reminder not sent to tom@harbourdental.example: the address is on the do-not-email list' }] }));
    box();
    expect(await screen.findByText('Reminder not sent to tom@harbourdental.example: the address is on the do-not-email list')).toBeTruthy();
  });

  it('"Stop reminders" stops them at once', async () => {
    sr.call.mockImplementation(async (_path: string, body?: { on: boolean }) =>
      body ? view({ on: false, lines: [], canStop: false, canStart: true, note: 'Reminders are stopped for this agreement.' }) : view());
    box();
    fireEvent.click(await screen.findByRole('button', { name: 'Stop reminders' }));
    expect(await screen.findByText('Reminders are stopped for this agreement.')).toBeTruthy();
    expect(posted()).toEqual([[PATH, { on: false }]]);
    expect(toast.success).toHaveBeenCalledWith('Reminders are stopped.');
    expect(screen.getByRole('button', { name: 'Send reminders automatically' })).toBeTruthy();
  });

  it('switching them on asks first, and says what will go and to whom', async () => {
    sr.call.mockImplementation(async (_path: string, body?: { on: boolean }) =>
      body ? view() : view({ on: false, lines: [], canStop: false, canStart: true, note: 'Automatic reminders are off for this agreement.' }));
    box();
    fireEvent.click(await screen.findByRole('button', { name: 'Send reminders automatically' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Send reminders automatically?' });
    expect(ask.textContent).toContain('Elena Rossi gets one short email 2 days before the deadline and one on the day, unless it is signed first.');
    expect(posted()).toEqual([]);
    fireEvent.click(within(ask).getByRole('button', { name: 'Yes, send reminders' }));
    expect(await screen.findByText('Reminder planned for 14 Dec')).toBeTruthy();
    expect(posted()).toEqual([[PATH, { on: true }]]);
  });

  it('offers no start to a person the owner closed sending for, but they can still stop', async () => {
    sr.call.mockResolvedValue(view({ on: false, lines: [], canStop: true, canStart: true, repeatDays: 3, note: 'Automatic reminders are off for this agreement.' }));
    box({ maySend: false });
    expect(await screen.findByRole('button', { name: 'Stop reminders' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send reminders automatically' })).toBeNull();
    expect(screen.getByText('A reminder also goes every 3 days until everyone has signed. That was chosen when it was sent.')).toBeTruthy();
  });

  it('says in plain words when the change is refused', async () => {
    sr.call.mockImplementation(async (_path: string, body?: { on: boolean }) => {
      if (body) throw new SignroomError('Reminders are only for an agreement that is waiting for signatures.', 409);
      return view();
    });
    box();
    fireEvent.click(await screen.findByRole('button', { name: 'Stop reminders' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Reminders are only for an agreement that is waiting for signatures.'));
    expect(screen.getByText('Reminder planned for 14 Dec')).toBeTruthy();
  });

  it('before it is set up there is no box for a customer, and a hint for the person who runs the site', async () => {
    sr.call.mockResolvedValue(view({ ready: false, on: false, lines: [], note: '', canStop: false, canStart: false }));
    const customer = box();
    await waitFor(() => expect(sr.call).toHaveBeenCalled());
    await waitFor(() => expect(customer.container.textContent).toBe(''));
    customer.unmount();
    setInternalsVisible(true);
    box();
    expect(await screen.findByText(REMINDERS_SETUP_HINT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /reminders/i })).toBeNull();
  });

  it('is left out when it cannot be read: the page goes on without it', async () => {
    sr.call.mockRejectedValue(new SignroomError('Not found.', 404));
    const out = box();
    await waitFor(() => expect(sr.call).toHaveBeenCalled());
    await waitFor(() => expect(out.container.textContent).toBe(''));
  });
});

describe('Document settings: automatic reminders on or off', () => {
  const ws = (over: Partial<Workspace> = {}): Workspace =>
    ({ id: 'w', owner: 'u1', name: 'Northwind Studio', replyTo: '', retentionDays: 2555, suspended: false, created: '2026-11-01T10:00:00Z', ...over });
  const card = (workspace: Workspace, props: { readOnly?: boolean; ready?: boolean } = {}) => {
    const onSaved = vi.fn();
    const onRefused = vi.fn();
    render(<RemindersCard workspace={workspace} readOnly={props.readOnly ?? false} ready={props.ready ?? true} onSaved={onSaved} onRefused={onRefused} />);
    return { onSaved, onRefused };
  };

  it('starts on, and switching it off is saved for the workspace', async () => {
    sr.call.mockResolvedValue(ws({ autoReminders: false }));
    const { onSaved } = card(ws());
    const input = screen.getByRole('checkbox', { name: 'Automatic reminders: on' }) as HTMLInputElement;
    expect(input.checked).toBe(true);
    fireEvent.click(input);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(ws({ autoReminders: false })));
    expect(posted()).toEqual([['workspaces/settings', { name: 'Northwind Studio', autoReminders: false }]]);
    expect(screen.getByRole('checkbox', { name: 'Automatic reminders: off' })).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith('Automatic reminders are off for new documents.');
  });

  it('shows off for a workspace that switched it off, and goes back when the save is refused', async () => {
    sr.call.mockRejectedValue(new SignroomError('Only the workspace owner can do that.', 403));
    const { onRefused } = card(ws({ autoReminders: false }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Automatic reminders: off' }));
    await waitFor(() => expect(onRefused).toHaveBeenCalledWith(expect.any(SignroomError), 'Could not save the reminders setting'));
    expect((screen.getByRole('checkbox', { name: 'Automatic reminders: off' }) as HTMLInputElement).checked).toBe(false);
  });

  it('a member may look but not change it', () => {
    card(ws(), { readOnly: true });
    expect((screen.getByRole('checkbox', { name: 'Automatic reminders: on' }) as HTMLInputElement).disabled).toBe(true);
  });

  it('before it is set up: nothing for a customer, a hint for the person who runs the site', () => {
    const { unmount, container } = render(<RemindersCard workspace={ws()} readOnly={false} ready={false} onSaved={() => undefined} onRefused={() => undefined} />);
    expect(container.textContent).toBe('');
    unmount();
    setInternalsVisible(true);
    card(ws(), { ready: false });
    expect(screen.getByText(REMINDERS_SETUP_HINT)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
