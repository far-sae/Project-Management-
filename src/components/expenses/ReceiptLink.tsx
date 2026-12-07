import React, { useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { openInNewTab } from '@/lib/hrSelf';
import { publicMessage } from '@/lib/publicError';
import { getExpenseReceiptUrl, hasReceipt, type Expense } from '@/services/supabase/expenses';

interface ReceiptLinkProps {
  expense: Pick<Expense, 'invoiceUrl' | 'invoicePath' | 'invoiceName'>;
  className?: string;
  /** What the link says; the file name by default. */
  children?: React.ReactNode;
}

/**
 * Opens the receipt of an expense in a new tab. A receipt kept before has a
 * public link of its own; a new one is private and is opened through a link
 * that works for a few minutes.
 */
export const ReceiptLink: React.FC<ReceiptLinkProps> = ({ expense, className, children }) => {
  const [opening, setOpening] = useState(false);
  if (!hasReceipt(expense)) return null;

  const open = async () => {
    setOpening(true);
    try {
      await openInNewTab(() => getExpenseReceiptUrl(expense));
    } catch (e) {
      toast.error(publicMessage(e, 'The receipt could not be opened. Please try again.'));
    } finally {
      setOpening(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void open()}
      disabled={opening}
      className={cn('inline-flex items-center gap-1 text-primary hover:underline disabled:opacity-60', className)}
    >
      {children ?? (expense.invoiceName || 'Receipt')}
      {opening ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <ExternalLink className="h-3 w-3" aria-hidden />}
    </button>
  );
};

export default ReceiptLink;
