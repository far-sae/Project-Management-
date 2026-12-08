// Saved meeting notes, wherever they are shown again: a card in the project
// chat, and a button on a lead's meeting. Both download the same PDF.
import React, { useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { publicMessage } from '@/lib/publicError';
import { downloadMeetingNotesPdf, meetingLength, meetingWhen, type MeetingNotesInput } from '@/lib/meetingNotes/meetingNotesPdf';
import { toPdfInput, type SavedMeetingNotes } from '@/lib/meetingNotes/savedNotes';

/** A button that downloads the notes as a PDF. */
export const MeetingNotesPdfButton: React.FC<{
  input: MeetingNotesInput;
  label?: string;
  variant?: 'outline' | 'ghost';
  className?: string;
}> = ({ input, label = 'Download PDF', variant = 'outline', className }) => {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await downloadMeetingNotesPdf(input);
    } catch (err) {
      toast.error(publicMessage(err, 'The PDF could not be made. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" variant={variant} className={className} onClick={() => void go()} disabled={busy}>
      {busy ? <Loader2 className="animate-spin" /> : <Download />}
      {label}
    </Button>
  );
};

/** The project-chat card of saved meeting notes. */
export const MeetingNotesCard: React.FC<{ notes: SavedMeetingNotes }> = ({ notes }) => {
  const when = meetingWhen(notes.startedAt);
  const actions = notes.notes?.actionItems.length ?? 0;
  return (
    <div className="min-w-[240px] max-w-[340px] rounded-lg border border-border bg-card p-3 text-sm leading-5 text-foreground">
      <div className="mb-2 flex items-center gap-2">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-info-soft text-info-soft-foreground">
          <FileText className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground">Meeting notes: {notes.title}</p>
          <p className="text-xs text-muted-foreground">
            {[when, meetingLength(notes.durationSec)].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>
      {notes.notes?.summary && <p className="mb-2 line-clamp-4 text-xs text-foreground">{notes.notes.summary}</p>}
      {actions > 0 && (
        <p className="mb-2 text-xs text-muted-foreground">
          {actions === 1 ? '1 action item' : `${actions} action items`}
        </p>
      )}
      <MeetingNotesPdfButton input={toPdfInput(notes)} />
    </div>
  );
};
