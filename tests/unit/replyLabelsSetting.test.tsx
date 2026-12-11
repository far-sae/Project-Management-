// The switch "Label replies with AI" on the Email settings tab: one workspace's
// own, off until an owner or admin turns it on, with what a label costs.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  internals: { visible: false },
  costs: { ai_short: 2 } as Record<string, number> | null,
}));
vi.mock('@/services/replyLabels', () => ({ getReplyLabelSettings: h.get, saveReplyLabelSettings: h.save }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: h.costs ? { costs: h.costs } : null, drop: null, refresh: () => undefined }) }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals.visible }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { ReplyLabelsSetting } from '@/components/email/ReplyLabelsSetting';

beforeEach(() => {
  h.get.mockReset();
  h.save.mockReset();
  h.get.mockResolvedValue({ ready: true, enabled: false });
  h.internals.visible = false;
  h.costs = { ai_short: 2 };
});
afterEach(cleanup);

describe('the switch: Label replies with AI', () => {
  it('is off until somebody turns it on, and says what one reply costs', async () => {
    render(<ReplyLabelsSetting workspaceId="ws-1" isAdmin />);
    const toggle = await screen.findByRole('switch', { name: 'Label replies with AI' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(h.get).toHaveBeenCalledWith('ws-1');
    expect(screen.getByText(/Each reply costs 2 credits/)).toBeTruthy();
    expect(screen.getByText(/Automatic answers cost nothing/)).toBeTruthy();
    expect(screen.getByText(/The AI never sends an email/)).toBeTruthy();
  });

  it('is turned on by an owner or admin, for this workspace', async () => {
    h.save.mockResolvedValue({ ready: true, enabled: true });
    render(<ReplyLabelsSetting workspaceId="ws-1" isAdmin />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Label replies with AI' }));
    expect(h.save).toHaveBeenCalledWith('ws-1', true);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Label replies with AI' }).getAttribute('aria-checked')).toBe('true'));
  });

  it('goes back when it could not be saved', async () => {
    h.save.mockRejectedValue(new Error('Could not reach the server.'));
    render(<ReplyLabelsSetting workspaceId="ws-1" isAdmin />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Label replies with AI' }));
    await waitFor(() => expect(h.save).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Label replies with AI' }).getAttribute('aria-checked')).toBe('false'));
  });

  it('shows a member whether it is on, with no switch', async () => {
    h.get.mockResolvedValue({ ready: true, enabled: true });
    render(<ReplyLabelsSetting workspaceId="ws-1" isAdmin={false} />);
    expect(await screen.findByText(/It is on for this workspace/)).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText(/Only an owner or admin can change this/)).toBeTruthy();
  });

  it('says nothing about the price when it is not known', async () => {
    h.costs = null;
    render(<ReplyLabelsSetting workspaceId="ws-1" isAdmin />);
    await screen.findByRole('switch', { name: 'Label replies with AI' });
    expect(screen.getByText(/Each reply uses credits/)).toBeTruthy();
  });

  it('shows a customer nothing before it is set up, and the people who run the site what to run', async () => {
    h.get.mockResolvedValue({ ready: false, enabled: false });
    const first = render(<ReplyLabelsSetting workspaceId="ws-1" isAdmin />);
    await waitFor(() => expect(h.get).toHaveBeenCalled());
    await waitFor(() => expect(first.container.textContent).toBe(''));
    cleanup();
    h.internals.visible = true;
    render(<ReplyLabelsSetting workspaceId="ws-1" isAdmin />);
    expect(await screen.findByText(/276_email_reply_labels\.sql/)).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('shows nothing when the setting cannot be read', async () => {
    h.get.mockRejectedValue(new Error('Failed to fetch'));
    const view = render(<ReplyLabelsSetting workspaceId="ws-1" isAdmin />);
    await waitFor(() => expect(h.get).toHaveBeenCalled());
    await waitFor(() => expect(view.container.textContent).toBe(''));
  });
});
