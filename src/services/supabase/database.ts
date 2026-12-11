import { PROJECTS_FULL_MESSAGE, SEATS_FULL_MESSAGE } from "@/lib/publicError";
import { fetchPlan, newPeopleAmong, seatsFor } from "@/services/plan";
import { supabase } from "./config";
import {
  Project,
  CreateProjectInput,
  UpdateProjectInput,
  Task,
  CreateTaskInput,
  UpdateTaskInput,
  TaskComment,
  CommentAttachment,
  PRIORITY_COLORS,
  GlobalComment,
  KanbanColumn,
} from "@/types";
import { ActivityEvent, CreateActivityInput } from "@/types/activity";
import {
  AppNotification,
  CreateNotificationInput,
  CreateNotificationResult,
} from "@/types/notification";
import { logger } from "@/lib/logger";
import { isCompletedTaskStatus } from "@/lib/kanbanTaskColumn";
import {
  getUserNotificationPreferences,
  isInAppNotificationAllowed,
} from "@/lib/notificationPreferences";
import { isAppOwner } from "@/lib/app-owner";
import { dispatchNotificationsRefresh } from "@/lib/notificationEvents";
import { appLinkOf } from "@/lib/notificationLink";
import { describeTaskChanges } from "@/lib/taskChangeSummary";
import { INDIA_PRICING } from "@/types/subscription";
import { liveChannel } from './liveChannel';

/** Project columns safe for the browser—never includes lock_pin_hash. Requires migration 019 (has_lock_pin). */
const PROJECTS_SAFE_SELECT =
  "project_id, name, description, cover_color, owner_id, organization_id, workspace_id, created_by, members, columns, created_at, updated_at, start_date, end_date, settings, stats, is_locked, lock_pin_version, has_lock_pin";

/** Task columns safe for the browser—never includes lock_pin_hash. Requires migration 027 (has_lock_pin). */
export const TASKS_SAFE_SELECT =
  "task_id, project_id, organization_id, title, description, status, priority, priority_color, due_date, assignees, tags, subtasks, parent_task_id, urgent, is_locked, has_lock_pin, position, attachments, comments_count, created_by, created_at, updated_at, completed_at, google_meet_link, google_event_id, meeting_starts_at, meeting_duration_minutes, source_deal_id, source_client_id";

// CRM follow-ups are authoritatively linked by crm_tasks.shared_task_id. Keep
// broad task reads compatible with databases where migration 165 has not yet
// added these redundant source columns.
let crmTaskSourceColumnsAvailable = true;
let warnedCrmTaskSourceFallback = false;

function isMissingCrmTaskSourceColumn(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const row = error as Record<string, unknown>;
  const message = `${row.message ?? ""} ${row.details ?? ""} ${row.hint ?? ""}`.toLowerCase();
  return (
    (String(row.code ?? "") === "42703" || String(row.code ?? "") === "PGRST204") &&
    (message.includes("source_crm_deal_id") || message.includes("source_crm_contact_id"))
  );
}


/** Prefer migration 027 `has_lock_pin`; fall back to hash when column not yet deployed. */
export function taskHasLockPin(row: {
  has_lock_pin?: boolean | null;
  is_locked?: boolean | null;
  lock_pin_hash?: string | null;
}): boolean {
  if (row.has_lock_pin != null) return Boolean(row.has_lock_pin);
  return Boolean(row.is_locked && row.lock_pin_hash);
}

/** Log once when task PIN RPC is unavailable — avoids console spam in production builds. */
let warnedTaskPinRpcFallbackUsed = false;

/**
 * `verify_task_lock_pin` is opt-in (`VITE_VERIFY_TASK_LOCK_PIN_RPC=true`) so builds without
 * migration 021 never hit a 404. If RPC is enabled but PostgREST still cannot find the
 * function, we disable for the rest of the session after the first missing-function error.
 */
let verifyTaskLockPinRpcDisabled =
  import.meta.env.VITE_VERIFY_TASK_LOCK_PIN_RPC !== "true";

function isVerifyTaskLockPinMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as Record<string, unknown>;
  const code = String(e.code ?? "");
  const msg = `${e.message ?? ""}`.toLowerCase();
  const details = `${e.details ?? ""} ${e.hint ?? ""}`.toLowerCase();
  const statusRaw = e.status ?? e.statusCode;
  const status =
    typeof statusRaw === "number"
      ? statusRaw
      : typeof statusRaw === "string"
        ? Number.parseInt(statusRaw, 10)
        : NaN;
  return (
    code === "PGRST202" ||
    (Number.isFinite(status) && status === 404) ||
    msg.includes("could not find the function") ||
    msg.includes("function verify_task_lock_pin") ||
    msg === "not found" ||
    details.includes("verify_task_lock_pin")
  );
}
async function verifyTaskPinClientSideFallback(
  taskId: string,
  trimmedPin: string,
): Promise<boolean | null> {
  try {
    const { data: row, error: rowError } = await supabase
      .from("tasks")
      .select("lock_pin_hash, is_locked")
      .eq("task_id", taskId)
      .maybeSingle();
    if (rowError || !row) return null;
    const storedHash = (row as { lock_pin_hash?: string | null }).lock_pin_hash;
    const isLocked = (row as { is_locked?: boolean | null }).is_locked;
    if (!storedHash || isLocked === false) return false;

    const enc = new TextEncoder();
    const buf = await crypto.subtle.digest(
      "SHA-256",
      enc.encode(`${trimmedPin}\n${taskId}`),
    );
    const computed = Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return computed === storedHash;
  } catch {
    return null;
  }
}

let warnedNotificationsInsertDenied = false;

/** RLS denies insert or JWT lacks INSERT — migrations/policies not applied on this project. */
function isNotificationsInsertForbidden(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as Record<string, unknown>;
  const code = String(e.code ?? "");
  const statusRaw = e.status ?? e.statusCode;
  const status =
    typeof statusRaw === "number"
      ? statusRaw
      : typeof statusRaw === "string"
      ? Number.parseInt(statusRaw, 10)
      : NaN;
  const msg = `${e.message ?? ""} ${e.details ?? ""} ${JSON.stringify(error)}`.toLowerCase();
  return (
    (Number.isFinite(status) && status === 403) ||
    code === "42501" ||
    code === "PGRST301" ||
    /permission denied|new row violates row-level security|\brls\b|violates .* policy|jwt expired|not authorized/i.test(
      msg,
    )
  );
}

// ============================================
// LIMIT HELPERS
// ============================================

/** App owner (builders) or organization owner has full access: no subscription or limit checks. */
export const isOrganizationOwner = async (
  userId: string,
  organizationId: string,
): Promise<boolean> => {
  if (isAppOwner(userId)) return true;
  if (!organizationId || organizationId.startsWith("local-")) return false;
  const { data } = await supabase
    .from("organizations")
    .select("owner_id")
    .eq("organization_id", organizationId)
    .maybeSingle();
  return data?.owner_id === userId;
};

/**
 * Full access inside a workspace: the owner has it, and everyone the owner
 * added to the workspace shares it — an employee's own trial or plan never
 * limits what they can do in their employer's workspace.
 */
export const hasWorkspaceFullAccess = async (
  userId: string,
  organizationId: string,
): Promise<boolean> => {
  if (isAppOwner(userId)) return true;
  if (!organizationId || organizationId.startsWith("local-")) return false;
  const { data } = await supabase
    .from("organizations")
    .select("owner_id, members")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (!data) return false;
  if (data.owner_id === userId) return true;
  const members = Array.isArray(data.members)
    ? (data.members as Array<{ userId?: string; status?: string }>)
    : [];
  return members.some(
    (m) => m?.userId === userId && (!m.status || m.status === "active"),
  );
};

// Get limits for a user based on their subscription
const getUserLimits = async (userId: string) => {
  const { data, error } = await supabase
    .from("subscriptions")
    .select("status, plan, trial_ends_at, extra_seats")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) console.warn("⚠️ getUserLimits query error:", error.message);

  // No subscription row yet = a new team, on the free Starter plan (there is no free trial any more).
  if (!data) return INDIA_PRICING.tiers.starter.limits;

  const status = data.status;
  const plan = data.plan;

  // A trial from before = full advanced limits until it ends
  if (status === "trial") {
    const trialEnd = data.trial_ends_at ? new Date(data.trial_ends_at) : null;
    if (trialEnd && trialEnd > new Date()) {
      return INDIA_PRICING.tiers.advanced.limits;
    }
    // Trial expired fallback
    return INDIA_PRICING.tiers.starter.limits;
  }

  if (status === "active" && plan) {
    const tier = plan as keyof typeof INDIA_PRICING.tiers;
    const base = INDIA_PRICING.tiers[tier]?.limits ?? INDIA_PRICING.tiers.starter.limits;
    // Advanced: allow 10 + paid extra seats
    if (tier === "advanced" && base.teamMembers !== null && typeof (data as { extra_seats?: number }).extra_seats === "number") {
      const extra = Math.max(0, (data as { extra_seats: number }).extra_seats);
      return { ...base, teamMembers: 10 + extra };
    }
    return base;
  }

  // Starter, expired, or cancelled = Starter limits only
  if (status === "starter" || status === "expired" || status === "cancelled") {
    return INDIA_PRICING.tiers.starter.limits;
  }

  return INDIA_PRICING.tiers.starter.limits;
};

// ── Project limit check ───────────────────────────────────────────────
export const checkProjectLimit = async (
  _userId: string,
  _organizationId: string,
): Promise<{
  allowed: boolean;
  current: number;
  max: number | null;
  message: string;
}> => {
  // The plan of the team (the owner's), as the database counts it. The database holds the
  // limit itself; this is only so a person is told before they fill the form in. When the
  // plan cannot be read, nothing is refused here: the database decides.
  const plan = await fetchPlan();
  const max = plan?.projects.limit ?? null;
  const current = plan?.projects.used ?? 0;
  const allowed = max === null || current < max;
  return { allowed, current, max, message: allowed ? "" : PROJECTS_FULL_MESSAGE };
};

// ── Workspace limit check ─────────────────────────────────────────────
export const checkWorkspaceLimit = async (
  userId: string,
  organizationId: string,
): Promise<{
  allowed: boolean;
  current: number;
  max: number | null;
  message: string;
}> => {
  if (await hasWorkspaceFullAccess(userId, organizationId))
    return { allowed: true, current: 0, max: null, message: "" };
  const limits = await getUserLimits(userId);

  if (limits.workspaces === null)
    return { allowed: true, current: 0, max: null, message: "" };

  // ✅ Don't count the default workspace — it's auto-created, not user-created
  const { count } = await supabase
    .from("workspaces")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("is_default", false); // ← only count non-default workspaces

  const current = count ?? 0;
  // ✅ Subtract 1 from max since default workspace is free/excluded
  const effectiveMax = limits.workspaces - 1;
  const allowed = effectiveMax <= 0 ? false : current < effectiveMax;

  return {
    allowed,
    current,
    max: effectiveMax,
    message: allowed
      ? ""
      : `You've reached your workspace limit on this plan. Upgrade to create more workspaces.`,
  };
};

// ── Task limit check ──────────────────────────────────────────────────
export const checkTaskLimit = async (
  userId: string,
  projectId: string,
): Promise<{
  allowed: boolean;
  current: number;
  max: number | null;
  message: string;
}> => {
  const { data: proj } = await supabase
    .from("projects")
    .select("organization_id")
    .eq("project_id", projectId)
    .maybeSingle();
  if (proj?.organization_id && (await hasWorkspaceFullAccess(userId, proj.organization_id)))
    return { allowed: true, current: 0, max: null, message: "" };
  const limits = await getUserLimits(userId);

  if (limits.tasksPerProject === null)
    return { allowed: true, current: 0, max: null, message: "" };

  const { count } = await supabase
    .from("tasks")
    .select("task_id", { count: "exact", head: true })
    .eq("project_id", projectId);

  const current = count ?? 0;
  const allowed = current < limits.tasksPerProject;

  return {
    allowed,
    current,
    max: limits.tasksPerProject,
    message: allowed
      ? ""
      : `You've reached the ${limits.tasksPerProject} task limit per project. Upgrade your plan to add more tasks.`,
  };
};

// ── Seats: does the plan have room for this many more people? ────────
export const checkTeamMemberLimit = async (
  _userId: string,
  /** How many people, or the addresses that are being asked in (those who hold a seat already are not counted). */
  adding: number | string[],
  _organizationId?: string,
): Promise<{ allowed: boolean; max: number | null; message: string }> => {
  // As for projects: the database holds the seats; this is to say so before the invitations are written.
  const plan = await fetchPlan();
  const people = typeof adding === "number" ? adding : await newPeopleAmong(adding);
  const allowed = seatsFor(plan, people);
  return { allowed, max: plan?.seats.limit ?? null, message: allowed ? "" : SEATS_FULL_MESSAGE };
};

// ============================================
// PROJECTS
// ============================================

