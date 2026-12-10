import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({
  listOpenTasks: vi.fn(),
  listUpcomingTasks: vi.fn(),
  completeTask: vi.fn(),
  isOwner: false,
  inApp: true,
}));
vi.mock('@/services/supabase/sequenceTasks', async () => {
  const real = await vi.importActual<typeof import('@/services/supabase/sequenceTasks')>('@/services/supabase/sequenceTasks');
  return { ...real, listOpenTasks: h.listOpenTasks, listUpcomingTasks: h.listUpcomingTasks, completeTask: h.completeTask };
});
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ isOwner: h.isOwner }) }));
vi.mock('@/hooks/useCalling', () => ({ useCalling: () => ({ setup: { configured: true }, inApp: h.inApp, mayCall: true, mayListen: true, seesAll: false }) }));
vi.mock('@/components/crmHub/CallDialog', () => ({ CallDialog: ({ open, name }: { open: boolean; name: string }) => (open ? <div>Calling {name}</div> : null) }));
vi.mock('@/components/email/RichTextEditor', () => ({
  RichTextEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Email body" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { TasksTab } from '@/components/email/TasksTab';

const today = new Date();
const task = (over: Record<string, unknown> = {}) => ({
  id: 't1', sequenceId: 's1', sequenceName: 'Autumn outreach', enrollmentId: 'e1', stepIndex: 1, kind: 'call',
  assignedTo: 'u1', dueAt: today, note: 'Ask about the launch', personName: 'Sam', personEmail: 'sam@northwind.example',
  contactId: 'c1', phone: '+44 20 7946 0000', linkedinUrl: null, mergeData: { first_name: 'Sam' },
  stepSubject: '', stepBody: '<p>Hi {{first_name}}</p>', firstSubject: 'Hello from Northwind', ...over,
});

beforeEach(() => {
  h.listOpenTasks.mockReset();
  h.listUpcomingTasks.mockReset().mockResolvedValue([]);
  h.completeTask.mockReset().mockResolvedValue('done');
  h.isOwner = false;
  h.inApp = true;
});
afterEach(cleanup);

const show = () => render(<MemoryRouter><TasksTab orgId="o1" workspaceId="w1" /></MemoryRouter>);

describe('the Tasks tab', () => {
  it('lists what is due today, with the step\'s note', async () => {
    h.listOpenTasks.mockResolvedValue([task()]);
    show();
    expect(await screen.findByText('Sam')).toBeTruthy();
    expect(screen.getByText('Ask about the launch')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Today/ })).toBeTruthy();
    expect(h.listOpenTasks).toHaveBeenCalledWith({ orgId: 'o1', workspaceId: 'w1', userId: 'u1', everyone: false });
  });

  it('opens the call window for a call, and moves on when marked done', async () => {
    h.listOpenTasks.mockResolvedValue([task()]);
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Call Sam' }));
    expect(screen.getByText('Calling Sam')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    await waitFor(() => expect(h.completeTask).toHaveBeenCalledWith('t1', 'done', expect.anything()));
  });

  it('skips a task', async () => {
    h.listOpenTasks.mockResolvedValue([task({ kind: 'todo' })]);
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(h.completeTask).toHaveBeenCalledWith('t1', 'skipped', expect.anything()));
  });

  it('writes a manual email, asks before sending, and sends what was written', async () => {
    h.listOpenTasks.mockResolvedValue([task({ kind: 'manual_email' })]);
    h.completeTask.mockResolvedValue('sent');
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Write & send' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText('Subject') as HTMLInputElement).value).toBe('Re: Hello from Northwind');
    expect((within(dialog).getByLabelText('Email body') as HTMLTextAreaElement).value).toBe('<p>Hi Sam</p>');
    fireEvent.change(within(dialog).getByLabelText('Email body'), { target: { value: '<p>Hi Sam, one more idea.</p>' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(h.completeTask).not.toHaveBeenCalled();
    expect(await screen.findByText('Send this email?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Yes, send it/ }));
    await waitFor(() => expect(h.completeTask).toHaveBeenCalledWith('t1', 'sent', {
      subject: 'Re: Hello from Northwind', bodyHtml: '<p>Hi Sam, one more idea.</p>', note: '',
    }));
  });

  it('opens LinkedIn only as a link the person follows', async () => {
    h.listOpenTasks.mockResolvedValue([task({ kind: 'linkedin', personName: 'Priya Nair', linkedinUrl: null })]);
    show();
    const link = await screen.findByRole('link', { name: 'Open LinkedIn' });
    expect(link.getAttribute('href')).toBe('https://www.linkedin.com/search/results/people/?keywords=Priya%20Nair');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('shows ten tasks of a part at a time, with no day to choose, and still counts them all', async () => {
    h.listOpenTasks.mockResolvedValue(Array.from({ length: 12 }, (_, i) => task({
      id: `t${i}`, personName: `Person ${String(i + 1).padStart(2, '0')}`, personEmail: `p${i}@northwind.example`,
    })));
    h.listUpcomingTasks.mockResolvedValue(Array.from({ length: 12 }, (_, i) => ({
      enrollmentId: `e${i}`, sequenceName: 'Autumn outreach', stepIndex: 2, kind: 'todo',
      dueAt: new Date(Date.now() + (i + 2) * 86_400_000), personName: `Later ${String(i + 1).padStart(2, '0')}`, personEmail: `l${i}@northwind.example`,
    })));
    show();
    await screen.findByText('Person 01');
    expect(screen.getByRole('heading', { name: 'Today (12)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Coming up (12)' })).toBeTruthy();
    expect(screen.queryByLabelText('Show a day')).toBeNull();
    const today = () => screen.queryAllByText(/^Person \d\d$/).map((el) => el.textContent);
    expect(today()).toHaveLength(10);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Pages of tasks for today' })).getByRole('button', { name: /Next/ }));
    expect(today()).toHaveLength(2);
    const later = within(screen.getByRole('navigation', { name: 'Pages of tasks coming up' }));
    expect(screen.getAllByText(/· Later \d\d$/)).toHaveLength(10);
    fireEvent.click(later.getByRole('button', { name: /Next/ }));
    expect(screen.getAllByText(/· Later \d\d$/)).toHaveLength(2);
  });

  it('lets the owner see everybody\'s tasks', async () => {
    h.isOwner = true;
    h.listOpenTasks.mockResolvedValue([]);
    show();
    fireEvent.click(await screen.findByRole('button', { name: "Everyone's" }));
    await waitFor(() => expect(h.listOpenTasks).toHaveBeenLastCalledWith({ orgId: 'o1', workspaceId: 'w1', userId: 'u1', everyone: true }));
  });
});
