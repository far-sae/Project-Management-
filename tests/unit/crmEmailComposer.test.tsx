// Writing an email the CRM sends: start from a template, write it yourself, or let AI write it,
// and keep what you wrote as a template for next time.
import React, { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  templates: [] as unknown[],
  created: [] as unknown[],
  ai: vi.fn(),
}));

vi.mock('@/services/supabase/crmHub/emailTemplates', () => ({
  listEmailTemplates: vi.fn(async () => h.templates),
  createEmailTemplate: vi.fn(async (scope: unknown, input: { name: string; subject: string; body: string }) => {
    h.created.push({ scope, input });
    return { id: 't-new', kind: 'invoice', workspaceId: 'w', organizationId: 'o', updatedAt: new Date(), ...input };
  }),
}));
vi.mock('@/services/signroom/client', () => ({ signroomClient: () => ({ call: h.ai }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { EmailComposer, startEmail } from '@/components/crmHub/EmailComposer';
import { fillTemplate, leftBlanks, READ_EMAIL, unfillTemplate } from '@/lib/crmEmailTemplates';
import { stubBrowser } from './signroom/billing/fixtures';

const VALUES = { name: 'Northwind Studio', contact: 'Elena Rossi', number: 'INV-0007', total: '£1,800.00', due_date: '1 Dec 2026', company: 'Sam Studio' };

const Harness: React.FC = () => {
  const [email, setEmail] = useState(() => startEmail('invoice', VALUES));
  return (
    <MemoryRouter>
      <EmailComposer kind="invoice" workspaceId="w" values={VALUES} value={email} onChange={setEmail} />
      <output data-testid="now">{JSON.stringify(email)}</output>
    </MemoryRouter>
  );
};
const now = () => JSON.parse(screen.getByTestId('now').textContent ?? '{}') as { subject: string; body: string };

beforeEach(() => {
  stubBrowser();
  h.templates = [
    { id: 't1', kind: 'invoice', workspaceId: 'w', organizationId: 'o', name: 'Friendly', subject: 'Your invoice {{number}}', body: 'Hi {{contact}}, {{total}} by {{due_date}}. {{po_number}}', updatedAt: new Date() },
  ];
  h.created = [];
  h.ai.mockReset();
});
afterEach(cleanup);

describe('the fill-in words', () => {
  it('fills what is known and leaves the rest showing', () => {
    expect(fillTemplate('Hi {{contact}}, ref {{po_number}}', VALUES)).toBe('Hi Elena Rossi, ref {{po_number}}');
    expect(leftBlanks('a {{x}} b {{x}} {{y}}')).toEqual(['{{x}}', '{{y}}']);
  });

  it('turns known values back into fill-in words, the longest first, never very short ones', () => {
    expect(unfillTemplate('Northwind Studio owes £1,800.00', { ...VALUES, name: 'Northwind Studio', short: 'No' }))
      .toBe('{{name}} owes {{total}}');
  });
});

describe('writing an email', () => {
  it('starts with ready words for the kind, filled in', () => {
    render(<Harness />);
    expect(now().subject).toBe('Invoice INV-0007 from Sam Studio');
    expect(now().body).toContain('Hello Elena Rossi');
    expect(now().body).toContain('£1,800.00');
  });

  it('can be changed by hand', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Hello' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'My own words' } });
    expect(now()).toEqual({ subject: 'Hello', body: 'My own words' });
  });

  it('uses a chosen template, filled in, and says what is still to fill', async () => {
    render(<Harness />);
    const picker = await screen.findByRole('combobox', { name: 'Template' });
    await waitFor(() => expect((picker as HTMLButtonElement).disabled).toBe(false));
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Friendly' }), { key: 'Enter' });
    expect(now()).toEqual({ subject: 'Your invoice INV-0007', body: 'Hi Elena Rossi, £1,800.00 by 1 Dec 2026. {{po_number}}' });
    expect(screen.getByText(/Still to fill in: \{\{po_number\}\}/)).toBeTruthy();
  });

  it('lets AI write it from a short note, and says to read it first', async () => {
    h.ai.mockResolvedValue({ subject: 'Invoice INV-0007', message: 'Dear Elena, here is your invoice.' });
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Write with AI' }));
    fireEvent.change(screen.getByLabelText('What should it say? (optional)'), { target: { value: 'thank them for the project' } });
    fireEvent.click(screen.getByRole('button', { name: 'Write it' }));
    await waitFor(() => expect(now().body).toBe('Dear Elena, here is your invoice.'));
    expect(h.ai).toHaveBeenCalledWith('ai/email', expect.objectContaining({ kind: 'invoice', instructions: 'thank them for the project', facts: VALUES }));
    expect(screen.getByText(/Written by AI\. Read it before you send it\./)).toBeTruthy();
  });

  it('for a document only to read: its own starting words, and AI is told what it is', async () => {
    h.templates = [{ id: 't2', kind: 'agreement', workspaceId: 'w', organizationId: 'o', name: 'Formal', subject: 'S', body: 'B', updatedAt: new Date() }];
    h.ai.mockResolvedValue({ subject: 'Welcome pack', message: 'Hello Elena, the pack is attached.' });
    const ToRead: React.FC = () => {
      const [email, setEmail] = useState({ subject: '', body: '' });
      return (
        <MemoryRouter>
          <EmailComposer
            kind="agreement" aiKind="document" start={READ_EMAIL} workspaceId="w"
            values={{ name: 'Elena Rossi', title: 'Welcome pack', company: 'Sam Studio' }} value={email} onChange={setEmail}
          />
          <output data-testid="now">{JSON.stringify(email)}</output>
        </MemoryRouter>
      );
    };
    render(<ToRead />);
    const picker = await screen.findByRole('combobox', { name: 'Template' });
    await waitFor(() => expect((picker as HTMLButtonElement).disabled).toBe(false));
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Formal' }), { key: 'Enter' });
    expect(now()).toEqual({ subject: 'S', body: 'B' });
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'No template' }), { key: 'Enter' });
    expect(now().subject).toBe('For you to read: Welcome pack');
    expect(now().body).toContain('Hello Elena Rossi');
    expect(now().body).not.toMatch(/sign/i);

    fireEvent.click(screen.getByRole('button', { name: 'Write with AI' }));
    fireEvent.click(screen.getByRole('button', { name: 'Write it' }));
    await waitFor(() => expect(now().body).toBe('Hello Elena, the pack is attached.'));
    expect(h.ai).toHaveBeenCalledWith('ai/email', expect.objectContaining({ kind: 'document' }));
  });

  it('keeps what was written as a template, with the names and amounts turned back into fill-in words', async () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Thanks Elena Rossi for INV-0007.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as template' }));
    const box = within(screen.getByRole('group', { name: 'Save as template' }));
    fireEvent.change(box.getByLabelText('Template name'), { target: { value: 'Short' } });
    fireEvent.click(box.getByRole('button', { name: 'Save template' }));
    await waitFor(() => expect(h.created).toHaveLength(1));
    expect(h.created[0]).toEqual({
      scope: { workspaceId: 'w', kind: 'invoice' },
      input: { name: 'Short', subject: 'Invoice {{number}} from {{company}}', body: 'Thanks {{contact}} for {{number}}.' },
    });
  });
});