export const createProject = async (
  ownerId: string,
  _ownerEmail: string,
  _ownerName: string,
  _ownerPhoto: string,
  input: CreateProjectInput,
  organizationId: string,
): Promise<Project> => {
  // ✅ Check project limit BEFORE creating
  const limitCheck = await checkProjectLimit(ownerId, organizationId);
  if (!limitCheck.allowed) {
    throw new Error(limitCheck.message);
  }

  const now = new Date().toISOString();
  const projectId = crypto.randomUUID();


  const rawWs = input.workspaceId?.trim();
  const workspaceId: string | null =
    rawWs &&
    rawWs !== "default" &&
    rawWs !== "__unassigned__" &&
    rawWs !== "__UNASSIGNED_PROJECTS__"
      ? rawWs
      : null;

  const project = {
    project_id: projectId,
    name: input.name,
    description: input.description,
    cover_color: input.coverColor,
    owner_id: ownerId,
    organization_id: organizationId,
    workspace_id: workspaceId,
    created_by: ownerId,
    // members: [
    //   {
    //     userId: ownerId,
    //     email: ownerEmail,
    //     displayName: ownerName,
    //     photoURL: ownerPhoto,
    //     role: "owner",
    //     addedAt: now,
    //   },
    // ],
    columns: input.columns ?? [],
    created_at: now,
    updated_at: now,
  };


  const { data, error } = await supabase
    .from("projects")
    .insert(project)
    .select(PROJECTS_SAFE_SELECT)
    .single();

  if (error) {
    logger.error("Failed to create project:", error);
    throw error;
  }


  return {
    projectId: data.project_id,
    name: data.name,
    description: data.description,
    coverColor: data.cover_color,
    ownerId: data.owner_id,
    organizationId: data.organization_id,
    workspaceId: data.workspace_id,
    createdAt: new Date(data.created_at),
    updatedAt: new Date(data.updated_at),
    members: data.members || [],
    settings: {
      isArchived: false,
      visibility: "private",
    },
    stats: {
      totalTasks: 0,
      completedTasks: 0,
      membersCount: 1,
    },
    startDate: data.start_date ? new Date(data.start_date) : null,
    endDate: data.end_date ? new Date(data.end_date) : null,
    isLocked: data.is_locked ?? false,
    hasLockPin: Boolean(data.has_lock_pin),
    lockPinVersion:
      typeof data.lock_pin_version === "number" ? data.lock_pin_version : 0,
  } as Project;
};

const convertToProject = (data: any): Project => {
  const members = (data.members || []).map((m: any) => {
    const normalizedUserId = m?.userId || m?.user_id || "";
    const normalizedAddedAt = m?.addedAt || m?.added_at || data.created_at;
    return {
      ...m,
      userId: normalizedUserId,
      addedAt:
        typeof normalizedAddedAt === "string"
          ? new Date(normalizedAddedAt)
          : normalizedAddedAt,
    };
  });

  const ownerInMembers = members.some((m: any) =>
    (m.userId || m.user_id) === data.owner_id
  );
  if (!ownerInMembers && data.owner_id) {
    members.unshift({
      userId: data.owner_id,
      email: "",
      displayName: "",
      photoURL: "",
      role: "owner",
      addedAt: new Date(data.created_at),
    });
  }

  return {
    projectId: data.project_id,
    name: data.name,
    description: data.description || "",
    coverColor: data.cover_color || "#f97316",
    ownerId: data.owner_id,
    organizationId: data.organization_id,
    workspaceId: data.workspace_id,
    createdAt: new Date(data.created_at),
    updatedAt: new Date(data.updated_at),
    members,
    settings: data.settings || { isArchived: false, visibility: "private" },
    stats: data.stats || {
      totalTasks: 0,
      completedTasks: 0,
      membersCount: members.length,
    },
    columns: data.columns || [],
    startDate: data.start_date ? new Date(data.start_date) : null,
    endDate: data.end_date ? new Date(data.end_date) : null,
    isLocked: data.is_locked ?? false,
    hasLockPin: Boolean(data.has_lock_pin),
    lockPinVersion:
      typeof data.lock_pin_version === "number" ? data.lock_pin_version : 0,
  };
};

/** Server-side PIN check; does not expose the stored hash to the client. */
export const verifyProjectLockPin = async (
  projectId: string,
  pinPlain: string,
): Promise<boolean> => {
  const { data, error } = await supabase.rpc("verify_project_lock_pin", {
    p_project_id: projectId,
    p_pin: pinPlain,
  });
  if (error) {
    logger.error("verify_project_lock_pin failed:", error);
    throw new Error(error.message || "Could not verify PIN with the server.");
  }
  return data === true;
};

/**
 * Verify a task PIN. Prefers the server RPC (so the hash never leaves the DB),
 * but falls back to a client-side compare against `tasks.lock_pin_hash` when the RPC
 * is missing or PostgREST has a stale schema cache. The fallback only runs when RLS
 * already lets this user read the task row, so it cannot be used to brute-force locks
 * the user couldn't otherwise see.
 */
export const verifyTaskLockPin = async (
  taskId: string,
  pinPlain: string,
): Promise<boolean> => {
  if (!taskId || !pinPlain) return false;
  const trimmedPin = pinPlain.trim();
  if (!trimmedPin) return false;

  if (!verifyTaskLockPinRpcDisabled) {
    const { data, error } = await supabase.rpc("verify_task_lock_pin", {
      p_task_id: taskId,
      p_pin: trimmedPin,
    });

    if (!error) {
      return data === true;
    }

    if (isVerifyTaskLockPinMissingError(error)) {
      verifyTaskLockPinRpcDisabled = true;
    }

    /**
     * Wrong PIN when the RPC exists is `{ data: false, error: null }`. Any `error` means the
     * RPC did not answer decisively — verify locally when RLS allows `lock_pin_hash`.
     */
    if (!warnedTaskPinRpcFallbackUsed) {
      warnedTaskPinRpcFallbackUsed = true;
      logger.warn(
        verifyTaskLockPinRpcDisabled
          ? "verify_task_lock_pin is not in the API schema (apply supabase/migrations/021_verify_task_lock_pin.sql, then NOTIFY pgrst, 'reload schema';). Using client-side PIN check until then."
          : "verify_task_lock_pin RPC did not complete; verifying PIN locally. For server-side checks only, apply migration 021_verify_task_lock_pin.sql and run NOTIFY pgrst, 'reload schema'; in the SQL editor.",
        error,
      );
    }

    const localAfterRpc = await verifyTaskPinClientSideFallback(taskId, trimmedPin);
    if (localAfterRpc !== null) return localAfterRpc;

    logger.warn("verify_task_lock_pin: could not verify PIN (RPC error and no local hash).", error);
    return false;
  }

  const local = await verifyTaskPinClientSideFallback(taskId, trimmedPin);
  if (local !== null) return local;
  logger.warn("verify_task_lock_pin: client-side PIN check failed (no hash or row).");
  return false;
};

/** True when the person owns the team or is an Org admin in it. */
const isOrgAdminOrOwnerOf = async (organizationId: string | null | undefined, userId: string): Promise<boolean> => {
  if (!organizationId) return false;
  const { data: orgRow } = await supabase
    .from("organizations")
    .select("owner_id, members")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (!orgRow) return false;
  if (orgRow.owner_id === userId) return true;
  const m = Array.isArray(orgRow.members)
    ? orgRow.members.find((x: { userId?: string; user_id?: string }) => (x?.userId || x?.user_id) === userId)
    : undefined;
  const role = (m as { role?: string } | undefined)?.role;
  return role === "owner" || role === "admin";
};

export const getProject = async (
  projectId: string,
  organizationId: string,
  userId?: string,
  _userEmail?: string,
): Promise<Project | null> => {
  let query = supabase
    .from("projects")
    .select(PROJECTS_SAFE_SELECT)
    .eq("project_id", projectId);

  if (organizationId && !organizationId.startsWith("local-")) {
    query = query.eq("organization_id", organizationId);
  }

  let { data, error } = await query.maybeSingle();

  // Fallback for stale/wrong org mapping after invitation acceptance.
  // Access is still enforced below via owner/member check.
  if (!data && userId) {
    const retry = await supabase
      .from("projects")
      .select(PROJECTS_SAFE_SELECT)
      .eq("project_id", projectId)
      .maybeSingle();
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    return null;
  }

  if (!data) return null;

  if (userId) {
    const isOwner = data.owner_id === userId;
    const isMember = Array.isArray(data.members) &&
      data.members.some((m: { userId?: string; user_id?: string }) =>
        (m?.userId || m?.user_id) === userId
      );
    // The owner and the Org admins of the project's team run every project, like the list in the menu.
    if (!isOwner && !isMember && !(await isOrgAdminOrOwnerOf(data.organization_id, userId))) return null;
  }

  return convertToProject(data);
};

export const getUserProjects = async (
  userId: string,
  organizationId: string,
  _userEmail?: string,
): Promise<Project[]> => {
  const memberContains = JSON.stringify([{ userId }]);
  const legacyMemberContains = JSON.stringify([{ user_id: userId }]);

  const hasRealOrg =
    !!organizationId && !organizationId.startsWith("local-");

  // Resolve the caller's org-level role first so we can decide whether to
  // include the org-wide fallback. Owner + admin manage the whole tenant
  // and need to see every project; plain members and viewers must only see
  // projects they were explicitly added to (otherwise the sidebar leaks
  // every project in the org to anyone who joins, which was the reported
  // bug — invited members ended up with access to projects they were
  // never invited to).
  let isOrgAdminOrOwner = false;
  if (hasRealOrg) {
    const { data: orgRow } = await supabase
      .from("organizations")
      .select("owner_id, members")
      .eq("organization_id", organizationId)
      .maybeSingle();

    if (orgRow) {
      if (orgRow.owner_id === userId) {
        isOrgAdminOrOwner = true;
      } else if (Array.isArray(orgRow.members)) {
        const m = orgRow.members.find(
          (x: { userId?: string; user_id?: string }) =>
            (x?.userId || x?.user_id) === userId,
        );
        const role = (m as { role?: string } | undefined)?.role;
        isOrgAdminOrOwner = role === "owner" || role === "admin";
      }
    }
  }

  // Run all queries in parallel for speed.
  const [ownerResult, memberResult, legacyResult, orgResult] = await Promise.all([
    supabase
      .from("projects")
      .select(PROJECTS_SAFE_SELECT)
      .eq("owner_id", userId),
    supabase
      .from("projects")
      .select(PROJECTS_SAFE_SELECT)
      .filter("members", "cs", memberContains),
    supabase
      .from("projects")
      .select(PROJECTS_SAFE_SELECT)
      .filter("members", "cs", legacyMemberContains),
    // Org-wide visibility is for owner/admin only — they manage the whole
    // tenant. For plain members/viewers we deliberately skip this so they
    // are scoped to projects they were actually added to.
    hasRealOrg && isOrgAdminOrOwner
      ? supabase
          .from("projects")
          .select(PROJECTS_SAFE_SELECT)
          .eq("organization_id", organizationId)
      : Promise.resolve({ data: null, error: null }),
  ]);

  if (ownerResult.error) console.error("Failed to fetch owner projects:", ownerResult.error);
  if (memberResult.error) console.error("Failed to fetch member projects:", memberResult.error);
  if (legacyResult.error) console.error("Failed to fetch legacy member projects:", legacyResult.error);

  const mergedMap = new Map<string, any>();
  for (const p of ownerResult.data || []) mergedMap.set(p.project_id, p);
  for (const p of memberResult.data || []) mergedMap.set(p.project_id, p);
  for (const p of legacyResult.data || []) mergedMap.set(p.project_id, p);
  for (const p of orgResult.data || []) mergedMap.set(p.project_id, p);

  // Final scope safety: members/viewers only keep projects they're actually
  // tied to (owner_id or in members JSONB). The owner/legacy/member queries
  // already filter that way, but if a deployment ever adds a different
  // source above this still won't leak.
  const scoped = Array.from(mergedMap.values()).filter((p) => {
    if (isOrgAdminOrOwner) return true;
    if (p.owner_id === userId) return true;
    if (Array.isArray(p.members)) {
      return p.members.some(
        (m: { userId?: string; user_id?: string }) =>
          (m?.userId || m?.user_id) === userId,
      );
    }
    return false;
  });

  return scoped
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    )
    .map(convertToProject);
};

