import React from 'react';
import { EARLIER_PDF, type InvoiceEvent } from '../../../../api/_signroom/shared/types';
import { shortDateTime } from '@/lib/signroom/billing';
import { Card } from './shared';

/**
 * What happened to an invoice, the newest first: who made the draft, who
 * changed it and what ("Draft updated: due date, notes"), who issued it, who
 * recorded a payment, who changed the due date. The same list on a draft and
 * on an issued invoice. The record of an earlier PDF stays in the history and
 * is not shown: the line above it says what changed.
 */
export const InvoiceActivity: React.FC<{ events: InvoiceEvent[] }> = ({ events: all }) => {
  const events = all.filter((e) => !e.type.startsWith(EARLIER_PDF));
  return (
    <Card title="Activity" count={events.length}>
      {events.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing has happened yet.</p>
      ) : (
        <ol>
          {[...events].reverse().map((e, n) => (
            <li key={n} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border/60 px-4 py-2.5 last:border-0">
              <span className="min-w-0 text-sm text-foreground">{e.type}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{shortDateTime(e.at)} · {e.actor}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
};

export default InvoiceActivity;
