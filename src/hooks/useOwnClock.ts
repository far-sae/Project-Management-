import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useOrganization } from "@/context/OrganizationContext";
import { resolveMemberDisplayName } from "@/lib/memberIdentity";
import { useForgottenClockOut } from "@/hooks/useForgottenClockOut";
import {
  ClockInInput,
  ClockInResult,
  TimeEntry,
  clockIn as clockInSvc,
  clockOut as clockOutSvc,
  getOpenEntryForUser,
  subscribeToOwnShifts,
} from "@/services/supabase/timeEntries";

/**
 * The person's own clock, for the menu: only their open shift is loaded and
 * followed, not the whole team's time (that is useTimeTracking, for the HR
 * pages). Starting and ending a shift take the server's time. A shift that
 * was left open is not ended with Clock out: the person says when they
 * stopped and why, and the owner or HR approves it (`forgot`, `sendForgotten`).
 */
export const useOwnClock = () => {
  const { user } = useAuth();
  const { organization } = useOrganization();
  const userId = user?.userId;
  const orgId =
    organization?.organizationId ??
    user?.organizationId ??
    (userId ? `local-${userId}` : null);

  const [openEntry, setOpenEntry] = useState<TimeEntry | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!orgId || !userId) {
      setOpenEntry(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    const load = () => {
      void getOpenEntryForUser(orgId, userId).then((entry) => {
        if (cancelled) return;
        setOpenEntry(entry);
        setLoading(false);
      });
    };
    load();
    const unsubscribe = subscribeToOwnShifts(orgId, userId, load);
    // Back on the tab: look again, in case the live stream missed a change.
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener("focus", onFocus);
    };
  }, [orgId, userId]);

  const clockIn = useCallback(
    async (input: ClockInInput = {}): Promise<ClockInResult | null> => {
      if (!orgId || !user) return null;
      const result = await clockInSvc(
        orgId,
        user.userId,
        resolveMemberDisplayName(user.userId, user.email, user.displayName),
        input,
      );
      setOpenEntry(result.entry);
      return result;
    },
    [orgId, user],
  );

  const clockOut = useCallback(
    async (notes?: string | null) => {
      if (!orgId || !openEntry) return null;
      const done = await clockOutSvc(orgId, openEntry.entryId, notes);
      setOpenEntry(null);
      return done;
    },
    [orgId, openEntry],
  );

  // A shift that was left open: the person says when they stopped and why (never ended for them).
  const sent = useCallback(() => setOpenEntry(null), []);
  const { forgot, sendForgotten, timeZone } = useForgottenClockOut(orgId, openEntry, sent);

  return { openEntry, loading, clockIn, clockOut, forgot, sendForgotten, timeZone };
};
