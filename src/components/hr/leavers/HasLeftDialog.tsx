import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

interface HasLeftDialogProps {
  /** The person who left. Null: the window is closed. */
  person: { userId: string; displayName: string } | null;
  /** The day the window starts with, `yyyy-MM-dd` (today in the company's time zone). */
  today: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (input: { leftOn: string; note: string }) => void;
}

/** "Has left": the owner says a person no longer works in the team, after reading what happens. */
export const HasLeftDialog: React.FC<HasLeftDialogProps> = ({ person, today, busy, onOpenChange, onConfirm }) => {
  const [leftOn, setLeftOn] = useState(today);
  const [note, setNote] = useState('');
  const personId = person?.userId ?? null;

  // A fresh window for every person.
  useEffect(() => {
    if (!personId) return;
    setLeftOn(today);
    setNote('');
  }, [personId, today]);

  const name = person?.displayName || 'This person';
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
          <div className="space-y-1.5">
            <Label htmlFor="hr-left-on">Last working day</Label>
            <Input id="hr-left-on" type="date" value={leftOn} max="9999-12-31" onChange={(e) => setLeftOn(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hr-left-note">Note (optional)</Label>
            <Textarea id="hr-left-note" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={busy || !leftOn}
            onClick={() => onConfirm({ leftOn, note })}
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
