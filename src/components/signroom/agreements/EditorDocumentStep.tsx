import React, { useId, useRef, useState } from 'react';
import {
  ArrowRight, Download, FileUp, Loader2, PenLine, ShieldCheck, TriangleAlert,
} from 'lucide-react';
import { AI_REVIEW_SENTENCE } from '@/lib/signroom/aiDraft';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import PdfViewer from '@/components/signroom/PdfViewer';
import type { Agreement } from '../../../../api/_signroom/shared/types';
import { AgreementLivePreview } from './AgreementLivePreview';
import { AgreementTextEditor } from './AgreementTextEditor';
import { BlanksPanel } from './BlanksPanel';
import { blanksOf } from '../../../../api/_signroom/shared/agreementMarkup';
import { Card, Notice } from './Card';
import { usePartOpen } from '@/hooks/usePartOpen';
import { cn } from '@/lib/utils';

/** edit: the words open in the editor. letterhead: the PDF with the company letterhead. asis: the PDF exactly as it is. */
export type UploadMode = 'edit' | 'letterhead' | 'asis';

const UPLOAD_MODES: Array<{ value: UploadMode; label: string }> = [
  { value: 'edit', label: 'Editable text' },
  { value: 'letterhead', label: 'PDF with my letterhead' },
  { value: 'asis', label: 'PDF as it is' },
];

interface EditorDocumentStepProps {
  draft: Agreement;
  /** The workspace the draft belongs to: with it the document is shown beside the text as it is written. */
  workspaceId?: string | null;
  busy: boolean;
  /** Show the uploaded PDF's summary instead of the text editor. */
  uploaded: boolean;
  onTitle: (title: string) => void;
  /** The whole new text of the agreement. */
  onText: (content: string) => void;
  /** What to do with an uploaded PDF: open its words to edit, or use the PDF with or without the letterhead. */
  onUpload: (file: File, mode: UploadMode) => void;
  onWriteInstead: () => void;
  onPrepare: () => void;
  onDownloadSource: () => void;
  /** Opens Draft with AI. Offered only while the text is written here, never for an uploaded PDF. */
  onDraftWithAi?: () => void;
  /** The text came from an AI draft and the person has not saved since: keep the reminder to check it in view. */
  aiWritten?: boolean;
  /** "Needs the client's signature" (true) or "No signature needed" (false). Without a handler the choice is not shown. */
  needsSignature?: boolean;
  onNeedsSignature?: (needsSignature: boolean) => void;
}

