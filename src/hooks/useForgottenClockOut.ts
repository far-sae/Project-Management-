import { useCallback, useEffect, useState } from "react";
import { useCompanyTimeZone } from "@/hooks/useCompanyTimeZone";
import { forgotClockOut } from "@/lib/clockOutRequest";
import {
  clockOutRequestsReady,
  sendClockOutRequest,
  type ClockOutRequest,
} from "@/services/supabase/clockOutRequests";

/**
 * A shift that was left open (the person went home without clocking out).
 *
 * `forgot` is true when the person's open shift is such a shift and a request
 * can be sent here: the clock then asks when they stopped and why, in place of
 * Clock out. `sendForgotten` sends that to the owner and HR; the database ends
 * the shift at the time the person gave. Nothing here ends a shift by itself.
 *
 * While the database is older (265 not run), or on this device only, `forgot`
 * stays false and the clock works as it did.
 */
export function useForgottenClockOut(
  organizationId: string | null,
  openEntry: { entryId: string; clockedInAt: Date } | null,
  onSent: () => void,
) {
  const { timeZone } = useCompanyTimeZone();
  const [ready, setReady] = useState(false);
  // Looked at again on every draw: the clock redraws as time goes by.
  const leftOpen = forgotClockOut(openEntry, new Date(), timeZone);

  useEffect(() => {
    if (!leftOpen || !organizationId) return;
    let alive = true;
    clockOutRequestsReady(organizationId)
      .then((ok) => {
        if (alive) setReady(ok);
      })
      .catch(() => {
        if (alive) setReady(false);
      });
    return () => {
      alive = false;
    };
  }, [leftOpen, organizationId]);

  const entryId = openEntry?.entryId ?? null;
  const sendForgotten = useCallback(
    async (stoppedAt: Date, reason: string): Promise<ClockOutRequest | null> => {
      if (!entryId) return null;
      const request = await sendClockOutRequest(entryId, stoppedAt, reason);
      onSent();
      return request;
    },
    [entryId, onSent],
  );

  return { forgot: leftOpen && ready, sendForgotten, timeZone };
}
