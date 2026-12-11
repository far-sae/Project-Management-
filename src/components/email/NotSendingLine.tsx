import React from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { NotSending } from '@/lib/email/whyNotSending';

/**
 * One plain line under a campaign or a sequence that is not sending: the
 * reason and what to do about it (src/lib/email/whyNotSending.ts). Nothing
 * when there is no reason. It is plain text that states a fact: it does not
 * move.
 */
export const NotSendingLine: React.FC<{ why: NotSending | null; className?: string }> = ({ why, className }) => {
  if (!why) return null;
  const Icon = why.tone === 'warning' ? AlertTriangle : Info;
  return (
    <p
      data-not-sending={why.reason}
      className={cn('flex items-start gap-1.5 text-xs', why.tone === 'warning' ? 'text-warning-soft-foreground' : 'text-muted-foreground', className)}
    >
      <Icon className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', why.tone === 'warning' && 'text-warning')} aria-hidden />
      <span><span className="font-medium">{why.tone === 'warning' ? 'Not sending: ' : ''}</span>{why.line}</span>
    </p>
  );
};

export default NotSendingLine;
