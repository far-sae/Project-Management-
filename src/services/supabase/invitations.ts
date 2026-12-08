import { TEAM_FULL_MESSAGE } from "@/lib/publicError";
import { teamIsFull } from "@/services/plan";
import { supabase } from "./config";
import { ProjectInvitation, CreateInvitationInput } from "@/types/invitation";
import { logger } from "@/lib/logger";
import { sendInvitationEmail as sendInvitationEmailViaResend } from "@/services/email/emailService";

export const ORG_ADMIN_INVITE_UNAVAILABLE =
  "You can't invite an org admin right now. Invite them as an org member, then change their role on the Team page.";

const isMissingOrgRoleColumn = (error: { code?: string; message?: string }): boolean =>
  /org_role/i.test(error.message ?? "") && (error.code === "PGRST204" || error.code === "42703" || /column/i.test(error.message ?? ""));

export const createInvitation = async (
  projectId: string,
  projectName: string,
  inviterUserId: string,
  inviterName: string,
  inviterEmail: string,
  organizationId: string,
  input: CreateInvitationInput,
): Promise<ProjectInvitation> => {
  const invitationId = crypto.randomUUID();
  const token = crypto.randomUUID();
  const now = new Date().toISOString();
  const expiresAt = new Date(
    Date.now() + 7 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const row = {
    invitation_id: invitationId,
    project_id: projectId,
    organization_id: organizationId,
    email: input.inviteeEmail.toLowerCase().trim(),
    role: input.role,
    status: "pending",
    invited_by: inviterUserId,
    inviter_name: inviterName,
    inviter_email: inviterEmail,
    project_name: projectName,
    token,
    created_at: now,
    expires_at: expiresAt,
  };
  const insert = (values: Record<string, unknown>) =>
    supabase.from("invitations").insert(values).select().single();

  let { data, error } = await insert(input.orgRole ? { ...row, org_role: input.orgRole } : row);
  // A database without file 260 has no team role on invitations yet. A member or a
  // viewer is asked in as before (the database gives a project invite no more than
  // member); an org admin cannot be, so that is said in plain words.
  if (error && input.orgRole && isMissingOrgRoleColumn(error)) {
    if (input.orgRole === "admin") throw new Error(ORG_ADMIN_INVITE_UNAVAILABLE);
    ({ data, error } = await insert(row));
  }

  if (error) {
    logger.error("Failed to create invitation:", error);
    throw error;
  }

  return {
    invitationId: data.invitation_id,
    projectId: data.project_id,
    organizationId: data.organization_id,
    projectName: data.project_name || "",
    inviterUserId: data.invited_by,
    inviterName: data.inviter_name || "",
    inviterEmail: data.inviter_email || "",
    inviteeEmail: data.email,
    role: data.role,
    orgRole: data.org_role ?? undefined,
    status: data.status,
    token: data.token,
    createdAt: new Date(data.created_at),
    expiresAt: new Date(data.expires_at),
    acceptedAt: null,
  };
};

function mapInvitationRow(data: Record<string, unknown>): ProjectInvitation {
  const get = (camel: string, snake?: string) =>
    (data[camel] ?? (snake ? data[snake] : undefined)) as string | undefined;
  const getDate = (camel: string, snake?: string) => {
    const v = data[camel] ?? (snake ? data[snake] : undefined);
    return v != null ? new Date(v as string) : null;
  };
  return {
    invitationId: String(get("invitationId", "invitation_id") ?? ""),
    projectId: String(get("projectId", "project_id") ?? ""),
    organizationId: String(get("organizationId", "organization_id") ?? ""),
    projectName: String(get("projectName", "project_name") ?? ""),
    inviterUserId: String(get("inviterUserId", "invited_by") ?? ""),
    inviterName: String(get("inviterName", "inviter_name") ?? ""),
    inviterEmail: String(get("inviterEmail", "inviter_email") ?? ""),
    inviteeEmail: String(get("inviteeEmail", "email") ?? ""),
    role: (get("role") ?? "member") as "admin" | "member" | "viewer",
    orgRole: (get("orgRole", "org_role") ?? undefined) as "admin" | "member" | "viewer" | undefined,
    status: (String(get("status") ?? "pending") as "pending" | "accepted" | "declined" | "expired" | "cancelled"),
    token: data.token != null ? String(data.token) : "",
    createdAt: getDate("createdAt", "created_at") ?? new Date(),
    expiresAt: getDate("expiresAt", "expires_at") ?? new Date(),
    acceptedAt: getDate("acceptedAt", "accepted_at"),
  };
}

/**
 * Load invitation by token (used on accept-invite page).
 * Tries RPC first (works for unauthenticated users). Falls back to direct
 * table query when user is logged in (e.g. RPC not deployed yet).
 */
export const getInvitationByToken = async (
  token: string,
): Promise<ProjectInvitation | null> => {
  const trimmed = (token || "").trim();
  if (!trimmed) return null;

  const { data: rpcData, error: rpcError } = await supabase.rpc("get_invitation_by_token", {
    p_token: trimmed,
  });

  if (!rpcError && rpcData && typeof rpcData === "object") {
    const raw = rpcData as Record<string, unknown>;
    if (raw.invitationId != null || raw.invitation_id != null) {
      return mapInvitationRow(raw);
    }
  }

  if (rpcError) {
    logger.warn("get_invitation_by_token RPC failed (run supabase-invite-and-storage-fix.sql):", rpcError.message);
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    const { data: row, error } = await supabase
      .from("invitations")
      .select("*")
      .eq("token", trimmed)
      .maybeSingle();

    if (!error && row) {
      return mapInvitationRow(row as Record<string, unknown>);
    }
  }

  return null;
};

// Uses DB function accept_invitation (no Edge Function required)
export const acceptInvitation = async (
  invitationId: string,
  organizationId: string,
  displayName: string,
  photoURL: string,
): Promise<void> => {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session) throw new Error("Not authenticated");

  const { data, error } = await supabase.rpc("accept_invitation", {
    p_invitation_id: invitationId,
    p_organization_id: organizationId,
    p_display_name: displayName ?? "",
    p_photo_url: photoURL ?? "",
  });

  if (error) {
    logger.error("acceptInvitation failed:", error);
    throw new Error(error.message || "Failed to accept invitation");
  }

  const result = data as { ok?: boolean; error?: string } | null;
  const isFailure = result == null || result.ok === false;
  if (isFailure) {
    const message =
      typeof result?.error === "string" && result.error.trim() !== ""
        ? result.error
        : "RPC returned failure";
    // The commonest reason an invitation cannot be taken up: the team's plan has no seat left.
    // The database says only that it failed, so it is asked whether that is why.
    if (await teamIsFull(organizationId)) throw new Error(TEAM_FULL_MESSAGE);
    throw new Error(message);
  }

  logger.log("✅ Invitation accepted, org linked:", organizationId);
};