export const updateProject = async (
  projectId: string,
  input: UpdateProjectInput,
  organizationId: string,
): Promise<void> => {
  const touchesProjectLock =
    input.isLocked !== undefined || input.lockPinHash !== undefined;
  if (touchesProjectLock) {
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();
    if (!authUser?.id) {
      throw new Error("User not authenticated");
    }
    let ownerQuery = supabase
      .from("projects")
      .select("owner_id")
      .eq("project_id", projectId);
    if (organizationId && !organizationId.startsWith("local-")) {
      ownerQuery = ownerQuery.eq("organization_id", organizationId);
    }
    const { data: row, error: ownerFetchError } = await ownerQuery.maybeSingle();
    if (ownerFetchError) {
      logger.error("updateProject: owner check failed:", ownerFetchError);
      throw ownerFetchError;
    }
    if (!row) {
      throw new Error("Project not found");
    }
    // Who may change the lock is decided by the page (src/lib/adminPowers.ts)
    // and, for certain, by the database (266_project_lock_admins.sql): the
    // person who made the project, the owner and Org admins, and a project
    // admin for a project that has no PIN yet.
  }

  const updateData: any = { updated_at: new Date().toISOString() };

  if (input.name) updateData.name = input.name;
  if (input.description !== undefined)
    updateData.description = input.description;
  if (input.coverColor) updateData.cover_color = input.coverColor;
  if (input.workspaceId) updateData.workspace_id = input.workspaceId;
  if (input.members) updateData.members = input.members;
  if (input.columns) updateData.columns = input.columns;
  if (input.startDate !== undefined) updateData.start_date = input.startDate;
  if (input.endDate !== undefined) updateData.end_date = input.endDate;
  if (input.isLocked !== undefined) updateData.is_locked = input.isLocked;
  if (input.lockPinHash !== undefined) updateData.lock_pin_hash = input.lockPinHash;

  const { data: orgRow, error: orgFetchError } = await supabase
    .from("projects")
    .select("organization_id")
    .eq("project_id", projectId)
    .maybeSingle();

  if (orgFetchError) {
    logger.error("updateProject: organization check failed:", orgFetchError);
    throw orgFetchError;
  }
  if (!orgRow) {
    throw new Error("Project not found or you do not have access to update it.");
  }
  if (String(orgRow.organization_id ?? "") !== String(organizationId ?? "")) {
    throw new Error(
      "You do not have permission to update this project in this organization.",
    );
  }

  const { data: updatedRows, error } = await supabase
    .from("projects")
    .update(updateData)
    .eq("project_id", projectId)
    .eq("organization_id", organizationId)
    .select("project_id");

  if (error) {
    logger.error("Failed to update project:", error);
    throw error;
  }
  if (!updatedRows?.length) {
    throw new Error("Project not found or you do not have access to update it.");
  }
};

export const deleteProject = async (
  projectId: string,
  _organizationId: string,
): Promise<void> => {
  // Delete related comments for this project's tasks and global comments feed
  const { data: taskRows, error: taskFetchError } = await supabase
    .from("tasks")
    .select("task_id")
    .eq("project_id", projectId);

  if (taskFetchError) {
    logger.error("Failed to load project tasks before delete:", taskFetchError);
    throw taskFetchError;
  }

  const taskIds = (taskRows || []).map((t: { task_id: string }) => t.task_id);
  if (taskIds.length > 0) {
    await supabase.from("comments").delete().in("task_id", taskIds);
    await supabase.from("global_comments").delete().in("task_id", taskIds);
  }

  // Also remove any remaining global comments keyed only by project_id
  await supabase.from("global_comments").delete().eq("project_id", projectId);

  // Finally delete tasks and the project itself
  await supabase.from("tasks").delete().eq("project_id", projectId);

  const { error } = await supabase
    .from("projects")
    .delete()
    .eq("project_id", projectId);

  if (error) {
    logger.error("Failed to delete project:", error);
    throw error;
  }
};

export const subscribeToProjects = (
  userId: string,
  organizationId: string,
  userEmail: string | undefined,
  callback: (projects: Project[]) => void,
) => {
  getUserProjects(userId, organizationId, userEmail).then(callback);

  const channelName = `projects-${organizationId}-${Math.random().toString(36).slice(2, 11)}`;
  // console.log("🔌 Creating channel:", channelName);

  let channel = liveChannel(channelName)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "projects" },
      () => {
        getUserProjects(userId, organizationId, userEmail).then(callback);
      },
    );

  if (userEmail) {
    channel = channel.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "invitations",
        filter: `email=eq.${userEmail.toLowerCase().trim()}`,
      },
      () => {
        getUserProjects(userId, organizationId, userEmail).then(callback);
      },
    );
  }

  const subscription = channel.subscribe((_status) => {
    // console.log("🔌 Channel status:", status);
  });

  return () => {
    // console.log("❌ Unsubscribing channel:", channelName);
    subscription.unsubscribe();
  };
};

// ============================================
// TASKS
// ============================================

export const createTask = async (
  userId: string,
  input: CreateTaskInput,
  organizationId: string,
): Promise<Task> => {
  // ✅ Check task limit BEFORE creating
  const limitCheck = await checkTaskLimit(userId, input.projectId);
  if (!limitCheck.allowed) {
    throw new Error(limitCheck.message);
  }

  const now = new Date().toISOString();
  const taskId = input.taskId || crypto.randomUUID();
  const priority = input.priority || "medium";
  const hasPin =
    typeof input.lockPinHash === "string" && input.lockPinHash.length > 0;
  const isLockedRow = Boolean(input.isLocked) || hasPin;

  const { data: existingTasks } = await supabase
    .from("tasks")
    .select("position")
    .eq("project_id", input.projectId)
    .eq("status", input.status || "undefined")
    .order("position", { ascending: false })
    .limit(1);

  const position =
    existingTasks && existingTasks.length > 0
      ? (existingTasks[0].position || 0) + 1
      : 0;

  const task: Record<string, unknown> = {
    task_id: taskId,
    project_id: input.projectId,
    organization_id: organizationId,
    title: input.title,
    description: input.description || "",
    status: input.status || "undefined",
    priority,
    priority_color: PRIORITY_COLORS[priority],
    due_date: input.dueDate || null,
    assignees: input.assignees || [],
    tags: input.tags || [],
    subtasks: input.subtasks || [],
    parent_task_id: input.parentTaskId || null,
    urgent: input.urgent || false,
    meeting_starts_at: input.meetingStartsAt ?? null,
    meeting_duration_minutes: input.meetingStartsAt ? (input.meetingDurationMinutes ?? 30) : null,
    is_locked: isLockedRow,
    lock_pin_hash: input.lockPinHash ?? null,
    position,
    attachments: input.attachments || [],
    comments_count: 0,
    created_by: userId,
    created_at: now,
    updated_at: now,
    completed_at: null,
    source_deal_id: input.sourceDealId ?? null,
    source_client_id: input.sourceClientId ?? null,
  };

  // Do not make ordinary Kanban tasks depend on optional CRM columns. For a
  // CRM follow-up, optimistically use the columns and remember a missing-column
  // response for the rest of this browser session.
  if (crmTaskSourceColumnsAvailable && input.sourceCrmDealId) {
    task.source_crm_deal_id = input.sourceCrmDealId;
  }
  if (crmTaskSourceColumnsAvailable && input.sourceCrmContactId) {
    task.source_crm_contact_id = input.sourceCrmContactId;
  }

  let result = await supabase
    .from("tasks")
    .insert(task)
    .select(TASKS_SAFE_SELECT)
    .single();

  // crm_tasks.shared_task_id preserves the authoritative CRM relationship,
  // so this retry avoids losing the follow-up while migration 165 is pending.
  if (result.error && isMissingCrmTaskSourceColumn(result.error)) {
    crmTaskSourceColumnsAvailable = false;
    delete task.source_crm_deal_id;
    delete task.source_crm_contact_id;
    result = await supabase
      .from("tasks")
      .insert(task)
      .select(TASKS_SAFE_SELECT)
      .single();
    if (!result.error && !warnedCrmTaskSourceFallback) {
      warnedCrmTaskSourceFallback = true;
      logger.warn(
        "CRM task source columns are unavailable; apply Supabase migration 165. The shared CRM task link was preserved.",
      );
    }
  }

  const { data, error } = result;

  if (error) {
    logger.error("Failed to create task:", error);
    throw error;
  }

  // Fire notifications for the new assignees — this is what makes the
  // bell light up + the email fire when a task is created with assignees
  // (or assigned to someone else later). Previously createTask returned
  // without firing anything, so reps wondered why "task created" emails
  // never landed.
  //
  // Wrapped in try/catch + a void so a notification miss never blocks
  // task creation. We look up the project name + actor display name
  // best-effort; if either fails we still send with the IDs / "Someone".
  const assigneesForNotify = Array.isArray(input.assignees) ? input.assignees : [];
  if (assigneesForNotify.length > 0) {
    (async () => {
      try {
        // user_profiles is keyed by `id` (the old `user_id` filter returned 400).
        // Emails are sent server-side (migration 174), so no address lookup here.
        const knownName = (input.createdByDisplayName ?? "").trim();
        const [projectLookup, actorLookup] = await Promise.all([
          supabase.from("projects").select("name").eq("project_id", input.projectId).maybeSingle(),
          knownName
            ? Promise.resolve({ data: null })
            : supabase.from("user_profiles").select("display_name").eq("id", userId).maybeSingle(),
        ]);
        const projectName = (projectLookup.data?.name as string) ?? "your project";
        const actorName =
          knownName || ((actorLookup.data as { display_name?: string } | null)?.display_name ?? "").trim() || "Someone";
        await createNotificationsForTaskUpdate({
          taskId,
          projectId: input.projectId,
          projectName,
          taskTitle: input.title,
          previousAssignees: [],
          newAssignees: assigneesForNotify.map((a) => ({
            userId: a.userId,
            displayName: a.displayName,
          })),
          previousStatus: undefined,
          newStatus: input.status ?? "undefined",
          previousUrgent: false,
          newUrgent: Boolean(input.urgent),
          actorUserId: userId,
          actorDisplayName: actorName,
          includeActor: true,
        });
      } catch (notifyErr) {
        logger.warn("createTask: notification fan-out failed:", notifyErr);
      }
    })();
  }

  return {
    taskId: data.task_id,
    projectId: data.project_id,
    organizationId: data.organization_id,
    title: data.title,
    description: data.description,
    status: data.status,
    priority: data.priority,
    priorityColor: data.priority_color,
    dueDate: data.due_date ? new Date(data.due_date) : null,
    assignees: data.assignees || [],
    tags: data.tags || [],
    subtasks: data.subtasks || [],
    parentTaskId: data.parent_task_id,
    urgent: data.urgent,
    isLocked: data.is_locked || false,
    hasLockPin: taskHasLockPin(data),
    position: data.position,
    attachments: data.attachments || [],
    commentsCount: data.comments_count || 0,
    createdBy: data.created_by,
    createdAt: new Date(data.created_at),
    updatedAt: new Date(data.updated_at),
    completedAt: data.completed_at ? new Date(data.completed_at) : null,
    googleMeetLink: data.google_meet_link ?? null,
    meetingStartsAt: data.meeting_starts_at ? new Date(data.meeting_starts_at as string) : null,
    meetingDurationMinutes: (data.meeting_duration_minutes as number | null | undefined) ?? null,
    googleEventId: data.google_event_id ?? null,
    sourceDealId: data.source_deal_id ?? null,
    sourceClientId: data.source_client_id ?? null,
    sourceCrmDealId: (data as { source_crm_deal_id?: string | null }).source_crm_deal_id ?? null,
    sourceCrmContactId: (data as { source_crm_contact_id?: string | null }).source_crm_contact_id ?? null,
  } as Task;
};

export const getTask = async (
  taskId: string,
  organizationId: string,
): Promise<Task | null> => {
  const { data, error } = await supabase
    .from("tasks")
    .select(TASKS_SAFE_SELECT)
    .eq("task_id", taskId)
    .eq("organization_id", organizationId)
    .single();

  if (error || !data) return null;

  return {
    taskId: data.task_id,
    projectId: data.project_id,
    organizationId: data.organization_id,
    title: data.title,
    description: data.description,
    status: data.status,
    priority: data.priority,
    priorityColor: data.priority_color,
    dueDate: data.due_date ? new Date(data.due_date) : null,
    assignees: data.assignees || [],
    tags: data.tags || [],
    subtasks: data.subtasks || [],
    parentTaskId: data.parent_task_id,
    urgent: data.urgent,
    isLocked: data.is_locked || false,
    hasLockPin: taskHasLockPin(data),
    position: data.position,
    attachments: data.attachments || [],
    commentsCount: data.comments_count || 0,
    createdBy: data.created_by,
    createdAt: new Date(data.created_at),
    updatedAt: new Date(data.updated_at),
    completedAt: data.completed_at ? new Date(data.completed_at) : null,
    googleMeetLink: data.google_meet_link ?? null,
    meetingStartsAt: data.meeting_starts_at ? new Date(data.meeting_starts_at as string) : null,
    meetingDurationMinutes: (data.meeting_duration_minutes as number | null | undefined) ?? null,
    googleEventId: data.google_event_id ?? null,
    sourceDealId: data.source_deal_id ?? null,
    sourceClientId: data.source_client_id ?? null,
    sourceCrmDealId: (data as { source_crm_deal_id?: string | null }).source_crm_deal_id ?? null,
    sourceCrmContactId: (data as { source_crm_contact_id?: string | null }).source_crm_contact_id ?? null,
  } as Task;
};

