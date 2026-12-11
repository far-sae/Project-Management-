import React from 'react';
import { Flame, Handshake } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { hotDay, type HotLeadReason } from '@/lib/crmHotLead';

/**
 * "Why this lead is hot", on the lead's page: the words of their own reply
 * that show the interest, and the day it came. Nothing when the lead has no
 * such reply.
 *
 * The words were written by somebody outside: they are shown as plain text.
 * The card states a fact that was there before the page opened, so it does
 * not move; the quote comes in word by word only in the inbox, at the moment
 * the label is made.
 */
export const HotLeadCard: React.FC<{ reason: HotLeadReason | null; onOpenDeal: () => void }> = ({ reason, onOpenDeal }) => {
  if (!reason) return null;
  return (
    <section className="rounded-lg border border-success/30 bg-success-soft">
      <div className="flex flex-col gap-2 px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Flame className="h-4 w-4 shrink-0 text-success" aria-hidden />
          Why this lead is hot
        </h2>
        <blockquote className="text-pretty break-words text-sm text-foreground">“{reason.quote}”</blockquote>
        <p className="text-xs text-muted-foreground">
          From their reply of <time dateTime={reason.at.toISOString()}>{hotDay(reason.at)}</time>.
        </p>
        <div>
          <Button size="sm" onClick={onOpenDeal}>
            <Handshake aria-hidden />Open a deal
          </Button>
        </div>
      </div>
    </section>
  );
};

export default HotLeadCard;
