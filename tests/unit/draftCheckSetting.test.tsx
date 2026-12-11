// The switch "Check AI drafts for unsupported claims" on the Email settings
// tab: one workspace's own, on until an owner or admin turns it off (it costs
// nothing extra), with the owner's words about what the business offers.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), internals: { visible: false } }));
vi.mock('@/services/drafts', () => ({ getDraftCheckSettings: h.get, saveDraftCheckSettings: h.save }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals.visible }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { DraftCheckSetting } from '@/components/email/DraftCheckSetting';

const NAME = 'Check AI drafts for unsupported claims';

beforeEach(() => {
  h.get.mockReset();
  h.save.mockReset();
  h.get.mockResolvedValue({ ready: true, enabled: true, offer: '', sources: [] });
  h.internals.visible = false;
});
afterEach(cleanup);

describe('the switch: Check AI drafts for unsupported claims', () => {
  it('is on from the start, and says that it costs no extra credits and never stops a send', async () => {
    render(<DraftCheckSetting workspaceId="ws-1" isAdmin />);
    const toggle = await screen.findByRole('switch', { name: NAME });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(h.get).toHaveBeenCalledWith('ws-1');
    expect(screen.getByText(/It costs no extra credits/)).toBeTruthy();
    expect(screen.getByText(/never changes a draft and never stops you sending/)).toBeTruthy();
  });

  it('says drafts are not checked while nothing is on record about the business', async () => {
    render(<DraftCheckSetting workspaceId="ws-1" isAdmin />);
    expect(await screen.findByText(/Nothing is on record yet, so drafts are not checked/)).toBeTruthy();
  });

  it('keeps what the business offers, written by an owner or admin', async () => {
    h.save.mockResolvedValue({ ready: true, enabled: true, offer: 'Northwind Studio builds websites from £2,000.', sources: ['Your notes here'] });
    render(<DraftCheckSetting workspaceId="ws-1" isAdmin />);
    const box = await screen.findByLabelText('What your business offers');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.change(box, { target: { value: 'Northwind Studio builds websites from £2,000.' } });
    fireEvent.click(save);
    expect(h.save).toHaveBeenCalledWith('ws-1', { offer: 'Northwind Studio builds websites from £2,000.' });
    await waitFor(() => expect(screen.queryByText(/Nothing is on record yet/)).toBeNull());
  });

  it('names the other facts it uses', async () => {
    h.get.mockResolvedValue({ ready: true, enabled: true, offer: 'Websites.', sources: ['Your notes here', 'Social autopilot: your website', 'The briefs of your agents'] });
    render(<DraftCheckSetting workspaceId="ws-1" isAdmin />);
    expect(await screen.findByText('Also used: Social autopilot: your website; The briefs of your agents.')).toBeTruthy();
  });

  it('is turned off by an owner or admin, and goes back when it could not be saved', async () => {
    h.save.mockRejectedValue(new Error('Could not reach the server.'));
    render(<DraftCheckSetting workspaceId="ws-1" isAdmin />);
    fireEvent.click(await screen.findByRole('switch', { name: NAME }));
    expect(h.save).toHaveBeenCalledWith('ws-1', { enabled: false });
    await waitFor(() => expect(screen.getByRole('switch', { name: NAME }).getAttribute('aria-checked')).toBe('true'));
  });

  it('shows a member whether it is on, with no switch and no box to write in', async () => {
    h.get.mockResolvedValue({ ready: true, enabled: true, offer: 'Websites.', sources: ['Your notes here'] });
    render(<DraftCheckSetting workspaceId="ws-1" isAdmin={false} />);
    expect(await screen.findByText(/It is on for this workspace/)).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('shows a customer nothing before the database has the tables; the people who run the site see which file to run', async () => {
    h.get.mockResolvedValue({ ready: false, enabled: false, offer: '', sources: [] });
    const first = render(<DraftCheckSetting workspaceId="ws-1" isAdmin />);
    await waitFor(() => expect(h.get).toHaveBeenCalled());
    expect(first.container.textContent).toBe('');
    first.unmount();
    h.internals.visible = true;
    render(<DraftCheckSetting workspaceId="ws-1" isAdmin />);
    expect(await screen.findByText(/280_ai_drafts\.sql/)).toBeTruthy();
  });

  it('shows nothing when the setting cannot be read', async () => {
    h.get.mockRejectedValue(new Error('down'));
    const { container } = render(<DraftCheckSetting workspaceId="ws-1" isAdmin />);
    await waitFor(() => expect(h.get).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