export const getProjectTasks = async (
  projectId: string,
  organizationId?: string,
  userId?: string,
): Promise<Task[]> => {
  let query = supabase
    .from("tasks")
    .select(TASKS_SAFE_SELECT)
    .eq("project_id", projectId)
    .order("position", { ascending: true });

  if (organizationId && !organizationId.startsWith("local-")) {
    query = query.eq("organization_id", organizationId);
  }

  const { data, error } = await query;

  if (error) {
    logger.error("Failed to get project tasks:", error);
    return [];
  }

  let tasks = (data || []).map((task) => ({
    taskId: task.task_id,
    projectId: task.project_id,
    organizationId: task.organization_id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    priorityColor: task.priority_color,
    dueDate: task.due_date ? new Date(task.due_date) : null,
    assignees: task.assignees || [],
    tags: task.tags || [],
    subtasks: task.subtasks || [],
    parentTaskId: task.parent_task_id,
    urgent: task.urgent,
    isLocked: task.is_locked || false,
    hasLockPin: taskHasLockPin(task),
    position: task.position,
    attachments: task.attachments || [],
    commentsCount: task.comments_count || 0,
    createdBy: task.created_by,
    createdAt: new Date(task.created_at),
    updatedAt: new Date(task.updated_at),
    completedAt: task.completed_at ? new Date(task.completed_at) : null,
    googleMeetLink: task.google_meet_link ?? null,
    meetingStartsAt: task.meeting_starts_at ? new Date(task.meeting_starts_at as string) : null,
    meetingDurationMinutes: (task.meeting_duration_minutes as number | null | undefined) ?? null,
    googleEventId: task.google_event_id ?? null,
    sourceDealId: task.source_deal_id ?? null,
    sourceClientId: task.source_client_id ?? null,
    sourceCrmDealId: (task as { source_crm_deal_id?: string | null }).source_crm_deal_id ?? null,
    sourceCrmContactId: (task as { source_crm_contact_id?: string | null }).source_crm_contact_id ?? null,
  })) as Task[];

  if (userId && tasks.some((t) => t.isLocked)) {
    const { data: projectRow } = await supabase
      .from("projects")
      .select("owner_id")
      .eq("project_id", projectId)
      .maybeSingle();
    const projectOwnerId = projectRow?.owner_id || null;
    tasks = tasks.filter((t) => {
      if (!t.isLocked) return true;
      if (t.createdBy === userId) return true;
      if (projectOwnerId === userId) return true;
      if ((t.assignees || []).some((a) => (a.userId || (a as { user_id?: string }).user_id) === userId)) return true;
      return false;
    });
  }

  return tasks;
};

const ORG_TASK_PAGE = 1000;

/** Every task of an organisation, read 1,000 at a time (the database gives
 *  at most 1,000 rows a reply). A failed read throws, so a page can say so
 *  instead of showing zeros. */
export const fetchOrganizationTasks = async (
  organizationId: string,
): Promise<Task[]> => {
  const rows: Record<string, any>[] = [];
  for (let from = 0; ; from += ORG_TASK_PAGE) {
    const { data, error } = await supabase
      .from("tasks")
      .select("*")
      .eq("organization_id", organizationId)
      .order("due_date", { ascending: true })
      .order("task_id", { ascending: true })
      .range(from, from + ORG_TASK_PAGE - 1);
    if (error) throw error;
    const page = (data || []) as Record<string, any>[];
    rows.push(...page);
    if (page.length < ORG_TASK_PAGE) break;
  }
  return rows.map(mapOrganizationTask);
};

