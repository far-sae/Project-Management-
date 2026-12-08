import { publicMessage } from '@/lib/publicError';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Loader2, Sparkles, Download, FileText, Mic, Plus, Trash2, Save } from 'lucide-react';
import { summarizeMeetingTranscript, isAIEnabled } from '@/services/ai';
import type { MeetingRecording } from '@/hooks/useMeetingRecorder';
import { downloadMeetingNotesPdf, type MeetingNotesContent } from '@/lib/meetingNotes/meetingNotesPdf';
import type { SavedMeetingNotes } from '@/lib/meetingNotes/savedNotes';
import { toast } from 'sonner';

interface MeetingNotesReviewModalProps {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  recording: MeetingRecording | null;
  /** Required for AI note generation — omit when unauthenticated. */
  userId?: string;
  /** The meeting's name: the title of the PDF and of the downloads. */
  meetingLabel?: string;
  /** True while the recorded audio is being transcribed on the server. */
  transcribing?: boolean;
  /** How far the transcript is: part `done` of `total`. */
  progress?: { done: number; total: number } | null;
  /** How many parts of the recording could not be written down. */
  missingParts?: number;
  /** Who took part in the call. */
  participants?: string[];
  /** Keeps the notes where this call belongs (project chat, the lead's meeting). Left out: download only. */
  onSave?: (notes: SavedMeetingNotes) => Promise<void>;
  /** Where the notes are kept, for the button: "Save to project chat". */
  saveLabel?: string;
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const lines = (text: string): string[] => text.split('\n').map((l) => l.trim()).filter(Boolean);

const EMPTY_ACTION = { title: '', owner: '', dueDate: '' };

export const MeetingNotesReviewModal: React.FC<MeetingNotesReviewModalProps> = ({
  open,
  onOpenChange,
  recording,
  userId,
  meetingLabel = 'meeting',
  transcribing = false,
  progress = null,
  missingParts = 0,
  participants = [],
  onSave,
  saveLabel = 'Save notes',
}) => {
  const [transcript, setTranscript] = useState('');
  const [notes, setNotes] = useState<MeetingNotesContent | null>(null);
  // Key points and open questions are edited as one per line.
  const [pointsText, setPointsText] = useState('');
  const [questionsText, setQuestionsText] = useState('');
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedKeyRef = useRef<string | null>(null);
  const aiAvailable = isAIEnabled();

  // Reset when a new recording is loaded into the modal.
  useEffect(() => {
    if (open && recording) {
      setTranscript(recording.transcript);
      setNotes(null);
      setPointsText('');
      setQuestionsText('');
      setError(null);
      savedKeyRef.current = null;
    }
  }, [open, recording]);

  const audioUrl = useMemo(() => {
    if (!recording?.audioBlob) return null;
    return URL.createObjectURL(recording.audioBlob);
  }, [recording]);

  // Revoke the object URL when the modal closes / recording changes so we
  // don't leak Blob references for long calls.
  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const stamp = (recording?.startedAt || new Date().toISOString()).replace(/[:T.]/g, '-').slice(0, 19);

  const download = (url: string, name: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleDownloadAudio = () => {
    if (!recording?.audioBlob || !audioUrl) return;
    download(audioUrl, `${meetingLabel}-${stamp}.webm`);
  };

  const handleDownloadTranscript = () => {
    if (!transcript.trim()) return;
    const url = URL.createObjectURL(new Blob([transcript], { type: 'text/plain;charset=utf-8' }));
    download(url, `${meetingLabel}-transcript-${stamp}.txt`);
    URL.revokeObjectURL(url);
  };

  /** The notes as they are on screen now. */
  const current = (): SavedMeetingNotes => ({
    title: meetingLabel,
    startedAt: recording?.startedAt ?? null,
    durationSec: recording?.durationSec ?? 0,
    participants,
    notes: notes
      ? {
          summary: notes.summary.trim(),
          decisions: lines(pointsText),
          actionItems: notes.actionItems
            .filter((a) => a.title.trim())
            .map((a) => ({ title: a.title.trim(), owner: a.owner?.trim() || '', dueDate: a.dueDate?.trim() || null })),
          openQuestions: lines(questionsText),
        }
      : null,
    transcript,
    savedAt: new Date().toISOString(),
  });

  const keyOf = (n: SavedMeetingNotes) => JSON.stringify({ ...n, savedAt: '' });

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadMeetingNotesPdf(current());
    } catch (err) {
      toast.error(publicMessage(err, 'The PDF could not be made. Please try again.'));
    } finally {
      setDownloading(false);
    }
  };

