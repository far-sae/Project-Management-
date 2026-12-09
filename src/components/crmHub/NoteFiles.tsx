// Files on CRM notes, as the notes show them: a button to choose files for a
// new note, and the files of a note (pictures as small previews, other files
// by name) with a way to open, download, add and remove them.
import React, { useEffect, useRef, useState } from 'react';
import { Download, File as FileIcon, FileText, Loader2, Paperclip, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { FILE_MAX_BYTES, NOTE_FILES_MAX, checkNoteFiles, fileSizeText, isImage } from '@/lib/crmNoteFiles';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { deleteNoteAttachment, noteFileLink, type NoteAttachment } from '@/services/supabase/crmHub/noteAttachments';
import { FolderPickButton } from '@/components/common/FolderPickButton';

/** Says in one message which files were left out and why. */
export const sayRefused = (refused: string[]) => {
  if (refused.length) toast.error(refused.join(' '));
};

/** Choosing files for a note that is being written. The files are kept here until the note is saved. */
export const FilePicker: React.FC<{ files: File[]; onChange: (files: File[]) => void; disabled?: boolean; existing?: number; label?: string }> = ({
  files, onChange, disabled, existing = 0, label = 'Attach files',
}) => {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <input
        ref={input} type="file" multiple className="sr-only" tabIndex={-1} aria-label={label} disabled={disabled}
        onChange={(e) => {
          const chosen = Array.from(e.target.files ?? []);
          e.target.value = '';
          const { ok, refused } = checkNoteFiles(chosen, existing + files.length);
          sayRefused(refused);
          if (ok.length) onChange([...files, ...ok]);
        }}
      />
      <Button type="button" variant="outline" size="sm" disabled={disabled || existing + files.length >= NOTE_FILES_MAX} onClick={() => input.current?.click()} title={`Any kind of file, up to ${Math.round(FILE_MAX_BYTES / 1024 / 1024)} MB each`}>
        <Paperclip aria-hidden />{label}
      </Button>
      {/* A whole folder: every file in it goes through the same checks as chosen files. */}
      <FolderPickButton
        variant="outline" disabled={disabled || existing + files.length >= NOTE_FILES_MAX}
        onFiles={(chosen) => {
          const { ok, refused } = checkNoteFiles(chosen, existing + files.length);
          sayRefused(refused);
          if (ok.length) onChange([...files, ...ok]);
        }}
      />
      {files.map((f, n) => (
        <span key={`${f.name}-${n}`} className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-border bg-secondary/60 py-0.5 pl-2 pr-1 text-xs">
          <span className="truncate">{f.name}</span>
          <span className="shrink-0 text-muted-foreground">{fileSizeText(f.size)}</span>
          <button
            type="button" disabled={disabled} aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, i) => i !== n))}
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
          >
            <X className="h-3 w-3" aria-hidden />
          </button>
        </span>
      ))}
    </div>
  );
};

/** A picture on a note, drawn from a link that runs out: it is asked for when the picture is shown. */
const Preview: React.FC<{ file: NoteAttachment }> = ({ file }) => {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    noteFileLink(file).then((url) => { if (alive) setSrc(url); }).catch(() => { /* Shown by name instead. */ });
    return () => { alive = false; };
  }, [file]);
  return src
    ? <img src={src} alt={file.fileName} className="h-full w-full object-cover" />
    : <span className="flex h-full w-full items-center justify-center"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden /></span>;
};

interface NoteFilesProps {
  files: NoteAttachment[];
  /** Adds files to the note. Left out where files cannot be added. */
  onAdd?: (files: File[]) => Promise<void>;
  /** Called after a file was taken off. */
  onRemoved: (file: NoteAttachment) => void;
  disabled?: boolean;
}

