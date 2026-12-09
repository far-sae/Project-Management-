import { useCallback, useEffect, useMemo, useState } from "react";
import { hrRights } from "@/lib/memberAccess";
import { useAuth } from "@/context/AuthContext";
import { useOrganization } from "@/context/OrganizationContext";
import {
  ClockInInput,
  ClockInResult,
  FixTimeInput,
  TimeEntry,
  TimeEntryChange,
  clockIn as clockInSvc,
  clockOut as clockOutSvc,
  deleteTimeEntry as deleteEntrySvc,
  fixTimeEntry as fixEntrySvc,
  getOpenEntryForUser,
  getTimeEntryChanges,
  subscribeToTimeEntries,
} from "@/services/supabase/timeEntries";
import { resolveMemberDisplayName } from "@/lib/memberIdentity";
import { useForgottenClockOut } from "@/hooks/useForgottenClockOut";

const effectiveOrgId = (
  orgIdFromCtx: string | null,
  userId: string | undefined,
): string | null => {
  if (orgIdFromCtx) return orgIdFromCtx;
  if (userId) return `local-${userId}`;
  return null;
};

export const useTimeTracking = () => {
  const { user } = useAuth();
  const { organization, isOwner, isAdmin, hrAccess } = useOrganization();
  // A member the owner gave HR to sees everybody's time; with all of HR they also put entries right.
  const rights = hrRights({ isOwner, isAdmin, hrAccess });
  const canEditEntries = rights.editTime;

  const orgId = effectiveOrgId(
    organization?.organizationId ?? user?.organizationId ?? null,
    user?.userId,
  );

  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [openEntry, setOpenEntry] = useState<TimeEntry | null>(null);
  const [loading, setLoading] = useState(true);

  // Subscribe to entries (everyone gets their own; owner+admin sees all by RLS)
  useEffect(() => {
    if (!orgId) {
      setEntries([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsub = subscribeToTimeEntries(orgId, (next) => {
      setEntries(next);
      setLoading(false);
      // Recompute the user's open entry from the fresh list
      if (user?.userId) {
        const open =
          next.find(
            (e) => e.userId === user.userId && !e.clockedOutAt,
          ) ?? null;
        setOpenEntry(open);
      }
    });
    return unsub;
  }, [orgId, user?.userId]);

  // Backstop: when the realtime stream is filtered (members only see their own
  // rows), make sure we still have the open entry.
  useEffect(() => {
    if (!orgId || !user?.userId) return;
    if (openEntry) return;
    let cancelled = false;
    getOpenEntryForUser(orgId, user.userId).then((entry) => {
      if (!cancelled && entry) setOpenEntry(entry);
    });
    return () => {
      cancelled = true;
    };
  }, [orgId, user?.userId, openEntry]);

  // The database starts the shift at its own time. When one is already open it
  // is handed back (alreadyOpen) and no second shift is started.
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
      const updated = await clockOutSvc(orgId, openEntry.entryId, notes);
      setOpenEntry(null);
      return updated;
    },
    [orgId, openEntry],
  );

  // Putting a shift right (a forgotten clock-out). The database checks who may
  // and the limits again, and keeps the change with its reason.
  const fixEntry = useCallback(
    async (entryId: string, input: FixTimeInput) => {
      if (!orgId) return null;
      if (!canEditEntries) {
        throw new Error("Only the owner can fix time entries.");
      }
      return fixEntrySvc(
        orgId,
        entryId,
        input,
        user
          ? {
              userId: user.userId,
              name: resolveMemberDisplayName(user.userId, user.email, user.displayName),
            }
          : undefined,
      );
    },
    [orgId, canEditEntries, user],
  );

  /** Every earlier fix of one shift, newest first. */
  const entryChanges = useCallback(
    async (entryId: string): Promise<TimeEntryChange[]> => {
      if (!orgId) return [];
      return getTimeEntryChanges(orgId, entryId);
    },
    [orgId],
  );

  const deleteEntry = useCallback(
    async (entryId: string) => {
      if (!orgId) return;
      if (!canEditEntries) {
        throw new Error("Only the owner can delete time entries.");
      }
      await deleteEntrySvc(orgId, entryId);
    },
    [orgId, canEditEntries],
  );

  // A shift that was left open: the person says when they stopped and why (never ended for them).
  const sent = useCallback(() => setOpenEntry(null), []);
  const { forgot, sendForgotten } = useForgottenClockOut(orgId, openEntry, sent);

  const ownEntries = useMemo(
    () => entries.filter((e) => e.userId === user?.userId),
    [entries, user?.userId],
  );

  return {
    organizationId: orgId,
    loading,
    entries,
    ownEntries,
    openEntry,
    clockIn,
    clockOut,
    /** True when the person's open shift was left open: they say when they stopped and why. */
    forgot,
    sendForgotten,
    fixEntry,
    entryChanges,
    deleteEntry,
    isOwner,
    isAdmin,
    canViewAll: rights.seeAllTime,
    /** May change and delete anybody's time entries: the owner, and a member with all of HR. */
    canEditEntries,
  };
};
