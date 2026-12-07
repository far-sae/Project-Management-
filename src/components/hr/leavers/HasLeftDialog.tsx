import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { readShiftEnd, sinceText } from '@/lib/formerStaff';
import { ShiftEndField } from './ShiftEndField';

/** A shift of the person that has no clock-out yet. */
export interface OpenShift {
  entryId: string;
  clockedInAt: Date;
}

export interface HasLeftInput {
  leftOn: string;
  note: string;
  /** When the open shift ended, as the owner chose it. Only when there is an open shift. */
  shiftEnd?: Date;
}

interface HasLeftDialogProps {
  /** The person who left. Null: the window is closed. */
  person: { userId: string; displayName: string } | null;
  /** The day the window starts with, `yyyy-MM-dd` (today in the company's time zone). */
  today: string;
  busy: boolean;
  /** The company time zone: the end of an open shift is read on its clock. */
  timeZone?: string;
  /** Their shift with no clock-out, if any: the owner says when it ended. */
  openShift?: OpenShift | null;
  /** Still looking for an open shift: nothing can be confirmed yet. */
  checkingShift?: boolean;
  /** What went wrong, in plain words, or null. */
  error?: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (input: HasLeftInput) => void;
}

/** "Has left": the owner says a person no longer works in the team, after reading what happens. */
export const HasLeftDialog: React.FC<HasLeftDialogProps> = ({
  person, today, busy, timeZone = 'UTC', openShift = null, checkingShift = false, error = null, onOpenChange, onConfirm,
}) => {
  const [leftOn, setLeftOn] = useState(today);
  const [note, setNote] = useState('');
  // The end of an open shift: empty until the owner chooses (never a guess).
  const [shiftEndValue, setShiftEndValue] = useState('');
  const personId = person?.userId ?? null;
  const shiftId = openShift?.entryId ?? null;

  // A fresh window for every person.
  useEffect(() => {
    if (!personId) return;
    setLeftOn(today);
    setNote('');
  }, [personId, today]);

  useEffect(() => {
    setShiftEndValue('');
  }, [personId, shiftId]);

  const name = person?.displayName || 'This person';
  const now = new Date();
  const shiftEnd = openShift ? readShiftEnd(shiftEndValue, openShift.clockedInAt, timeZone, now) : null;
  const shiftReady = !openShift || Boolean(shiftEnd?.end);
  return (
    <Dialog open={person !== null} onOpenChange={(open) => { if (!busy) onOpenChange(open); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{name} has left</DialogTitle>
          <DialogDescription>
            This takes away their access to your team and frees their seat. Their payslips, hours, leave and
            documents are kept (the law asks you to keep payroll records). You can&apos;t undo this here; invite them
            again if they come back.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {openShift && (
            <div className="space-y-2 rounded-md border border-warning/40 bg-warning-soft p-3">
              <p className="text-sm">
                {name} is still on the clock since {sinceText(openShift.clockedInAt, timeZone, now)}. When did that
                shift end?
              </p>
              <ShiftEndField
                id="hr-left-shift-end"
                clockedInAt={openShift.clockedInAt}
                timeZone={timeZone}
                value={shiftEndValue}
                onChange={setShiftEndValue}
                problem={shiftEnd?.problem ?? null}
                now={now}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="hr-left-on">Last working day</Label>
            <Input id="hr-left-on" type="date" value={leftOn} max="9999-12-31" onChange={(e) => setLeftOn(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hr-left-note">Note (optional)</Label>
            <Textarea id="hr-left-note" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={busy || checkingShift || !leftOn || !shiftReady}
            onClick={() =>
              onConfirm(openShift && shiftEnd?.end ? { leftOn, note, shiftEnd: shiftEnd.end } : { leftOn, note })
            }
          >
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            Yes, {name} has left
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default HasLeftDialog;
