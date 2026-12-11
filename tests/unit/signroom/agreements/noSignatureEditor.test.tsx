// "No signature needed" in the agreement editor: the choice, what it changes in each step, and the send.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import type { Agreement } from '../../../../api/_signroom/shared/types';
import { agreement, clientRow, person, polyfillDom } from './fixtures';

const sr = vi.hoisted(() => {
  const call = vi.fn();
  const state = { client: { call, pdf: vi.fn(), upload: vi.fn() }, workspaceId: 'w' as string | null };
  return { call, state };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
const auth = vi.hoisted(() => ({ user: { userId: 'u1', email: 'sam@example.com', displayName: 'Sam' } }));
const crm = vi.hoisted(() => ({
  companies: { items: [] as unknown[], loading: false, error: null, refresh: async () => {} },
  deals: { items: [] as unknown[], loading: false, error: null, refresh: async () => {} },
  contacts: { items: [] as unknown[], loading: false, error: null, refresh: async () => {} },
}));
const preview = vi.hoisted(() => ({ pdf: vi.fn(async () => new Blob(['%PDF'])) }));

vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => sr.state }));
vi.mock('@/hooks/useCrmHub', () => ({ useCrmCompanies: () => crm.companies, useCrmDeals: () => crm.deals, useCrmContacts: () => crm.contacts }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/services/supabase/config', () => ({ supabase: { storage: {} } }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/signroom/pdfWords', () => ({ readPdfWords: vi.fn() }));
vi.mock('@/components/signroom/billing/brandingPreviewRequest', async (original) => ({
  ...(await original<typeof import('@/components/signroom/billing/brandingPreviewRequest')>()),
  agreementPreviewPdf: preview.pdf,
}));
vi.mock('@/components/signroom/PdfViewer', () => ({
  default: (props: { agreement?: { kind: string; version?: string }; fields?: unknown[] }) => (
    <div data-testid="pdf" data-fields={props.fields?.length ?? 0}>{props.agreement?.kind}:{props.agreement?.version}</div>
  ),
}));

import { AgreementEditorPage } from '@/pages/signroom/AgreementEditor';
import { SignroomError } from '@/services/signroom/client';

let stored: Agreement;
const serve = (overrides: Record<string, (body: Record<string, unknown>) => unknown> = {}) => {
  sr.call.mockImplementation(async (path: string, body?: Record<string, unknown>) => {
    if (overrides[path]) return overrides[path](body ?? {});
    if (path === 'clients') return [clientRow()];
    if (path === `agreements/${stored.id}`) return stored;
    if (path === `agreements/${stored.id}/save`) {
      const { clearFields: _clear, ...saved } = body as Record<string, unknown>;
      stored = { ...stored, ...(saved as Partial<Agreement>), revision: stored.revision + 1 };
      return stored;
    }
    throw new SignroomError('Not found.', 404);
  });
};

const Detail = () => <div>agreement page for {useParams().id}</div>;
const renderEditor = (step = '') => render(
  <MemoryRouter initialEntries={[`/crm/agreements/a1/edit${step ? `?step=${step}` : ''}`]}>
    <Routes>
      <Route path="/crm/agreements/:id" element={<Detail />} />
      <Route path="/crm/agreements/:id/edit" element={<AgreementEditorPage />} />
    </Routes>
  </MemoryRouter>,
);
const posted = (path: string) => sr.call.mock.calls.filter((c) => c[0] === path && c[1] !== undefined).map((c) => c[1]);
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const steps = () => within(screen.getByRole('navigation', { name: 'Steps' })).getAllByRole('button').map((b) => b.textContent?.replace(/^\d/, ''));
const NEEDS = 'Needs the client’s signature';
const NO_SIGNATURE = /No signature needed/;
/** A draft already set to "No signature needed", its PDF ready, with Elena and Tom. */
const toRead = (over: Partial<Agreement> = {}) => agreement({
  needsSignature: false,
  fields: [],
  participants: [
    person('p1', 'Elena Rossi', 'elena@northwind.example', { role: 'copy' }),
    person('p2', 'Tom Okafor', 'tom@northwind.example', { role: 'copy', order: 2 }),
  ],
  ...over,
});

beforeAll(polyfillDom);
beforeEach(() => {
  stored = agreement();
  sr.state.workspaceId = 'w';
  sr.call.mockReset();
  preview.pdf.mockClear();
  Object.values(toast).forEach((fn) => fn.mockReset());
  serve();
});
afterEach(cleanup);

describe('the choice', () => {
  it('shows on the document step and starts on needing the client’s signature', async () => {
    renderEditor();
    const group = await screen.findByRole('radiogroup', { name: 'Signature' });
    expect((within(group).getByRole('radio', { name: NEEDS }) as HTMLInputElement).checked).toBe(true);
    expect((within(group).getByRole('radio', { name: NO_SIGNATURE }) as HTMLInputElement).checked).toBe(false);
    expect(steps()).toEqual(['Document', 'Recipients', 'Fields', 'Review and send']);
    // A draft nobody switched says nothing about it when saved.
    fireEvent.change(screen.getByLabelText('Agreement title'), { target: { value: 'Mutual NDA' } });
    fireEvent.click(button(/Save draft/));
    await waitFor(() => expect(posted('agreements/a1/save')).toHaveLength(1));
    expect(posted('agreements/a1/save')[0]).not.toHaveProperty('needsSignature');
  });

  it('asks first when placed fields would go, then saves the choice and drops the Fields step', async () => {
    renderEditor();
    fireEvent.click(await screen.findByRole('radio', { name: NO_SIGNATURE }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, change it' }));
    await waitFor(() => expect((screen.getByRole('radio', { name: NO_SIGNATURE }) as HTMLInputElement).checked).toBe(true));
    expect(steps()).toEqual(['Document', 'Recipients', 'Review and send']);
    // A written document is made again without the boxes.
    expect(button(/Prepare PDF/)).toBeTruthy();
    fireEvent.click(button(/Save draft/));
    await waitFor(() => expect(posted('agreements/a1/save')).toHaveLength(1));
    expect(posted('agreements/a1/save')[0]).toMatchObject({ needsSignature: false, fields: [], clearFields: true });
  });

  it('keeps everything when the question is answered no', async () => {
    renderEditor();
    fireEvent.click(await screen.findByRole('radio', { name: NO_SIGNATURE }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect((screen.getByRole('radio', { name: NEEDS }) as HTMLInputElement).checked).toBe(true);
    expect(steps()).toContain('Fields');
  });

  it('draws the preview without the client’s boxes', async () => {
    stored = toRead();
    renderEditor();
    await waitFor(() => expect(preview.pdf).toHaveBeenCalled());
    expect(preview.pdf.mock.calls.at(-1)).toEqual(['w', 'a1', expect.objectContaining({ needsSignature: false })]);
  });

  it('an old link to the Fields step opens the document instead', async () => {
    stored = toRead();
    renderEditor('fields');
    expect(await screen.findByRole('radiogroup', { name: 'Signature' })).toBeTruthy();
    expect(screen.queryByText(/A place for every signature/)).toBeNull();
  });
});

describe('the recipients', () => {
  it('everyone gets the document: no roles, no signing order, and the gate asks for one person', async () => {
    stored = toRead();
    renderEditor('recipients');
    expect(await screen.findByRole('heading', { name: 'Who gets it?' })).toBeTruthy();
    expect(screen.getByText('Everyone here gets the PDF by email. No signature is asked for.')).toBeTruthy();
    expect(screen.queryByLabelText('Role')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Sign in order/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Elena Rossi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tom Okafor' }));
    fireEvent.click(button(/Save and continue/));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Add at least one person with an email address.'));
  });

  it('a copy-only list is enough to move on', async () => {
    stored = toRead();
    renderEditor('recipients');
    fireEvent.click(await screen.findByRole('button', { name: /Save and continue/ }));
    expect(await screen.findByRole('button', { name: /Send to read/ })).toBeTruthy();
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('sending to read', () => {
  it('says plainly that no signature is asked for, asks first, then sends', async () => {
    stored = toRead();
    serve({ 'agreements/a1/send': () => ({ ...stored, status: 'Completed', completedAt: '2026-12-08T10:00:00.000Z' }) });
    renderEditor('review');
    const send = await screen.findByRole('button', { name: /Send to read/ }) as HTMLButtonElement;
    // Nothing to sign, so no deadline, no reminders and no signing confirmation.
    expect(screen.queryByText(/ordinary agreement without special execution requirements/)).toBeNull();
    expect(screen.queryByLabelText(/Signing deadline/)).toBeNull();
    expect(screen.queryByLabelText('Repeat reminders')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Send reminders automatically/ })).toBeNull();
    expect(screen.getAllByText('Gets the PDF')).toHaveLength(2);
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    const dialog = await screen.findByRole('alertdialog', { name: 'Send this document to read?' });
    expect(dialog.textContent).toContain('Elena Rossi, Tom Okafor');
    expect(dialog.textContent).toContain('No signature is asked for.');
    expect(posted('agreements/a1/send')).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, send it' }));
    expect(await screen.findByText('agreement page for a1')).toBeTruthy();
    expect(posted('agreements/a1/send')[0]).toMatchObject({ revision: 3, attachPdf: true });
    expect(toast.success).toHaveBeenCalledWith('Sent. Everyone gets the PDF by email. No signature is asked for.');
  });

  it('does not send while the email still asks the person to sign', async () => {
    stored = toRead({ message: 'Hello Elena,\n\nPlease review and sign online. Once you have signed, please arrange payment.' });
    renderEditor('review');
    await screen.findByRole('button', { name: /Send to read/ });
    const list = within(screen.getByText('Before you can send').parentElement as HTMLElement).getAllByRole('listitem').map((li) => li.textContent);
    expect(list).toEqual(['Your email asks the person to sign, but this document needs no signature. Change the subject or the message on the Recipients step.']);
    expect(button(/Send to read/).disabled).toBe(true);
  });

  it('says so right under the message, where it is changed', async () => {
    stored = toRead({ message: 'Please review and sign online.' });
    renderEditor('recipients');
    const warning = await screen.findByRole('alert');
    expect(warning.textContent).toBe('This email asks the person to sign, but this document needs no signature. Change it, or use Write with AI to write it again.');
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello Elena,\n\nThe welcome pack is attached.' } });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('lists what still stops it, in plain words', async () => {
    stored = toRead({ participants: [] });
    renderEditor('review');
    await screen.findByRole('button', { name: /Send to read/ });
    const list = within(screen.getByText('Before you can send').parentElement as HTMLElement).getAllByRole('listitem').map((li) => li.textContent);
    expect(list).toEqual(['Add at least one person with an email address.']);
    expect(button(/Send to read/).disabled).toBe(true);
  });
});
