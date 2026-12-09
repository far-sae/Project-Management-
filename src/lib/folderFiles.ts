// Attaching a whole folder wherever files can be attached. A folder is taken
// as the files in it (and in the folders inside it): each place that takes
// files then checks them by its own rules (size, kind, how many), as before.

/** The most files one folder may bring at once, so a wrong folder does not start a thousand uploads. */
export const FOLDER_MAX_FILES = 200;

/** The most files one chat message takes (it was 5 before a folder could be attached). */
export const CHAT_FILES_MAX = 30;

/** Files a computer keeps for itself inside folders: never somebody's attachment. */
const SYSTEM_FILES = new Set(['thumbs.db', 'desktop.ini', 'ehthumbs.db', '__macosx']);
const isSystemFile = (name: string): boolean => name.startsWith('.') || SYSTEM_FILES.has(name.toLowerCase());

export type FolderFiles = {
  /** The files to attach, in the order the folder gave them. */
  files: File[];
  /** How many real files were left out because the folder had more than FOLDER_MAX_FILES. */
  leftOut: number;
};

/** The real files of a folder: without hidden and empty ones, and at most FOLDER_MAX_FILES. */
export function folderFilesOf(list: ArrayLike<File> | Iterable<File> | null | undefined): FolderFiles {
  const real = Array.from(list ?? []).filter((f) => f && f.size > 0 && !isSystemFile(f.name));
  return { files: real.slice(0, FOLDER_MAX_FILES), leftOut: Math.max(0, real.length - FOLDER_MAX_FILES) };
}

/**
 * Files as the list a file box gives (a FileList), for the places that were
 * written to take one. A real one where the browser can make it; where it
 * cannot, something that reads the same way.
 */
export function asFileList(files: File[]): FileList {
  try {
    if (typeof DataTransfer !== 'undefined') {
      const transfer = new DataTransfer();
      for (const f of files) transfer.items.add(f);
      if (transfer.files.length === files.length) return transfer.files;
    }
  } catch {
    /* the plain copy below */
  }
  const list: Record<number | string, unknown> = { length: files.length, item: (i: number) => files[i] ?? null };
  files.forEach((f, i) => { list[i] = f; });
  (list as { [Symbol.iterator]?: unknown })[Symbol.iterator] = () => files[Symbol.iterator]();
  return list as unknown as FileList;
}

type Entry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (f: File) => void, no?: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (entries: Entry[]) => void, no?: (e: unknown) => void) => void };
};

/** Every file under one dropped thing: itself when it is a file, all of them when it is a folder. */
async function filesUnder(entry: Entry, into: File[], limit: number): Promise<void> {
  if (into.length >= limit) return;
  if (entry.isFile && entry.file) {
    const f = await new Promise<File | null>((ok) => entry.file!((got) => ok(got), () => ok(null)));
    if (f) into.push(f);
    return;
  }
  if (!entry.isDirectory || !entry.createReader || isSystemFile(entry.name)) return;
  const reader = entry.createReader();
  // A folder hands its entries over in pieces; an empty piece is the end.
  for (;;) {
    const piece = await new Promise<Entry[]>((ok) => reader.readEntries((got) => ok(got), () => ok([])));
    if (piece.length === 0) return;
    for (const child of piece) {
      await filesUnder(child, into, limit);
      if (into.length >= limit) return;
    }
  }
}

/**
 * What was dropped on the page, with every folder opened. Where the browser
 * cannot open folders, the dropped files as they are.
 */
export async function filesFromDrop(transfer: DataTransfer | null | undefined): Promise<FolderFiles> {
  const items = transfer?.items ? Array.from(transfer.items as unknown as ArrayLike<DataTransferItem>) : [];
  const entries = items
    .map((item) => (typeof (item as unknown as { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry === 'function'
      ? (item as unknown as { webkitGetAsEntry: () => Entry | null }).webkitGetAsEntry()
      : null))
    .filter((e): e is Entry => Boolean(e));
  if (entries.length === 0) return folderFilesOf(transfer?.files ? Array.from(transfer.files as unknown as ArrayLike<File>) : []);
  const found: File[] = [];
  // A little past the limit, so the count of what was left out can be told.
  for (const entry of entries) await filesUnder(entry, found, FOLDER_MAX_FILES * 4);
  return folderFilesOf(found);
}

/** What to tell the person about a folder: nothing when all of it was taken. */
export function folderNotice(taken: FolderFiles): string | null {
  if (taken.files.length === 0) return 'That folder has no files to attach.';
  if (taken.leftOut > 0) return `The folder has more than ${FOLDER_MAX_FILES} files. The first ${FOLDER_MAX_FILES} were taken; ${taken.leftOut} ${taken.leftOut === 1 ? 'was' : 'were'} left out.`;
  return null;
}