export const declineInvitation = async (
  invitationId: string,
  organizationId: string,
): Promise<void> => {
  const { error } = await supabase
    .from("invitations")
    .update({ status: "declined" })
    .eq("invitation_id", invitationId)
    .eq("organization_id", organizationId);

  if (error) {
    logger.error("Failed to decline invitation:", error);
    throw error;
  }

  logger.log("Invitation declined successfully");
};

export const getProjectInvitations = async (
  projectId: string,
  organizationId: string,
): Promise<ProjectInvitation[]> => {
  const { data, error } = await supabase
    .from("invitations")
    .select("*")
    .eq("project_id", projectId)
    .eq("organization_id", organizationId)
    .eq("status", "pending"); // ✅ ADD THIS — was fetching all statuses

  if (error) {
    logger.error("Failed to get project invitations:", error);
    return [];
  }

  return (data || []).map((inv) => ({
    invitationId: inv.invitation_id,
    projectId: inv.project_id,
    organizationId: inv.organization_id,
    projectName: inv.project_name || "",
    inviterUserId: inv.invited_by,
    inviterName: inv.inviter_name || "",
    inviterEmail: inv.inviter_email || "",
    inviteeEmail: inv.email,
    role: inv.role,
    orgRole: inv.org_role ?? undefined,
    status: inv.status,
    token: inv.token,
    createdAt: new Date(inv.created_at),
    expiresAt: new Date(inv.expires_at),
    acceptedAt: inv.accepted_at ? new Date(inv.accepted_at) : null,
  }));
};

export const cancelInvitation = async (
  invitationId: string,
  organizationId: string,
): Promise<void> => {
  const { error } = await supabase
    .from("invitations")
    .update({ status: "cancelled" })
    .eq("invitation_id", invitationId)
    .eq("organization_id", organizationId);

  if (error) {
    logger.error("Failed to cancel invitation:", error);
    throw error;
  }

  logger.log("Invitation cancelled successfully");
};

export const sendInvitationEmail = async (
  toEmail: string,
  inviterName: string,
  projectName: string,
  token: string,
  role: string,
): Promise<boolean> => {
  try {
    const inviteLink = `${window.location.origin}/accept-invite/${token}`;
    const result = await sendInvitationEmailViaResend({
      toEmail,
      inviterName,
      projectName,
      inviteLink,
      role,
    });
    return result.ok;
  } catch (err) {
    logger.error("sendInvitationEmail error:", err);
    return false;
  }
};