/** Same as fetchOrganizationTasks, but a failed read gives an empty list. */
export const getOrganizationTasks = async (
  organizationId: string,
): Promise<Task[]> => {
  try {
    return await fetchOrganizationTasks(organizationId);
  } catch (error) {
    logger.error("Failed to get organization tasks:", error);
    return [];
  }
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mapOrganizationTask = (task: Record<string, any>): Task => ({
    taskId: task.task_id,
    projectId: task.project_id,
    organizationId: task.organization_id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    priorityColor: task.priority_color,
    dueDate: task.due_date ? new Date(task.due_date) : null,
    assignees: task.assignees || [],
    tags: task.tags || [],
    subtasks: task.subtasks || [],
    parentTaskId: task.parent_task_id,
    urgent: task.urgent,
    isLocked: task.is_locked || false,
    hasLockPin: taskHasLockPin(task),
    position: task.position,
    attachments: task.attachments || [],
    commentsCount: task.comments_count || 0,
    createdBy: task.created_by,
    createdAt: new Date(task.created_at),
    updatedAt: new Date(task.updated_at),
    completedAt: task.completed_at ? new Date(task.completed_at) : null,
    googleMeetLink: task.google_meet_link ?? null,
    meetingStartsAt: task.meeting_starts_at ? new Date(task.meeting_starts_at as string) : null,
    meetingDurationMinutes: (task.meeting_duration_minutes as number | null | undefined) ?? null,
    googleEventId: task.google_event_id ?? null,
    sourceDealId: task.source_deal_id ?? null,
    sourceClientId: task.source_client_id ?? null,
    sourceCrmDealId: (task as { source_crm_deal_id?: string | null }).source_crm_deal_id ?? null,
    sourceCrmContactId: (task as { source_crm_contact_id?: string | null }).source_crm_contact_id ?? null,
  }) as Task;

/** True when the status is one of the task's own board Done columns. A board
 *  that cannot be read counts only the built-in "done". */
const isDoneOnTaskBoard = async (taskId: string, status: string): Promise<boolean> => {
  if (status === "done") return true;
  try {
    const { data: task } = await supabase
      .from("tasks")
      .select("project_id")
      .eq("task_id", taskId)
      .maybeSingle();
    const projectId = (task as { project_id?: string } | null)?.project_id;
    if (!projectId) return false;
    const { data: project } = await supabase
      .from("projects")
      .select("columns")
      .eq("project_id", projectId)
      .maybeSingle();
    const columns = (project as { columns?: KanbanColumn[] | null } | null)?.columns;
    return Array.isArray(columns) && isCompletedTaskStatus(status, columns);
  } catch {
    return false;
  }
};

export const updateTask = async (
  taskId: string,
  input: UpdateTaskInput,
  organizationId: string,
): Promise<void> => {
  const updateData: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (input.title !== undefined) updateData.title = input.title;
  if (input.description !== undefined)
    updateData.description = input.description;
  if (input.status !== undefined) {
    updateData.status = input.status;
    updateData.completed_at = (await isDoneOnTaskBoard(taskId, input.status))
      ? new Date().toISOString()
      : null;
  }
  if (input.priority !== undefined) {
    updateData.priority = input.priority;
    updateData.priority_color = PRIORITY_COLORS[input.priority];
  }
  if (input.dueDate !== undefined) updateData.due_date = input.dueDate;
  if (input.assignees !== undefined) updateData.assignees = input.assignees;
  if (input.tags !== undefined) updateData.tags = input.tags;
  if (input.subtasks !== undefined) updateData.subtasks = input.subtasks;
  if (input.urgent !== undefined) updateData.urgent = input.urgent;
  if (input.meetingStartsAt !== undefined) updateData.meeting_starts_at = input.meetingStartsAt;
  if (input.meetingDurationMinutes !== undefined) updateData.meeting_duration_minutes = input.meetingDurationMinutes;
  if (input.isLocked !== undefined) updateData.is_locked = input.isLocked;
  if (input.lockPinHash !== undefined) updateData.lock_pin_hash = input.lockPinHash;
  if (input.position !== undefined) updateData.position = input.position;
  if (input.attachments !== undefined)
    updateData.attachments = input.attachments;

  let query = supabase.from("tasks").update(updateData).eq("task_id", taskId);

  if (organizationId && !organizationId.startsWith("local-")) {
    query = query.eq("organization_id", organizationId);
  }

  const { error } = await query;
  if (error) {
    logger.error("Failed to update task:", error);
    throw error;
  }
};

export const deleteTask = async (
  taskId: string,
  organizationId?: string,
): Promise<void> => {
  await supabase.from("comments").delete().eq("task_id", taskId);
  await supabase.from("global_comments").delete().eq("task_id", taskId);

  let query = supabase.from("tasks").delete().eq("task_id", taskId);
  if (organizationId && !organizationId.startsWith("local-")) {
    query = query.eq("organization_id", organizationId);
  }

  const { error } = await query;

  if (error) {
    logger.error("Failed to delete task:", error);
    throw error;
  }
};

/**
 * Apply the same UpdateTaskInput patch to many tasks in parallel.
 * Used by the kanban bulk-action bar (Set status, Set priority, etc.).
 */
export const bulkUpdateTasks = async (
  taskIds: string[],
  patch: UpdateTaskInput,
  organizationId: string,
): Promise<void> => {
  await Promise.all(
    taskIds.map((id) => updateTask(id, patch, organizationId)),
  );
};

/**
 * Persist a new ordering of tasks within their column. Each entry
 * is `{ taskId, position }`; `status` is included to keep the row
 * anchored to its column even if a parallel move just happened.
 */
export const bulkReorderTasks = async (
  ordering: { taskId: string; position: number; status?: string }[],
  organizationId: string,
): Promise<void> => {
  await Promise.all(
    ordering.map(({ taskId, position, status }) =>
      updateTask(
        taskId,
        status ? { position, status } : { position },
        organizationId,
      ),
    ),
  );
};

export const bulkDeleteTasks = async (
  taskIds: string[],
  organizationId?: string,
): Promise<void> => {
  await Promise.all(taskIds.map((id) => deleteTask(id, organizationId)));
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const subscribeToTasks = (
  projectId: string,
  organizationId: string | undefined,
  callback: (tasks: Task[]) => void,
  userId?: string,
) => {
  let cancelled = false;

  const pushTasks = (tasks: Task[]) => {
    if (!cancelled) callback(tasks);
  };

  const fetchAndPush = async (): Promise<void> => {
    try {
      const tasks = await getProjectTasks(projectId, organizationId, userId);
      pushTasks(tasks);
    } catch (err) {
      logger.warn("subscribeToTasks: initial fetch failed, retrying:", err);
      try {
        await sleep(1200);
        const tasks = await getProjectTasks(projectId, organizationId, userId);
        pushTasks(tasks);
      } catch (err2) {
        logger.error("subscribeToTasks: fetch failed after retry:", err2);
        try {
          await sleep(2500);
          const tasks = await getProjectTasks(projectId, organizationId, userId);
          pushTasks(tasks);
        } catch (err3) {
          logger.error("subscribeToTasks: all fetch attempts failed:", err3);
        }
      }
    }
  };

  void fetchAndPush();

  const channel = liveChannel(`tasks-${projectId}-${Math.random().toString(36).slice(2, 11)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "tasks",
        filter: `project_id=eq.${projectId}`,
      },
      () => {
        getProjectTasks(projectId, organizationId, userId)
          .then(pushTasks)
          .catch((err) => {
            logger.warn("subscribeToTasks: refetch after change failed:", err);
            void fetchAndPush();
          });
      },
    )
    .subscribe((status, err) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        logger.warn("subscribeToTasks: realtime channel status:", status, err);
        void fetchAndPush();
      }
    });

  return () => {
    cancelled = true;
    channel.unsubscribe();
  };
};

export const getTasksAssignedToUser = async (
  userId: string,
  organizationId?: string,
): Promise<Task[]> => {
  let query = supabase
    .from("tasks")
    .select(TASKS_SAFE_SELECT)
    .filter("assignees", "cs", `[{"userId":"${userId}"}]`);

  if (organizationId && !organizationId.startsWith("local-")) {
    query = query.eq("organization_id", organizationId);
  }

  const { data, error } = await query;

  if (error) {
    logger.error("Failed to get assigned tasks:", error);
    return [];
  }

  return (data || []).map((task) => ({
    taskId: task.task_id,
    projectId: task.project_id,
    organizationId: task.organization_id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    priorityColor: task.priority_color,
    dueDate: task.due_date ? new Date(task.due_date) : null,
    assignees: task.assignees || [],
    tags: task.tags || [],
    subtasks: task.subtasks || [],
    parentTaskId: task.parent_task_id,
    urgent: task.urgent,
    isLocked: task.is_locked || false,
    hasLockPin: taskHasLockPin(task),
    position: task.position,
    attachments: task.attachments || [],
    commentsCount: task.comments_count || 0,
    createdBy: task.created_by,
    createdAt: new Date(task.created_at),
    updatedAt: new Date(task.updated_at),
    completedAt: task.completed_at ? new Date(task.completed_at) : null,
    googleMeetLink: task.google_meet_link ?? null,
    meetingStartsAt: task.meeting_starts_at ? new Date(task.meeting_starts_at as string) : null,
    meetingDurationMinutes: (task.meeting_duration_minutes as number | null | undefined) ?? null,
    googleEventId: task.google_event_id ?? null,
    sourceDealId: task.source_deal_id ?? null,
    sourceClientId: task.source_client_id ?? null,
    sourceCrmDealId: (task as { source_crm_deal_id?: string | null }).source_crm_deal_id ?? null,
    sourceCrmContactId: (task as { source_crm_contact_id?: string | null }).source_crm_contact_id ?? null,
  })) as Task[];
};

// ============================================
// COMMENTS
// ============================================

export const addComment = async (
  taskId: string,
  userId: string,
  displayName: string,
  photoURL: string,
  text: string,
  _organizationId: string,
  attachments?: CommentAttachment[],
  timeSpentMinutes?: number,
): Promise<TaskComment> => {
  const now = new Date().toISOString();
  const commentId = crypto.randomUUID();

  const comment = {
    comment_id: commentId,
    task_id: taskId,
    user_id: userId,
    user_name: displayName,
    user_photo: photoURL,
    text,
    attachments: attachments || [],
    time_spent: timeSpentMinutes || 0,
    created_at: now,
    updated_at: now,
  };

  const { data, error } = await supabase
    .from("comments")
    .insert(comment)
    .select()
    .single();

  if (error) {
    logger.error("Failed to add comment:", error);
    throw error;
  }

  return {
    commentId: data.comment_id,
    taskId: data.task_id,
    userId: data.user_id,
    displayName: data.user_name,
    photoURL: data.user_photo,
    text: data.text,
    attachments: data.attachments || [],
    timeSpentMinutes: data.time_spent,
    createdAt: new Date(data.created_at),
    updatedAt: new Date(data.updated_at),
    isEdited: false,
  } as TaskComment;
};

export const getTaskComments = async (
  taskId: string,
  _organizationId: string,
): Promise<TaskComment[]> => {
  const { data, error } = await supabase
    .from("comments")
    .select("*")
    .eq("task_id", taskId)
    .order("created_at", { ascending: false });

  if (error) {
    logger.error("Failed to get task comments:", error);
    return [];
  }

  return (data || []).map((comment) => ({
    commentId: comment.comment_id,
    taskId: comment.task_id,
    userId: comment.user_id,
    displayName: comment.user_name,
    photoURL: comment.user_photo,
    text: comment.text,
    attachments: comment.attachments || [],
    timeSpentMinutes: comment.time_spent,
    createdAt: new Date(comment.created_at),
    updatedAt: new Date(comment.updated_at),
    isEdited: false,
  })) as TaskComment[];
};

/** Delete a comment from both comments and global_comments so Recent Comments stays in sync; decrements task comments_count. */
export const deleteComment = async (commentId: string): Promise<void> => {
  const { data: commentRow } = await supabase
    .from("comments")
    .select("task_id")
    .eq("comment_id", commentId)
    .maybeSingle();

  const taskId = commentRow?.task_id ?? null;

  const { error: errComments } = await supabase
    .from("comments")
    .delete()
    .eq("comment_id", commentId);

  if (errComments) {
    logger.error("deleteComment: comments delete failed", errComments);
    throw errComments;
  }

  const { error: errGlobal } = await supabase
    .from("global_comments")
    .delete()
    .eq("comment_id", commentId);

  if (errGlobal) {
    logger.error("deleteComment: global_comments delete failed", errGlobal);
    throw errGlobal;
  }

  if (taskId) {
    const { data: taskData } = await supabase
      .from("tasks")
      .select("comments_count")
      .eq("task_id", taskId)
      .single();

    if (taskData && (taskData.comments_count ?? 0) > 0) {
      await supabase
        .from("tasks")
        .update({ comments_count: Math.max(0, (taskData.comments_count || 0) - 1) })
        .eq("task_id", taskId);
    }
  }
};

export const subscribeToComments = (
  taskId: string,
  organizationId: string,
  callback: (comments: TaskComment[]) => void,
) => {
  getTaskComments(taskId, organizationId).then(callback);

  const channel = liveChannel(`comments-${taskId}-${Math.random().toString(36).slice(2, 9)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "comments",
        filter: `task_id=eq.${taskId}`,
      },
      () => getTaskComments(taskId, organizationId).then(callback),
    )
    .subscribe();

  return () => {
    channel.unsubscribe();
  };
};

// ============================================
// TASK COMMENT DRAFTS
// ============================================

/**
 * Per-user draft of the comment composer for a task. Auto-saved as the user
 * types so closing the modal / refreshing doesn't lose the unsent text.
 * Local-org users (`local-*`) bypass Supabase and use localStorage so the
 * offline path keeps working.
 */
const isLocalOrgId = (orgId: string): boolean => orgId.startsWith("local-");

const commentDraftLocalKey = (taskId: string, userId: string): string =>
  `task-comment-draft:${userId}:${taskId}`;

export const getCommentDraft = async (
  taskId: string,
  userId: string,
  organizationId: string,
): Promise<string> => {
  if (!taskId || !userId) return "";
  if (isLocalOrgId(organizationId)) {
    try {
      return localStorage.getItem(commentDraftLocalKey(taskId, userId)) ?? "";
    } catch {
      return "";
    }
  }
  const { data, error } = await supabase
    .from("task_comment_drafts")
    .select("content")
    .eq("task_id", taskId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    // Table may not exist yet (migration not applied); fall back silently.
    logger.warn("getCommentDraft: lookup failed, returning empty", error);
    return "";
  }
  return data?.content ?? "";
};

export const upsertCommentDraft = async (
  taskId: string,
  userId: string,
  organizationId: string,
  content: string,
): Promise<void> => {
  if (!taskId || !userId) return;
  if (isLocalOrgId(organizationId)) {
    try {
      if (content.length === 0) {
        localStorage.removeItem(commentDraftLocalKey(taskId, userId));
      } else {
        localStorage.setItem(commentDraftLocalKey(taskId, userId), content);
      }
    } catch {
      /* localStorage may be full or disabled — silent no-op */
    }
    return;
  }
  if (content.length === 0) {
    await deleteCommentDraft(taskId, userId, organizationId);
    return;
  }
  const { error } = await supabase
    .from("task_comment_drafts")
    .upsert(
      {
        task_id: taskId,
        user_id: userId,
        content,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "task_id,user_id" },
    );
  if (error) {
    logger.warn("upsertCommentDraft: save failed", error);
  }
};

export const deleteCommentDraft = async (
  taskId: string,
  userId: string,
  organizationId: string,
): Promise<void> => {
  if (!taskId || !userId) return;
  if (isLocalOrgId(organizationId)) {
    try {
      localStorage.removeItem(commentDraftLocalKey(taskId, userId));
    } catch {
      /* ignore */
    }
    return;
  }
  const { error } = await supabase
    .from("task_comment_drafts")
    .delete()
    .eq("task_id", taskId)
    .eq("user_id", userId);
  if (error) {
    logger.warn("deleteCommentDraft: delete failed", error);
  }
};

// ============================================
// NOTIFICATIONS
// ============================================

export const createNotification = async (
  input: CreateNotificationInput,
): Promise<CreateNotificationResult> => {
  const prefs = await getUserNotificationPreferences(input.userId);
  if (!isInAppNotificationAllowed(prefs, input.type)) {
    return { status: "filtered" };
  }

  const now = new Date().toISOString();
  const notificationId = crypto.randomUUID();

  const insertRow = {
    notification_id: notificationId,
    user_id: input.userId,
    type: input.type,
    title: input.title,
    message: input.body,
    task_id: input.taskId || null,
    project_id: input.projectId || null,
    actor_user_id: input.actorUserId || null,
    actor_display_name: input.actorDisplayName || null,
    read: false,
    link: null,
    created_at: now,
  };

  /**
   * Prefer the SECURITY DEFINER RPC `create_notification_v1` (migration 028) so cross-user
   * inserts are reliable even when the notifications table has a strict
   * `with check (auth.uid() = user_id)` policy. Fall back to a direct insert when the RPC
   * isn't deployed yet — that path still works for permissive RLS deployments.
   */
  let data: Record<string, unknown> | null = null;
  let error: { code?: string; message?: string; status?: number; details?: string } | null = null;

  const rpcRes = await supabase.rpc("create_notification_v1", {
    p_user_id: input.userId,
    p_type: input.type,
    p_title: input.title,
    p_message: input.body,
    p_task_id: input.taskId ?? null,
    p_project_id: input.projectId ?? null,
    p_actor_user_id: input.actorUserId ?? null,
    p_actor_display_name: input.actorDisplayName ?? null,
  });

  const rpcErr = rpcRes.error as {
    message?: string;
    details?: string;
    hint?: string;
    code?: string;
    status?: number;
  } | null;
  const rpcErrText = `${rpcErr?.message ?? ""} ${rpcErr?.details ?? ""} ${rpcErr?.hint ?? ""} ${rpcErr?.code ?? ""}`;
  /** HTTP 404 / missing RPC — fall back to direct insert (needs permissive RLS or migration 028).
   *  Do not treat PGRST301 / PGRST204 as missing-RPC (auth / content negotiation / other API errors). */
  const rpcMissing =
    !!rpcErr &&
    (rpcErr.status === 404 ||
      /\b404\b/.test(rpcErr.message ?? "") ||
      /does not exist|could not find|not\s*found|unknown.*function|PGRST202\b/i.test(
        rpcErrText,
      ));

  if (rpcRes.error && !rpcMissing) {
    error = rpcRes.error as unknown as typeof error;
  } else if (rpcRes.data && typeof rpcRes.data === "object") {
    const row = rpcRes.data as Record<string, unknown>;
    data = {
      notification_id: row.notification_id ?? notificationId,
      user_id: row.user_id ?? input.userId,
      type: row.type ?? input.type,
      title: row.title ?? input.title,
      message: row.message ?? input.body,
      task_id: row.task_id ?? input.taskId ?? null,
      project_id: row.project_id ?? input.projectId ?? null,
      actor_user_id: row.actor_user_id ?? input.actorUserId ?? null,
      actor_display_name: row.actor_display_name ?? input.actorDisplayName ?? null,
      read: row.read ?? false,
      created_at: row.created_at ?? now,
    };
  } else if (rpcMissing) {
    const direct = await supabase
      .from("notifications")
      .insert(insertRow)
      .select()
      .single();
    data = direct.data as Record<string, unknown> | null;
    error = direct.error as typeof error;
  }

  if (error) {
    if (isNotificationsInsertForbidden(error)) {
      if (!warnedNotificationsInsertDenied) {
        warnedNotificationsInsertDenied = true;
        logger.warn(
          "Notifications still blocked by RLS even via RPC. Apply migration 028_create_notification_rpc.sql so cross-user notifications can fire (and 001_notifications_table.sql for the table itself).",
          error,
        );
      }
      return { status: "rls" };
    }
    logger.error("Failed to create notification:", error);
    throw error;
  }
  if (!data) {
    return { status: "rls" };
  }

  dispatchNotificationsRefresh();

  // Emails are sent by the server (notification_email_outbox → notification-emails
  // Edge Function, migration 174), which can read the recipient's address and
  // their email settings. Sending from this browser mostly failed because
  // people can only read their own profile.

  const row = data as Record<string, unknown>;
  const appNotification: AppNotification = {
    notificationId: String(row.notification_id ?? notificationId),
    userId: String(row.user_id ?? input.userId),
    type: row.type as AppNotification["type"],
    title: String(row.title ?? input.title),
    body: String(row.message ?? input.body),
    taskId: (row.task_id as string | null | undefined) ?? undefined,
    projectId: (row.project_id as string | null | undefined) ?? undefined,
    actorUserId: (row.actor_user_id as string | null | undefined) ?? undefined,
    actorDisplayName: (row.actor_display_name as string | null | undefined) ?? undefined,
    read: Boolean(row.read ?? false),
    createdAt: new Date(String(row.created_at ?? now)),
  };
  return { status: "ok", notification: appNotification };
};

export const markNotificationRead = async (
  userId: string,
  notificationId: string,
): Promise<void> => {
  const { error } = await supabase
    .from("notifications")
    .update({ read: true })
    .eq("notification_id", notificationId)
    .eq("user_id", userId);
  if (error) {
    throw new Error(
      `markNotificationRead failed for notificationId=${notificationId}: ${error.message}`,
    );
  }
};

/** Mark every unread notification for the user as read. */
export const markAllNotificationsRead = async (
  userId: string,
): Promise<void> => {
  const { error } = await supabase
    .from("notifications")
    .update({ read: true })
    .eq("user_id", userId)
    .eq("read", false);
  if (error) {
    throw new Error(
      `markAllNotificationsRead failed for userId=${userId}: ${error.message}`,
    );
  }
};

/** Mark unread notifications for a single project (optionally filtered by type) as read. */
export const markNotificationsReadByProject = async (
  userId: string,
  projectId: string,
  type?: string,
): Promise<void> => {
  let query = supabase
    .from("notifications")
    .update({ read: true })
    .eq("user_id", userId)
    .eq("project_id", projectId)
    .eq("read", false);
  if (type) query = query.eq("type", type);
  const { error } = await query;
  if (error) {
    throw new Error(
      `markNotificationsReadByProject failed for projectId=${projectId}: ${error.message}`,
    );
  }
};

/** Mark unread notifications for a single task as read (e.g. comment mentions, assignments). */
export const markNotificationsReadByTask = async (
  userId: string,
  taskId: string,
): Promise<void> => {
  const { error } = await supabase
    .from("notifications")
    .update({ read: true })
    .eq("user_id", userId)
    .eq("task_id", taskId)
    .eq("read", false);
  if (error) {
    throw new Error(
      `markNotificationsReadByTask failed for taskId=${taskId}: ${error.message}`,
    );
  }
};

/** Permanently delete a single notification for the user (used by Inbox). */
export const deleteNotification = async (
  userId: string,
  notificationId: string,
): Promise<void> => {
  const { error } = await supabase
    .from("notifications")
    .delete()
    .eq("notification_id", notificationId)
    .eq("user_id", userId);
  if (error) {
    throw new Error(
      `deleteNotification failed for notificationId=${notificationId}, userId=${userId}: ${error.message}`,
    );
  }
};

/** Notify assignees when a task is assigned, completed, or updated (workflow notifications). */
export const createNotificationsForTaskUpdate = async (params: {
  taskId: string;
  projectId: string;
  projectName: string;
  taskTitle: string;
  previousAssignees: { userId: string }[];
  newAssignees: { userId: string; displayName?: string }[];
  previousStatus?: string;
  newStatus?: string;
  /** Was the task urgent before this edit? (Optional — default false.) */
  previousUrgent?: boolean;
  /** Is the task urgent after this edit? (Optional — default false.) */
  newUrgent?: boolean;
  /** Due date / priority before and after — so assignees hear about those changes too. */
  previousDueDate?: string | Date | null;
  newDueDate?: string | Date | null;
  previousPriority?: string | null;
  newPriority?: string | null;
  previousMeetingAt?: string | Date | null;
  newMeetingAt?: string | Date | null;
  /** Column id → column name (e.g. "inprogress" → "On-Progress"). */
  statusLabel?: (statusId: string) => string;
  actorUserId: string;
  actorDisplayName: string;
  /** When set (e.g. org members), sends an optional assignee email (via Resend). */
  getAssigneeEmail?: (userId: string) => string | undefined;
  /**
   * Pass `true` on task creation so solo users (and people who assign themselves) still get the
   * bell/inbox notification. Default `false` mirrors the old "skip self" behavior for edits.
   */
  includeActor?: boolean;
}): Promise<void> => {
  const {
    taskId,
    projectId,
    projectName,
    taskTitle,
    previousAssignees,
    newAssignees,
    previousStatus,
    newStatus,
    previousUrgent = false,
    newUrgent = false,
    previousDueDate,
    newDueDate,
    previousPriority,
    newPriority,
    previousMeetingAt,
    newMeetingAt,
    statusLabel,
    actorUserId,
    actorDisplayName,
    includeActor = false,
  } = params;

  const previousIds = new Set(previousAssignees.map((a) => a.userId));
  const newIds = new Set(newAssignees.map((a) => a.userId));
  /** True the moment a task transitions from non-urgent → urgent (a "🚨" event). */
  const urgentFlipped = newUrgent === true && previousUrgent !== true;

  try {
    // New assignees: task_assigned
    for (const a of newAssignees) {
      const isActor = a.userId === actorUserId;
      const isNewAssignment = !previousIds.has(a.userId);
      const shouldNotify = isNewAssignment && (includeActor || !isActor);
      if (shouldNotify) {
        await createNotification({
          userId: a.userId,
          type: "task_assigned",
          title: isActor ? "You assigned yourself" : "Task assigned to you",
          body: isActor
            ? `You assigned yourself to "${taskTitle}" in ${projectName}`
            : `${actorDisplayName} assigned you to "${taskTitle}" in ${projectName}`,
          taskId,
          projectId,
          actorUserId,
          actorDisplayName,
        }).catch((e) => logger.warn("createNotification task_assigned:", e));

        // Skip the assignee email when the user assigned themselves — sending yourself an
        // email about your own action is noise.
      }
    }

    // Status → done: task_completed (notify all current assignees)
    if (newStatus === "done" && previousStatus !== "done") {
      for (const a of newAssignees) {
        if (a.userId !== actorUserId) {
          await createNotification({
            userId: a.userId,
            type: "task_completed",
            title: "Task completed",
            body: `"${taskTitle}" was marked done in ${projectName}`,
            taskId,
            projectId,
            actorUserId,
            actorDisplayName,
          }).catch((e) => logger.warn("createNotification task_completed:", e));
        }
      }
    }

    // Urgent flip: a dedicated, high-visibility alert whenever a task is escalated to urgent.
    // Notifies every current assignee (including the actor when includeActor is set, e.g.
    // creation flow) and travels through the same email pipeline as task_updated, so the
    // user feels the difference instead of silently flipping a flag in the DB.
    if (urgentFlipped) {
      for (const a of newAssignees) {
        if (a.userId !== actorUserId || includeActor) {
          await createNotification({
            userId: a.userId,
            type: "task_updated",
            title: "🚨 Task marked urgent",
            body:
              a.userId === actorUserId
                ? `You marked "${taskTitle}" as urgent in ${projectName}`
                : `${actorDisplayName} marked "${taskTitle}" as urgent in ${projectName}`,
            taskId,
            projectId,
            actorUserId,
            actorDisplayName,
          }).catch((e) => logger.warn("createNotification urgent flip:", e));
        }
      }
    }

    // Any other update: task_updated, saying what changed (column, due date,
    // priority, assignees) — notify assignees who didn't make the change.
    // Skipped when an urgent flip already fired (one alert per click) or the
    // task was just completed (task_completed covers that).
    const changes = describeTaskChanges({
      previousStatus,
      newStatus,
      statusLabel,
      previousDueDate,
      newDueDate,
      previousPriority,
      newPriority,
      previousMeetingAt,
      newMeetingAt,
      assigneesChanged:
        [...newIds].some((id) => !previousIds.has(id)) ||
        [...previousIds].some((id) => !newIds.has(id)),
    });
    if (changes.length > 0 && newStatus !== "done" && !urgentFlipped) {
      for (const a of newAssignees) {
        if (a.userId !== actorUserId && previousIds.has(a.userId)) {
          await createNotification({
            userId: a.userId,
            type: "task_updated",
            title: "Task updated",
            body: `${actorDisplayName} ${changes.join(", ")} on "${taskTitle}" in ${projectName}`,
            taskId,
            projectId,
            actorUserId,
            actorDisplayName,
          }).catch((e) => logger.warn("createNotification task_updated:", e));
        }
      }
    }
  } catch (e) {
    logger.warn("createNotificationsForTaskUpdate error:", e);
  }
};

export const fetchUserNotifications = async (
  userId: string,
  limit: number = 30,
): Promise<AppNotification[]> => {
  const { data, error } = await supabase
    .from("notifications")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    logger.error("Failed to fetch notifications:", error);
    return [];
  }

  return (data || []).map((n) => ({
    notificationId: n.notification_id,
    userId: n.user_id,
    type: n.type,
    title: n.title,
    body: n.message,
    taskId: n.task_id,
    projectId: n.project_id,
    actorUserId: n.actor_user_id,
    actorDisplayName: n.actor_display_name,
    link: appLinkOf(n.link),
    workspaceId: n.workspace_id ?? null,
    read: n.read,
    createdAt: new Date(n.created_at),
  }));
};

/** Resolve @mentions in comment/chat text to member user IDs (best-effort). */
export const findMentionedUserIdsFromText = (
  text: string,
  members: { userId: string; displayName: string; email: string }[],
  excludeUserId: string,
): string[] => {
  const lower = text.toLowerCase();
  const mentioned = new Set<string>();
  for (const m of members) {
    if (!m.userId || m.userId === excludeUserId) continue;
    const name = (m.displayName || "").trim();
    const emailLocal = (m.email || "").split("@")[0]?.toLowerCase() || "";
    const candidates = new Set<string>();
    if (name) {
      candidates.add(name.toLowerCase());
      const first = name.split(/\s+/)[0]?.toLowerCase();
      if (first) candidates.add(first);
      candidates.add(name.replace(/\s+/g, "").toLowerCase());
    }
    if (emailLocal) candidates.add(emailLocal);
    for (const c of candidates) {
      if (c.length < 2) continue;
      if (lower.includes(`@${c}`)) {
        mentioned.add(m.userId);
        break;
      }
    }
  }
  return [...mentioned];
};

/** Fire in-app notifications for @mentions in a task comment (non-blocking). */
export const notifyTaskCommentMentions = async (params: {
  text: string;
  members: { userId: string; displayName: string; email: string }[];
  actorUserId: string;
  actorDisplayName: string;
  taskId: string;
  projectId: string;
  projectName: string;
  taskTitle: string;
}): Promise<void> => {
  const {
    text,
    members,
    actorUserId,
    actorDisplayName,
    taskId,
    projectId,
    projectName,
    taskTitle,
  } = params;
  const ids = findMentionedUserIdsFromText(text, members, actorUserId);
  for (const userId of ids) {
    await createNotification({
      userId,
      type: "comment_mention",
      title: "You were mentioned",
      body: `${actorDisplayName} mentioned you on "${taskTitle}" in ${projectName}`,
      taskId,
      projectId,
      actorUserId,
      actorDisplayName,
    }).catch((e) => logger.warn("comment_mention notify:", e));
  }
};

/** @mentions in project chat (no task link). Returns user IDs notified. */
export const notifyProjectChatMentions = async (params: {
  text: string;
  members: { userId: string; displayName: string; email: string }[];
  actorUserId: string;
  actorDisplayName: string;
  projectId: string;
  projectName: string;
}): Promise<string[]> => {
  const { text, members, actorUserId, actorDisplayName, projectId, projectName } =
    params;
  const ids = findMentionedUserIdsFromText(text, members, actorUserId);
  for (const userId of ids) {
    await createNotification({
      userId,
      type: "comment_mention",
      title: "You were mentioned",
      body: `${actorDisplayName} mentioned you in ${projectName} chat`,
      projectId,
      actorUserId,
      actorDisplayName,
    }).catch((e) => logger.warn("project_chat mention:", e));
  }
  return ids;
};

/** Notify project members about a new chat message (excluding author and optional skips). */
export const notifyProjectChatMessageToMembers = async (params: {
  projectId: string;
  projectName: string;
  actorUserId: string;
  actorDisplayName: string;
  body: string;
  memberUserIds: string[];
  skipUserIds: string[];
}): Promise<void> => {
  const skip = new Set(params.skipUserIds.filter(Boolean));
  const preview =
    params.body.length > 140
      ? `${params.body.slice(0, 137)}…`
      : params.body;
  for (const userId of params.memberUserIds) {
    if (!userId || userId === params.actorUserId || skip.has(userId)) continue;
    await createNotification({
      userId,
      type: "project_chat_message",
      title: `Chat: ${params.projectName}`,
      body: `${params.actorDisplayName}: ${preview}`,
      projectId: params.projectId,
      actorUserId: params.actorUserId,
      actorDisplayName: params.actorDisplayName,
    }).catch((e) => logger.warn("project_chat broadcast:", e));
  }
};

export interface ChatAttachment {
  fileName: string;
  fileUrl: string;
  fileType: string;
  fileSize: number;
}

export interface ProjectChatMessage {
  messageId: string;
  projectId: string;
  organizationId: string | null;
  userId: string;
  displayName: string;
  photoURL: string;
  body: string;
  taskId: string | null;
  attachments: ChatAttachment[];
  createdAt: Date;
}

const sanitizeAttachments = (raw: unknown): ChatAttachment[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a): a is Record<string, unknown> => !!a && typeof a === "object")
    .map((a) => ({
      fileName: String(a.fileName ?? a.name ?? ""),
      fileUrl: String(a.fileUrl ?? a.url ?? ""),
      fileType: String(a.fileType ?? a.type ?? ""),
      fileSize: Number(a.fileSize ?? a.size ?? 0),
    }))
    .filter((a) => a.fileUrl);
};

