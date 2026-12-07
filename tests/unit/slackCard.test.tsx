// Settings → Connectors: the Slack card. What is connected, Connect for the
// owner, the command to type, and the Slack app's set-up steps for the people
// who run the site only.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { setInternalsVisible } from '@/lib/publicError';

const h = vi.hoisted(() => ({ status: vi.fn(), start: vi.fn(), cut: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@/services/supabase/config', () => ({ supabase: {} }));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/connectors', async (real) => ({
  ...(await real<typeof import('@/services/connectors')>()),
  loadSlackStatus: h.status,
  slackConnectAddress: h.start,
  disconnectSlack: h.cut,
}));

import { SlackCard } from '@/components/settings/connectors/SlackCard';
import { ConnectorsError } from '@/services/connectors';

const ORG = '11111111-1111-4111-8111-111111111111';
const show = () => render(<SlackCard orgId={ORG} />);

beforeEach(() => {
  h.status.mockReset().mockResolvedValue({ ready: true, connected: false, mayManage: true, command: '/taskcalendar' });
  h.start.mockReset();
  h.cut.mockReset().mockResolvedValue(undefined);
  setInternalsVisible(false);
});
afterEach(cleanup);

describe('the Slack card', () => {
  it('offers Connect to the owner when nothing is connected', async () => {
    show();
    expect(await screen.findByRole('button', { name: 'Connect Slack' })).toBeTruthy();
    expect(screen.getByText('Not connected')).toBeTruthy();
  });

  it('tells a member that the owner or an admin connects it, with no button', async () => {
    h.status.mockResolvedValue({ ready: true, connected: false, mayManage: false, command: '/taskcalendar' });
    show();
    expect(await screen.findByText('The owner or an admin of your organisation can connect Slack.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect Slack' })).toBeNull();
  });

  it('shows what is connected, the channel and the command to type', async () => {
    h.status.mockResolvedValue({ ready: true, connected: true, team: 'Northwind', channel: { id: 'C2', name: 'projects' }, mayManage: true, command: '/taskcalendar' });
    show();
    expect(await screen.findByText('Connected')).toBeTruthy();
    expect(screen.getByText('Northwind')).toBeTruthy();
    expect(screen.getByText('#projects')).toBeTruthy();
    expect(screen.getByText('/taskcalendar add <task> in <project>')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Slack' }));
    await waitFor(() => expect(h.cut).toHaveBeenCalledWith(ORG));
  });

  it('hides the Slack app set-up steps from customers, and shows them to the people who run the site', async () => {
    const first = show();
    await screen.findByRole('button', { name: 'Connect Slack' });
    expect(screen.queryByRole('region', { name: 'Setting up the Slack app' })).toBeNull();
    expect(screen.queryByText(/SLACK_SIGNING_SECRET/)).toBeNull();
    first.unmount();
    setInternalsVisible(true);
    show();
    const steps = await screen.findByRole('region', { name: 'Setting up the Slack app' });
    expect(steps.textContent).toContain('SLACK_SIGNING_SECRET');
    expect(steps.textContent).toContain('/functions/v1/slack-events');
    expect(steps.textContent).toContain('Only you see this');
  });

  it('says one plain sentence to a customer when Slack is not switched on for the site', async () => {
    h.start.mockRejectedValue(new ConnectorsError('Connecting Slack is not switched on yet.', 500, true));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Connect Slack' }));
    expect(await screen.findByText('Connecting Slack is not switched on yet.')).toBeTruthy();
    expect(screen.queryByText(/SLACK_/)).toBeNull();
  });
});
