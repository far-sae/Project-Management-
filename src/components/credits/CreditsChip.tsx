import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Coins } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCredits, type CreditsDrop } from '@/hooks/useCredits';
import { wholeCredits } from '@/services/credits';
import { setCanTopUp } from '@/lib/outOfCredits';

/** How long "−4" stays next to the balance after it went down. */
export const DROP_SHOWN_MS = 6_000;

/** "−4", "−0.1": what went, as it is, with a real minus sign. */
export const dropWords = (amount: number): string =>
  `−${amount >= 1 ? Math.round(amount).toLocaleString('en-GB') : (Math.round(amount * 10) / 10 || 0.1).toString()}`;

/** The last fall of the balance, while it is recent enough to show. */
function useRecentDrop(drop: CreditsDrop | null): CreditsDrop | null {
  const [, tick] = useState(0);
  const left = drop ? DROP_SHOWN_MS - (Date.now() - drop.at) : 0;
  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => tick((n) => n + 1), left + 50);
    return () => window.clearTimeout(timer);
  }, [drop, left]);
  return left > 0 ? drop : null;
}

/**
 * How many credits the team has left: in the side menu, and at the top of the
 * pages where credits are used (Email, Calls, CRM, Find leads, Social, projects).
 * It goes down straight after something is used, and shows how much went.
 * For the person who can open the plan in Settings (the owner) it leads
 * there, where the price list is; for everybody else it is words only.
 * Nothing is shown until credits exist.
 */
export const CreditsChip: React.FC<{
  className?: string; canManage?: boolean; variant?: 'menu' | 'page';
  /** An Org admin: the chip leads to "Credits used" (where the credits of their workspace went), with nothing to buy. */
  seesUse?: boolean;
}> = ({
  className, canManage = true, variant = 'menu', seesUse = false,
}) => {
  const { credits, drop } = useCredits();
  const recent = useRecentDrop(drop);
  // The side menu knows whether this person is the owner: the owner is offered a Top up when out of credits.
  useEffect(() => {
    if (variant === 'menu') setCanTopUp(canManage);
  }, [variant, canManage]);
  if (!credits) return null;

  const left = Math.max(0, Math.floor(credits.balance));
  const words = credits.unlimited ? 'No limit' : `${wholeCredits(credits.balance)} ${left === 1 ? 'credit' : 'credits'}`;
  const label = credits.unlimited ? 'Credits: no limit' : `${words} left`;
  const empty = !credits.unlimited && credits.enforced && left === 0;

  const inside = (
    <>
      <Coins className="h-4 w-4 shrink-0" aria-hidden />
      <span className="truncate tabular-nums">{words}</span>
      {recent && !credits.unlimited && (
        <span aria-hidden className="shrink-0 rounded bg-destructive/10 px-1 text-xs font-semibold tabular-nums text-destructive">
          {dropWords(recent.amount)}
        </span>
      )}
    </>
  );
  const look = cn(
    variant === 'page'
      ? 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-muted-foreground'
      : 'flex h-10 items-center gap-2 rounded-md px-2 text-sm font-medium md:h-8 text-muted-foreground',
    empty && 'text-destructive',
    className,
  );

  if (!canManage && !seesUse) {
    return <p aria-label={label} title={label} className={look}>{inside}</p>;
  }
  return (
    <Link
      to={canManage ? '/settings?tab=subscription' : '/settings?tab=credits-used'}
      aria-label={label}
      title={label}
      className={cn(look, 'transition-colors hover:bg-foreground/[0.05] hover:text-foreground', empty && 'hover:text-destructive')}
    >
      {inside}
    </Link>
  );
};