const mapProjectChatRow = (d: Record<string, unknown>): ProjectChatMessage => ({
  messageId: d.message_id as string,
  projectId: d.project_id as string,
  organizationId: (d.organization_id as string) ?? null,
  userId: d.user_id as string,
  displayName: (d.display_name as string) || "",
  photoURL: (d.user_photo as string) || "",
  body: (d.body as string) ?? "",
  taskId: (d.task_id as string) ?? null,
  attachments: sanitizeAttachments(d.attachments),
  createdAt: new Date(d.created_at as string),
});

export interface ProjectChatReaction {
  reactionId: string;
  messageId: string;
  projectId: string;
  userId: string;
  emoji: string;
  createdAt: Date;
}

const mapProjectChatReactionRow = (d: Record<string, unknown>): ProjectChatReaction => ({
  reactionId: d.reaction_id as string,
  messageId: d.message_id as string,
  projectId: d.project_id as string,
  userId: d.user_id as string,
  emoji: d.emoji as string,
  createdAt: new Date(d.created_at as string),
});

/** Returns the structured error along with rows so callers can disable the UI when the
 *  reactions table doesn't exist on this deployment instead of silently rendering nothing. */
export const fetchProjectChatReactionsWithStatus = async (
  projectId: string,
): Promise<{ rows: ProjectChatReaction[]; error: { code?: string; message: string } | null }> => {
  const { data, error } = await supabase
    .from("project_chat_message_reactions")
    .select("*")
    .eq("project_id", projectId);

  if (error) {
    logger.warn("fetchProjectChatReactions:", error.message);
    const code = (error as { code?: string }).code;
    return { rows: [], error: { code, message: error.message } };
  }
  return {
    rows: (data || []).map((row) => mapProjectChatReactionRow(row as Record<string, unknown>)),
    error: null,
  };
};

export const fetchProjectChatReactions = async (
  projectId: string,
): Promise<ProjectChatReaction[]> => {
  const { rows } = await fetchProjectChatReactionsWithStatus(projectId);
  return rows;
};

