// What can be done to an invoice straight from a list, without opening it:
// record a payment (which makes the receipt), send it, download its PDF, and
// the same for each of its receipts. Every email asks first.
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Loader2, Pencil, Send, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { balance } from '../../../../api/_signroom/shared/invoiceMath';
import type { Invoice, Payment } from '../../../../api/_signroom/shared/types';
import { useSignroom } from '@/hooks/useSignroom';
import { errorSentence, formatMinor, shortDate } from '@/lib/signroom/billing';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { RecordPaymentDialog, type PaymentInput } from './RecordPaymentDialog';
import { savePdf } from './shared';

/** The question before an email goes out: "Cancel" or "Yes, send it". */
export const SendCheck: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Who it goes to, said in the question. */
  to: string;
  onYes: () => void;
}> = ({ open, onOpenChange, title, to, onYes }) => (
  <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>
          It is emailed to {to}. It cannot be taken back once it is sent.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction onClick={onYes}><Send aria-hidden />Yes, send it</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

/** Who an invoice and its receipts are emailed to: the customer as it was issued. Empty when there is nobody. */
export const invoiceEmail = (invoice: Invoice): string => invoice.customer?.email ?? '';

/** An issued invoice that still has money owed on it: a payment can be recorded. */
export const canTakePayment = (invoice: Invoice): boolean =>
  (invoice.status === 'Issued' || invoice.status === 'Part paid') && balance(invoice) > 0;

/** An issued invoice (not a draft, not voided) with somebody to email it to. */
export const canSendInvoice = (invoice: Invoice): boolean =>
  invoice.status !== 'Draft' && invoice.status !== 'Voided' && Boolean(invoiceEmail(invoice));

/**
 * "Send invoice" for an issued invoice that has somebody to email it to:
 * asks first, then emails it. Nothing is shown for any other invoice.
 */
export const SendInvoiceButton: React.FC<{
  invoice: Invoice;
  onChanged: () => void;
  /** "Send invoice" rather than the short "Send". */
  long?: boolean;
  disabled?: boolean;
}> = ({ invoice, onChanged, long, disabled }) => {
  const { client } = useSignroom();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const email = invoiceEmail(invoice);
  if (!canSendInvoice(invoice)) return null;

  const send = async () => {
    setBusy(true);
    try {
      await client.call<Invoice>(`billing/${invoice.id}/send`, {});
      toast.success(`Email sent to ${email}.`);
      onChanged();
    } catch (error) {
      toast.error(errorSentence(error, 'The email could not be sent. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const again = Boolean(invoice.sentAt);
  return (
    <>
      <Button size="sm" variant="outline" disabled={busy || disabled} onClick={() => setAsking(true)} aria-label={`Send invoice ${invoice.number}`}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
        {long ? (again ? 'Send invoice again' : 'Send invoice') : again ? 'Send again' : 'Send'}
      </Button>
      <SendCheck
        open={asking}
        onOpenChange={setAsking}
        title={`Send invoice ${invoice.number}?`}
        to={email}
        onYes={() => { setAsking(false); void send(); }}
      />
    </>
  );
};

interface ActionsProps {
  invoice: Invoice;
  /** After a payment or an email: read the list again. */
  onChanged: () => void;
  /** Offer "Download PDF" (a list that has its own PDF button leaves it out). */
  download?: boolean;
}

/** The buttons for one invoice in a list. Only what fits its status is offered. */
export const InvoiceActions: React.FC<ActionsProps> = ({ invoice, onChanged, download = true }) => {
  const { client } = useSignroom();
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [fetching, setFetching] = useState(false);

  if (invoice.status === 'Draft') {
    return (
      <Button asChild size="sm" variant="outline">
        <Link to={`/crm/invoices/${invoice.id}`} aria-label={`Continue editing ${invoice.number}`}>
          <Pencil aria-hidden />Continue editing
        </Link>
      </Button>
    );
  }

  const record = async (payment: PaymentInput) => {
    setBusy(true);
    try {
      await client.call<Invoice>(`billing/${invoice.id}/payment`, { revision: invoice.revision, ...payment });
      toast.success('Payment recorded and receipt created.');
      setPaying(false);
      onChanged();
    } catch (error) {
      toast.error(errorSentence(error, 'The payment could not be recorded. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const downloadPdf = async () => {
    setFetching(true);
    try {
      savePdf(await client.pdf(`billing/${invoice.id}/artifact`), `${invoice.number}.pdf`);
    } catch (error) {
      toast.error(errorSentence(error, 'The PDF could not be downloaded.'));
    } finally {
      setFetching(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {canTakePayment(invoice) && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setPaying(true)} aria-label={`Record payment for ${invoice.number}`}>
          <Wallet aria-hidden />Record payment
        </Button>
      )}
      <SendInvoiceButton invoice={invoice} onChanged={onChanged} disabled={busy} />
      {download && (
        <Button size="sm" variant="outline" disabled={fetching} onClick={() => void downloadPdf()} aria-label={`Download the PDF of ${invoice.number}`}>
          {fetching ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}Download PDF
        </Button>
      )}

      <RecordPaymentDialog
        open={paying}
        onOpenChange={setPaying}
        invoice={invoice}
        busy={busy}
        onRecord={(payment) => void record(payment)}
      />
    </div>
  );
};

/** The receipts of one invoice: one for each payment, each to download or send. */
export const ReceiptList: React.FC<{ invoice: Invoice; onChanged: () => void }> = ({ invoice, onChanged }) => {
  const { client } = useSignroom();
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<Payment | null>(null);
  const email = invoiceEmail(invoice);
  if (invoice.payments.length === 0) return null;

  const download = async (payment: Payment) => {
    try {
      savePdf(await client.pdf(`billing/${invoice.id}/artifact?payment=${payment.id}`), `${payment.receiptNumber}.pdf`);
    } catch (error) {
      toast.error(errorSentence(error, 'The PDF could not be downloaded.'));
    }
  };

  const send = async (payment: Payment) => {
    setBusy(payment.id);
    try {
      await client.call<Invoice>(`billing/${invoice.id}/send-receipt`, { paymentId: payment.id });
      toast.success(`Email sent to ${email}.`);
      onChanged();
    } catch (error) {
      toast.error(errorSentence(error, 'The email could not be sent. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <ul aria-label={`Receipts for ${invoice.number}`} className="flex flex-col gap-1 rounded-md bg-surface-2 px-2.5 py-1.5">
        {invoice.payments.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="font-medium tabular-nums text-foreground">{p.receiptNumber}</span>
            <span className="tabular-nums text-muted-foreground">{shortDate(p.paidOn)}</span>
            <span className="tabular-nums text-foreground">{formatMinor(p.amountMinor, invoice.currency)}</span>
            <span className="ml-auto flex items-center gap-1">
              <Button size="sm" variant="ghost" onClick={() => void download(p)} aria-label={`Download receipt ${p.receiptNumber}`}>
                <Download aria-hidden />Download
              </Button>
              {email && (
                <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setAsking(p)} aria-label={`Send receipt ${p.receiptNumber}`}>
                  {busy === p.id ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}Send receipt
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <SendCheck
        open={asking !== null}
        onOpenChange={(open) => { if (!open) setAsking(null); }}
        title={`Send receipt ${asking?.receiptNumber ?? ''}?`}
        to={email}
        onYes={() => { const chosen = asking; setAsking(null); if (chosen) void send(chosen); }}
      />
    </>
  );
};
