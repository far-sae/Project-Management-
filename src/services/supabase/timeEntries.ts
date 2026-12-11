import { supabase } from "./config";
import { logger } from "@/lib/logger";
import { REASON_NEEDED, timeFixProblem } from "@/lib/hrClock";
import { allRows } from "./crmHub/allRows";
import { liveChannel } from './liveChannel';

/** Where reading all time entries stops whatever happens (a guard against a mistake, far above real use). */
const MAX_TIME_ROWS = 200_000;

export interface TimeEntry {
  entryId: string;
  organizationId: string;
  userId: string;
  userName?: string;
  projectId?: string | null;
  projectName?: string | null;
  notes?: string | null;
  clockedInAt: Date;
  clockedOutAt: Date | null;
  durationSeconds: number | null;
  editedBy?: string | null;
  editedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** True when the shift was closed for the person (nobody clocked out for 24 hours). */
  autoClosed?: boolean;
}

export interface ClockInInput {
  projectId?: string | null;
  projectName?: string | null;
  notes?: string | null;
}

/** A fix of a shift by the owner (or a member with all of HR). A reason is always needed. */
export interface FixTimeInput {
  clockedInAt: Date;
  /** Null keeps an open shift open. A closed shift must keep an end. */
  clockedOutAt: Date | null;
  notes?: string | null;
  reason: string;
}

export interface ClockInResult {
  entry: TimeEntry;
  /** A shift was already open: it is handed back and no new one is started. */
  alreadyOpen: boolean;
}

/** One fix of a shift: who, when, the times before and after, and why. */
export interface TimeEntryChange {
  changeId: string;
  entryId: string;
  organizationId?: string;
  userId?: string;
  changedBy?: string | null;
  changedByName?: string | null;
  changedAt: Date;
  oldClockedInAt: Date | null;
  newClockedInAt: Date | null;
  oldClockedOutAt: Date | null;
  newClockedOutAt: Date | null;
  reason: string;
}

const mapEntry = (row: Record<string, unknown>): TimeEntry => ({
  entryId: row.entry_id as string,
  organizationId: row.organization_id as string,
  userId: row.user_id as string,
  userName: (row.user_name as string) ?? undefined,
  projectId: (row.project_id as string) ?? null,
  projectName: (row.project_name as string) ?? null,
  notes: (row.notes as string) ?? null,
  clockedInAt: new Date(row.clocked_in_at as string),
  clockedOutAt: row.clocked_out_at
    ? new Date(row.clocked_out_at as string)
    : null,
  durationSeconds:
    row.duration_seconds == null ? null : Number(row.duration_seconds),
  editedBy: (row.edited_by as string) ?? null,
  editedAt: row.edited_at ? new Date(row.edited_at as string) : null,
  createdAt: new Date(row.created_at as string),
  updatedAt: new Date(row.updated_at as string),
  autoClosed: Boolean(row.auto_closed),
});

const isLocalOrg = (orgId: string) => orgId.startsWith("local-");
const localKey = (orgId: string) => `pm_time_entries_${orgId}`;

const readLocal = (orgId: string): TimeEntry[] => {
  try {
    const raw = localStorage.getItem(localKey(orgId));
    if (!raw) return [];
    return (JSON.parse(raw) as TimeEntry[]).map((e) => ({
      ...e,
      clockedInAt: new Date(e.clockedInAt),
      clockedOutAt: e.clockedOutAt ? new Date(e.clockedOutAt) : null,
      createdAt: new Date(e.createdAt),
      updatedAt: new Date(e.updatedAt),
      editedAt: e.editedAt ? new Date(e.editedAt) : null,
    }));
  } catch {
    return [];
  }
};

const writeLocal = (orgId: string, entries: TimeEntry[]) => {
  localStorage.setItem(localKey(orgId), JSON.stringify(entries));
};