/** Toggle emoji reaction on a chat message (same emoji again removes). */
export const toggleProjectChatReaction = async (params: {
  messageId: string;
  userId: string;
  emoji: string;
}): Promise<void> => {
  const emoji = params.emoji.trim();
  if (!emoji) return;

  const { data: existing, error: selErr } = await supabase
    .from("project_chat_message_reactions")
    .select("reaction_id")
    .eq("message_id", params.messageId)
    .eq("user_id", params.userId)
    .eq("emoji", emoji)
    .maybeSingle();

  if (selErr) {
    logger.error("toggleProjectChatReaction select:", selErr);
    throw selErr;
  }

  if (existing && typeof existing === "object" && "reaction_id" in existing) {
    const rid = (existing as { reaction_id: string }).reaction_id;
    const { error: delErr } = await supabase
      .from("project_chat_message_reactions")
      .delete()
      .eq("reaction_id", rid);
    if (delErr) {
      logger.error("toggleProjectChatReaction delete:", delErr);
      throw delErr;
    }
    return;
  }

  const { error: insErr } = await supabase.from("project_chat_message_reactions").insert({
    message_id: params.messageId,
    user_id: params.userId,
    emoji,
  });

  if (insErr) {
    logger.error("toggleProjectChatReaction insert:", insErr);
    throw insErr;
  }
};

export const subscribeToProjectChatReactions = (
  projectId: string,
  callback: (rows: ProjectChatReaction[]) => void,
  onUnavailable?: (reason: { code?: string; message: string }) => void,
) => {
  const load = () => {
    fetchProjectChatReactionsWithStatus(projectId).then(({ rows, error }) => {
      if (error) {
        const code = (error.code || "").toLowerCase();
        const lower = error.message.toLowerCase();
        const tableMissing =
          code === "42p01" ||
          code === "pgrst205" ||
          lower.includes("does not exist") ||
          lower.includes("relation");
        if (tableMissing) onUnavailable?.(error);
      }
      callback(rows);
    });
  };

  load();

  const channel = liveChannel(`project-chat-r-${projectId}-${Math.random().toString(36).slice(2, 9)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "project_chat_message_reactions",
        filter: `project_id=eq.${projectId}`,
      },
      load,
    )
    .subscribe();

  return () => {
    channel.unsubscribe();
  };
};

export const fetchProjectChatMessages = async (
  projectId: string,
  limit: number = 200,
): Promise<ProjectChatMessage[]> => {
  const { data, error } = await supabase
    .from("project_chat_messages")
    .select("*")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    logger.warn("fetchProjectChatMessages:", error.message);
    return [];
  }
  const rows = (data || []).map(mapProjectChatRow);
  return rows.reverse();
};

export const insertProjectChatMessage = async (params: {
  projectId: string;
  organizationId: string;
  userId: string;
  displayName: string;
  photoURL?: string;
  body: string;
  taskId?: string | null;
  attachments?: ChatAttachment[];
}): Promise<ProjectChatMessage> => {
  const messageId = crypto.randomUUID();
  const now = new Date().toISOString();
  const attachments = params.attachments ?? [];
  const row = {
    message_id: messageId,
    project_id: params.projectId,
    organization_id: params.organizationId || null,
    user_id: params.userId,
    display_name: params.displayName,
    user_photo: params.photoURL || null,
    body: params.body.trim(),
    task_id: params.taskId || null,
    attachments,
    created_at: now,
  };

  const { data, error } = await supabase
    .from("project_chat_messages")
    .insert(row)
    .select()
    .single();

  if (error) {
    logger.error("insertProjectChatMessage:", error);
    throw error;
  }
  return mapProjectChatRow(data as Record<string, unknown>);
};

export const subscribeToProjectChat = (
  projectId: string,
  callback: (messages: ProjectChatMessage[]) => void,
  limit: number = 200,
) => {
  const load = () => {
    fetchProjectChatMessages(projectId, limit).then(callback);
  };

  load();

  const channel = liveChannel(
      `project-chat-${projectId}-${Math.random().toString(36).slice(2, 9)}`,
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "project_chat_messages",
        filter: `project_id=eq.${projectId}`,
      },
      load,
    )
    .subscribe();

  return () => {
    channel.unsubscribe();
  };
};

export const subscribeToUserNotifications = (
  userId: string,
  callback: (notifications: AppNotification[]) => void,
  limit: number = 30,
  onFetchError?: (message: string) => void,
) => {
  const fetchNotifications = () =>
    supabase
      .from("notifications")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit)
      .then(({ data, error }) => {
        if (error) {
          logger.warn("Notifications fetch failed (table may be missing):", error.message);
          onFetchError?.(error.message);
          callback([]);
          return;
        }
        if (data)
          callback(
            data.map((n) => ({
              notificationId: n.notification_id,
              userId: n.user_id,
              type: n.type,
              title: n.title,
              body: n.message,
              taskId: n.task_id,
              projectId: n.project_id,
              actorUserId: n.actor_user_id,
              actorDisplayName: n.actor_display_name,
              link: appLinkOf(n.link),
              workspaceId: n.workspace_id ?? null,
              read: n.read,
              createdAt: new Date(n.created_at),
            })),
          );
        else
          callback([]);
      });

  fetchNotifications();

  // Re-subscribable realtime channel: if Supabase realtime errors (e.g. WebSocket dropped
  // while the laptop was asleep), tear down and re-open instead of going silent.
  let cancelled = false;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  let reconnectScheduled = false;
  let backoffMs = 1500;

  const scheduleReconnect = () => {
    // Guard against scheduling many reconnects in parallel — the realtime client can
    // fire CHANNEL_ERROR multiple times in quick succession after a network blip, and
    // each one would otherwise queue another REST refetch + channel open.
    if (cancelled || reconnectScheduled) return;
    reconnectScheduled = true;
    const delay = backoffMs;
    backoffMs = Math.min(backoffMs * 2, 30_000);
    window.setTimeout(() => {
      reconnectScheduled = false;
      if (cancelled) return;
      // Pull the latest rows immediately so the user isn't stuck on stale data while
      // the channel reconnects.
      fetchNotifications();
      open();
    }, delay);
  };

  const open = () => {
    if (cancelled) return;
    // Replace any prior channel cleanly. Use removeChannel() instead of unsubscribe()
    // to fully deregister from the realtime client's internal map — unsubscribe() alone
    // can trigger re-entrant _trigger() calls that cause infinite recursion.
    const prev = channel;
    channel = null;
    if (prev) {
      try { supabase.removeChannel(prev); } catch { /* noop */ }
    }

    const next = liveChannel(
        `notifications-${userId}-${Math.random().toString(36).slice(2, 9)}`,
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${userId}`,
        },
        fetchNotifications,
      )
      .subscribe((status, err) => {
        if (cancelled) return;
        if (status === "SUBSCRIBED") {
          // Successful (re)connection — reset backoff so the next blip starts fresh.
          backoffMs = 1500;
          return;
        }
        // Only treat hard failures as reconnect triggers. CLOSED can be emitted as a
        // side-effect of our own unsubscribe() and must NOT loop back into a reopen.
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          logger.warn("notifications realtime channel ended:", status, err);
          scheduleReconnect();
        }
      });
    channel = next;
  };

  open();

  return () => {
    cancelled = true;
    if (channel) {
      try { supabase.removeChannel(channel); } catch { /* noop */ }
    }
    channel = null;
  };
};

// ============================================
// GLOBAL COMMENTS
// ============================================

export const subscribeToUserComments = (
  userId: string,
  organizationId: string,
  callback: (comments: GlobalComment[]) => void,
) => {
  supabase
    .from("comments")
    .select(`*, tasks!inner(project_id, title, organization_id)`)
    .eq("user_id", userId)
    .eq("tasks.organization_id", organizationId)
    .order("created_at", { ascending: false })
    .then(({ data }) => {
      if (data) {
        callback(
          data.map((c) => ({
            commentId: c.comment_id,
            taskId: c.task_id,
            taskTitle: c.tasks?.title || "",
            projectId: c.tasks?.project_id || "",
            projectName: "",
            userId: c.user_id,
            displayName: c.user_name,
            photoURL: c.user_photo,
            text: c.text,
            attachments: c.attachments || [],
            timeSpentMinutes: c.time_spent,
            createdAt: new Date(c.created_at),
            updatedAt: new Date(c.updated_at),
            isEdited: false,
            visibleToUserIds: [],
            organizationId,
          })),
        );
      }
    });

  const channel = liveChannel("user-comments-changes")
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "comments",
        filter: `user_id=eq.${userId}`,
      },
      () => {
        supabase
          .from("comments")
          .select(`*, tasks!inner(project_id, title, organization_id)`)
          .eq("user_id", userId)
          .eq("tasks.organization_id", organizationId)
          .order("created_at", { ascending: false })
          .then(({ data }) => {
            if (data) {
              callback(
                data.map((c) => ({
                  commentId: c.comment_id,
                  taskId: c.task_id,
                  taskTitle: c.tasks?.title || "",
                  projectId: c.tasks?.project_id || "",
                  projectName: "",
                  userId: c.user_id,
                  displayName: c.user_name,
                  photoURL: c.user_photo,
                  text: c.text,
                  attachments: c.attachments || [],
                  timeSpentMinutes: c.time_spent,
                  createdAt: new Date(c.created_at),
                  updatedAt: new Date(c.updated_at),
                  isEdited: false,
                  visibleToUserIds: [],
                  organizationId,
                })),
              );
            }
          });
      },
    )
    .subscribe();

  return () => {
    channel.unsubscribe();
  };
};

export const addCommentWithGlobalSync = async (
  taskId: string,
  projectId: string,
  projectName: string,
  taskTitle: string,
  userId: string,
  displayName: string,
  photoURL: string,
  text: string,
  visibleToUserIds: string[],
  organizationId: string,
  attachments?: CommentAttachment[],
  timeSpentMinutes?: number,
): Promise<TaskComment> => {
  const now = new Date().toISOString();
  const commentId = crypto.randomUUID();

  const comment = {
    comment_id: commentId,
    task_id: taskId,
    user_id: userId,
    user_name: displayName,
    user_photo: photoURL,
    text,
    attachments: attachments || [],
    time_spent: timeSpentMinutes || 0,
    created_at: now,
    updated_at: now,
  };

  const globalComment = {
    comment_id: commentId,
    task_id: taskId,
    task_title: taskTitle,
    project_id: projectId,
    project_name: projectName,
    user_id: userId,
    user_name: displayName,
    user_photo: photoURL,
    text,
    attachments: attachments || [],
    time_spent: timeSpentMinutes || 0,
    visible_to_user_ids: visibleToUserIds,
    organization_id: organizationId,
    created_at: now,
    updated_at: now,
  };

  try {
    await supabase.from("comments").insert(comment);
    await supabase.from("global_comments").insert(globalComment);

    const { data: taskData } = await supabase
      .from("tasks")
      .select("comments_count")
      .eq("task_id", taskId)
      .single();

    if (taskData) {
      await supabase
        .from("tasks")
        .update({ comments_count: (taskData.comments_count || 0) + 1 })
        .eq("task_id", taskId);
    }

    await logActivity({
      taskId,
      projectId,
      projectName,
      taskTitle,
      organizationId,
      type: "comment_added",
      userId,
      displayName,
      photoURL,
    }).catch((err) =>
      logger.warn("logActivity(comment_added) failed — check org UUID and activity RLS:", err),
    );

    // Notify assignees about new comment (except comment author)
    const { data: taskRow } = await supabase
      .from("tasks")
      .select("assignees")
      .eq("task_id", taskId)
      .maybeSingle();
    const assignees = (taskRow?.assignees as { userId: string }[]) || [];
    for (const a of assignees) {
      if (a.userId === userId) continue;
      await createNotification({
        userId: a.userId,
        type: "comment_added",
        title: "New comment",
        body: `${displayName} commented on "${taskTitle}" in ${projectName}`,
        taskId,
        projectId,
        actorUserId: userId,
        actorDisplayName: displayName,
      }).catch(() => {});
    }

    return {
      commentId,
      taskId,
      userId,
      displayName,
      photoURL,
      text,
      attachments: attachments || [],
      timeSpentMinutes: timeSpentMinutes || 0,
      createdAt: new Date(now),
      updatedAt: new Date(now),
      isEdited: false,
    } as TaskComment;
  } catch (error) {
    logger.error("Failed to add comment with global sync:", error);
    throw error;
  }
};

export const getUserComments = async (
  _userId: string,
  organizationId: string,
  /** throwOnError: a failed read throws (Reports shows it) instead of giving an empty list. */
  opts: { throwOnError?: boolean } = {},
): Promise<any[]> => {
  // The database hands out at most 1,000 rows a reply: read page by page until
  // a short page, sorted by something that never ties (the id last).
  const PAGE = 1000;
  const MAX = 200_000;
  const data: Record<string, any>[] = [];
  for (let from = 0; from < MAX; from += PAGE) {
    const { data: page, error } = await supabase
      .from("global_comments")
      .select("*")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .order("comment_id", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) {
      logger.error("Failed to get user comments:", error);
      if (opts.throwOnError) throw error;
      return [];
    }
    const got = page ?? [];
    data.push(...got);
    if (got.length < PAGE) break;
  }

  return data.map((c) => ({
    commentId: c.comment_id,
    taskId: c.task_id,
    taskTitle: c.task_title,
    projectId: c.project_id,
    projectName: c.project_name,
    userId: c.user_id,
    displayName: c.user_name,
    photoURL: c.user_photo,
    text: c.text,
    attachments: c.attachments || [],
    timeSpentMinutes: c.time_spent,
    createdAt: new Date(c.created_at),
    updatedAt: new Date(c.updated_at),
    isEdited: false,
    visibleToUserIds: c.visible_to_user_ids || [],
    organizationId: c.organization_id,
  }));
};