export const NoteFiles: React.FC<NoteFilesProps> = ({ files, onAdd, onRemoved, disabled }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const open = async (file: NoteAttachment, download: boolean) => {
    // The window is opened at once, while the press still counts as the person's, then sent to the link.
    const win = download ? null : window.open('about:blank', '_blank');
    // The new tab cannot reach back into this page.
    if (win) win.opener = null;
    try {
      const url = await noteFileLink(file, download);
      if (download) {
        const a = document.createElement('a');
        a.href = url;
        a.rel = 'noopener';
        a.click();
      } else if (win) {
        win.location.href = url;
      } else {
        window.open(url, '_blank', 'noopener');
      }
    } catch (error) {
      win?.close();
      toast.error(publicMessage(error, 'The file could not be opened. Please try again.'));
    }
  };

  const remove = async (file: NoteAttachment) => {
    setBusy(file.id);
    try {
      await deleteNoteAttachment(file);
      onRemoved(file);
      toast.success(`${file.fileName} was removed`);
    } catch (error) {
      toast.error(publicMessage(error, 'The file could not be removed. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  if (files.length === 0 && !onAdd) return null;
  const pictures = files.filter((f) => isImage(f.fileType));
  const others = files.filter((f) => !isImage(f.fileType));

  return (
    <div className="mt-2 flex flex-col gap-2" aria-label="Files on this note" role="group">
      {pictures.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {pictures.map((file) => (
            <li key={file.id} className="group relative h-20 w-20 overflow-hidden rounded-md border border-border bg-secondary">
              <button type="button" className="h-full w-full" onClick={() => void open(file, false)} aria-label={`Open ${file.fileName}`} title={file.fileName}>
                <Preview file={file} />
              </button>
              <button
                type="button" disabled={disabled || busy === file.id} aria-label={`Remove ${file.fileName}`} onClick={() => void remove(file)}
                className="absolute right-1 top-1 inline-flex h-6 w-6 items-center justify-center rounded-full bg-background/90 text-muted-foreground opacity-100 shadow-sm hover:text-destructive md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
              >
                {busy === file.id ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <X className="h-3 w-3" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="flex flex-col gap-1">
          {others.map((file) => (
            <li key={file.id} className="flex min-w-0 items-center gap-2 rounded-md border border-border px-2 py-1.5 text-sm">
              {file.fileType === 'application/pdf' ? <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : <FileIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
              <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => void open(file, file.fileType !== 'application/pdf')} title={file.fileName}>
                {file.fileName}
              </button>
              <span className="shrink-0 text-xs text-muted-foreground">{fileSizeText(file.fileSize)}</span>
              <Button type="button" variant="ghost" size="sm" className="h-7 w-7 px-0" aria-label={`Download ${file.fileName}`} onClick={() => void open(file, true)}>
                <Download aria-hidden />
              </Button>
              <Button type="button" variant="ghost" size="sm" className="h-7 w-7 px-0 text-muted-foreground hover:text-destructive" disabled={disabled || busy === file.id} aria-label={`Remove ${file.fileName}`} onClick={() => void remove(file)}>
                {busy === file.id ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {onAdd && files.length < NOTE_FILES_MAX && (
        <div>
          <input
            ref={input} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Add files to this note" disabled={disabled || adding}
            onChange={async (e) => {
              const chosen = Array.from(e.target.files ?? []);
              e.target.value = '';
              const { ok, refused } = checkNoteFiles(chosen, files.length);
              sayRefused(refused);
              if (!ok.length) return;
              setAdding(true);
              try {
                await onAdd(ok);
              } finally {
                setAdding(false);
              }
            }}
          />
          <FolderPickButton
            label="Add a folder to this note" className="h-7 w-7 text-muted-foreground" disabled={disabled || adding}
            onFiles={async (chosen) => {
              const { ok, refused } = checkNoteFiles(chosen, files.length);
              sayRefused(refused);
              if (!ok.length) return;
              setAdding(true);
              try {
                await onAdd(ok);
              } finally {
                setAdding(false);
              }
            }}
          />
          <Button type="button" variant="ghost" size="sm" className={cn('h-7 px-2 text-xs text-muted-foreground')} disabled={disabled || adding} onClick={() => input.current?.click()}>
            {adding ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}Add files
          </Button>
        </div>
      )}
    </div>
  );
};

export default NoteFiles;
