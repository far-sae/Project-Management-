// Files on a lead's notes: choose them while writing, see them on the note
// (pictures as small previews), add more, remove one, and take them out of the
// store when the note is deleted.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CrmNote } from '@/types/crmHub';
import type { NoteAttachment } from '@/services/supabase/crmHub/noteAttachments';

const h = vi.hoisted(() => ({
  createNote: vi.fn(), deleteNote: vi.fn(),
  listNoteAttachments: vi.fn(), uploadNoteFiles: vi.fn(), removeNoteFiles: vi.fn(), deleteNoteAttachment: vi.fn(), noteFileLink: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/supabase/crmHub/notes', () => ({
  createNote: h.createNote, updateNote: vi.fn(), deleteNote: h.deleteNote, listNoteHistory: vi.fn(), NOTE_HISTORY_NOT_SET_UP_MESSAGE: 'x',
}));
vi.mock('@/services/supabase/crmHub/noteAttachments', () => ({
  listNoteAttachments: h.listNoteAttachments, uploadNoteFiles: h.uploadNoteFiles, removeNoteFiles: h.removeNoteFiles,
  deleteNoteAttachment: h.deleteNoteAttachment, noteFileLink: h.noteFileLink,
}));

import { LeadNotes } from '@/components/crmHub/LeadNotes';

const at = (iso: string) => new Date(iso);
const note = (id: string, body: string): CrmNote => ({
  id, organizationId: 'org-1', workspaceId: 'ws-1', userId: 'u1', body, contactId: 'lead-1', companyId: null, dealId: null, createdAt: at('2026-11-28T10:00:00Z'), updatedAt: at('2026-11-28T10:00:00Z'),
});
const attachment = (id: string, fileName: string, fileType: string, fileSize = 2_621_440): NoteAttachment => ({
  id, noteId: 'n1', organizationId: 'org-1', fileName, fileType, fileSize, storagePath: `org-1/n1/${id}-${fileName}`, createdAt: at('2026-11-28T10:00:00Z'),
});
const onChanged = vi.fn(async () => undefined);
const show = (notes = [note('n1', 'Met the client.')]) =>
  render(<LeadNotes organizationId="org-1" workspaceId="ws-1" contactId="lead-1" userId="u1" notes={notes} activities={[]} onChanged={onChanged} />);
const pick = (label: string, files: File[]) => fireEvent.change(screen.getByLabelText(label), { target: { files } });

