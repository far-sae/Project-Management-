// Settings → Connectors: the Claude and ChatGPT cards (and the Slack card
// beside them). The address to add, who connected each app, what it did, and
// Disconnect.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setInternalsVisible } from '@/lib/publicError';

const h = vi.hoisted(() => ({ load: vi.fn(), cut: vi.fn(), slack: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@/services/supabase/config', () => ({ supabase: {} }));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/claudeConnector', async (real) => ({
  ...(await real<typeof import('@/services/claudeConnector')>()),
  loadClaudeStatus: h.load,
  disconnectClaude: h.cut,
}));
vi.mock('@/services/connectors', async (real) => ({
  ...(await real<typeof import('@/services/connectors')>()),
  loadSlackStatus: h.slack,
}));

import { ConnectorsTab } from '@/components/settings/connectors/ConnectorsTab';

const ORG = '11111111-1111-4111-8111-111111111111';
const people = [{ userId: 'u1', displayName: 'Sam' }, { userId: 'u2', displayName: 'Priya Nair' }];
const ready = { ready: true, address: 'https://app.example.test/api/mcp', mayConnect: true, connections: [], actions: [] };
const connected = {
  ...ready,
  connections: [
    { id: 'c1', userId: 'u1', clientName: 'Claude', createdAt: '2026-11-27T10:00:00Z', lastUsedAt: '2026-11-27T12:00:00Z', app: 'claude' },
    { id: 'c2', userId: 'u2', clientName: 'Claude', createdAt: '2026-11-20T10:00:00Z', lastUsedAt: null, app: 'claude' },
    { id: 'c3', userId: 'u2', clientName: 'ChatGPT', createdAt: '2026-12-01T10:00:00Z', lastUsedAt: null, app: 'chatgpt' },
  ],
  actions: [
    { at: '2026-11-27T12:00:00Z', userId: 'u1', summary: 'Started "November offer" to 42 people', app: 'claude' },
    { at: '2026-11-27T11:50:00Z', userId: 'u2', summary: 'Prepared "Follow up" for 12 people', app: 'claude' },
    { at: '2026-12-01T11:00:00Z', userId: 'u2', summary: 'Made the task "Fix the footer" in Website', app: 'chatgpt' },
  ],
};
const show = () => render(<ConnectorsTab orgId={ORG} userId="u1" people={people} />);

beforeEach(() => {
  h.load.mockReset().mockResolvedValue(ready);
  h.cut.mockReset().mockResolvedValue(undefined);
  h.slack.mockReset().mockResolvedValue({ ready: true, connected: false, mayManage: true, command: '/taskcalendar' });
  h.toast.success.mockReset();
  h.toast.error.mockReset();
  setInternalsVisible(false);
});
afterEach(cleanup);

describe('Settings → Connectors', () => {
  it('shows the three connectors: Claude, ChatGPT and Slack, reading the AI connections once', async () => {
    show();
    expect(await screen.findByText('Claude', { selector: 'h3, [class*="font-semibold"]' })).toBeTruthy();
    expect(screen.getByText('ChatGPT', { selector: 'h3, [class*="font-semibold"]' })).toBeTruthy();
    expect(screen.getByText('Slack', { selector: 'h3, [class*="font-semibold"]' })).toBeTruthy();
    await waitFor(() => expect(h.slack).toHaveBeenCalledWith(ORG));
    expect(h.load).toHaveBeenCalledTimes(1);
    expect(h.load).toHaveBeenCalledWith(ORG);
  });

  it('gives the address and the steps for each app, and copies the address', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    show();
    const claude = await screen.findByRole('region', { name: 'How to connect Claude' });
    expect((within(claude).getByLabelText('Copy this address') as HTMLInputElement).value).toBe('https://app.example.test/api/mcp');
    expect(within(claude).getAllByRole('listitem')).toHaveLength(3);
    expect(within(claude).getByText(/open Settings, then Connectors, and choose “Add custom connector”/)).toBeTruthy();
    const chatgpt = screen.getByRole('region', { name: 'How to connect ChatGPT' });
    expect((within(chatgpt).getByLabelText('Copy this address') as HTMLInputElement).value).toBe('https://app.example.test/api/mcp');
    expect(within(chatgpt).getByText(/In ChatGPT, open Settings, then Apps and Connectors/)).toBeTruthy();
    fireEvent.click(within(claude).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://app.example.test/api/mcp'));
    expect(h.toast.success).toHaveBeenCalledWith('Address copied.');
  });

  it('lists each app\'s own connections and what it did, with names', async () => {
    h.load.mockResolvedValue(connected);
    show();
    const claude = await screen.findByRole('region', { name: 'Connected to Claude' });
    expect(within(claude).getByText('Connected by you on 27 Nov 2026. Last used on 27 Nov 2026.')).toBeTruthy();
    expect(within(claude).getByText('Connected by Priya Nair on 20 Nov 2026. Not used yet.')).toBeTruthy();
    expect(within(claude).getAllByRole('listitem')).toHaveLength(2);
    const chatgpt = screen.getByRole('region', { name: 'Connected to ChatGPT' });
    expect(within(chatgpt).getAllByRole('listitem')).toHaveLength(1);
    const did = screen.getByRole('region', { name: 'What Claude did' });
    expect(within(did).getByText('Started "November offer" to 42 people')).toBeTruthy();
    expect(within(did).queryByText(/Fix the footer/)).toBeNull();
    expect(within(screen.getByRole('region', { name: 'What ChatGPT did' })).getByText('Made the task "Fix the footer" in Website')).toBeTruthy();
  });

  it('disconnects one connection and reads the list again', async () => {
    h.load.mockResolvedValueOnce(connected).mockResolvedValue({ ...connected, connections: [connected.connections[0]] });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Claude, connected by Priya Nair' }));
    await waitFor(() => expect(h.cut).toHaveBeenCalledWith('c2'));
    await waitFor(() => expect(screen.queryByText(/Connected by Priya Nair/)).toBeNull());
    expect(h.toast.success).toHaveBeenCalledWith('Claude is disconnected. It can do nothing more from that connection.');
    expect(h.load).toHaveBeenCalledTimes(2);
  });

  it('says in plain words when disconnecting failed, and keeps the connection listed', async () => {
    h.load.mockResolvedValue(connected);
    h.cut.mockRejectedValue(new Error('duplicate key value violates unique constraint "mcp_tokens_pkey"'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Claude, connected by you' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('The request could not be completed. Please try again.'));
    expect(screen.getByText(/Connected by you/)).toBeTruthy();
  });

  it('tells a person who can use neither Email nor Project Management that they cannot connect, without the steps', async () => {
    h.load.mockResolvedValue({ ...ready, mayConnect: false });
    show();
    expect((await screen.findAllByText(/Your account cannot use Email or Project Management/)).length).toBe(2);
    expect(screen.queryByRole('region', { name: 'How to connect Claude' })).toBeNull();
  });

  it('keeps how the site is set up away from everybody but the people who run it', async () => {
    h.load.mockResolvedValue({ ready: false, address: 'https://app.example.test/api/mcp', connections: [], actions: [] });
    const first = show();
    expect(await screen.findByText('Connecting Claude is not switched on yet.')).toBeTruthy();
    expect(screen.queryByText(/crm_setup\.sql/)).toBeNull();
    first.unmount();
    setInternalsVisible(true);
    show();
    expect((await screen.findAllByText(/run supabase\/crm_setup\.sql in the Supabase SQL editor/)).length).toBeGreaterThan(0);
  });

  it('shows one plain sentence when the cards cannot load', async () => {
    h.load.mockRejectedValue(new Error('relation "mcp_connections" does not exist'));
    show();
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.map((a) => a.textContent)).toContain('The request could not be completed. Please try again.');
  });
});
