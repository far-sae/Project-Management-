import React, { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useCredits } from '@/hooks/useCredits';
import { wholeCredits } from '@/services/credits';
import { startCreditsCheckout, startTopupCheckout } from '@/services/billing';
import { CustomCredits } from './CustomCredits';
import { publicMessage } from '@/lib/publicError';
import { priceText, topupPacksIn } from '@/types/subscription';
import type { Currency, PackId } from '../../../supabase/functions/_shared/plans';
import { CREDIT_ACTIONS, CREDIT_LABEL, OUT_OF_CREDITS_MESSAGE, RETIRED_CREDIT_ACTIONS, type CreditAction } from '../../../api/_credits/shared/actions';

/** A price as a person counts it: a tenth of a credit for an email is "1 per 10 emails". */
function priceWords(action: CreditAction, credits: number): string {
  if (action === 'email_sent' && credits > 0 && credits < 1) return `1 per ${Math.round(1 / credits)} emails`;
  return Number.isInteger(credits) ? credits.toLocaleString('en-GB') : String(credits);
}

const dayWords = (iso: string | null): string | null => {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(at);
};

/**
 * Credits, in Settings: what the team has left, when the plan credits fill up
 * again, and what each thing costs. Not shown until credits exist.
 */
export const CreditsCard: React.FC<{
  /**
   * Given for the people who may buy credits (the owner and admins): the
   * currency the packs are priced in. Left out, nothing is offered to buy.
   * `go` sends the browser to the payment page (the page itself when left out).
   */
  topUp?: { currency: Currency; symbol: string; go?: (url: string) => void };
  /** True when the person has just come back from paying for a pack. */
  thanks?: boolean;
}> = ({ topUp, thanks = false }) => {
  const { credits, refresh } = useCredits();
  /** What is being paid for now: a pack, or 'custom' for an amount of one's own. */
  const [buying, setBuying] = useState<PackId | 'custom' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // The payment is told to us a moment after the person is back: the balance is read again a few times.
  useEffect(() => {
    if (!thanks) return;
    const timers = [1500, 6000, 15000, 40000].map((ms) => window.setTimeout(refresh, ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [thanks, refresh]);

  if (!credits) return null;

  const buy = async (pack: PackId) => {
    if (!topUp || buying) return;
    setBuying(pack);
    setProblem(null);
    try {
      const url = await startTopupCheckout(pack, topUp.currency);
      (topUp.go ?? ((to: string) => { window.location.href = to; }))(url);
    } catch (e) {
      setProblem(publicMessage(e, 'The payment page could not be opened. Please try again.'));
    } finally {
      setBuying(null);
    }
  };

  const buyAmount = async (amount: number) => {
    if (!topUp || buying) return;
    setBuying('custom');
    setProblem(null);
    try {
      const url = await startCreditsCheckout(amount, topUp.currency);
      (topUp.go ?? ((to: string) => { window.location.href = to; }))(url);
    } catch (e) {
      setProblem(publicMessage(e, 'The payment page could not be opened. Please try again.'));
    } finally {
      setBuying(null);
    }
  };

  const refill = dayWords(credits.periodEnd);
  // Meetings are free: an action no longer charged is not in the price list, whatever the database still holds.
  const priced = CREDIT_ACTIONS.filter((action) => typeof credits.costs[action] === 'number' && !RETIRED_CREDIT_ACTIONS.includes(action));
  const empty = !credits.unlimited && credits.enforced && Math.floor(credits.balance) <= 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={3}>Credits</CardTitle>
        <CardDescription>
          Credits pay for AI, calls, finding leads, emails and social posts. Everybody in your team uses the same credits.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {thanks ? (
          <p role="status" className="rounded-md border border-success/40 bg-success/10 px-3 py-2 text-sm font-medium text-foreground">Thank you. Your credits are added within a minute.</p>
        ) : empty && (
          <p role="status" className="rounded-md border border-destructive/40 px-3 py-2 text-sm font-medium text-destructive">{OUT_OF_CREDITS_MESSAGE}</p>
        )}

        {credits.unlimited ? (
          <p className="text-sm text-foreground">This account has no limit. What it uses is still written down.</p>
        ) : (
          <div role="group" aria-label="Your credits" className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-border p-4">
              <p className="text-sm text-muted-foreground">Plan credits</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                {wholeCredits(credits.plan)} <span className="text-base font-normal text-muted-foreground">of {wholeCredits(credits.planGrant)}</span>
              </p>
              {refill && <p className="mt-1 text-xs text-muted-foreground">Fills up again on {refill}</p>}
            </div>
            <div className="rounded-lg border border-border p-4">
              <p className="text-sm text-muted-foreground">Top-up credits</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{wholeCredits(credits.topup)}</p>
              <p className="mt-1 text-xs text-muted-foreground">Top-up credits never run out. They are used when the plan credits are gone.</p>
            </div>
          </div>
        )}

        {topUp && !credits.unlimited && (
          <div>
            <p className="pb-2 text-sm font-medium text-foreground">Buy more credits</p>
            <div role="group" aria-label="Buy more credits" className="grid gap-2 sm:grid-cols-3">
              {topupPacksIn(topUp.currency).map((pack) => {
                const amount = `${pack.credits.toLocaleString('en-GB')} credits`;
                const price = priceText(topUp.symbol, pack.price);
                return (
                  <button
                    key={pack.id}
                    type="button"
                    onClick={() => void buy(pack.id)}
                    disabled={buying !== null}
                    aria-label={`Buy ${amount} for ${price}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 text-left transition-colors hover:border-primary hover:bg-primary/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-progress disabled:opacity-60"
                  >
                    <span className="text-sm font-medium text-foreground tabular-nums">{amount}</span>
                    <span className="text-sm font-semibold text-primary tabular-nums">{price}</span>
                  </button>
                );
              })}
            </div>
            <div className="pt-3">
              <CustomCredits currency={topUp.currency} symbol={topUp.symbol} busy={buying !== null} onBuy={(amount) => void buyAmount(amount)} />
            </div>
            {problem
              ? <p role="alert" className="pt-2 text-xs text-destructive">{problem}</p>
              : <p className="pt-2 text-xs text-muted-foreground">Bought credits never run out. They are used when this month&apos;s plan credits are gone.</p>}
          </div>
        )}

        {priced.length > 0 && (
          <div className="overflow-x-auto">
            <table aria-label="What things cost" className="w-full text-sm">
              <caption className="pb-2 text-left text-sm font-medium text-foreground">What things cost</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-2 pr-4 font-medium">What</th>
                  <th scope="col" className="py-2 text-right font-medium">Credits</th>
                </tr>
              </thead>
              <tbody>
                {priced.map((action) => (
                  <tr key={action} className="border-b border-border/60 last:border-0">
                    <td className="py-2 pr-4 text-foreground">{CREDIT_LABEL[action]}</td>
                    <td className="py-2 text-right tabular-nums text-foreground">{priceWords(action, credits.costs[action] as number)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