  const save = async (): Promise<boolean> => {
    if (!onSave) return true;
    const now = current();
    setSaving(true);
    try {
      await onSave(now);
      savedKeyRef.current = keyOf(now);
      toast.success('Notes saved');
      return true;
    } catch (err) {
      toast.error(publicMessage(err, 'The notes could not be saved. Please try again.'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  // Notes made but not saved yet are saved when the window is closed.
  const handleOpenChange = (next: boolean) => {
    if (!next && onSave && notes && !saving && savedKeyRef.current !== keyOf(current())) {
      void save().then(() => onOpenChange(false));
      return;
    }
    onOpenChange(next);
  };

  const handleGenerate = async () => {
    if (!userId?.trim()) {
      const msg = 'Sign in to make notes with AI.';
      setError(msg);
      toast.error(msg);
      return;
    }
    if (!transcript.trim()) {
      setError('Add some transcript text first.');
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      const meetingDay = recording?.startedAt ? recording.startedAt.slice(0, 10) : null;
      const result = await summarizeMeetingTranscript(userId, transcript, { meetingDay });
      setNotes({
        summary: result.summary,
        decisions: result.decisions,
        actionItems: result.actionItems.map((a) => ({ title: a.title, owner: a.owner ?? '', dueDate: a.dueDate ?? '' })),
        openQuestions: result.openQuestions,
      });
      setPointsText(result.decisions.join('\n'));
      setQuestionsText(result.openQuestions.join('\n'));
      toast.success('Notes are ready. Check them, then save or download.');
    } catch (err) {
      // The filter's word, never the raw error: that can say how the AI is set up.
      const msg = publicMessage(err, 'The notes could not be made. Please try again.');
      setError(msg);
      toast.error(msg);
    } finally {
      setGenerating(false);
    }
  };

  const setAction = (i: number, patch: Partial<{ title: string; owner: string; dueDate: string }>) => {
    setNotes((n) => (n ? { ...n, actionItems: n.actionItems.map((a, j) => (j === i ? { ...a, ...patch } : a)) } : n));
  };

  const busy = generating || transcribing || saving;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mic className="h-4 w-4 text-muted-foreground" aria-hidden />
            Meeting recording
          </DialogTitle>
          <DialogDescription>
            {recording?.durationSec
              ? `Recorded ${formatDuration(recording.durationSec)}.`
              : 'Recorded from the call.'}
            {' '}Check the transcript, then make notes with AI. Meeting notes are free.
          </DialogDescription>
        </DialogHeader>

        {audioUrl && (
          <div className="rounded-lg border border-border bg-surface-2 p-3">
            <audio controls src={audioUrl} className="w-full" />
            <div className="mt-2 flex justify-end">
              <Button size="sm" variant="ghost" onClick={handleDownloadAudio} className="text-muted-foreground">
                <Download />
                Download audio
              </Button>
            </div>
          </div>
        )}

        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="meeting-transcript" className="text-sm font-medium text-foreground">
              Transcript
            </label>
            <Button
              size="sm"
              variant="ghost"
              onClick={handleDownloadTranscript}
              disabled={!transcript.trim()}
              className="text-muted-foreground"
            >
              <FileText />
              Download .txt
            </Button>
          </div>
          {transcribing && (
            <p role="status" className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {progress && progress.total > 1
                ? `Writing the transcript… ${progress.done} of ${progress.total}`
                : 'Writing the transcript…'}
            </p>
          )}
          {!transcribing && missingParts > 0 && (
            <p className="mb-1.5 text-xs text-warning-soft-foreground">
              {missingParts === 1 ? 'One part' : `${missingParts} parts`} of the recording could not be written. The
              transcript shows where with “part missing”.
            </p>
          )}
          <Textarea
            id="meeting-transcript"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            rows={8}
            disabled={transcribing}
            placeholder="The transcript of your meeting shows here. You can change it before making notes."
          />
          {!transcript.trim() && !transcribing && (
            <p className="mt-1 text-xs text-muted-foreground">
              No transcript could be made from this recording. You can type your own notes here and AI will tidy them up.
            </p>
          )}
        </div>

        <div>
          <Button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={busy || !transcript.trim() || !aiAvailable || !userId?.trim()}
          >
            {generating ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {notes ? 'Make the notes again' : 'Make notes with AI'}
          </Button>
          {!aiAvailable && (
            <p className="mt-1 text-xs text-muted-foreground">
              AI notes are not switched on yet. You can still keep the audio and the transcript.
            </p>
          )}
          {aiAvailable && !userId?.trim() && (
            <p className="mt-1 text-xs text-muted-foreground">Sign in to make notes with AI.</p>
          )}
          {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
        </div>

        {notes && (
          <div className="space-y-4 rounded-lg border border-border p-4">
            <div>
              <label htmlFor="meeting-summary" className="mb-1 block text-xs font-medium text-muted-foreground">
                Summary
              </label>
              <Textarea
                id="meeting-summary"
                value={notes.summary}
                onChange={(e) => setNotes({ ...notes, summary: e.target.value })}
                rows={3}
              />
            </div>
            <div>
              <label htmlFor="meeting-points" className="mb-1 block text-xs font-medium text-muted-foreground">
                Key points and decisions (one on each line)
              </label>
              <Textarea id="meeting-points" value={pointsText} onChange={(e) => setPointsText(e.target.value)} rows={3} />
            </div>
            <fieldset>
              <legend className="mb-1 text-xs font-medium text-muted-foreground">Action items</legend>
              {notes.actionItems.length === 0 && (
                <p className="text-xs text-muted-foreground">No action items were found.</p>
              )}
              <ul className="space-y-2">
                {notes.actionItems.map((a, i) => (
                  <li key={i} className="grid grid-cols-[1fr_8rem_8rem_auto] items-center gap-2">
                    <Input
                      aria-label={`Action ${i + 1}: what`}
                      placeholder="What"
                      value={a.title}
                      onChange={(e) => setAction(i, { title: e.target.value })}
                    />
                    <Input
                      aria-label={`Action ${i + 1}: who`}
                      placeholder="Who"
                      value={a.owner ?? ''}
                      onChange={(e) => setAction(i, { owner: e.target.value })}
                    />
                    <Input
                      aria-label={`Action ${i + 1}: by when`}
                      placeholder="By when"
                      value={a.dueDate ?? ''}
                      onChange={(e) => setAction(i, { dueDate: e.target.value })}
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove action ${i + 1}`}
                      onClick={() => setNotes({ ...notes, actionItems: notes.actionItems.filter((_, j) => j !== i) })}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
              <Button
                size="sm"
                variant="ghost"
                className="mt-2 text-muted-foreground"
                onClick={() => setNotes({ ...notes, actionItems: [...notes.actionItems, { ...EMPTY_ACTION }] })}
              >
                <Plus />
                Add action item
              </Button>
            </fieldset>
            <div>
              <label htmlFor="meeting-questions" className="mb-1 block text-xs font-medium text-muted-foreground">
                Open questions (one on each line)
              </label>
              <Textarea id="meeting-questions" value={questionsText} onChange={(e) => setQuestionsText(e.target.value)} rows={2} />
            </div>
          </div>
        )}

        <DialogFooter className="flex-wrap gap-2">
          <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={saving}>
            Close
          </Button>
          {onSave && (
            <Button variant="outline" onClick={() => void save()} disabled={busy || (!notes && !transcript.trim())}>
              {saving ? <Loader2 className="animate-spin" /> : <Save />}
              {saveLabel}
            </Button>
          )}
          <Button onClick={() => void handleDownloadPdf()} disabled={downloading || transcribing || (!notes && !transcript.trim())}>
            {downloading ? <Loader2 className="animate-spin" /> : <Download />}
            Download PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default MeetingNotesReviewModal;