/** Step 1: the document itself, written here or uploaded as a PDF, and the exact PDF signers will see. */
export const EditorDocumentStep: React.FC<EditorDocumentStepProps> = ({
  draft, workspaceId, busy, uploaded, onTitle, onText, onUpload, onWriteInstead, onPrepare, onDownloadSource, onDraftWithAi, aiWritten = false,
  needsSignature = true, onNeedsSignature,
}) => {
  const mayExport = usePartOpen()('action_export'); // the owner can close Export and download for one person
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const blanksLeft = blanksOf(draft.content).length;
  const [mode, setMode] = useState<UploadMode>('edit');

  return (
    <Card
      title="Start with the document"
      note={needsSignature
        ? 'Write your terms, or upload a PDF. Every signer reviews the same frozen PDF.'
        : 'Write your terms, or upload a PDF. Everyone gets the same frozen PDF.'}
      action={(
        <div className="flex flex-wrap items-center gap-2">
          {!uploaded && onDraftWithAi && (
            <Button type="button" variant="outline" disabled={busy} onClick={onDraftWithAi}>
              <PenLine aria-hidden /> Draft with AI
            </Button>
          )}
          <input
            ref={file}
            type="file"
            accept="application/pdf,.pdf"
            aria-label="Upload agreement PDF"
            className="sr-only"
            tabIndex={-1}
            disabled={busy}
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              if (chosen) onUpload(chosen, mode);
              e.target.value = '';
            }}
          />
          <Button type="button" variant="outline" disabled={busy} onClick={() => file.current?.click()}>
            <FileUp aria-hidden /> Upload PDF
          </Button>
          <div className="flex items-center gap-2">
            <Label htmlFor={`${id}-upload-as`} className="text-xs font-normal text-muted-foreground">Upload as</Label>
            <Select value={mode} onValueChange={(v) => setMode(v as UploadMode)} disabled={busy}>
              <SelectTrigger id={`${id}-upload-as`} aria-label="Upload as" className="h-9 w-[190px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {UPLOAD_MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
    >
      <div className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-title`}>Agreement title</Label>
          <Input id={`${id}-title`} value={draft.title} maxLength={150} onChange={(e) => onTitle(e.target.value)} />
        </div>

        {onNeedsSignature && <SignatureChoice value={needsSignature} disabled={busy} onChange={onNeedsSignature} />}

        {uploaded ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary/50 px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <FileUp className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-medium">Uploaded PDF is ready</p>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {draft.pages.length} pages · rotation and crop normalised · private storage
                </p>
              </div>
            </div>
            <Button type="button" variant="outline" disabled={busy} onClick={onWriteInstead}>Write instead</Button>
          </div>
        ) : (
          // On a wide screen the writing page is on the left, and the blanks and the preview are one column beside it,
          // one under the other, so no space opens between them. On a narrow one the blanks come first, then the page,
          // then the preview (the column is "contents" there, so its two parts take their own places).
          <div className={workspaceId ? 'grid items-start gap-5 xl:grid-cols-2' : 'flex flex-col gap-3'}>
          <div
            data-testid="agreement-side"
            className="contents xl:sticky xl:top-[calc(var(--crm-bar,0px)_+_1rem)] xl:col-start-2 xl:row-start-1 xl:flex xl:max-h-[calc(100vh_-_2rem_-_var(--crm-bar,0px))] xl:min-w-0 xl:flex-col xl:gap-5 xl:overflow-y-auto"
          >
            <div className="order-1 min-w-0 empty:hidden xl:order-none">
              <BlanksPanel content={draft.content} onFill={onText} disabled={busy} />
            </div>
            {workspaceId && (
              <AgreementLivePreview
                workspaceId={workspaceId} agreementId={draft.id} title={draft.title} content={draft.content}
                needsSignature={needsSignature} className="order-3 min-w-0 xl:order-none"
              />
            )}
          </div>
          <div className="order-2 flex min-w-0 flex-col gap-2 xl:order-none xl:col-start-1 xl:row-start-1" data-testid="agreement-writing">
            {aiWritten && (
              <Notice icon={<TriangleAlert />} className="text-foreground">
                <span className="font-medium">This text was written by AI.</span>{' '}
                <span>{AI_REVIEW_SENTENCE}</span>
              </Notice>
            )}
            {/* Written like a document. A formal reading font: an agreement is read, not coded; the exact font of the PDF is the one chosen in Document settings. */}
            <AgreementTextEditor
              value={draft.content}
              onChange={onText}
              disabled={busy}
              placeholder="Write the agreement terms here. Use the toolbar for headings, bold, lists, tables, alignment and page breaks. The sender is responsible for the terms."
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">
                {blanksLeft > 0
                  ? `Fill in the ${blanksLeft === 1 ? 'blank' : `${blanksLeft} blanks`} before preparing the PDF.`
                  : 'What you see here is what the PDF shows, in the font of your Document settings.'}
              </p>
              <Button type="button" disabled={busy || blanksLeft > 0} onClick={onPrepare}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}
                {busy ? 'Preparing…' : draft.documentHash ? 'Rebuild PDF' : needsSignature ? 'Prepare signing PDF' : 'Prepare PDF'}
                {!busy && <ArrowRight aria-hidden />}
              </Button>
            </div>
          </div>
          </div>
        )}

        {draft.documentHash && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Exact PDF preview</h3>
              {mayExport && (
                <Button type="button" variant="ghost" size="sm" onClick={onDownloadSource}>
                  <Download aria-hidden /> Download source
                </Button>
              )}
            </div>
            <PdfViewer
              key={draft.documentHash}
              agreement={{ id: draft.id, kind: 'source', version: draft.documentHash }}
            />
          </div>
        )}

        <Notice icon={<ShieldCheck />}>
          Uploads require a clean virus check, then receive structural checks and PDF normalisation before signing.
        </Notice>
      </div>
    </Card>
  );
};

export default EditorDocumentStep;

const CHOICES: Array<{ value: boolean; label: string; note: string }> = [
  { value: true, label: 'Needs the client’s signature', note: 'The client signs online. The PDF has boxes for their initials and signature.' },
  { value: false, label: 'No signature needed (send to read)', note: 'The client gets the PDF by email. No boxes, nothing to sign.' },
];

/** Whether the client signs the document, or only gets it to read. */
const SignatureChoice: React.FC<{ value: boolean; disabled?: boolean; onChange: (value: boolean) => void }> = ({ value, disabled, onChange }) => {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={`${id}-label`} className="flex flex-col gap-1.5">
      <span id={`${id}-label`} className="text-sm font-medium leading-none">Signature</span>
      <div className="grid gap-2 sm:grid-cols-2">
        {CHOICES.map((c) => (
          <label
            key={String(c.value)}
            className={cn(
              'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors',
              value === c.value ? 'border-foreground bg-secondary' : 'border-border hover:bg-secondary/60',
              disabled && 'cursor-not-allowed opacity-60',
            )}
          >
            <input
              type="radio"
              name={`${id}-signature`}
              className="mt-0.5 h-4 w-4 accent-current"
              checked={value === c.value}
              disabled={disabled}
              aria-labelledby={`${id}-${c.value}-name`}
              aria-describedby={`${id}-${c.value}-note`}
              onChange={() => onChange(c.value)}
            />
            <span className="min-w-0">
              <span id={`${id}-${c.value}-name`} className="block font-medium text-foreground">{c.label}</span>
              <span id={`${id}-${c.value}-note`} className="block text-xs text-muted-foreground">{c.note}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
};
