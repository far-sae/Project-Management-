// Settings → Contact us: a short message to support. Send asks first, as
// every send in the app does; then "Thank you. We will reply by email."
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ info: vi.fn(), send: vi.fn() }));

vi.mock('@/services/supabase/config', () => ({ supabase: {} }));
vi.mock('@/services/connectors', async (real) => ({
  ...(await real<typeof import('@/services/connectors')>()),
  loadSupportInfo: h.info,
  sendSupportMessage: h.send,
}));

import { SupportTab } from '@/components/settings/SupportTab';

const show = () => render(<MemoryRouter><SupportTab name="Mia Member" email="mia@team.test" organization="Northwind" /></MemoryRouter>);
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  h.info.mockReset().mockResolvedValue({ email: 'help@taskcalendar.test' });
  h.send.mockReset().mockResolvedValue({ ok: true, message: 'Thank you. We will reply by email.' });
});
afterEach(cleanup);

describe('Contact us', () => {
  it('fills the name and email from the account, and shows the support address and the links', async () => {
    show();
    expect((screen.getByLabelText('Your name') as HTMLInputElement).value).toBe('Mia Member');
    expect((screen.getByLabelText('We reply to') as HTMLInputElement).value).toBe('mia@team.test');
    expect(await screen.findByRole('link', { name: 'help@taskcalendar.test' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe('/terms');
    expect(screen.getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy');
  });

  it('asks "Send this message?" first, sends nothing on Back, and sends on yes', async () => {
    show();
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    type('Subject', 'Cannot add a task');
    type('Message', 'When I press Add nothing happens.');
    type(/What page were you on/, 'Project board');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(screen.getByText('Send this message?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(h.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(h.send).toHaveBeenCalledWith({ subject: 'Cannot add a task', message: 'When I press Add nothing happens.', page: 'Project board', name: 'Mia Member', organization: 'Northwind' }));
    expect(await screen.findByText('Thank you. We will reply by email.')).toBeTruthy();
  });

  it('says in plain words when it could not be sent, and keeps what was written', async () => {
    h.send.mockRejectedValue(new Error('You have sent 5 messages in the last hour. Please wait 12 minutes and try again.'));
    show();
    type('Subject', 'Hi');
    type('Message', 'Question');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, send it' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe('Hi');
  });
});