const computeDuration = (entry: TimeEntry): number | null =>
  entry.clockedOutAt
    ? Math.max(
        0,
        Math.floor(
          (entry.clockedOutAt.getTime() - entry.clockedInAt.getTime()) / 1000,
        ),
      )
    : null;

export const getOpenEntryForUser = async (
  organizationId: string,
  userId: string,
): Promise<TimeEntry | null> => {
  if (isLocalOrg(organizationId)) {
    return (
      readLocal(organizationId).find(
        (e) => e.userId === userId && !e.clockedOutAt,
      ) ?? null
    );
  }

  const { data, error } = await supabase
    .from("time_entries")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .is("clocked_out_at", null)
    .order("clocked_in_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    logger.error("Failed to fetch open time entry:", error);
    return null;
  }
  return data ? mapEntry(data) : null;
};

const dateOrNull = (v: unknown): Date | null => (v ? new Date(v as string) : null);

const mapChange = (row: Record<string, unknown>): TimeEntryChange => ({
  changeId: row.change_id as string,
  entryId: row.entry_id as string,
  organizationId: (row.organization_id as string) ?? undefined,
  userId: (row.user_id as string) ?? undefined,
  changedBy: (row.changed_by as string) ?? null,
  changedByName: (row.changed_by_name as string) ?? null,
  changedAt: new Date(row.changed_at as string),
  oldClockedInAt: dateOrNull(row.old_clocked_in_at),
  newClockedInAt: dateOrNull(row.new_clocked_in_at),
  oldClockedOutAt: dateOrNull(row.old_clocked_out_at),
  newClockedOutAt: dateOrNull(row.new_clocked_out_at),
  reason: (row.reason as string) ?? "",
});

const changesKey = (orgId: string) => `pm_time_entry_changes_${orgId}`;

const readLocalChanges = (orgId: string): TimeEntryChange[] => {
  try {
    const raw = localStorage.getItem(changesKey(orgId));
    if (!raw) return [];
    return (JSON.parse(raw) as Record<string, unknown>[]).map((c) => ({
      ...(c as unknown as TimeEntryChange),
      changedAt: new Date(c.changedAt as string),
      oldClockedInAt: dateOrNull(c.oldClockedInAt),
      newClockedInAt: dateOrNull(c.newClockedInAt),
      oldClockedOutAt: dateOrNull(c.oldClockedOutAt),
      newClockedOutAt: dateOrNull(c.newClockedOutAt),
    }));
  } catch {
    return [];
  }
};

/**
 * Starts a shift. The time is the database's (now() in hr_clock_in), never the
 * device's. A shift that is already open is handed back, and no second one is
 * started.
 */
export const clockIn = async (
  organizationId: string,
  userId: string,
  userName: string,
  input: ClockInInput = {},
): Promise<ClockInResult> => {
  if (isLocalOrg(organizationId)) {
    // On this device only (no team yet): there is no server to ask the time.
    const existing = await getOpenEntryForUser(organizationId, userId);
    if (existing) return { entry: existing, alreadyOpen: true };
    const now = new Date();
    const entry: TimeEntry = {
      entryId: crypto.randomUUID(),
      organizationId,
      userId,
      userName,
      projectId: input.projectId ?? null,
      projectName: input.projectName ?? null,
      notes: input.notes ?? null,
      clockedInAt: now,
      clockedOutAt: null,
      durationSeconds: null,
      createdAt: now,
      updatedAt: now,
    };
    writeLocal(organizationId, [entry, ...readLocal(organizationId)]);
    return { entry, alreadyOpen: false };
  }

  const { data, error } = await supabase.rpc("hr_clock_in", {
    p_org: organizationId,
    p_user_name: userName,
    p_project_id: input.projectId ?? null,
    p_project_name: input.projectName ?? null,
    p_notes: input.notes ?? null,
  });

  if (error) {
    logger.error("Failed to clock in:", error);
    throw error;
  }
  const result = (data ?? {}) as { entry?: Record<string, unknown>; already_open?: boolean };
  if (!result.entry) throw new Error("Could not clock in. Please try again.");
  return { entry: mapEntry(result.entry), alreadyOpen: Boolean(result.already_open) };
};

