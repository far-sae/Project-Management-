// A new due date for a sent invoice with no payment. The server makes the PDF
// again with the new date; the client can be emailed the updated invoice.
import React, { useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { Invoice } from '../../../../api/_signroom/shared/types';
import { shortDate } from '@/lib/signroom/billing';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { FIELD } from './shared';

export interface DueDateChoice { dueDate: string; notify: boolean }

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoice: Invoice;
  busy: boolean;
  /** False when this person may not send invoices: the email switch is then off and locked. */
  maySend: boolean;
  onSave: (choice: DueDateChoice) => void;
}

export const ChangeDueDateDialog: React.FC<Props> = ({ open, onOpenChange, invoice, busy, maySend, onSave }) => {
  const id = useId();
  const email = invoice.customer?.email ?? '';
  const canEmail = maySend && email !== '';
  const [dueDate, setDueDate] = useState(invoice.dueDate);
  const [notify, setNotify] = useState(canEmail);

  // Each time it opens: the date as it is now, and the email switch on when an email can go.
  useEffect(() => {
    if (!open) return;
    setDueDate(invoice.dueDate);
    setNotify(canEmail);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onSave({ dueDate, notify: canEmail && notify });
          }}
        >
          <DialogHeader>
            <DialogTitle>Change due date</DialogTitle>
            <DialogDescription>
              {invoice.number} is due on {shortDate(invoice.dueDate)}. A new PDF is made with the new date.
              The amount and the lines stay the same.
            </DialogDescription>
          </DialogHeader>

          <div className={FIELD}>
            <Label htmlFor={`${id}-due`}>New due date</Label>
            <Input
              id={`${id}-due`}
              type="date"
              required
              min={invoice.issueDate}
              className="w-44 tabular-nums"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              disabled={busy}
            />
          </div>

          <div className="flex items-start gap-3">
            <Switch
              id={`${id}-notify`}
              checked={canEmail && notify}
              onCheckedChange={setNotify}
              disabled={busy || !canEmail}
            />
            <div className="grid gap-0.5">
              <Label htmlFor={`${id}-notify`}>Email the client the updated invoice</Label>
              <p className="text-xs text-muted-foreground">
                {canEmail ? `Goes to ${email}, with the new PDF attached.` : email ? 'You cannot send invoices.' : 'This invoice has no customer email address.'}
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || !dueDate}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default ChangeDueDateDialog;
