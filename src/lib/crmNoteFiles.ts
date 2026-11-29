// Files on CRM notes: which files are taken, how they are kept and how they
// are shown. Pure: the store is used in services/supabase/crmHub/noteAttachments.ts.

/** The most a file may be: 25 MB (the store's own limit too). */
export const FILE_MAX_BYTES = 25 * 1024 * 1024;
/** The most files one note holds. */
export const NOTE_FILES_MAX = 10;

type FileLike = { name: string; type: string; size: number };

/** The files that can be added to a note that has `existing` files, and why the others cannot. */
export function checkNoteFiles<F extends FileLike>(files: F[], existing: number): { ok: F[]; refused: string[] } {
  const ok: F[] = [];
  const refused: string[] = [];
  for (const f of files) {
    if (f.size > FILE_MAX_BYTES) refused.push(`${f.name} is bigger than 25 MB.`);
    else if (f.size === 0) refused.push(`${f.name} is empty.`);
    else if (existing + ok.length >= NOTE_FILES_MAX) refused.push(`${f.name}: a note holds at most ${NOTE_FILES_MAX} files.`);
    else ok.push(f);
  }
  return { ok, refused };
}

/** Kinds that are shown as what they are. Anything else is kept as a plain download, so nothing in it runs. */
const SHOWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/heic', 'application/pdf']);

export const storedType = (f: { type: string }): string => (SHOWN.has(f.type.toLowerCase()) ? f.type.toLowerCase() : 'application/octet-stream');

export const isImage = (type: string): boolean => type.startsWith('image/') && SHOWN.has(type);

/** A name that is safe in a path: letters, digits, _ and -, with the file's ending kept. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf('.');
  const ending = dot > 0 ? base.slice(dot).replace(/[^A-Za-z0-9.]/g, '').slice(0, 10) : '';
  const stem = (dot > 0 ? base.slice(0, dot) : base).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '').slice(0, 70);
  return `${stem || 'file'}${ending}`;
}

export function fileSizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}
