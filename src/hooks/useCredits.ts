import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchCredits, type CreditsOverview } from '@/services/credits';

/** How often the balance is read again while the page is in front. */
export const CREDITS_REFRESH_MS = 60_000;

/**
 * The team's credits, kept fresh: read when the screen opens, when the person
 * comes back to the tab, and once a minute while they are looking at it.
 * `credits` is null until it is known, and stays null when credits do not exist yet.
 */
export function useCredits(): { credits: CreditsOverview | null; refresh: () => void } {
  const [credits, setCredits] = useState<CreditsOverview | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(() => {
    void fetchCredits().then((next) => {
      if (alive.current) setCredits(next);
    });
  }, []);

  useEffect(() => {
    alive.current = true;
    refresh();
    const onFocus = () => refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, CREDITS_REFRESH_MS);
    window.addEventListener('focus', onFocus);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  return { credits, refresh };
}
