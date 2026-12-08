import React from 'react';
import { percent } from '@/lib/email/sequenceView';
import type { StepNumbers } from '@/services/supabase/emailSequences';

/**
 * What one email step did: sent, delivered, opened, clicked, replied, bounced
 * and unsubscribed, each with its share. Delivered and bounced are out of what
 * was sent; the rest are out of what arrived, which is what Apollo shows.
 */
export const SequenceStepNumbers: React.FC<{ numbers: StepNumbers; label?: string }> = ({ numbers: n, label }) => {
  const arrived = n.delivered;
  const cells: Array<{ name: string; value: number; share?: string; title?: string; tone?: string }> = [
    { name: 'Sent', value: n.sent },
    { name: 'Delivered', value: n.delivered, share: percent(n.delivered, n.sent) },
    {
      name: 'Opened', value: n.opened, share: percent(n.opened, arrived),
      title: n.openedAuto > 0
        ? `${n.openedAuto} more were opened by a mail app or scanner on its own, and are not counted here.`
        : 'A guess: mail apps that block pictures count nothing.',
    },
    { name: 'Clicked', value: n.clicked, share: percent(n.clicked, arrived) },
    { name: 'Replied', value: n.replied, share: percent(n.replied, arrived), tone: 'text-blue-600 dark:text-blue-400' },
    { name: 'Bounced', value: n.bounced, share: percent(n.bounced, n.sent), tone: 'text-destructive' },
    { name: 'Unsubscribed', value: n.unsubscribed, share: percent(n.unsubscribed, arrived) },
  ];
  return (
    <div aria-label={label ?? 'Step numbers'} className="grid grid-cols-4 gap-2 sm:grid-cols-7">
      {cells.map((c) => (
        <div key={c.name} title={c.title} className="rounded-md bg-secondary/40 px-2 py-1.5">
          <p className="text-[11px] text-muted-foreground">{c.name}</p>
          <p className={`text-sm font-semibold tabular-nums ${c.tone ?? ''}`}>
            {c.value}
            {c.share !== undefined && <span className="ml-1 text-xs font-normal text-muted-foreground">{c.share}</span>}
          </p>
        </div>
      ))}
    </div>
  );
};

export default SequenceStepNumbers;
