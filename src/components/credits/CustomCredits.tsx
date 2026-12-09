import React, { useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { priceText } from '@/types/subscription';
import {
  CREDIT_STOPS, CUSTOM_CREDITS, creditsOf, creditsPrice, type Currency,
} from '../../../supabase/functions/_shared/plans';

const words = (credits: number): string => credits.toLocaleString('en-GB');

/** The stop of the slider nearest to an amount. */
const nearestStop = (credits: number): number =>
  CREDIT_STOPS.reduce((best, stop, i) => (Math.abs(stop - credits) < Math.abs(CREDIT_STOPS[best] - credits) ? i : best), 0);

/** What was typed, as an amount that is sold: rounded to hundreds and kept between the least and the most. */
const tidy = (typed: number): number => {
  const rounded = Math.round(typed / CUSTOM_CREDITS.step) * CUSTOM_CREDITS.step;
  return Math.min(CUSTOM_CREDITS.max, Math.max(CUSTOM_CREDITS.min, rounded));
};

/** The amounts written under the line. Each stands where that amount is on the line. */
const MARKS = [CUSTOM_CREDITS.min, 5000, 20000, CUSTOM_CREDITS.max].filter((credits) => CREDIT_STOPS.includes(credits));
const LAST = CREDIT_STOPS.length - 1;
/** How far along the line a stop is, from 0 to 1. */
const along = (stop: number): number => Math.round((stop / LAST) * 10000) / 10000;
/**
 * The same place as a length. The handle is 20px wide and its middle never
 * reaches the two ends of the line, so the place is counted the same way:
 * half a handle in, then the share of what is left.
 */
const place = (share: number): string => `calc(10px + ${share} * (100% - 20px))`;

/**
 * Credits in an amount of one's own choosing. The slider has many stops in
 * round numbers, so the handle stays under the hand; the box takes any amount
 * in hundreds. The line is filled up to the handle, and the numbers under it
 * stand where those amounts are. The price shown is worked out from the same
 * price list the server uses; only the number of credits is sent, never a price.
 */
export const CustomCredits: React.FC<{
  currency: Currency;
  symbol: string;
  busy: boolean;
  onBuy: (credits: number) => void;
}> = ({ currency, symbol, busy, onBuy }) => {
  const id = useId();
  /** The amount that would be bought; null while the box holds something that is not sold. */
  const [credits, setCredits] = useState<number | null>(2500);
  const [typed, setTyped] = useState(words(2500));
  /** Where the slider stands: it follows the box to the nearest stop. */
  const [stop, setStop] = useState(() => nearestStop(2500));

  const choose = (amount: number) => {
    setCredits(amount);
    setTyped(words(amount));
    setStop(nearestStop(amount));
  };

  const type = (text: string) => {
    const digits = text.replace(/\D/g, '').slice(0, 7);
    setTyped(digits);
    const amount = digits ? creditsOf(Number(digits)) : null;
    setCredits(amount);
    if (digits) setStop(nearestStop(Number(digits)));
  };

  const price = credits === null ? null : creditsPrice(credits, currency) / 100;
  const buyWords = credits === null || price === null ? 'Buy credits' : `Buy ${words(credits)} credits for ${priceText(symbol, price)}`;

  return (
    <div role="group" aria-label="Choose your own amount" className="rounded-lg border border-border p-4">
      <p className="text-sm font-medium text-foreground">Or choose your own amount</p>

      <div className="mt-4">
        <input
          type="range"
          aria-label="How many credits"
          aria-valuetext={`${words(credits ?? CREDIT_STOPS[stop])} credits`}
          min={0}
          max={LAST}
          step={1}
          value={stop}
          disabled={busy}
          onChange={(e) => choose(CREDIT_STOPS[Number(e.target.value)] ?? CREDIT_STOPS[0])}
          style={{ '--fill': place(along(stop)) } as React.CSSProperties}
          className="credit-range w-full disabled:cursor-progress"
        />
        <div className="relative mt-1 h-5 text-xs tabular-nums text-muted-foreground" aria-hidden="true">
          {MARKS.map((credits, i) => {
            const share = along(CREDIT_STOPS.indexOf(credits));
            const edge = i === 0 ? 'left-0' : i === MARKS.length - 1 ? 'right-0' : '-translate-x-1/2';
            return (
              <span
                key={credits}
                data-mark={credits}
                data-at={share}
                className={`absolute top-0 whitespace-nowrap ${edge}`}
                style={i === 0 || i === MARKS.length - 1 ? undefined : { left: place(share) }}
              >
                {words(credits)}
              </span>
            );
          })}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="w-36">
          <label htmlFor={`${id}-credits`} className="text-xs text-muted-foreground">Credits</label>
          <Input
            id={`${id}-credits`}
            aria-label="Credits"
            inputMode="numeric"
            autoComplete="off"
            value={typed}
            disabled={busy}
            onChange={(e) => type(e.target.value)}
            onBlur={() => choose(tidy(Number(typed.replace(/\D/g, '')) || 0))}
            onFocus={(e) => e.target.select()}
            className="mt-1 tabular-nums"
          />
        </div>
        <div className="min-w-0 flex-1">
          {price === null || credits === null ? (
            <p className="text-sm text-muted-foreground">From {words(CUSTOM_CREDITS.min)} to {words(CUSTOM_CREDITS.max)} credits, in hundreds.</p>
          ) : (
            <>
              <p className="text-2xl font-semibold tabular-nums text-foreground">{priceText(symbol, price)}</p>
              <p className="text-xs text-muted-foreground">
                {priceText(symbol, Math.round((price / credits) * 10000) / 100)} for 100 credits. The more you buy, the less each one costs.
              </p>
            </>
          )}
        </div>
        <Button disabled={busy || credits === null} onClick={() => { if (credits !== null) onBuy(credits); }} aria-label={buyWords}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          {credits === null ? 'Buy credits' : `Buy ${words(credits)} credits`}
        </Button>
      </div>
    </div>
  );
};

export default CustomCredits;