/**
 * Ends the person's own open shift. The time is the database's (now() in
 * hr_clock_out). Null when the shift was already ended (in another tab, or by
 * the owner).
 */
export const clockOut = async (
  organizationId: string,
  entryId: string,
  notes?: string | null,
): Promise<TimeEntry | null> => {
  if (isLocalOrg(organizationId)) {
    const now = new Date();
    const all = readLocal(organizationId);
    const idx = all.findIndex((e) => e.entryId === entryId);
    if (idx === -1 || all[idx].clockedOutAt) return null;
    const updated: TimeEntry = {
      ...all[idx],
      clockedOutAt: now,
      notes: notes ?? all[idx].notes,
      updatedAt: now,
    };
    updated.durationSeconds = computeDuration(updated);
    all[idx] = updated;
    writeLocal(organizationId, all);
    return updated;
  }

  const { data, error } = await supabase.rpc("hr_clock_out", {
    p_org: organizationId,
    p_entry: entryId,
    p_notes: notes ?? null,
  });

  if (error) {
    logger.error("Failed to clock out:", error);
    throw error;
  }
  const result = (data ?? {}) as { entry?: Record<string, unknown> | null };
  return result.entry ? mapEntry(result.entry) : null;
};

export const getOrganizationTimeEntries = async (
  organizationId: string,
  /** throwOnError: a failed read throws (Reports shows it) instead of giving an empty list. */
  opts: { throwOnError?: boolean } = {},
): Promise<TimeEntry[]> => {
  if (isLocalOrg(organizationId)) {
    return readLocal(organizationId).sort(
      (a, b) => b.clockedInAt.getTime() - a.clockedInAt.getTime(),
    );
  }

  // The database hands out at most 1,000 rows per request: read every page,
  // or totals quietly come out short. Sorted by something that never ties.
  try {
    const rows = await allRows<Record<string, unknown>>(
      (from, to) =>
        supabase
          .from("time_entries")
          .select("*")
          .eq("organization_id", organizationId)
          .order("clocked_in_at", { ascending: false })
          .order("entry_id", { ascending: false })
          .range(from, to),
      MAX_TIME_ROWS,
    );
    if (rows.length >= MAX_TIME_ROWS) {
      logger.warn(`Time entries: stopped reading at ${MAX_TIME_ROWS} rows.`);
    }
    return rows.map(mapEntry);
  } catch (error) {
    logger.error("Failed to load time entries:", error);
    if (opts.throwOnError) throw error;
    return [];
  }
};

/**
 * Puts a shift right (a forgotten clock-out). Only the owner, or a member with
 * all of HR; never in the future, never before the start, 24 hours at most,
 * and always with a reason. The database checks all of it again
 * (hr_fix_time_entry) and keeps the change in time_entry_changes.
 */
