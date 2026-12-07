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
import { RecordPaymentDialog, type PaymentInput } from './RecordPaymentDialog';
import { SendCheck, type SendChoice } from './SendDocumentDialog';
import { savePdf } from './shared';
import { usePartOpen } from '@/hooks/usePartOpen';

/** The question before an email goes out: the words, the PDF or a link, then "Yes, send it". */
export { SendCheck, type SendChoice } from './SendDocumentDialog';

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
  // The owner can close "Send invoice or receipt" for one person (Team page, "Pages").
  const maySend = usePartOpen()('action_send_invoice');
  if (!maySend || !canSendInvoice(invoice)) return null;

  const send = async (choice: SendChoice) => {
    setBusy(true);
    try {
      await client.call<Invoice>(`billing/${invoice.id}/send`, choice);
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
        invoice={invoice}
        onYes={(choice) => { setAsking(false); void send(choice); }}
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
  // What the owner closed for this person (Team page, "Pages").
  const partOpen = usePartOpen();
  const mayPay = partOpen('action_record_payment');
  const mayExport = partOpen('action_export');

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
      {mayPay && canTakePayment(invoice) && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setPaying(true)} aria-label={`Record payment for ${invoice.number}`}>
          <Wallet aria-hidden />Record payment
        </Button>
      )}
      <SendInvoiceButton invoice={invoice} onChanged={onChanged} disabled={busy} />
      {download && mayExport && (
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
  // What the owner closed for this person (Team page, "Pages").
  const partOpen = usePartOpen();
  const mayExport = partOpen('action_export');
  const maySend = partOpen('action_send_invoice');
  if (invoice.payments.length === 0) return null;

  const download = async (payment: Payment) => {
    try {
      savePdf(await client.pdf(`billing/${invoice.id}/artifact?payment=${payment.id}`), `${payment.receiptNumber}.pdf`);
    } catch (error) {
      toast.error(errorSentence(error, 'The PDF could not be downloaded.'));
    }
  };

  const send = async (payment: Payment, choice: SendChoice) => {
    setBusy(payment.id);
    try {
      await client.call<Invoice>(`billing/${invoice.id}/send-receipt`, { paymentId: payment.id, ...choice });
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
              {mayExport && (
                <Button size="sm" variant="ghost" onClick={() => void download(p)} aria-label={`Download receipt ${p.receiptNumber}`}>
                  <Download aria-hidden />Download
                </Button>
              )}
              {maySend && email && (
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
        invoice={invoice}
        payment={asking}
        onYes={(choice) => { const chosen = asking; setAsking(null); if (chosen) void send(chosen, choice); }}
      />
    </>
  );
};
