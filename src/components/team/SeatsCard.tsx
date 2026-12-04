import React from 'react';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SEATS_FULL_MESSAGE } from '@/lib/publicError';
import type { PlanUsage } from '@/services/plan';

/** The plans that sell extra seats. On the others, a full plan leads to the bigger plans. */
const SELLS_SEATS = new Set(['advanced', 'premium']);

/**
 * The seats of the team's plan, on the Team page: how many are used, how many
 * invitations wait (each holds a seat), and what to do when none is left.
 * Nothing is shown while the plan is not known.
 */
export const SeatsCard: React.FC<{
  plan: PlanUsage | null;
  /** The owner and admins: they are offered a seat to buy, or the plans. Everybody else is told to ask the owner. */
  canManage: boolean;
  /** What one more seat costs a month, as it is written ("£4.99"). */
  seatPrice: string;
  onBuySeat: () => void;
  buying?: boolean;
}> = ({ plan, canManage, seatPrice, onBuySeat, buying = false }) => {
  if (!plan) return null;
  const { limit, used, pending, extra, left } = plan.seats;

  if (limit === null) {
    return (
      <section aria-label="Seats" className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3">
        <Users className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <p className="text-sm text-foreground tabular-nums">{used.toLocaleString('en-GB')} {used === 1 ? 'person' : 'people'}. No limit.</p>
      </section>
    );
  }

  const full = left !== null && left <= 0;
  return (
    <section aria-label="Seats" className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <Users className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground tabular-nums">{used} of {limit} seats used</p>
          <p className="text-xs text-muted-foreground">
            {pending > 0 && <span>{pending} {pending === 1 ? 'invitation' : 'invitations'} waiting</span>}
            {pending > 0 && extra > 0 && <span aria-hidden> · </span>}
            {extra > 0 && <span>{extra} of them bought as extra seats</span>}
          </p>
          {full && (
            <p role="status" className="mt-1 text-sm text-destructive">
              {canManage ? SEATS_FULL_MESSAGE : 'Your plan has no free seats. Ask the owner to add a seat.'}
            </p>
          )}
        </div>
      </div>
      {full && canManage && (
        SELLS_SEATS.has(plan.tier) ? (
          <Button size="sm" onClick={onBuySeat} disabled={buying} className="shrink-0">
            Buy a seat for {seatPrice} a month
          </Button>
        ) : (
          <Button asChild size="sm" variant="outline" className="shrink-0">
            <Link to="/pricing">See plans</Link>
          </Button>
        )
      )}
    </section>
  );
};
