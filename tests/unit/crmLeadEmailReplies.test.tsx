// The CRM inbox: answers to the emails written on a lead's page, kept apart
// from the Email area's replies to campaigns and sequences.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

type Answer = { data: unknown[] | null; error: null | { code?: string; message: string } };

const h = vi.hoisted(() => ({
  tables: {} as Record<string, unknown[]>,
  errors: {} as Record<string, { code?: string; message: string }>,
  asked: [] as Array<{ table: string; filters: string[] }>,
}));

vi.mock('@/services/supabase/config', () => ({
  supabase: {
    from: (table: string) => {
      const call = { table, filters: [] as string[] };
      h.asked.push(call);
      const rows = () => (h.tables[table] ?? []) as Array<Record<string, unknown>>;
      const answer = (): Answer => (h.errors[table] ? { data: null, error: h.errors[table] } : { data: rows(), error: null });
      const link: Record<string, unknown> = {
        select: () => link,
        eq: (c: string, v: unknown) => { call.filters.push(`${c}=${String(v)}`); return link; },
        in: (c: string, v: unknown[]) => { call.filters.push(`${c} in ${v.join(',')}`); return link; },
        order: () => link,
        limit: () => link,
        maybeSingle: async () => (h.errors[table] ? { data: null, error: h.errors[table] } : { data: rows()[0] ?? null, error: null }),
        then: (ok: (v: Answer) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(answer()).then(ok, bad),
      };
      return link;
    },
  },
}));

import { listLeadEmailReplies, loadLeadEmailReply } from '@/services/supabase/crmHub/leadEmailReplies';
import { RepliesTab } from '@/components/email/RepliesTab';

const seed = () => {
  h.tables = {
    crm_email_replies: [
      {
        id: 'r1', lead_email_id: 'le1', contact_id: 'lead-1', account_id: 'box1', address: 'elena@northwind.example',
        subject: 'Re: Your website', body_text: 'Hi Sam,\n\nTuesday works.\n\nElena', received_at: '2026-11-27T10:00:00Z', created_at: '2026-11-27T10:02:00Z',
      },
    ],
    crm_lead_emails: [
      { id: 'le1', subject: 'Your website', body_text: 'Hello Elena,\n\nHere is the plan.', to_email: 'elena@northwind.example', sent_at: '2026-11-26T09:00:00Z' },
    ],
    crm_contacts: [{ id: 'lead-1', first_name: 'Elena', last_name: 'Rossi' }],
    email_accounts: [{ id: 'box1', label: 'Sales', from_email: 'sales@studio.example' }],
  };
};

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => { h.tables = {}; h.errors = {}; h.asked.length = 0; });
afterEach(cleanup);

describe('answers to lead emails', () => {
  it('lists the answers of the workspace with the lead, what they answered and the mailbox', async () => {
    seed();
    const rows = await listLeadEmailReplies('org-1', 'ws-1');
    expect(rows).toEqual([
      expect.objectContaining({
        id: 'r1', messageId: 'le1', who: 'Elena Rossi', address: 'elena@northwind.example', automatic: false,
        answered: 'your email', subject: 'Your website', mailbox: 'Sales (sales@studio.example)', contactId: 'lead-1',
      }),
    ]);
    expect(rows[0].at.toISOString()).toBe('2026-11-27T10:00:00.000Z');
    expect(h.asked.find((c) => c.table === 'crm_email_replies')?.filters).toEqual(['organization_id=org-1', 'workspace_id=ws-1']);
    // Never the Email area's replies.
    expect(h.asked.map((c) => c.table)).not.toContain('email_inbox_events');
  });

  it('is an empty list, not a fault, on a database that cannot keep them yet', async () => {
    h.errors = { crm_email_replies: { code: 'PGRST205', message: "Could not find the table 'public.crm_email_replies' in the schema cache" } };
    expect(await listLeadEmailReplies('org-1', 'ws-1')).toEqual([]);
  });

  it('passes on any other refusal', async () => {
    h.errors = { crm_email_replies: { message: 'permission denied for table crm_email_replies' } };
    await expect(listLeadEmailReplies('org-1', 'ws-1')).rejects.toMatchObject({ message: 'permission denied for table crm_email_replies' });
  });

  it('still lists an answer whose lead name or mailbox cannot be read', async () => {
    seed();
    h.errors = { crm_contacts: { message: 'no' }, email_accounts: { message: 'no' } };
    expect((await listLeadEmailReplies('org-1', 'ws-1'))[0]).toMatchObject({ who: 'elena@northwind.example', mailbox: null });
  });

  it('reads one answer in full with the email it answered', async () => {
    seed();
    const full = await loadLeadEmailReply('r1', 'le1');
    expect(full).toEqual({
      reply: { subject: 'Re: Your website', body: 'Hi Sam,\n\nTuesday works.\n\nElena' },
      sent: { to: 'elena@northwind.example', subject: 'Your website', body: 'Hello Elena,\n\nHere is the plan.', sentAt: new Date('2026-11-26T09:00:00Z') },
    });
  });
});

describe('the CRM inbox list', () => {
  const show = () => render(<MemoryRouter><RepliesTab orgId="org-1" workspaceId="ws-1" source="crm" /></MemoryRouter>);

  it('lists answers to lead emails with a way to the lead, and none of the Email area\'s', async () => {
    seed();
    show();
    const row = (await screen.findByText('Elena Rossi')).closest('li') as HTMLElement;
    expect(row.textContent).toContain('answered your email: “Your website”');
    expect(within(row).getByRole('link', { name: 'Open lead' }).getAttribute('href')).toBe('/crm/contacts/lead-1');
    expect(screen.getByRole('heading', { name: 'Answers to your lead emails' })).toBeTruthy();
    expect(h.asked.map((c) => c.table)).not.toContain('email_inbox_events');
  });

  it('opens an answer in full, with the email it answered', async () => {
    seed();
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Read the reply from Elena Rossi' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reply from Elena Rossi' });
    expect(await within(dialog).findByText(/Tuesday works/)).toBeTruthy();
    expect(within(dialog).getByText(/Here is the plan/)).toBeTruthy();
  });

  it('is calm and empty before anything can be kept', async () => {
    h.errors = { crm_email_replies: { code: '42P01', message: 'relation "public.crm_email_replies" does not exist' } };
    show();
    expect(await screen.findByText('No answers yet.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.body.textContent).not.toMatch(/relation|crm_email_replies|migration|SQL/i);
  });
});
