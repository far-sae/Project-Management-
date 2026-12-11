// The four-step draft editor: autosave, the steps, the upload, and the gate on sending.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import type { Agreement } from '../../../../api/_signroom/shared/types';
import { agreement, clientRow, field, person, polyfillDom } from './fixtures';

const sr = vi.hoisted(() => {
  const call = vi.fn();
  const state = { client: { call, pdf: vi.fn(), upload: vi.fn() }, workspaceId: 'w' as string | null };
  return { call, state };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
const storage = vi.hoisted(() => ({ uploadToSignedUrl: vi.fn(), from: vi.fn() }));
const auth = vi.hoisted(() => ({ user: { userId: 'u1', email: 'sam@example.com', displayName: 'Sam' } }));
const crm = vi.hoisted(() => ({
  companies: { items: [] as unknown[], loading: false, error: null, refresh: async () => {} },
  deals: { items: [] as unknown[], loading: false, error: null, refresh: async () => {} },
  contacts: { items: [] as unknown[], loading: false, error: null, refresh: async () => {} },
}));

vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => sr.state }));
vi.mock('@/hooks/useCrmHub', () => ({ useCrmCompanies: () => crm.companies, useCrmDeals: () => crm.deals, useCrmContacts: () => crm.contacts }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/services/supabase/config', () => ({ supabase: { storage } }));
vi.mock('sonner', () => ({ toast }));
// A PDF's words: none (a scan) unless a test gives some.
const words = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/lib/signroom/pdfWords', () => ({ readPdfWords: words.read }));
vi.mock('@/components/signroom/PdfViewer', () => ({
  default: (props: { agreement?: { id: string; kind: string; version?: string }; fields?: unknown[]; onPlace?: (page: number, x: number, y: number) => void }) => (
    <div data-testid="pdf" data-fields={props.fields?.length ?? 0}>
      {props.agreement?.kind}:{props.agreement?.version}
      {props.onPlace && <button type="button" onClick={() => props.onPlace?.(1, 0.5, 0.5)}>click the page</button>}
    </div>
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
      <Route path="/crm/agreements" element={<div>agreements list</div>} />
      <Route path="/crm/agreements/:id" element={<Detail />} />
      <Route path="/crm/agreements/:id/edit" element={<AgreementEditorPage />} />
    </Routes>
  </MemoryRouter>,
);
const posted = (path: string) => sr.call.mock.calls.filter((c) => c[0] === path && c[1] !== undefined).map((c) => c[1]);
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const currentStep = () => screen.getByRole('navigation', { name: 'Steps' }).querySelector('[aria-current="step"]')?.textContent;
const CONFIRM = 'I confirm this is an ordinary agreement without special execution requirements.';

beforeAll(polyfillDom);
beforeEach(() => {
  stored = agreement();
  sr.state.workspaceId = 'w';
  sr.call.mockReset();
  storage.uploadToSignedUrl.mockReset().mockResolvedValue({ error: null });
  storage.from.mockReset().mockReturnValue({ uploadToSignedUrl: storage.uploadToSignedUrl });
  Object.values(toast).forEach((fn) => fn.mockReset());
  serve();
});
afterEach(cleanup);

describe('opening the editor', () => {
  it('asks for a workspace and calls nothing while none is selected', () => {
    sr.state.workspaceId = null;
    renderEditor();
    expect(screen.getByText('Pick a workspace in the sidebar to edit this agreement.')).toBeTruthy();
    expect(sr.call).not.toHaveBeenCalled();
  });

  it('loads the draft and names its company', async () => {
    renderEditor();
    expect(await screen.findByRole('heading', { name: 'NDA for Northwind Studio' })).toBeTruthy();
    expect((await screen.findByRole('link', { name: 'Northwind Studio' })).getAttribute('href')).toBe('/crm/companies/c1');
    expect(currentStep()).toContain('Document');
    expect(screen.getByRole('status').textContent).toContain('All changes saved');
    // Draft with AI is offered, and nothing is asked of it until the person opens it (see aiDraft.test.tsx).
    expect(screen.getByRole('button', { name: /Draft with AI/ })).toBeTruthy();
    expect(sr.call.mock.calls.some((c) => String(c[0]).endsWith('/ai-draft'))).toBe(false);
  });

  it('sends a sent agreement to its own page instead', async () => {
    stored = agreement({ status: 'Awaiting signatures' });
    renderEditor();
    expect(await screen.findByText('agreement page for a1')).toBeTruthy();
  });

  it('shows the server sentence when the draft cannot be loaded', async () => {
    serve({ 'agreements/a1': () => { throw new SignroomError('Agreement not found.', 404); } });
    renderEditor();
    expect((await screen.findByRole('alert')).textContent).toBe('Agreement not found.');
  });
});


/** Types into the agreement's page as a person would: the words change, then the page says so. */
const typeInto = (el: HTMLElement, text: string) => {
  el.innerHTML = text.split('\n').map((line) => `<p>${line}</p>`).join('');
  fireEvent.input(el);
};

describe('the document step', () => {
  it('is written in a formal reading font, with the document shown beside it as it will look', async () => {
    renderEditor();
    const text = await screen.findByLabelText('Agreement content');
    expect(text.className).toContain('font-serif');
    expect(text.className).not.toContain('font-mono');
    expect(screen.getByRole('region', { name: 'How the document will look' })).toBeTruthy();
  });

  it('lets the page scroll the outer frame, so the preview beside the text can stay in view', async () => {
    renderEditor();
    await screen.findByLabelText('Agreement content');
    // A box that can scroll but never does would hold the preview still, and it would slide away with the text.
    let box: HTMLElement | null = screen.getByTestId('agreement-side').parentElement;
    while (box) {
      expect(box.className || '').not.toMatch(/overflow-(y-)?(auto|scroll|hidden)/);
      box = box.parentElement;
    }
  });

  it('saves a changed title by itself, with the revision and only what the server stores', async () => {
    renderEditor();
    fireEvent.change(await screen.findByLabelText('Agreement title'), { target: { value: 'Mutual NDA' } });
    expect(screen.getByRole('status').textContent).toContain('Unsaved changes');
    expect(posted('agreements/a1/save')).toEqual([]);
    await waitFor(() => expect(posted('agreements/a1/save')).toHaveLength(1), { timeout: 3000 });
    expect(posted('agreements/a1/save')[0]).toEqual({
      revision: 3, title: 'Mutual NDA', content: 'These are the terms.', participants: agreement().participants, fields: agreement().fields,
      senderFirst: false, sequential: false, deadline: '', reminderDays: 3, subject: '', message: '', clearFields: false,
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('All changes saved'));
  });

  it('shows the server sentence and a failed state when a save is refused', async () => {
    serve({ 'agreements/a1/save': () => { throw new SignroomError('This draft changed in another tab. Reload it before saving.', 409); } });
    renderEditor();
    fireEvent.change(await screen.findByLabelText('Agreement title'), { target: { value: 'Mutual NDA' } });
    fireEvent.click(button(/Save draft/));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This draft changed in another tab. Reload it before saving.'));
    expect(screen.getByRole('status').textContent).toContain('Save failed. Retry or reload.');
  });

  it('shows the exact PDF and will not continue without one', async () => {
    stored = agreement({ documentHash: undefined, pages: [], fields: [] });
    renderEditor();
    await screen.findByLabelText('Agreement title');
    expect(screen.queryByTestId('pdf')).toBeNull();
    fireEvent.click(button(/Save and continue/));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Prepare the PDF or upload a document before continuing.'));
    expect(currentStep()).toContain('Document');
  });

  it('prepares the signing PDF from the text', async () => {
    stored = agreement({ documentHash: undefined, pages: [], fields: [] });
    serve({ 'agreements/a1/prepare': () => ({ ...stored, documentHash: 'hash2', pages: [{ width: 595, height: 842 }], revision: 4 }) });
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: /Prepare signing PDF/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('The exact signing PDF is ready to review.'));
    expect(posted('agreements/a1/prepare')).toEqual([{ revision: 3, clearFields: false }]);
    expect(screen.getByTestId('pdf').textContent).toContain('source:hash2');
    expect(button(/Rebuild PDF/)).toBeTruthy();
  });

  it('asks before a text change clears placed fields, and saves it as approved', async () => {
    renderEditor();
    const text = await screen.findByLabelText('Agreement content');
    typeInto(text, 'New terms.');
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Changing the document clears all placed fields and requires a new PDF review. Continue?')).toBeTruthy();
    expect(text.getAttribute('data-text')).toBe('These are the terms.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change document' }));
    await waitFor(() => expect(screen.getByLabelText('Agreement content').getAttribute('data-text')).toBe('New terms.'));
    fireEvent.click(button(/Save draft/));
    await waitFor(() => expect(posted('agreements/a1/save')).toHaveLength(1));
    expect(posted('agreements/a1/save')[0]).toMatchObject({ content: 'New terms.', fields: [], clearFields: true });
  });

  it('keeps the text and the fields when the change is declined', async () => {
    renderEditor();
    typeInto(await screen.findByLabelText('Agreement content'), 'New terms.');
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Keep fields' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByLabelText('Agreement content').getAttribute('data-text')).toBe('These are the terms.');
    // And the page shows it again, not what was typed.
    expect(screen.getByLabelText('Agreement content').textContent).toBe('These are the terms.');
    expect(screen.getByRole('status').textContent).toContain('All changes saved');
  });

  it('opens the words of an uploaded PDF in the editor, to change them', async () => {
    stored = agreement({ fields: [], content: '' });
    serve();
    words.read.mockResolvedValueOnce({ title: 'Website agreement', content: ['## 1. Parties', 'Northwind Studio and Elena Rossi.'].join('\n') });
    renderEditor();
    const file = new File(['%PDF-1.7'], 'terms.pdf', { type: 'application/pdf' });
    fireEvent.change(await screen.findByLabelText('Upload agreement PDF'), { target: { files: [file] } });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('The words from the PDF are in the editor. Check them, then change what you need.'));
    expect(screen.getByLabelText('Agreement content').textContent).toContain('Northwind Studio and Elena Rossi.');
    expect(posted('agreements/a1/upload-url')).toEqual([]);
  });

  it('uploads a PDF straight to storage with a signed link, then has the server check it', async () => {
    stored = agreement({ fields: [] });
    words.read.mockResolvedValueOnce(null);
    serve({
      'agreements/a1/upload-url': () => ({ uploadId: 'up1', path: 'w/quarantine/up1.pdf', token: 'tok' }),
      'agreements/a1/upload': () => ({ ...stored, sourceKind: 'upload', documentHash: 'hash9', pages: [{ width: 595, height: 842 }, { width: 595, height: 842 }], revision: 4 }),
    });
    renderEditor();
    const file = new File(['%PDF-1.7'], 'terms.pdf', { type: 'application/pdf' });
    fireEvent.change(await screen.findByLabelText('Upload agreement PDF'), { target: { files: [file] } });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('PDF validated and prepared. Review every page before placing fields.'));
    expect(posted('agreements/a1/upload-url')).toEqual([{ revision: 3, clearFields: false, name: 'terms.pdf', size: file.size }]);
    expect(storage.from).toHaveBeenCalledWith('signroom');
    expect(storage.uploadToSignedUrl).toHaveBeenCalledWith('w/quarantine/up1.pdf', 'tok', file, { contentType: 'application/pdf' });
    expect(posted('agreements/a1/upload')).toEqual([{ uploadId: 'up1', revision: 3, clearFields: false, letterhead: true }]);
    expect(screen.getByText('Uploaded PDF is ready')).toBeTruthy();
    expect(screen.getByText(/2 pages/)).toBeTruthy();
    expect(screen.queryByLabelText('Agreement content')).toBeNull();
  });

  it('makes no call when replacing a document that has fields is declined', async () => {
    renderEditor();
    const file = new File(['%PDF-1.7'], 'terms.pdf', { type: 'application/pdf' });
    fireEvent.change(await screen.findByLabelText('Upload agreement PDF'), { target: { files: [file] } });
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Replace the document and remove every field placement?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep document' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(posted('agreements/a1/upload-url')).toEqual([]);
    expect(storage.uploadToSignedUrl).not.toHaveBeenCalled();
  });

  it('says so when the upload does not reach storage', async () => {
    stored = agreement({ fields: [] });
    storage.uploadToSignedUrl.mockResolvedValue({ error: { message: 'boom' } });
    serve({ 'agreements/a1/upload-url': () => ({ uploadId: 'up1', path: 'p', token: 't' }) });
    renderEditor();
    fireEvent.change(await screen.findByLabelText('Upload agreement PDF'), {
      target: { files: [new File(['%PDF-1.7'], 'terms.pdf', { type: 'application/pdf' })] },
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The upload did not finish. Please try again.'));
    expect(posted('agreements/a1/upload')).toEqual([]);
  });
});

describe('the recipients step', () => {
  const leads = [
    { id: 'c1', firstName: 'Priya', lastName: 'Nair', email: 'priya@harbour.example', lifecycleStage: 'customer' },
    { id: 'c2', firstName: 'Tom', lastName: 'Okafor', email: 'tom@fieldway.example', lifecycleStage: 'lead' },
    { id: 'c3', firstName: 'No', lastName: 'Email', email: null, lifecycleStage: 'lead' },
  ];

  it('adds an existing lead or client from the CRM, searched by name or email', async () => {
    crm.contacts.items = leads;
    stored = agreement({ participants: [person('p1', 'Elena Rossi', 'elena@northwind.example')], fields: [] });
    renderEditor('recipients');
    fireEvent.click(await screen.findByRole('button', { name: 'Add from the CRM' }));
    const list = await screen.findByRole('listbox', { name: 'Leads and clients' });
    // Only people with an email address can be sent the link to sign.
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringContaining('Priya Nair'), expect.stringContaining('Tom Okafor'),
    ]);
    expect(within(list).getAllByRole('option')[0].textContent).toContain('Client');
    fireEvent.change(screen.getByLabelText('Search leads and clients'), { target: { value: 'fieldway' } });
    fireEvent.click(within(list).getByRole('option', { name: /Tom Okafor/ }));
    expect(screen.getAllByLabelText('Full name').map((i) => (i as HTMLInputElement).value)).toEqual(['Elena Rossi', 'Tom Okafor']);
    expect(screen.getAllByLabelText('Email address').map((i) => (i as HTMLInputElement).value)).toEqual(['elena@northwind.example', 'tom@fieldway.example']);
  });

  it('fills the empty first row instead of adding another', async () => {
    crm.contacts.items = leads;
    stored = agreement({ participants: [person('p1', '', '')], fields: [] });
    renderEditor('recipients');
    fireEvent.click(await screen.findByRole('button', { name: 'Add from the CRM' }));
    fireEvent.click(within(await screen.findByRole('listbox', { name: 'Leads and clients' })).getByRole('option', { name: /Priya Nair/ }));
    expect(screen.getAllByLabelText('Full name').map((i) => (i as HTMLInputElement).value)).toEqual(['Priya Nair']);
  });

  it('moves on from the document step and lists the recipients', async () => {
    renderEditor();
    fireEvent.click(await screen.findByRole('button', { name: /Save and continue/ }));
    expect(await screen.findByRole('heading', { name: 'Who needs to sign?' })).toBeTruthy();
    expect(currentStep()).toContain('Recipients');
    expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe('Elena Rossi');
    expect((screen.getByLabelText('Email address') as HTMLInputElement).value).toBe('elena@northwind.example');
  });

  it('takes the sender off an old sign-first draft when the box is unticked', async () => {
    stored = agreement({
      senderFirst: true, sequential: true, fields: [],
      participants: [person('me', 'Sam', 'sam@example.com', { order: 1 }), person('p1', 'Elena Rossi', 'elena@northwind.example', { order: 2 })],
    });
    renderEditor('recipients');
    fireEvent.click(await screen.findByRole('checkbox', { name: /I sign first/ }));
    expect(screen.getAllByLabelText('Full name').map((i) => (i as HTMLInputElement).value)).toEqual(['Elena Rossi']);
    expect(screen.queryByRole('checkbox', { name: /I sign first/ })).toBeNull();
  });

  it('does not offer the sender a signature: only the client signs', async () => {
    renderEditor('recipients');
    await screen.findAllByLabelText('Full name');
    expect(screen.queryByRole('checkbox', { name: /I sign first/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add myself as a signer' })).toBeNull();
  });

  it('removing a recipient removes their fields, and the step needs a named signer', async () => {
    renderEditor('recipients');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Elena Rossi' }));
    expect(screen.getByText('No recipients yet. Add the person who needs to sign.')).toBeTruthy();
    fireEvent.click(button(/Save and continue/));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Add at least one named signer with an email address.'));
    expect(posted('agreements/a1/save')[0]).toMatchObject({ participants: [], fields: [] });
    expect(currentStep()).toContain('Recipients');
  });
});

describe('the fields step', () => {
  it('adds a field for the chosen signer from the button and from a click on the page', async () => {
    stored = agreement({ fields: [] });
    renderEditor('fields');
    expect(await screen.findByText('No fields placed yet. Every signer needs a required signature field.')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Field recipient' }).textContent).toContain('Elena Rossi');

    fireEvent.click(button(/Add field/));
    expect((screen.getByLabelText('Label') as HTMLInputElement).value).toBe('Signature');
    expect(screen.getByText(/Elena Rossi · Page 1 · Required/)).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: /Full name/ }));
    fireEvent.click(button('click the page'));
    expect((screen.getByLabelText('Label') as HTMLInputElement).value).toBe('Full name');
    expect((screen.getByLabelText('Left %') as HTMLInputElement).value).toBe('50');
    expect(screen.getByTestId('pdf').getAttribute('data-fields')).toBe('2');

    fireEvent.click(button(/Save draft/));
    await waitFor(() => expect(posted('agreements/a1/save')).toHaveLength(1));
    const saved = (posted('agreements/a1/save')[0] as { fields: { kind: string; participantId: string; page: number }[] }).fields;
    expect(saved.map((f) => [f.kind, f.participantId, f.page])).toEqual([['signature', 'p1', 1], ['full_name', 'p1', 1]]);
  });

  it('edits and deletes the selected field from the inspector', async () => {
    renderEditor('fields');
    fireEvent.click(await screen.findByRole('button', { name: /1\. Signature/ }));
    fireEvent.change(screen.getByLabelText('Width %'), { target: { value: '40' } });
    expect((screen.getByLabelText('Width %') as HTMLInputElement).value).toBe('40');
    // A size that would push the field off the page is ignored.
    fireEvent.change(screen.getByLabelText('Left %'), { target: { value: '90' } });
    expect((screen.getByLabelText('Left %') as HTMLInputElement).value).toBe('10');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Required' }));
    expect(screen.getByText(/Elena Rossi · Page 1 · Optional/)).toBeTruthy();
    fireEvent.click(button(/Delete field/));
    expect(screen.getByText('No fields placed yet. Every signer needs a required signature field.')).toBeTruthy();
  });

  it('adds a signature for each signer', async () => {
    stored = agreement({
      fields: [], participants: [person('p1', 'Elena Rossi', 'elena@northwind.example'), person('p2', 'Sam', 'sam@example.com', { order: 2 })],
    });
    renderEditor('fields');
    fireEvent.click(await screen.findByRole('button', { name: 'Add signature for each signer' }));
    expect(screen.getByText(/Elena Rossi · Page 1 · Required/)).toBeTruthy();
    expect(screen.getByText(/Sam · Page 1 · Required/)).toBeTruthy();
  });

  it('places the client’s initials on every page and their signature on the last, where the PDF kept room', async () => {
    const initials = { kind: 'initials' as const, x: 0.7, y: 0.9, width: 0.15, height: 0.03 };
    stored = agreement({
      fields: [],
      participants: [person('p1', 'Elena Rossi', 'elena@northwind.example'), person('p2', 'Sam', 'sam@example.com', { order: 2 })],
      pages: [
        { width: 595, height: 842, slots: [initials] },
        { width: 595, height: 842, slots: [{ kind: 'signature', x: 0.2, y: 0.5, width: 0.4, height: 0.05 }, initials] },
      ],
    });
    renderEditor('fields');
    fireEvent.click(await screen.findByRole('button', { name: 'Place the client’s initials and signature' }));
    expect(screen.getAllByText(/Elena Rossi · Page \d · Required/)).toHaveLength(3);
    expect(screen.queryByText(/Sam · Page/)).toBeNull();
  });

  it('gives the client’s places to the client, not to the sender listed first on an old draft', async () => {
    const initials = { kind: 'initials' as const, x: 0.7, y: 0.9, width: 0.15, height: 0.03 };
    stored = agreement({
      fields: [],
      participants: [person('me', 'Sam', 'sam@example.com', { order: 1 }), person('p1', 'Elena Rossi', 'elena@northwind.example', { order: 2 })],
      pages: [{ width: 595, height: 842, slots: [{ kind: 'signature', x: 0.2, y: 0.5, width: 0.4, height: 0.05 }, initials] }],
    });
    renderEditor('fields');
    fireEvent.click(await screen.findByRole('button', { name: 'Place the client’s initials and signature' }));
    expect(screen.getAllByText(/Elena Rossi · Page \d · Required/)).toHaveLength(2);
    expect(screen.queryByText(/^Sam · Page/)).toBeNull();
  });

  it('sends the person back to the document when there is no PDF yet', async () => {
    stored = agreement({ documentHash: undefined, pages: [], fields: [] });
    renderEditor('fields');
    expect(await screen.findByText('Prepare a PDF before placing fields.')).toBeTruthy();
    fireEvent.click(button('Back to document'));
    expect(currentStep()).toContain('Document');
  });
});

describe('review and send', () => {
  it('cannot send until the ordinary-agreement confirmation is ticked, then sends with a one-use key', async () => {
    serve({ 'agreements/a1/send': () => ({ ...stored, status: 'Awaiting signatures', sentAt: '2026-11-19T10:00:00.000Z' }) });
    renderEditor('review');
    const send = await screen.findByRole('button', { name: /Send agreement/ }) as HTMLButtonElement;
    expect(screen.getByText('Signature placed')).toBeTruthy();
    expect(screen.getByText('Deeds, witnessing, notarisation and special execution requirements are outside this release.')).toBeTruthy();
    expect(send.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: CONFIRM }));
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Send this agreement?' })).getByRole('button', { name: 'Yes, send it' }));
    expect(await screen.findByText('agreement page for a1')).toBeTruthy();
    const [body] = posted('agreements/a1/send') as { revision: number; eligible: boolean; specialRequirements: boolean; idempotencyKey: string }[];
    expect(body).toMatchObject({ revision: 3, eligible: true, specialRequirements: false, attachPdf: true });
    expect(body.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(toast.success).toHaveBeenCalledWith('Agreement sent. Invitations are on their way.');
  });

  it('leaves the PDF copy out when that is unticked; the signing link goes either way', async () => {
    serve({ 'agreements/a1/send': () => ({ ...stored, status: 'Awaiting signatures', sentAt: '2026-11-19T10:00:00.000Z' }) });
    renderEditor('review');
    const send = await screen.findByRole('button', { name: /Send agreement/ }) as HTMLButtonElement;
    const copy = screen.getByRole('checkbox', { name: /Attach a copy of the PDF to the email/ }) as HTMLInputElement;
    expect(copy.checked).toBe(true);
    fireEvent.click(copy);
    fireEvent.click(screen.getByRole('checkbox', { name: CONFIRM }));
    fireEvent.click(send);
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Send this agreement?' })).getByRole('button', { name: 'Yes, send it' }));
    expect(await screen.findByText('agreement page for a1')).toBeTruthy();
    expect(posted('agreements/a1/send')[0]).toMatchObject({ attachPdf: false });
  });

  describe('the tick "Send reminders automatically"', () => {
    const TICK = /Send reminders automatically: 2 days before the deadline and on the day/;
    const ready = { session: () => ({ workspace: { id: 'w', name: 'Sam Studio' }, remindersReady: true }) };
    const sentReply = { 'agreements/a1/send': () => ({ ...stored, status: 'Awaiting signatures', sentAt: '2026-11-19T10:00:00.000Z' }) };
    /** Ticks the confirmation, presses Send, answers yes. `asked` is what the last question said. */
    let asked = '';
    const sendNow = async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: CONFIRM }));
      fireEvent.click(button(/Send agreement/));
      const dialog = await screen.findByRole('alertdialog', { name: 'Send this agreement?' });
      asked = dialog.textContent ?? '';
      fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, send it' }));
      expect(await screen.findByText('agreement page for a1')).toBeTruthy();
      return posted('agreements/a1/send')[0] as Record<string, unknown>;
    };

    it('is ticked by default, says what goes and to whom, and its yes goes with the send', async () => {
      stored = agreement({ deadline: '2099-12-14' });
      serve({ ...ready, ...sentReply });
      renderEditor('review');
      const tick = (await screen.findByRole('checkbox', { name: TICK })) as HTMLInputElement;
      expect(tick.checked).toBe(true);
      expect(screen.getByText(/Each signer who has not signed \(Elena Rossi\) gets one short email with the signing link 2 days before the deadline, and one on the deadline day\./)).toBeTruthy();
      // The older choice sits beside it under its own name.
      expect(screen.getByLabelText('Repeat reminders')).toBeTruthy();
      expect(await sendNow()).toMatchObject({ autoReminders: true });
      expect(asked).toContain('Reminders then go by themselves 2 days before the deadline and on the day, to anyone who has not signed.');
    });

    it('unticked, the send says no', async () => {
      stored = agreement({ deadline: '2099-12-14' });
      serve({ ...ready, ...sentReply });
      renderEditor('review');
      fireEvent.click(await screen.findByRole('checkbox', { name: TICK }));
      expect(screen.getByText('No reminders are sent for this one.')).toBeTruthy();
      expect(await sendNow()).toMatchObject({ autoReminders: false });
      expect(asked).not.toContain('Reminders then go');
    });

    it('starts unticked when the workspace switched automatic reminders off', async () => {
      stored = agreement({ deadline: '2099-12-14' });
      serve({ session: () => ({ workspace: { id: 'w', name: 'Sam Studio', autoReminders: false }, remindersReady: true }), ...sentReply });
      renderEditor('review');
      expect(((await screen.findByRole('checkbox', { name: TICK })) as HTMLInputElement).checked).toBe(false);
    });

    it('asks for a deadline, and sends no yes without one', async () => {
      serve({ ...ready, ...sentReply });
      renderEditor('review');
      await screen.findByRole('checkbox', { name: TICK });
      expect(screen.getByText('Add a deadline to have reminders sent.')).toBeTruthy();
      expect(await sendNow()).toMatchObject({ autoReminders: false });
    });

    it('is not shown, and nothing about reminders is sent, until they are set up', async () => {
      stored = agreement({ deadline: '2099-12-14' });
      serve({ session: () => ({ workspace: { id: 'w', name: 'Sam Studio' }, remindersReady: false }), ...sentReply });
      renderEditor('review');
      await screen.findByRole('button', { name: /Send agreement/ });
      await waitFor(() => expect(sr.call).toHaveBeenCalledWith('session'));
      expect(screen.queryByRole('checkbox', { name: TICK })).toBeNull();
      expect(await sendNow()).not.toHaveProperty('autoReminders');
    });
  });

  it('cannot send a document with special signing requirements', async () => {
    renderEditor('review');
    fireEvent.click(await screen.findByRole('checkbox', { name: CONFIRM }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'This document has special signing requirements.' }));
    expect(screen.getByRole('alert').textContent).toBe('Sending is unavailable. Use a process suited to the document’s execution requirements.');
    expect(screen.queryByRole('checkbox', { name: CONFIRM })).toBeNull();
    expect(button(/Send agreement/).disabled).toBe(true);
    // Un-ticking it asks for the confirmation again rather than remembering the old one.
    fireEvent.click(screen.getByRole('checkbox', { name: 'This document has special signing requirements.' }));
    expect((screen.getByRole('checkbox', { name: CONFIRM }) as HTMLInputElement).checked).toBe(false);
    expect(button(/Send agreement/).disabled).toBe(true);
  });

  it('lists what the server still requires, in its sentences, and keeps Send off until they are met', async () => {
    stored = agreement({
      fields: [], deadline: '2020-01-01',
      participants: [person('p1', 'Elena Rossi', 'elena@northwind.example'), person('p2', '', 'not-an-email', { order: 2 })],
    });
    renderEditor('review');
    fireEvent.click(await screen.findByRole('checkbox', { name: CONFIRM }));
    const list = within(screen.getByText('Before you can send').parentElement as HTMLElement).getAllByRole('listitem').map((li) => li.textContent);
    expect(list).toEqual([
      'Every recipient needs a name.',
      'Enter a valid email address.',
      'Add a required signature field for Elena Rossi.',
      'Choose a future deadline.',
    ]);
    expect(screen.getAllByText('Signature missing')).toHaveLength(2);
    expect(screen.getByText('Missing name')).toBeTruthy();
    expect(button(/Send agreement/).disabled).toBe(true);
    expect(posted('agreements/a1/send')).toEqual([]);
  });

  it('shows the server sentence when the send is refused, and stays on the page', async () => {
    const sentence = 'Rebuild or re-upload the draft PDF to apply the current company logo before sending.';
    serve({ 'agreements/a1/send': () => { throw new SignroomError(sentence, 400); } });
    renderEditor('review');
    fireEvent.click(await screen.findByRole('checkbox', { name: CONFIRM }));
    fireEvent.click(button(/Send agreement/));
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Send this agreement?' })).getByRole('button', { name: 'Yes, send it' }));
    expect((await screen.findByRole('alert')).textContent).toBe(sentence);
    expect(toast.error).toHaveBeenCalledWith(sentence);
    expect(screen.queryByText(/agreement page for/)).toBeNull();
    expect(button(/Send agreement/).disabled).toBe(false);
  });

  it('says so when the agreement was cancelled while it was being sent', async () => {
    serve({ 'agreements/a1/send': () => ({ ...stored, status: 'Cancelled' }) });
    renderEditor('review');
    fireEvent.click(await screen.findByRole('checkbox', { name: CONFIRM }));
    fireEvent.click(button(/Send agreement/));
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Send this agreement?' })).getByRole('button', { name: 'Yes, send it' }));
    await screen.findByText('agreement page for a1');
    expect(toast.message).toHaveBeenCalledWith('This agreement was cancelled while it was being sent.');
  });

  it('prepares for the sender’s first signature when they sign first', async () => {
    stored = agreement({
      senderFirst: true, sequential: true,
      participants: [person('m', 'Sam', 'sam@example.com'), person('p1', 'Elena Rossi', 'elena@northwind.example', { order: 2 })],
      fields: [field({ id: 'f0', participantId: 'm' }), field()],
    });
    serve({ 'agreements/a1/send': () => ({ ...stored, status: 'Awaiting signatures', senderReleasePending: true }) });
    renderEditor('review');
    fireEvent.click(await screen.findByRole('checkbox', { name: CONFIRM }));
    fireEvent.click(button('Prepare for my first signature'));
    await screen.findByText('agreement page for a1');
    expect(toast.success).toHaveBeenCalledWith('Agreement prepared for your first signature.');
  });

  it('saves a template under the name given', async () => {
    serve({ 'agreements/a1/template': () => ({ id: 't9' }) });
    renderEditor('review');
    fireEvent.click(await screen.findByRole('button', { name: /Save as template/ }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText('Template name') as HTMLInputElement;
    expect(name.value).toBe('NDA for Northwind Studio');
    fireEvent.change(name, { target: { value: 'Standard NDA' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save template' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Template saved with recipient roles and field positions.'));
    expect(posted('agreements/a1/template')).toEqual([{ name: 'Standard NDA' }]);
  });

  it('saves and goes back to the list from the back button', async () => {
    renderEditor('review');
    await screen.findByRole('button', { name: /Send agreement/ });
    fireEvent.click(button('Agreements'));
    expect(await screen.findByText('agreements list')).toBeTruthy();
  });
});
