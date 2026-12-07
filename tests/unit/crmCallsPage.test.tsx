// The CRM's Calls page: every call of the workspace with its note and its
// recording, and a way to ring a lead from the list.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CallList, CallListItem } from '../../api/_voice/shared/types';

const state = vi.hoisted(() => {
  // off: calling is not set up yet (the person may still see the list). on: set up, and every call is theirs to see.
  const off = { setup: { configured: false, ready: false, problem: null as string | null, numbers: { US: false, GB: false } }, inApp: false, mayListen: false, mayCall: true, seesAll: true };
  const on = { setup: { configured: true, ready: true, problem: null as string | null, numbers: { US: true, GB: true } }, inApp: true, mayListen: true, mayCall: true, seesAll: true };
  const owner = { isAdmin: true, isOwner: true };
  const admin = { isAdmin: true, isOwner: false };
  const member = { isAdmin: false, isOwner: false };
  const leads = {
    items: [
      { id: 'lead-1', firstName: 'Elena', lastName: 'Rossi', email: 'elena@harbour.test', phone: '020 7946 0958' },
      { id: 'lead-2', firstName: 'Priya', lastName: 'Nair', email: 'priya@fieldway.test', phone: '+1 415 555 0132' },
      { id: 'lead-3', firstName: 'Tom', lastName: 'Okafor', email: 'tom@northwind.test', phone: null },
    ],
    loading: false,
    error: null,
    refresh: vi.fn(),
  };
  return {
    off, on, owner, admin, member, leads,
    deleteCall: vi.fn(),
    calling: on,
    workspaceId: 'ws-1' as string | null,
    organization: admin as { isAdmin: boolean; isOwner: boolean },
    listCalls: vi.fn(),
    fetchRecording: vi.fn(async () => new Blob(['audio'], { type: 'audio/mpeg' })),
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => state.organization }));
vi.mock('@/hooks/useCrmHub', () => ({ useCrmContacts: () => state.leads, useWorkspaceForCreate: () => state.workspaceId }));
vi.mock('@/hooks/useCalling', () => ({ useCalling: () => state.calling }));
vi.mock('@/services/voice/client', () => ({
  listCalls: state.listCalls,
  deleteCall: state.deleteCall,
  fetchRecording: state.fetchRecording,
  errorSentence: (e: unknown) => (e instanceof Error && e.message ? e.message : 'The request could not be completed. Please try again.'),
}));
vi.mock('@/components/crmHub/CallDialog', () => ({
  CallDialog: ({ open, name, phone, target, onLogged, onBuyNumber }: { open: boolean; name: string; phone: string; target: Record<string, string>; onLogged?: () => void; onBuyNumber?: () => void }) =>
    (open ? (
      <div role="dialog" aria-label="Call window">
        {name} · {phone} · {JSON.stringify(target)}
        <button type="button" onClick={onLogged}>finish call</button>
        {onBuyNumber && <button type="button" onClick={onBuyNumber}>Buy a number</button>}
      </div>
    ) : null),
}));