beforeEach(() => {
  for (const f of [h.createNote, h.deleteNote, h.listNoteAttachments, h.uploadNoteFiles, h.removeNoteFiles, h.deleteNoteAttachment, h.noteFileLink, h.toast.success, h.toast.error, onChanged]) f.mockReset();
  h.listNoteAttachments.mockResolvedValue({ byNote: new Map([['n1', [attachment('a1', 'whiteboard.png', 'image/png'), attachment('a2', 'brief.pdf', 'application/pdf'), attachment('a3', 'plan.xlsx', 'application/octet-stream', 15_360)]]]), ready: true });
  h.noteFileLink.mockResolvedValue('https://files.example/signed');
  h.createNote.mockResolvedValue(note('n9', 'New'));
  h.uploadNoteFiles.mockImplementation(async (_note, files: File[]) => ({ added: files.map((f, n) => attachment(`x${n}`, f.name, f.type)), failed: [] }));
  h.deleteNote.mockResolvedValue(undefined);
  h.removeNoteFiles.mockResolvedValue(undefined);
  h.deleteNoteAttachment.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('files on a note', () => {
  it('are shown on the note: a picture as a small preview, other files by name and size', async () => {
    show();
    const group = await screen.findByRole('group', { name: 'Files on this note' });
    await waitFor(() => expect(within(group).getByRole('img', { name: 'whiteboard.png' }).getAttribute('src')).toBe('https://files.example/signed'));
    expect(within(group).getByText('brief.pdf')).toBeTruthy();
    expect(within(group).getByText('plan.xlsx')).toBeTruthy();
    expect(within(group).getByText('15 KB')).toBeTruthy();
    expect(h.listNoteAttachments).toHaveBeenCalledWith(['n1']);
  });

  it('are chosen while writing, and put on the new note when it is saved', async () => {
    show();
    const photo = new File(['x'], 'site.jpg', { type: 'image/jpeg' });
    const contract = new File(['y'], 'contract.pdf', { type: 'application/pdf' });
    pick('Attach files', [photo, contract]);
    expect(screen.getByRole('button', { name: 'Remove site.jpg' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Add note'), { target: { value: 'Visited the site.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(h.uploadNoteFiles).toHaveBeenCalledTimes(1));
    expect(h.createNote).toHaveBeenCalledWith(expect.objectContaining({ body: 'Visited the site.', contactId: 'lead-1' }), 'u1');
    expect(h.uploadNoteFiles).toHaveBeenCalledWith(note('n9', 'New'), [photo, contract]);
    expect(h.toast.success).toHaveBeenCalledWith('2 files added');
    // The box is empty again, with no files waiting.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove site.jpg' })).toBeNull());
  });

  it('can be a note by themselves, with no words', async () => {
    show();
    expect((screen.getByRole('button', { name: 'Save note' }) as HTMLButtonElement).disabled).toBe(true);
    pick('Attach files', [new File(['x'], 'receipt.png', { type: 'image/png' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(h.createNote).toHaveBeenCalledWith(expect.objectContaining({ body: 'Files added.' }), 'u1'));
  });

  it('can be taken off before the note is saved', () => {
    show();
    pick('Attach files', [new File(['x'], 'wrong.png', { type: 'image/png' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove wrong.png' }));
    expect(screen.queryByText('wrong.png')).toBeNull();
  });

  it('leave out a file that is too big or empty, and say why', () => {
    show();
    const big = new File(['x'], 'film.mov', { type: 'video/quicktime' });
    Object.defineProperty(big, 'size', { value: 30 * 1024 * 1024 });
    pick('Attach files', [big, new File([], 'empty.txt', { type: 'text/plain' })]);
    expect(h.toast.error).toHaveBeenCalledWith('film.mov is bigger than 25 MB. empty.txt is empty.');
    expect(screen.queryByText('film.mov')).toBeNull();
  });

  it('can be added to a note that is already there', async () => {
    show();
    await screen.findByRole('group', { name: 'Files on this note' });
    pick('Add files to this note', [new File(['x'], 'later.pdf', { type: 'application/pdf' })]);
    await waitFor(() => expect(h.uploadNoteFiles).toHaveBeenCalledWith(note('n1', 'Met the client.'), [expect.objectContaining({ name: 'later.pdf' })]));
    expect(h.toast.success).toHaveBeenCalledWith('File added');
  });

  it('are removed one by one', async () => {
    show();
    const group = await screen.findByRole('group', { name: 'Files on this note' });
    fireEvent.click(within(group).getByRole('button', { name: 'Remove brief.pdf' }));
    await waitFor(() => expect(h.deleteNoteAttachment).toHaveBeenCalledWith(expect.objectContaining({ id: 'a2' })));
    expect(h.toast.success).toHaveBeenCalledWith('brief.pdf was removed');
  });

  it('are downloaded through a link that runs out', async () => {
    show();
    const group = await screen.findByRole('group', { name: 'Files on this note' });
    fireEvent.click(within(group).getByRole('button', { name: 'Download plan.xlsx' }));
    await waitFor(() => expect(h.noteFileLink).toHaveBeenCalledWith(expect.objectContaining({ id: 'a3' }), true));
  });

  it('leave the store when their note is deleted', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete this note' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('The note, its files and its earlier versions are removed for good.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.deleteNote).toHaveBeenCalledWith('n1'));
    expect(h.removeNoteFiles).toHaveBeenCalledWith('n1');
    expect(h.removeNoteFiles.mock.invocationCallOrder[0]).toBeLessThan(h.deleteNote.mock.invocationCallOrder[0]);
  });

  it('cannot be added while the database has no place for them', async () => {
    h.listNoteAttachments.mockResolvedValue({ byNote: new Map(), ready: false });
    show();
    await waitFor(() => expect(screen.queryByLabelText('Attach files')).toBeNull());
    expect(screen.queryByLabelText('Add files to this note')).toBeNull();
  });
});
