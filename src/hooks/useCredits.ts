import { useCallback, useEffect, useState } from 'react';
import { fetchCredits, type CreditsOverview } from '@/services/credits';
import { onCreditsChanged } from '@/services/creditsSignal';

/** How often the balance is read again while the page is in front. */
export const CREDITS_REFRESH_MS = 20_000;

/** The last time the balance went down: by how much, and when (ms). */
export type CreditsDrop = { amount: number; at: number };
type Snapshot = { credits: CreditsOverview | null; drop: CreditsDrop | null };

// One reading for the whole app: the side menu and every page show the same number.
let snapshot: Snapshot = { credits: null, drop: null };
const subscribers = new Set<(s: Snapshot) => void>();
let reading = 0;
let lastRead = 0;
let stopTimers: (() => void) | null = null;

function publish(next: Snapshot): void {
  snapshot = next;
  for (const subscriber of [...subscribers]) subscriber(snapshot);
}

/** Reads the balance now. The newest answer wins; a fall is remembered, to be shown. */
export function refreshCredits(): void {
  const mine = ++reading;
  lastRead = Date.now();
  void fetchCredits().then((next) => {
    if (mine !== reading || subscribers.size === 0) return;
    const before = snapshot.credits;
    const fell = before && next && !next.unlimited && next.balance < before.balance - 0.0001;
    publish({ credits: next, drop: fell ? { amount: before.balance - next.balance, at: Date.now() } : snapshot.drop });
  });
}

function start(): void {
  const onFocus = () => refreshCredits();
  const timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') refreshCredits();
  }, CREDITS_REFRESH_MS);
  const unlisten = onCreditsChanged(refreshCredits);
  window.addEventListener('focus', onFocus);
  stopTimers = () => {
    window.clearInterval(timer);
    window.removeEventListener('focus', onFocus);
    unlisten();
  };
}

/**
 * The team's credits, kept fresh: read when the first place showing them
 * opens, when the person comes back to the tab, every 20 seconds while they
 * look, and straight after something that may cost credits (creditsChanged).
 * `credits` is null until it is known, and stays null when credits do not exist yet.
 * `drop` is the last fall of the balance.
 */
export function useCredits(): { credits: CreditsOverview | null; drop: CreditsDrop | null; refresh: () => void } {
  const [state, setState] = useState<Snapshot>(snapshot);

  useEffect(() => {
    const first = subscribers.size === 0;
    subscribers.add(setState);
    if (first) start();
    // A place that opens a moment after another uses that reading.
    if (first || Date.now() - lastRead > 5_000) refreshCredits();
    else setState(snapshot);
    return () => {
      subscribers.delete(setState);
      if (subscribers.size === 0) {
        stopTimers?.();
        stopTimers = null;
        reading += 1;
        snapshot = { credits: null, drop: null };
      }
    };
  }, []);

  const refresh = useCallback(() => refreshCredits(), []);
  return { credits: state.credits, drop: state.drop, refresh };
}