vi.mock('@/components/crmHub/PhoneNumbersDialog', () => ({
  PhoneNumbersDialog: ({ open, workspaceId }: { open: boolean; workspaceId: string }) =>
    (open ? <div role="dialog" aria-label="Numbers window">the team's numbers · {workspaceId}</div> : null),
}));
vi.mock('@/components/crmHub/CallBacksDialog', () => ({
  CallBacksDialog: ({ open, workspaceId }: { open: boolean; workspaceId: string }) =>
    (open ? <div role="dialog" aria-label="Call-backs window">who takes call-backs · {workspaceId}</div> : null),
}));

import { CrmCallsPage } from '@/pages/crmHub/Calls';

const call = (over: Partial<CallListItem>): CallListItem => ({
  id: 'c1', at: '2026-11-19T10:00:00.000Z', status: 'completed', seconds: 192, outcome: 'connected', note: '',
  to: '+442079460958', display: '+44 20 7946 0958', country: 'GB', recorded: false,
  contact: { id: 'lead-1', name: 'Elena Rossi' }, company: null, caller: { id: 'u1', name: 'Sam' },
  ...over,
});

const LIST: CallList = {
  calls: [
    call({ id: 'c1', recorded: true, note: 'Send the quote on Friday' }),
    call({ id: 'c2', status: 'no_answer', seconds: 0, outcome: null, contact: null, company: { id: 'co-1', name: 'Harbour Dental' }, to: '+14155550132', display: '+1 (415) 555-0132', country: 'US' }),
    call({ id: 'c3', status: 'completed', seconds: 45, outcome: 'voicemail', contact: null, company: null }),
  ],
  more: false,
  summary: { days: 30, total: 3, answered: 2, seconds: 3840 },
  people: { callers: [{ id: 'u1', name: 'Sam' }, { id: 'u2', name: '' }], receivers: ['Dana'] },
};

const renderPage = async () => {
  render(<MemoryRouter><CrmCallsPage /></MemoryRouter>);
  await screen.findByRole('heading', { level: 1, name: 'Calls' });
};
const rows = () => within(screen.getByRole('region', { name: 'Calls' })).getAllByRole('listitem');

beforeEach(() => {
  state.calling = state.on;
  state.organization = state.admin;
  state.workspaceId = 'ws-1';
  state.listCalls.mockReset().mockResolvedValue(LIST);
  state.fetchRecording.mockClear();
  state.deleteCall.mockReset().mockResolvedValue(undefined);
  URL.createObjectURL = vi.fn(() => 'blob:recording');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe('CRM calls page', () => {
  it('lists the calls of the workspace with who was rung, how it went and the note', async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    expect(state.listCalls).toHaveBeenCalledWith('ws-1', {});
    const [first, second, third] = rows();
    expect(within(first).getByRole('link', { name: 'Elena Rossi' }).getAttribute('href')).toBe('/crm/contacts/lead-1');
    expect(within(first).getByText('Spoke to them')).toBeTruthy();
    expect(within(first).getByText('3 min 12 s')).toBeTruthy();
    expect(first.textContent).toContain('+44 20 7946 0958');
    expect(first.textContent).toContain('Sam');
    expect(within(second).getByRole('link', { name: 'Harbour Dental' }).getAttribute('href')).toBe('/crm/companies/co-1');
    expect(within(second).getByText('No answer')).toBeTruthy();
    // A number dialled by hand (or one whose lead was deleted since) is listed by the number itself...
    expect(within(third).queryByRole('link')).toBeNull();
    expect(third.textContent).toContain('+44 20 7946 0958');
    expect(within(third).getByText('Left a voicemail')).toBeTruthy();
    // ...and can be rung again as a number.
    fireEvent.click(within(third).getByRole('button', { name: 'Call +44 20 7946 0958 again' }));
    expect(screen.getByRole('dialog', { name: 'Call window' }).textContent).toContain(' · +44 20 7946 0958 · {"workspaceId":"ws-1"}');
  });

  it('opens the dialer for any number, for this workspace', async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    fireEvent.click(screen.getByRole('button', { name: 'Dialer' }));
    // No name and no number yet: the window is the dial pad.
    expect(screen.getByRole('dialog', { name: 'Call window' }).textContent).toContain(' ·  · {"workspaceId":"ws-1"}');
    fireEvent.click(screen.getByRole('button', { name: 'finish call' }));
    await waitFor(() => expect(state.listCalls).toHaveBeenCalledTimes(2));
  });

  it('sums up the last 30 days', async () => {
    await renderPage();
    const summary = await screen.findByLabelText('Last 30 days');
    expect(summary.textContent).toContain('Calls · last 30 days3');
    expect(summary.textContent).toContain('Answered · last 30 days2');
    expect(summary.textContent).toContain('Talk time · last 30 days1 h 4 min');
  });

  it('shows the calls one person made, or one person took', async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    fireEvent.click(screen.getByRole('combobox', { name: 'Called by' }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Anyone', 'A lead calling back', 'Sam', 'A team member without a name']);
    fireEvent.click(screen.getByRole('option', { name: 'Sam' }));
    await waitFor(() => expect(state.listCalls).toHaveBeenLastCalledWith('ws-1', { caller: 'u1' }));

    fireEvent.click(screen.getByRole('combobox', { name: 'Received by' }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Anyone', 'A lead or company', 'Dana']);
    fireEvent.click(screen.getByRole('option', { name: 'A lead or company' }));
    await waitFor(() => expect(state.listCalls).toHaveBeenLastCalledWith('ws-1', { caller: 'u1', receiver: 'lead' }));

    // The people stay to choose from while the list is narrowed to one of them.
    state.listCalls.mockResolvedValue({ ...LIST, calls: [], people: undefined });
    fireEvent.click(screen.getByRole('combobox', { name: 'Called by' }));
    fireEvent.click(screen.getByRole('option', { name: 'A lead calling back' }));
    await waitFor(() => expect(state.listCalls).toHaveBeenLastCalledWith('ws-1', { caller: 'lead', receiver: 'lead' }));
    expect(await screen.findByText('No call matches.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all calls' }));
    await waitFor(() => expect(state.listCalls).toHaveBeenLastCalledWith('ws-1', {}));
  });

  it('shows the calls of chosen dates and times, the totals too', async () => {
    const local = (text: string) => new Date(text).toISOString();
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    state.listCalls.mockResolvedValue({ ...LIST, summary: { ...LIST.summary, ranged: true }, more: true });
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-11-20' } });
    fireEvent.change(screen.getByLabelText('From time'), { target: { value: '09:00' } });
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-11-20' } });
    fireEvent.change(screen.getByLabelText('To time'), { target: { value: '17:00' } });
    const range = { from: local('2026-11-20T09:00'), to: local('2026-11-20T17:01') };
    await waitFor(() => expect(state.listCalls).toHaveBeenLastCalledWith('ws-1', range));
    const summary = await screen.findByLabelText('Chosen dates');
    expect(summary.textContent).toContain('Calls · chosen dates3');
    // Older calls keep to the same dates.
    fireEvent.click(await screen.findByRole('button', { name: 'Show older calls' }));
    await waitFor(() => expect(state.listCalls).toHaveBeenLastCalledWith('ws-1', { ...range, before: '2026-11-19T10:00:00.000Z' }));

    // The end before the start: said, and nothing is asked for.
    const asked = state.listCalls.mock.calls.length;
    fireEvent.change(screen.getByLabelText('To time'), { target: { value: '08:00' } });
    expect(screen.getByRole('alert').textContent).toBe('The end is before the start.');
    expect(state.listCalls).toHaveBeenCalledTimes(asked);

    // A quick choice fills the boxes; "Any time" empties them.
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
    const day = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
    expect((screen.getByLabelText('From date') as HTMLInputElement).value).toBe(day);
    expect((screen.getByLabelText('To date') as HTMLInputElement).value).toBe(day);
    expect((screen.getByLabelText('From time') as HTMLInputElement).value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Any time' }));
    await waitFor(() => expect(state.listCalls).toHaveBeenLastCalledWith('ws-1', {}));
    expect((screen.getByLabelText('From date') as HTMLInputElement).value).toBe('');
  });

  it('plays a recording only when asked', async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    expect(screen.getAllByRole('button', { name: 'Play recording' })).toHaveLength(1);
    expect(state.fetchRecording).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Play recording' }));
    expect((await screen.findByLabelText('Call recording')).getAttribute('src')).toBe('blob:recording');
    expect(state.fetchRecording).toHaveBeenCalledWith('c1');
  });

  it('filters and searches the list', async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    fireEvent.change(screen.getByLabelText('Search calls'), { target: { value: 'harbour' } });
    expect(rows()).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Search calls'), { target: { value: '415 555' } });
    expect(rows()).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Search calls'), { target: { value: 'quote on friday' } });
    expect(within(rows()[0]).getByText('Elena Rossi')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search calls'), { target: { value: 'nobody at all' } });
    expect(screen.getByText('No call matches.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all calls' }));
    expect(rows()).toHaveLength(3);
  });

  it('rings the same lead again from its row, then refreshes the list', async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    fireEvent.click(screen.getByRole('button', { name: 'Call Elena Rossi again' }));
    expect(screen.getByRole('dialog', { name: 'Call window' }).textContent).toContain('Elena Rossi · +44 20 7946 0958 · {"contactId":"lead-1"}');
    fireEvent.click(screen.getByRole('button', { name: 'finish call' }));
    await waitFor(() => expect(state.listCalls).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: 'Call Harbour Dental again' }));
    expect(screen.getByRole('dialog', { name: 'Call window' }).textContent).toContain('{"companyId":"co-1"}');
  });

  it('rings a lead picked from the workspace, offering only leads with a number', async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    fireEvent.click(screen.getByRole('button', { name: 'Call a lead' }));
    const picker = screen.getByRole('dialog', { name: 'Call a lead' });
    expect(within(picker).getByText('Elena Rossi')).toBeTruthy();
    expect(within(picker).getByText('Priya Nair')).toBeTruthy();
    expect(within(picker).queryByText('Tom Okafor')).toBeNull();
    fireEvent.change(within(picker).getByLabelText('Find a lead'), { target: { value: 'priya' } });
    expect(within(picker).queryByText('Elena Rossi')).toBeNull();
    fireEvent.click(within(picker).getByRole('button', { name: /Priya Nair/ }));
    expect(screen.getByRole('dialog', { name: 'Call window' }).textContent).toContain('Priya Nair · +1 415 555 0132 · {"contactId":"lead-2"}');
  });

  it('loads older calls on request', async () => {
    state.listCalls.mockResolvedValueOnce({ ...LIST, more: true }).mockResolvedValueOnce({ calls: [call({ id: 'c9', note: 'An older call' })], more: false, summary: LIST.summary });
    await renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Show older calls' }));
    expect(await screen.findByText('An older call')).toBeTruthy();
    expect(state.listCalls).toHaveBeenLastCalledWith('ws-1', { before: '2026-11-19T10:00:00.000Z' });
    expect(rows()).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Show older calls' })).toBeNull();
  });

  it('counts every call that fits, not only the ones loaded, and loads them all on request', async () => {
    const older = (id: string, at: string) => call({ id, at, note: `Call ${id}` });
    state.listCalls
      .mockResolvedValueOnce({ ...LIST, more: true, count: 6 })
      .mockResolvedValueOnce({ calls: [older('c4', '2026-11-18T10:00:00.000Z'), older('c5', '2026-11-17T10:00:00.000Z')], more: true, summary: LIST.summary })
      .mockResolvedValueOnce({ calls: [older('c6', '2026-11-16T10:00:00.000Z')], more: false, summary: LIST.summary });
    await renderPage();
    const region = await screen.findByRole('region', { name: 'Calls' });
    await waitFor(() => expect(within(region).getByRole('heading', { level: 2 }).textContent).toBe('6 calls'));
    expect(region.textContent).toContain('Showing the newest 3.');

    fireEvent.click(within(region).getByRole('button', { name: 'Show all 6' }));
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(state.listCalls).toHaveBeenNthCalledWith(2, 'ws-1', { before: '2026-11-19T10:00:00.000Z' });
    expect(state.listCalls).toHaveBeenNthCalledWith(3, 'ws-1', { before: '2026-11-17T10:00:00.000Z' });
    expect(region.textContent).not.toContain('Showing the newest');
    expect(within(region).queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('searches every call, loading the older ones by itself', async () => {
    state.listCalls
      .mockResolvedValueOnce({ ...LIST, more: true, count: 4 })
      .mockResolvedValueOnce({ calls: [call({ id: 'c4', at: '2026-11-18T10:00:00.000Z', note: 'Older quote for Harbour' })], more: false, summary: LIST.summary });
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    fireEvent.change(screen.getByLabelText('Search calls'), { target: { value: 'quote' } });
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(state.listCalls).toHaveBeenLastCalledWith('ws-1', { before: '2026-11-19T10:00:00.000Z' });
    expect(within(screen.getByRole('region', { name: 'Calls' })).getByRole('heading', { level: 2 }).textContent).toBe('2 calls');
  });

  it('says so when there are no calls, and when the list cannot be loaded', async () => {
    state.listCalls.mockResolvedValue({ calls: [], more: false, summary: { days: 30, total: 0, answered: 0, seconds: 0 } });
    await renderPage();
    expect(await screen.findByText('No calls yet.')).toBeTruthy();

    cleanup();
    state.listCalls.mockReset().mockRejectedValueOnce(new Error('Calling is not set up yet: run supabase/migrations/188_crm_calls.sql in the Supabase SQL editor.')).mockResolvedValue(LIST);
    await renderPage();
    expect((await screen.findByRole('alert')).textContent).toContain('188_crm_calls.sql');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Send the quote on Friday')).toBeTruthy();
  });

  it('shows what is missing while calling is not set up, and offers no call buttons', async () => {
    state.calling = { ...state.off, setup: { ...state.off.setup, configured: true, problem: 'Twilio did not accept the API key.' } };
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    expect(screen.getByRole('status').textContent).toBe('Twilio did not accept the API key.');

    cleanup();
    state.calling = state.off;
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    expect(screen.getByRole('status').textContent).toContain('Calling is not set up yet.');
    expect(screen.queryByRole('button', { name: 'Call a lead' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dialer' })).toBeNull();
    expect(screen.queryByRole('button', { name: /again/ })).toBeNull();
  });

  it('lets the owner delete a call after confirming, and takes it off the list', async () => {
    state.organization = state.owner;
    // Once deleted, the server no longer lists it.
    state.listCalls.mockResolvedValueOnce(LIST).mockResolvedValue({ ...LIST, calls: LIST.calls.slice(1), summary: { days: 30, total: 2, answered: 1, seconds: 45 } });
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    fireEvent.click(screen.getByRole('button', { name: 'Delete the call to Elena Rossi' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this call?' });
    expect(dialog.textContent).toContain('together with its recording');
    expect(state.deleteCall).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete call' }));
    await waitFor(() => expect(state.deleteCall).toHaveBeenCalledWith('c1'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.queryByText('Send the quote on Friday')).toBeNull();
    // The totals are fetched again.
    await waitFor(() => expect(state.listCalls).toHaveBeenCalledTimes(2));
    expect((await screen.findByLabelText('Last 30 days')).textContent).toContain('Calls · last 30 days2');
    expect(rows()).toHaveLength(2);
  });

  it('keeps the call when the owner cancels, or when it cannot be deleted', async () => {
    state.organization = state.owner;
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    fireEvent.click(screen.getByRole('button', { name: 'Delete the call to Harbour Dental' }));
    expect(screen.getByRole('alertdialog').textContent).not.toContain('recording');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(state.deleteCall).not.toHaveBeenCalled();

    state.deleteCall.mockRejectedValue(new Error('The recording could not be deleted at the phone provider, so the call was kept. Please try again.'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete the call to Elena Rossi' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete call' }));
    await waitFor(() => expect(state.deleteCall).toHaveBeenCalled());
    // Still there, and the list was not fetched again.
    expect(screen.getByText('Send the quote on Friday')).toBeTruthy();
    expect(state.listCalls).toHaveBeenCalledTimes(1);
  });

  it('shows no delete button to an admin who is not the owner', async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    expect(screen.queryByRole('button', { name: /Delete the call/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Call Elena Rossi again' })).toBeTruthy();
  });

  it('asks for a workspace when none is chosen in the sidebar', async () => {
    state.workspaceId = null;
    await renderPage();
    expect(screen.getByText('Choose a workspace in the sidebar to see its calls.')).toBeTruthy();
    expect(state.listCalls).not.toHaveBeenCalled();
  });

  it('is closed to anyone who was not given calling', async () => {
    state.organization = state.member;
    state.calling = { ...state.off, mayCall: false, seesAll: false };
    await renderPage();
    expect(screen.getByText('Only the owner, admins and people who were given calling can see calls and their recordings.')).toBeTruthy();
    expect(state.listCalls).not.toHaveBeenCalled();
  });

  it('gives a person who was given their own calls the list and the call buttons, and says the calls are theirs', async () => {
    state.organization = state.member;
    state.calling = { ...state.on, seesAll: false };
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    expect(state.listCalls).toHaveBeenCalledWith('ws-1', {});
    expect(screen.getByText('Your own calls in this workspace, with your notes and the recordings.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dialer' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Call a lead' })).toBeTruthy();
    // Who takes call-backs is for the owner and admins; deleting a call is for the owner.
    expect(screen.queryByRole('button', { name: 'Call-backs' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete / })).toBeNull();
  });
});

describe('calls that come in', () => {
  const INCOMING: CallList = {
    calls: [
      call({ id: 'in-1', direction: 'in', answeredBy: 'Priya', outcome: null, seconds: 184, caller: { id: 'u9', name: 'Dana' }, contact: { id: 'lead-2', name: 'Priya Nair' }, to: '+14155550132', display: '+1 (415) 555-0132', country: 'US' }),
      call({ id: 'in-2', direction: 'in', answeredBy: null, status: 'no_answer', outcome: null, seconds: 0, caller: { id: 'u9', name: 'Dana' }, contact: null, to: '+14155550177', display: '+1 (415) 555-0177', country: 'US' }),
      call({ id: 'out-1', status: 'no_answer', seconds: 0, outcome: null }),
    ],
    more: false,
    summary: { days: 30, total: 3, answered: 1, seconds: 184 },
  };

  it('marks a call back, says who answered it, and shows a missed one as missed', async () => {
    state.listCalls.mockResolvedValue(INCOMING);
    await renderPage();
    await screen.findByText('Answered by Priya');
    const [answered, missed, outgoing] = rows();
    expect(within(answered).getByText('Called back')).toBeTruthy();
    expect(within(answered).getByRole('link', { name: 'Priya Nair' }).getAttribute('href')).toBe('/crm/contacts/lead-2');
    expect(within(answered).getByText('3 min 4 s')).toBeTruthy();
    expect(within(answered).queryByText('Missed')).toBeNull();
    // Nobody here placed this call: the owner the row is filed under is not shown as the caller.
    expect(answered.textContent).not.toContain('Dana');
    expect(missed.textContent).not.toContain('Dana');
    expect(outgoing.textContent).toContain('Sam');
    expect(within(missed).getByText('Called back')).toBeTruthy();
    expect(within(missed).getByText('Missed')).toBeTruthy();
    expect(missed.textContent).toContain('+1 (415) 555-0177');
    // A call we made that was not picked up is not a missed call back.
    expect(within(outgoing).queryByText('Called back')).toBeNull();
    expect(within(outgoing).queryByText('Missed')).toBeNull();
    expect(within(outgoing).getByText('No answer')).toBeTruthy();
  });

  it('does not call a call back missed while the person who took it is still talking', async () => {
    // Taken (a key was pressed) but not over yet: no length so far.
    state.listCalls.mockResolvedValue({ ...INCOMING, calls: [call({ id: 'in-3', direction: 'in', answeredBy: 'Sam', outcome: null, status: 'completed', seconds: 0, caller: { id: 'u9', name: 'Dana' } })] });
    await renderPage();
    await screen.findByText('Answered by Sam');
    expect(within(rows()[0]).queryByText('Missed')).toBeNull();
  });

  it('opens the window that says who takes call-backs, for this workspace', async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    expect(screen.queryByRole('dialog', { name: 'Call-backs window' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Call-backs' }));
    expect(screen.getByRole('dialog', { name: 'Call-backs window' }).textContent).toContain('who takes call-backs · ws-1');
  });

  it('offers no call-backs button while calling is not set up', async () => {
    state.calling = state.off;
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Call-backs' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Numbers' })).toBeNull();
  });

  it("opens the window of the team's own phone numbers, for this workspace", async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    expect(screen.queryByRole('dialog', { name: 'Numbers window' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Numbers' }));
    expect(screen.getByRole('dialog', { name: 'Numbers window' }).textContent).toContain("the team's numbers · ws-1");
  });

  it('lets the owner and admins buy a number straight from the call window', async () => {
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    fireEvent.click(screen.getByRole('button', { name: 'Dialer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Buy a number' }));
    expect(screen.queryByRole('dialog', { name: 'Call window' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Numbers window' })).toBeTruthy();
  });
});

describe('deleting several calls together', () => {
  const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
  const open = async () => {
    state.organization = state.owner;
    await renderPage();
    await screen.findByText('Send the quote on Friday');
  };

  it('lets the owner tick calls, or all of them at once', async () => {
    await open();
    tick('Select the call to Elena Rossi');
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete 1 call' })).toBeTruthy();
    tick('Select every call shown');
    expect(screen.getByText('3 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it('deletes the ticked calls after one question, and takes them off the list without showing it loading again', async () => {
    await open();
    state.listCalls.mockResolvedValue({ ...LIST, calls: [LIST.calls[2]], summary: { days: 30, total: 1, answered: 1, seconds: 45 } });
    tick('Select the call to Elena Rossi');
    tick('Select the call to Harbour Dental');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2 calls' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete 2 calls?' });
    expect(dialog.textContent).toContain('their recordings');
    expect(state.deleteCall).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 2 calls' }));
    await waitFor(() => expect(state.deleteCall).toHaveBeenCalledTimes(2));
    expect(state.deleteCall.mock.calls.map((c) => c[0])).toEqual(['c1', 'c2']);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.queryByText(/selected/)).toBeNull();
    // The totals are read again, quietly: the list never goes away meanwhile.
    await waitFor(() => expect(state.listCalls).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('region', { name: 'Calls' })).toBeTruthy();
  });

  it('stops at a call that cannot be deleted and says how far it came', async () => {
    const { toast } = await import('sonner');
    await open();
    state.deleteCall.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('The recording could not be deleted at the phone provider, so the call was kept. Please try again.'));
    tick('Select every call shown');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 3 calls' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete 3 calls' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^1 of 3 calls were deleted\. The recording could not be deleted/)));
    // The third was not tried, and the two that are left are still ticked.
    expect(state.deleteCall).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByText('2 selected')).toBeTruthy());
  });

  it('offers no ticks to an admin who is not the owner', async () => {
    state.organization = state.admin;
    await renderPage();
    await screen.findByText('Send the quote on Friday');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
