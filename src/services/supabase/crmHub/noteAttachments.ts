// Files on CRM notes (crm_note_attachments and the private store crm-files,
// migration 227). A file is opened through a link that runs out after a few
// minutes, never through a public address.
import { supabase } from '../config';
import { safeFileName, storedType } from '@/lib/crmNoteFiles';

export const NOTE_FILES_BUCKET = 'crm-files';
/** How long a link to a file works. */
const LINK_SECONDS = 300;

export interface NoteAttachment {
  id: string;
  noteId: string;
  organizationId: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  storagePath: string;
  createdAt: Date;
}

type Row = Record<string, unknown>;

const map = (r: Row): NoteAttachment => ({
  id: String(r.id), noteId: String(r.note_id), organizationId: String(r.organization_id), fileName: String(r.file_name ?? 'file'),
  fileType: String(r.file_type ?? 'application/octet-stream'), fileSize: Number(r.file_size) || 0, storagePath: String(r.storage_path ?? ''),
  createdAt: new Date(String(r.created_at)),
});

/** The table is not in the database yet: the SQL has not been run. */
const notSetUp = (error: { code?: string; message?: string }): boolean =>
  error.code === '42P01' || error.code === 'PGRST205' || /schema cache|does not exist/i.test(error.message ?? '');

export const NOTE_FILES_NOT_SET_UP_MESSAGE = 'Files on notes need a newer database. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';

/** The files of some notes, by note, oldest first. `ready` is false when the table is not there yet. */
export async function listNoteAttachments(noteIds: string[]): Promise<{ byNote: Map<string, NoteAttachment[]>; ready: boolean }> {
  const byNote = new Map<string, NoteAttachment[]>();
  if (noteIds.length === 0) return { byNote, ready: true };
  const { data, error } = await supabase.from('crm_note_attachments').select('*').in('note_id', noteIds).order('created_at', { ascending: true });
  if (error) {
    if (notSetUp(error)) return { byNote, ready: false };
    throw error;
  }
  for (const row of (data ?? []) as Row[]) {
    const a = map(row);
    byNote.set(a.noteId, [...(byNote.get(a.noteId) ?? []), a]);
  }
  return { byNote, ready: true };
}

/**
 * Puts files on a note: each into the store, then its row. A file whose row
 * cannot be written is taken out of the store again, so nothing is left that
 * no note points to. Returns the files that were added and the names of the
 * ones that were not.
 */
export async function uploadNoteFiles(note: { id: string; organizationId: string }, files: File[]): Promise<{ added: NoteAttachment[]; failed: string[] }> {
  const added: NoteAttachment[] = [];
  const failed: string[] = [];
  for (const file of files) {
    const random = Math.random().toString(36).slice(2, 10);
    const path = `${note.organizationId}/${note.id}/${Date.now().toString(36)}${random}-${safeFileName(file.name)}`;
    const type = storedType(file);
    const stored = await supabase.storage.from(NOTE_FILES_BUCKET).upload(path, file, { contentType: type, upsert: false, cacheControl: '3600' });
    if (stored.error) {
      failed.push(file.name);
      continue;
    }
    const { data, error } = await supabase
      .from('crm_note_attachments')
      .insert({ note_id: note.id, organization_id: note.organizationId, file_name: file.name.slice(0, 200) || 'file', file_type: type, file_size: file.size, storage_path: path })
      .select('*')
      .single();
    if (error) {
      await supabase.storage.from(NOTE_FILES_BUCKET).remove([path]);
      if (notSetUp(error)) throw new Error(NOTE_FILES_NOT_SET_UP_MESSAGE);
      failed.push(file.name);
      continue;
    }
    added.push(map(data as Row));
  }
  return { added, failed };
}

/** A link to one file that works for a few minutes. With `download`, the file is saved under its own name. */
export async function noteFileLink(a: Pick<NoteAttachment, 'storagePath' | 'fileName'>, download = false): Promise<string> {
  const { data, error } = await supabase.storage
    .from(NOTE_FILES_BUCKET)
    .createSignedUrl(a.storagePath, LINK_SECONDS, download ? { download: a.fileName } : undefined);
  if (error || !data?.signedUrl) throw error ?? new Error('The file could not be opened.');
  return data.signedUrl;
}

/** Takes one file off its note, and out of the store. */
export async function deleteNoteAttachment(a: Pick<NoteAttachment, 'id' | 'storagePath'>): Promise<void> {
  const { error } = await supabase.from('crm_note_attachments').delete().eq('id', a.id);
  if (error) throw error;
  await supabase.storage.from(NOTE_FILES_BUCKET).remove([a.storagePath]);
}

/**
 * Takes the files of a note out of the store, before the note is deleted (the
 * rows go with the note by themselves). A store that cannot be reached never
 * stops a note from being deleted.
 */
export async function removeNoteFiles(noteId: string): Promise<void> {
  try {
    const { data, error } = await supabase.from('crm_note_attachments').select('storage_path').eq('note_id', noteId);
    if (error) return;
    const paths = ((data ?? []) as Row[]).map((r) => String(r.storage_path)).filter(Boolean);
    if (paths.length) await supabase.storage.from(NOTE_FILES_BUCKET).remove(paths);
  } catch {
    /* The note is still deleted. */
  }
}
