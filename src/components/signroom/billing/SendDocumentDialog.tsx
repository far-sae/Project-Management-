// Before an invoice or a receipt is emailed: who it goes to, the words (from a
// template, typed, or written by AI), and how the document goes: the PDF
// attached, a private link to view it online, or both. Then "Yes, send it".
import React, { useEffect, useId, useMemo, useState } from 'react';
import { Send } from 'lucide-react';
import { balance } from '../../../../api/_signroom/shared/invoiceMath';
import type { Invoice, Payment, Workspace } from '../../../../api/_signroom/shared/types';
import { useSignroom } from '@/hooks/useSignroom';
import { formatMinor, shortDate } from '@/lib/signroom/billing';
import { leftBlanks } from '@/lib/crmEmailTemplates';
import { EmailComposer, startEmail, type ComposedEmail } from '@/components/crmHub/EmailComposer';
import { useServerData } from './useBilling';
import { FromMailboxField } from '@/components/crmHub/email/FromMailboxField';
import { ConfirmSend } from '@/components/common/ConfirmSend';
import { ReminderTick } from '@/components/signroom/Reminders';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

/** How the person chose to send it: what the server is asked for. */
export interface SendChoice {
  subject: string;
  message: string;
  attachPdf: boolean;
  includeLink: boolean;
  /** The CRM mailbox chosen in From; left out: the default one. */
  fromMailbox?: string;
  /** "Send reminders automatically", for an invoice's first send. Left out: reminders stay as they are. */
  autoReminders?: boolean;
}

/** What the fill-in words of an invoice or receipt email become. */
export function documentEmailValues(invoice: Invoice, payment?: Payment | null): Record<string, string> {
  const name = invoice.customer?.name ?? '';
  const values: Record<string, string> = {
    name,
    contact: invoice.customer?.contactName || name,
    total: formatMinor(invoice.totalMinor, invoice.currency),
    balance: formatMinor(balance(invoice), invoice.currency),
    due_date: shortDate(invoice.dueDate),
    company: invoice.branding?.companyName ?? '',
  };
  if (payment) {
    values.number = payment.receiptNumber;
    values.invoice_number = invoice.number;
    values.amount_paid = formatMinor(payment.amountMinor, invoice.currency);
    values.paid_on = shortDate(payment.paidOn);
  } else {
    values.number = invoice.number;
  }
  return values;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Who it goes to. */
  to: string;
  /** The invoice being sent, or whose receipt is sent. */
  invoice?: Invoice;
  /** The receipt being sent. */
  payment?: Payment | null;
  /** The send button's words: "Send" unless given ("Issue and send"). The question after it says "Yes, …". */
  confirmLabel?: string;
  onYes: (choice: SendChoice) => void;
}

export const SendCheck: React.FC<Props> = ({ open, onOpenChange, title, to, invoice, payment, confirmLabel, onYes }) => {
  const id = useId();
  const { workspaceId } = useSignroom();
  const kind = payment ? 'receipt' : 'invoice';
  // A draft has no letterhead yet: the company name comes from the workspace's document settings.
  const needsCompany = open && Boolean(invoice) && !invoice?.branding?.companyName;
  // The tick is for an invoice's first send (a draft being issued and sent included): never for a receipt, a paid or a voided one.
  // An invoice already sent keeps its reminders as they are; they are switched on its own page.
  const offersReminders = Boolean(invoice) && !payment && !invoice?.sentAt && invoice?.status !== 'Paid' && invoice?.status !== 'Voided';
  const session = useServerData<{ workspace?: Workspace; remindersReady?: boolean }>(needsCompany || (open && offersReminders) ? 'session' : null);
  const remindersReady = !offersReminders ? false : session.data ? session.data.remindersReady === true : null;
  /** The person's own choice; until they make one, the workspace's (Document settings). */
  const [reminderChoice, setReminderChoice] = useState<boolean | null>(null);
  const autoReminders = reminderChoice ?? session.data?.workspace?.autoReminders !== false;
  const ours = session.data?.workspace?.branding?.companyName || session.data?.workspace?.name || '';
  const values = useMemo(() => {
    if (!invoice) return {};
    const v = documentEmailValues(invoice, payment);
    return v.company ? v : { ...v, company: ours };
  }, [invoice, payment, ours]);
  const [email, setEmail] = useState<ComposedEmail>(() => startEmail(kind, values));
  const [attachPdf, setAttachPdf] = useState(true);
  const [includeLink, setIncludeLink] = useState(false);
  const [fromMailbox, setFromMailbox] = useState('');

  // Each time it opens: the ready words for this document, the PDF attached, no link.
  useEffect(() => {
    if (!open) return;
    setEmail(startEmail(kind, values));
    setAttachPdf(true);
    setIncludeLink(false);
    setReminderChoice(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, values.company]);

  const blanks = leftBlanks(`${email.subject}\n${email.body}`);
  const how = attachPdf || includeLink;
  const ready = Boolean(email.subject.trim()) && Boolean(email.body.trim()) && how && blanks.length === 0;
  // Send asks once more, in its own small window, before anything goes out.
  const [checking, setChecking] = useState(false);
  useEffect(() => { if (!open) setChecking(false); }, [open]);
  const label = confirmLabel ?? 'Send';
  const yes = confirmLabel ? `Yes, ${confirmLabel.charAt(0).toLowerCase()}${confirmLabel.slice(1)}` : 'Yes, send it';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            It is emailed to <span className="font-medium text-foreground">{to}</span>. It cannot be taken back once it is sent.
          </DialogDescription>
        </DialogHeader>

        <FromMailboxField workspaceId={workspaceId} open={open} value={fromMailbox} onChange={setFromMailbox} />
        <EmailComposer kind={kind} workspaceId={workspaceId} values={values} value={email} onChange={setEmail} />

        <fieldset className="flex flex-col gap-2 rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-medium text-foreground">How the document goes</legend>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={attachPdf} onChange={(e) => setAttachPdf(e.target.checked)} />
            <span>Attach the PDF<span className="block text-xs text-muted-foreground">The PDF is in the email.</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={includeLink} onChange={(e) => setIncludeLink(e.target.checked)} />
            <span>Add a private link<span className="block text-xs text-muted-foreground">They open it online after confirming their email. It works for 7 days.</span></span>
          </label>
          {!how && <p id={`${id}-how`} role="status" className="text-xs text-destructive">Choose the PDF, the link, or both.</p>}
        </fieldset>

        {/* The sender's yes to the two reminders: on by default, and it says exactly what goes and to whom. */}
        {offersReminders && (
          <ReminderTick what="invoice" ready={remindersReady} checked={autoReminders} onChange={setReminderChoice} to={to} className="rounded-md border border-border p-3" />
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!ready} onClick={() => setChecking(true)}>
            <Send aria-hidden />{label}
          </Button>
        </DialogFooter>
        <ConfirmSend
          open={checking}
          onOpenChange={setChecking}
          title={confirmLabel ? `${confirmLabel}?` : 'Send this email?'}
          to={to}
          what={email.subject.trim()}
          note={remindersReady && autoReminders
            ? 'Reminders then go by themselves 2 days before the due date and on the day, unless it is marked paid.'
            : undefined}
          yesLabel={yes}
          onYes={() => {
            setChecking(false);
            onYes({
              subject: email.subject.trim(), message: email.body.trim(), attachPdf, includeLink,
              ...(fromMailbox ? { fromMailbox } : {}),
              ...(remindersReady ? { autoReminders } : {}),
            });
          }}
        />
      </DialogContent>
    </Dialog>
  );
};

export default SendCheck;
