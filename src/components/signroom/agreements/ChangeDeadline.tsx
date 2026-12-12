import React, { useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import type { Agreement } from '../../../../api/_signroom/shared/types';

/** An agreement that stopped because its deadline passed (and not because it was cancelled or declined). */
export const expiredByDeadline = (a: Agreement): boolean =>
  a.status === 'Expired' && a.events.some((e) => e.type === 'Agreement expired');

/** A sent agreement whose deadline can still be moved: waiting for signatures, or expired because the deadline passed. */
export const canChangeDeadline = (a: Agreement): boolean =>
  a.needsSignature !== false && !a.trashedAt && (a.status === 'Awaiting signatures' || expiredByDeadline(a));

interface ChangeDeadlineDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agreement: Agreement;
  busy: boolean;
  /** The owner may close "Send agreement" for this person: then no email can go, and the switch stays off. */
  maySend: boolean;
  onSave: (deadline: string, notify: boolean) => void;
}

/** "Change deadline": a date and whether the signers are told by email (on unless switched off). */
export const ChangeDeadlineDialog: React.FC<ChangeDeadlineDialogProps> = ({ open, onOpenChange, agreement: a, busy, maySend, onSave }) => {
  const id = useId();
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(a.deadline || '');
  const [notify, setNotify] = useState(maySend);
  useEffect(() => {
    if (!open) return;
    setDate(a.deadline || '');
    setNotify(maySend);
  }, [open, a.deadline, maySend]);
  const expired = expiredByDeadline(a);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (date && !busy) onSave(date, notify);
          }}
        >
          <DialogHeader>
            <DialogTitle>Change the deadline</DialogTitle>
            <DialogDescription>
              The signing page and the reminders follow the new date. The signers keep the same document.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-date`}>New deadline</Label>
            <Input
              id={`${id}-date`} type="date" className="tabular-nums" value={date} min={today} disabled={busy} required
              onChange={(e) => setDate(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Signing closes at 23:59 UTC on this day.</p>
          </div>
          <div className="flex items-start justify-between gap-3 rounded-md border border-border px-3 py-2.5">
            <div className="min-w-0">
              <Label htmlFor={`${id}-tell`}>Tell the signers by email</Label>
              <p className="text-xs text-muted-foreground">
                {maySend ? 'Everyone who has not signed yet gets a short email with the new date.' : 'Sending is not open for you, so no email goes.'}
              </p>
            </div>
            <Switch id={`${id}-tell`} checked={notify} disabled={busy || !maySend} onCheckedChange={setNotify} />
          </div>
          {expired && (
            <p role="status" className="text-sm text-muted-foreground">
              {notify
                ? 'It expired, so the old links stopped working. The signers get new links by email.'
                : 'It expired, so the old links stopped working. Nobody can sign until you press Resend invitations.'}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || !date}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
