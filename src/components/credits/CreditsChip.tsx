import React from 'react';
import { Link } from 'react-router-dom';
import { Coins } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCredits } from '@/hooks/useCredits';
import { wholeCredits } from '@/services/credits';

/**
 * How many credits the team has left, in the side menu. For the people who can
 * open the plan in Settings (the owner and admins) it leads there, where the
 * price list is; for everybody else it is words only. Nothing is shown until
 * credits exist.
 */
export const CreditsChip: React.FC<{ className?: string; canManage?: boolean }> = ({ className, canManage = true }) => {
  const { credits } = useCredits();
  if (!credits) return null;

  const left = Math.max(0, Math.floor(credits.balance));
  const words = credits.unlimited ? 'No limit' : `${wholeCredits(credits.balance)} ${left === 1 ? 'credit' : 'credits'}`;
  const label = credits.unlimited ? 'Credits: no limit' : `${words} left`;
  const empty = !credits.unlimited && credits.enforced && left === 0;

  const inside = (
    <>
      <Coins className="h-4 w-4 shrink-0" aria-hidden />
      <span className="truncate tabular-nums">{words}</span>
    </>
  );
  const look = cn('flex h-10 items-center gap-2 rounded-md px-2 text-sm font-medium md:h-8 text-muted-foreground', empty && 'text-destructive', className);

  if (!canManage) {
    return <p aria-label={label} title={label} className={look}>{inside}</p>;
  }
  return (
    <Link
      to="/settings?tab=subscription"
      aria-label={label}
      title={label}
      className={cn(look, 'transition-colors hover:bg-foreground/[0.05] hover:text-foreground', empty && 'hover:text-destructive')}
    >
      {inside}
    </Link>
  );
};