export const subscribeToGlobalUserComments = (
  userId: string,
  organizationId: string,
  callback: (comments: any[]) => void,
) => {
  getUserComments(userId, organizationId).then(callback);

  const channel = liveChannel("global-user-comments-changes")
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "global_comments",
        filter: `organization_id=eq.${organizationId}`,
      },
      () => {
        getUserComments(userId, organizationId).then(callback);
      },
    )
    .subscribe();

  return () => {
    channel.unsubscribe();
  };
};

// ============================================
// ACTIVITY EVENTS
// ============================================

export const logActivity = async (
  input: CreateActivityInput,
): Promise<ActivityEvent> => {
  const now = new Date().toISOString();
  const activityId = crypto.randomUUID();

  const event = {
    activity_id: activityId,
    task_id: input.taskId,
    project_id: input.projectId,
    project_name: input.projectName,
    task_title: input.taskTitle,
    organization_id: input.organizationId,
    type: input.type,
    user_id: input.userId,
    display_name: input.displayName,
    photo_url: input.photoURL,
    payload: input.payload || null,
    created_at: now,
  };

  const { data, error } = await supabase
    .from("activity")
    .insert(event)
    .select()
    .single();

  if (error) {
    logger.error("Failed to log activity:", error);
    throw error;
  }

  return {
    activityId: data.activity_id,
    taskId: data.task_id,
    projectId: data.project_id,
    projectName: data.project_name,
    taskTitle: data.task_title,
    organizationId: data.organization_id,
    type: data.type,
    userId: data.user_id,
    displayName: data.display_name,
    photoURL: data.photo_url,
    payload: data.payload,
    createdAt: new Date(data.created_at),
  } as ActivityEvent;
};

/** Skip activity for "local-xxx" org IDs (not real UUIDs); avoids 400 when activity.organization_id is UUID */
function isRealOrganizationId(organizationId: string): boolean {
  return Boolean(organizationId && !organizationId.startsWith("local-"));
}

export const subscribeToActivity = (
  organizationId: string,
  callback: (events: ActivityEvent[]) => void,
  limit: number = 50,
) => {
  if (!isRealOrganizationId(organizationId)) {
    callback([]);
    return () => {};
  }
  const fetch = () =>
    supabase
      .from("activity")
      .select("*")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(limit)
      .then(({ data, error }) => {
        if (error) {
          logger.warn("Activity fetch failed (table may be missing or RLS):", error.message);
          callback([]);
          return;
        }
        if (data)
          callback(
            data.map((d) => ({
              activityId: d.activity_id,
              taskId: d.task_id,
              projectId: d.project_id,
              projectName: d.project_name,
              taskTitle: d.task_title,
              organizationId: d.organization_id,
              type: d.type,
              userId: d.user_id,
              displayName: d.display_name,
              photoURL: d.photo_url,
              payload: d.payload,
              createdAt: new Date(d.created_at),
            })),
          );
      });

  fetch();

  const channel = liveChannel(
      `activity-${organizationId}-${Math.random().toString(36).slice(2, 9)}`,
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "activity",
        filter: `organization_id=eq.${organizationId}`,
      },
      fetch,
    )
    .subscribe();

  return () => {
    channel.unsubscribe();
  };
};

export const subscribeToTaskActivity = (
  taskId: string,
  organizationId: string,
  callback: (events: ActivityEvent[]) => void,
) => {
  if (!isRealOrganizationId(organizationId)) {
    callback([]);
    return () => {};
  }
  supabase
    .from("activity")
    .select("*")
    .eq("task_id", taskId)
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })
    .then(({ data, error }) => {
      if (error) {
        logger.warn("Task activity fetch failed:", error.message);
        callback([]);
        return;
      }
      if (data) {
        callback(
          data.map((d) => ({
            activityId: d.activity_id,
            taskId: d.task_id,
            projectId: d.project_id,
            projectName: d.project_name,
            taskTitle: d.task_title,
            organizationId: d.organization_id,
            type: d.type,
            userId: d.user_id,
            displayName: d.display_name,
            photoURL: d.photo_url,
            payload: d.payload,
            createdAt: new Date(d.created_at),
          })),
        );
      }
    });

  const channel = liveChannel(
      `task-activity-${taskId}-${Math.random().toString(36).slice(2, 11)}`,
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "activity",
        filter: `task_id=eq.${taskId}`,
      },
      () => {
        supabase
          .from("activity")
          .select("*")
          .eq("task_id", taskId)
          .eq("organization_id", organizationId)
          .order("created_at", { ascending: false })
          .then(({ data, error }) => {
            if (error) return;
            if (data) {
              callback(
                data.map((d) => ({
                  activityId: d.activity_id,
                  taskId: d.task_id,
                  projectId: d.project_id,
                  projectName: d.project_name,
                  taskTitle: d.task_title,
                  organizationId: d.organization_id,
                  type: d.type,
                  userId: d.user_id,
                  displayName: d.display_name,
                  photoURL: d.photo_url,
                  payload: d.payload,
                  createdAt: new Date(d.created_at),
                })),
              );
            }
          });
      },
    )
    .subscribe();

  return () => {
    channel.unsubscribe();
  };
};

// ============================================
// DIRECT MESSAGES (1-on-1)
// ============================================

export interface DirectMessage {
  messageId: string;
  threadKey: string;
  senderId: string;
  recipientId: string;
  organizationId: string | null;
  body: string;
  attachments: ChatAttachment[];
  createdAt: Date;
  readAt: Date | null;
}

const mapDirectMessageRow = (d: Record<string, unknown>): DirectMessage => ({
  messageId: d.message_id as string,
  threadKey: d.thread_key as string,
  senderId: d.sender_id as string,
  recipientId: d.recipient_id as string,
  organizationId: (d.organization_id as string) ?? null,
  body: (d.body as string) ?? "",
  attachments: sanitizeAttachments(d.attachments),
  createdAt: new Date(d.created_at as string),
  readAt: d.read_at ? new Date(d.read_at as string) : null,
});

/** Deterministic thread identifier so the two participants share one conversation
 *  regardless of which side opens it first. */
export const directMessageThreadKey = (a: string, b: string): string => {
  if (!a || !b) return "";
  return [a, b].sort().join("__");
};

export const fetchDirectMessages = async (
  selfUserId: string,
  otherUserId: string,
  limit = 200,
): Promise<DirectMessage[]> => {
  const threadKey = directMessageThreadKey(selfUserId, otherUserId);
  if (!threadKey) return [];
  const { data, error } = await supabase
    .from("direct_messages")
    .select("*")
    .eq("thread_key", threadKey)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    logger.warn("fetchDirectMessages:", error.message);
    return [];
  }
  return (data || [])
    .map((d) => mapDirectMessageRow(d as Record<string, unknown>))
    .reverse();
};

export const insertDirectMessage = async (params: {
  senderId: string;
  recipientId: string;
  organizationId?: string | null;
  body: string;
  attachments?: ChatAttachment[];
}): Promise<DirectMessage> => {
  const body = params.body.trim();
  const attachments = params.attachments ?? [];
  if (!body && attachments.length === 0) throw new Error("empty message");
  const threadKey = directMessageThreadKey(params.senderId, params.recipientId);
  const { data, error } = await supabase
    .from("direct_messages")
    .insert({
      thread_key: threadKey,
      sender_id: params.senderId,
      recipient_id: params.recipientId,
      organization_id: params.organizationId ?? null,
      body,
      attachments,
    })
    .select()
    .single();
  if (error) {
    logger.error("insertDirectMessage:", error);
    throw error;
  }
  return mapDirectMessageRow(data as Record<string, unknown>);
};

/** Mark every unread message the recipient has received in this thread as read. */
export const markDirectMessagesRead = async (
  selfUserId: string,
  otherUserId: string,
): Promise<void> => {
  const threadKey = directMessageThreadKey(selfUserId, otherUserId);
  if (!threadKey) return;
  const { error } = await supabase
    .from("direct_messages")
    .update({ read_at: new Date().toISOString() })
    .eq("thread_key", threadKey)
    .eq("recipient_id", selfUserId)
    .is("read_at", null);
  if (error) logger.warn("markDirectMessagesRead:", error.message);
};

/** Delete direct messages older than 30 days for a given thread. */
export const deleteOldDirectMessages = async (
  selfUserId: string,
  otherUserId: string,
): Promise<void> => {
  const threadKey = directMessageThreadKey(selfUserId, otherUserId);
  if (!threadKey) return;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  const { error } = await supabase
    .from("direct_messages")
    .delete()
    .eq("thread_key", threadKey)
    .lt("created_at", cutoff.toISOString());
  if (error) logger.warn("deleteOldDirectMessages:", error.message);
};

// ── Reactions on direct messages (migration 181) ──────────────────────────────

export interface DirectMessageReaction {
  reactionId: string;
  messageId: string;
  userId: string;
  emoji: string;
}

const mapDirectMessageReactionRow = (d: Record<string, unknown>): DirectMessageReaction => ({
  reactionId: d.reaction_id as string,
  messageId: d.message_id as string,
  userId: d.user_id as string,
  emoji: d.emoji as string,
});

/** True when the error says the reactions table has not been created on this deployment. */
const isMissingTable = (error: { code?: string; message: string }): boolean => {
  const code = (error.code || "").toLowerCase();
  const lower = error.message.toLowerCase();
  return code === "42p01" || code === "pgrst205" || lower.includes("does not exist") || lower.includes("relation");
};

/** Toggle an emoji on a direct message: the same emoji again takes it back. */
export const toggleDirectMessageReaction = async (params: {
  messageId: string;
  userId: string;
  emoji: string;
}): Promise<void> => {
  const emoji = params.emoji.trim();
  if (!emoji) return;

  const { data: existing, error: selErr } = await supabase
    .from("direct_message_reactions")
    .select("reaction_id")
    .eq("message_id", params.messageId)
    .eq("user_id", params.userId)
    .eq("emoji", emoji)
    .maybeSingle();
  if (selErr) {
    logger.error("toggleDirectMessageReaction select:", selErr);
    throw selErr;
  }

  if (existing && typeof existing === "object" && "reaction_id" in existing) {
    const { error: delErr } = await supabase
      .from("direct_message_reactions")
      .delete()
      .eq("reaction_id", (existing as { reaction_id: string }).reaction_id);
    if (delErr) {
      logger.error("toggleDirectMessageReaction delete:", delErr);
      throw delErr;
    }
    return;
  }

  const { error: insErr } = await supabase.from("direct_message_reactions").insert({
    message_id: params.messageId,
    user_id: params.userId,
    emoji,
  });
  if (insErr) {
    logger.error("toggleDirectMessageReaction insert:", insErr);
    throw insErr;
  }
};

/**
 * Live reactions for one conversation. `onUnavailable` fires when the table is
 * not there yet, so the chat can leave reactions out instead of failing.
 * Returns `{ stop, reload }`: call `reload` after your own change so it shows at once.
 */
export const subscribeToDirectMessageReactions = (
  selfUserId: string,
  otherUserId: string,
  callback: (rows: DirectMessageReaction[]) => void,
  onUnavailable?: () => void,
): { stop: () => void; reload: () => void } => {
  const threadKey = directMessageThreadKey(selfUserId, otherUserId);
  if (!threadKey) {
    callback([]);
    return { stop: () => {}, reload: () => {} };
  }
  const load = () => {
    void supabase
      .from("direct_message_reactions")
      .select("reaction_id, message_id, user_id, emoji")
      .eq("thread_key", threadKey)
      .then(({ data, error }) => {
        if (error) {
          logger.warn("direct message reactions:", error.message);
          if (isMissingTable(error as { code?: string; message: string })) onUnavailable?.();
          callback([]);
          return;
        }
        callback((data || []).map((row) => mapDirectMessageReactionRow(row as Record<string, unknown>)));
      });
  };

  load();

  const channel = liveChannel(`dm-r-${threadKey}-${Math.random().toString(36).slice(2, 9)}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "direct_message_reactions", filter: `thread_key=eq.${threadKey}` },
      load,
    )
    // Realtime cannot filter deletes by column, so any removal reloads this conversation.
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "direct_message_reactions" }, load)
    .subscribe();

  return {
    stop: () => {
      try { channel.unsubscribe(); } catch { /* noop */ }
    },
    reload: load,
  };
};

export const subscribeToDirectMessages = (
  selfUserId: string,
  otherUserId: string,
  callback: (messages: DirectMessage[]) => void,
  limit = 200,
) => {
  const threadKey = directMessageThreadKey(selfUserId, otherUserId);
  if (!threadKey) {
    callback([]);
    return () => {};
  }
  const load = () => {
    void fetchDirectMessages(selfUserId, otherUserId, limit).then(callback);
  };

  load();

  const channel = liveChannel(`dm-${threadKey}-${Math.random().toString(36).slice(2, 9)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "direct_messages",
        filter: `thread_key=eq.${threadKey}`,
      },
      load,
    )
    .subscribe();

  return () => {
    try { channel.unsubscribe(); } catch { /* noop */ }
  };
};