export const fixTimeEntry = async (
  organizationId: string,
  entryId: string,
  input: FixTimeInput,
  editor?: { userId: string; name?: string | null },
): Promise<TimeEntry> => {
  const reason = input.reason.trim();
  if (!reason) throw new Error(REASON_NEEDED);

  if (isLocalOrg(organizationId)) {
    const all = readLocal(organizationId);
    const idx = all.findIndex((e) => e.entryId === entryId);
    if (idx === -1) throw new Error("This shift was not found.");
    const before = all[idx];
    const problem = timeFixProblem({
      clockedInAt: input.clockedInAt,
      clockedOutAt: input.clockedOutAt,
      wasOpen: !before.clockedOutAt,
      reason,
    });
    if (problem) throw new Error(problem);
    const now = new Date();
    const merged: TimeEntry = {
      ...before,
      clockedInAt: input.clockedInAt,
      clockedOutAt: input.clockedOutAt,
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      editedBy: editor?.userId ?? before.editedBy ?? null,
      editedAt: now,
      updatedAt: now,
    };
    merged.durationSeconds = computeDuration(merged);
    all[idx] = merged;
    writeLocal(organizationId, all);
    const timesMoved =
      before.clockedInAt.getTime() !== merged.clockedInAt.getTime() ||
      (before.clockedOutAt?.getTime() ?? null) !== (merged.clockedOutAt?.getTime() ?? null);
    if (timesMoved) {
      const change: TimeEntryChange = {
        changeId: crypto.randomUUID(),
        entryId,
        organizationId,
        userId: before.userId,
        changedBy: editor?.userId ?? null,
        changedByName: editor?.name ?? null,
        changedAt: now,
        oldClockedInAt: before.clockedInAt,
        newClockedInAt: merged.clockedInAt,
        oldClockedOutAt: before.clockedOutAt,
        newClockedOutAt: merged.clockedOutAt,
        reason,
      };
      localStorage.setItem(changesKey(organizationId), JSON.stringify([change, ...readLocalChanges(organizationId)]));
    }
    return merged;
  }

  const { data, error } = await supabase.rpc("hr_fix_time_entry", {
    p_entry: entryId,
    p_clocked_in_at: input.clockedInAt.toISOString(),
    p_clocked_out_at: input.clockedOutAt ? input.clockedOutAt.toISOString() : null,
    p_notes: input.notes === undefined ? null : input.notes,
    p_reason: reason,
  });

  if (error) {
    logger.error("Failed to fix time entry:", error);
    throw error;
  }
  return mapEntry(data as Record<string, unknown>);
};

/** Every fix of one shift, newest first. Empty when there is none or it cannot be read. */
export const getTimeEntryChanges = async (
  organizationId: string,
  entryId: string,
): Promise<TimeEntryChange[]> => {
  if (isLocalOrg(organizationId)) {
    return readLocalChanges(organizationId)
      .filter((c) => c.entryId === entryId)
      .sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime());
  }

  const { data, error } = await supabase
    .from("time_entry_changes")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("entry_id", entryId)
    .order("changed_at", { ascending: false });

  if (error) {
    logger.warn("Failed to load time entry changes:", error);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map(mapChange);
};

export const deleteTimeEntry = async (
  organizationId: string,
  entryId: string,
): Promise<void> => {
  if (isLocalOrg(organizationId)) {
    const all = readLocal(organizationId).filter((e) => e.entryId !== entryId);
    writeLocal(organizationId, all);
    return;
  }

  const { error } = await supabase
    .from("time_entries")
    .delete()
    .eq("entry_id", entryId);

  if (error) {
    logger.error("Failed to delete time entry:", error);
    throw error;
  }
};

export const subscribeToTimeEntries = (
  organizationId: string,
  callback: (entries: TimeEntry[]) => void,
): (() => void) => {
  getOrganizationTimeEntries(organizationId).then(callback);

  if (isLocalOrg(organizationId)) {
    return () => {};
  }

  const channelName = `time-entries-${organizationId}-${Math.random()
    .toString(36)
    .slice(2, 9)}`;
  const channel = liveChannel(channelName)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "time_entries",
        filter: `organization_id=eq.${organizationId}`,
      },
      () => {
        getOrganizationTimeEntries(organizationId).then(callback);
      },
    )
    .subscribe();

  return () => {
    channel.unsubscribe();
  };
};

/**
 * Calls back when one of the person's own shifts changes (another tab, the
 * project page, a fix by the owner). Light: it does not load the team's time.
 */
export const subscribeToOwnShifts = (
  organizationId: string,
  userId: string,
  onChange: () => void,
): (() => void) => {
  if (isLocalOrg(organizationId)) return () => {};
  const channel = liveChannel(`own-shifts-${userId}-${Math.random().toString(36).slice(2, 9)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "time_entries",
        filter: `user_id=eq.${userId}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    channel.unsubscribe();
  };
};

export const formatDurationSeconds = (seconds: number | null): string => {
  if (seconds == null) return "—";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
};
