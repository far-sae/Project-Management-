import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { publicMessage } from '@/lib/publicError';
import { LEFT_REASON, readShiftEnd, sinceText } from '@/lib/formerStaff';
import { fixTimeEntry } from '@/services/supabase/timeEntries';
import { ShiftEndField } from './ShiftEndField';

export interface LeftShift {
  entryId: string;
  clockedInAt: Date;
  name: string;
}

interface CloseLeftShiftDialogProps {
  organizationId: string;
  /** The open shift of somebody who left. Null: the window is closed. */
  shift: LeftShift | null;
  timeZone: string;
  onOpenChange: (open: boolean) => void;
}

/**
 * "Fix time" for somebody who left with a shift still open: the owner says
 * when it ended. Nothing is filled in for them, and the same checks as every
 * fix apply (hr_fix_time_entry: not in the future, after the start, 24 hours
 * at most). The reason kept is "Left the company".
 */
export const CloseLeftShiftDialog: React.FC<CloseLeftShiftDialogProps> = ({
  organizationId, shift, timeZone, onOpenChange,
}) => {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shiftId = shift?.entryId ?? null;

  useEffect(() => {
    setValue('');
    setError(null);
  }, [shiftId]);

  const now = new Date();
  const read = shift ? readShiftEnd(value, shift.clockedInAt, timeZone, now) : null;

  const save = async () => {
    if (!shift || !read?.end) return;
    setBusy(true);
    setError(null);
    try {
      await fixTimeEntry(organizationId, shift.entryId, {
        clockedInAt: shift.clockedInAt,
        clockedOutAt: read.end,
        reason: LEFT_REASON,
      });
      toast.success('Time fixed');
      onOpenChange(false);
    } catch (e) {
      setError(publicMessage(e, 'Could not fix the time. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={shift !== null} onOpenChange={(open) => { if (!busy) onOpenChange(open); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Fix time</DialogTitle>
          <DialogDescription>
            {shift
              ? `${shift.name} left the company. Their shift since ${sinceText(shift.clockedInAt, timeZone, now)} is still open. When did it end?`
              : ''}
          </DialogDescription>
        </DialogHeader>
        {shift && (
          <ShiftEndField
            id="left-shift-end"
            clockedInAt={shift.clockedInAt}
            timeZone={timeZone}
            value={value}
            onChange={setValue}
            problem={read?.problem ?? null}
            now={now}
          />
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy || !read?.end}>
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default CloseLeftShiftDialog;
