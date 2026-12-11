import React, { useEffect, useId, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { erasePersonEverywhere, erasePreview, errorSentence } from '@/services/signals/client';
import { ERASE_WORD, eraseConfirmed, type ErasePreview } from '../../../api/_prospect/shared/signals';

/**
 * "Delete this person everywhere": the window that says exactly what goes and
 * what stays, asks for the person's name (or the word DELETE), and then
 * removes them from the organisation. A serious action, so the window is
 * plain: it does not move beyond opening and closing, and when it is done it
 * says so in one quiet line.
 */

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  contactId: string;
  /** The person's name as the page shows it (the server's own is used once it answers). */
  name: string;
  /** Called when the window is closed after the person was deleted. */
  onErased: () => void;
}

const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** What goes, as lines a person reads. Only what there is something of. */
export function deletedLines(p: ErasePreview): string[] {
  const lines: string[] = [p.leads > 1 ? `The lead, and ${n(p.leads - 1, 'other lead', 'other leads')} with the same email` : 'The lead, with its timeline and tags'];
  if (p.notes > 0) lines.push(p.files > 0 ? `${n(p.notes, 'note', 'notes')} and ${n(p.files, 'file', 'files')}` : n(p.notes, 'note', 'notes'));
  if (p.followUps > 0) lines.push(n(p.followUps, 'follow-up', 'follow-ups'));
  if (p.emails > 0) lines.push(`${n(p.emails, 'email', 'emails')}, with the replies`);
  if (p.sequences > 0) lines.push(`${n(p.sequences, 'place in a sequence', 'places in sequences')}: no step waits to be sent`);
  if (p.meetings > 0) lines.push(`${n(p.meetings, 'meeting', 'meetings')}, with the notes`);
  if (p.calls > 0) lines.push(p.recordings > 0 ? `${n(p.calls, 'call', 'calls')} and ${n(p.recordings, 'recording', 'recordings')}` : n(p.calls, 'call', 'calls'));
  if (p.signals > 0) lines.push(n(p.signals, 'buying signal', 'buying signals'));
  if (p.accounts > 0) lines.push(`${n(p.accounts, 'client account', 'client accounts')} on the Accounts tab, with the payments written there`);
  return lines;
}

/** What stays. */
export function keptLines(p: ErasePreview): string[] {
  const lines = ['Invoices and signed agreements are kept, as the law requires.'];
  if (p.deals > 0) lines.push(`${n(p.deals, 'deal stays', 'deals stay')}, without a link to this person.`);
  const hashed = p.hasEmail && p.hasPhone ? 'email and phone number' : p.hasEmail ? 'email' : p.hasPhone ? 'phone number' : '';
  if (hashed) lines.push(`A do-not-contact record: a code made from the ${hashed}, not the ${hashed} itself. With it this person is never added or emailed again.`);
  return lines;
}

export const ErasePersonDialog: React.FC<Props> = ({ open, onOpenChange, workspaceId, contactId, name, onErased }) => {
  const [preview, setPreview] = useState<ErasePreview | null>(null);
  const [problem, setProblem] = useState('');
  const [typed, setTyped] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'erasing' | 'done'>('loading');
  const inputId = useId();
  const shownName = preview?.name || name;

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setPreview(null);
    setProblem('');
    setTyped('');
    setState('loading');
    erasePreview(workspaceId, contactId)
      .then((p) => { if (alive) { setPreview(p); setState('ready'); } })
      .catch((err: unknown) => { if (alive) { setProblem(errorSentence(err, 'This could not be opened. Please try again.')); setState('ready'); } });
    return () => { alive = false; };
  }, [open, workspaceId, contactId]);

  const erase = async () => {
    setState('erasing');
    setProblem('');
    try {
      await erasePersonEverywhere(workspaceId, contactId, typed);
      setState('done');
    } catch (err) {
      setProblem(errorSentence(err, 'This person could not be deleted. Nothing was changed. Please try again.'));
      setState('ready');
    }
  };

  const close = (next: boolean) => {
    if (next || state === 'erasing') return;
    onOpenChange(false);
    if (state === 'done') onErased();
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-lg">
        {state === 'done' ? (
          <>
            <DialogHeader>
              <DialogTitle>Deleted</DialogTitle>
              <DialogDescription className="flex items-start gap-2 pt-1 text-sm text-foreground">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                <span>{shownName} was deleted everywhere. They are on your do-not-contact list and will not be added again.</span>
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Delete {shownName} everywhere?</DialogTitle>
              <DialogDescription>
                Use this when a person asks you to remove their data. It removes them from your whole organisation. This cannot be undone.
              </DialogDescription>
            </DialogHeader>

            {state === 'loading' && (
              <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />Looking up what will be deleted
              </p>
            )}

            {preview && (
              <div className="flex flex-col gap-4 text-sm">
                <div>
                  <h3 className="font-medium text-foreground">This will be deleted</h3>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted-foreground">
                    {deletedLines(preview).map((line) => <li key={line}>{line}</li>)}
                  </ul>
                </div>
                <div>
                  <h3 className="font-medium text-foreground">This is kept</h3>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted-foreground">
                    {keptLines(preview).map((line) => <li key={line}>{line}</li>)}
                  </ul>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={inputId}>
                    Type <span className="font-semibold">{shownName || ERASE_WORD}</span>{shownName ? <> or <span className="font-semibold">{ERASE_WORD}</span></> : null} to confirm
                  </Label>
                  <Input
                    id={inputId}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={state === 'erasing'}
                  />
                </div>
              </div>
            )}

            {problem && (
              <p role="alert" className="text-sm text-destructive">{problem}</p>
            )}

            <DialogFooter>
              <Button variant="outline" onClick={() => close(false)} disabled={state === 'erasing'}>Cancel</Button>
              <Button
                variant="destructive"
                disabled={!preview || state !== 'ready' || !eraseConfirmed(typed, preview.name)}
                onClick={() => void erase()}
              >
                {state === 'erasing' && <Loader2 className="animate-spin" aria-hidden />}
                Delete everywhere
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
