import { supabase } from "./config";
import { logger } from "@/lib/logger";
import { readOrgSettings } from "@/lib/orgSettings";
import {
  Organization,
  OrganizationMember,
  CreateOrganizationInput,
  UpdateOrganizationInput,
} from "@/types/organization";
import { liveChannel } from './liveChannel';

// ============================================
// CREATE ORGANIZATION
// ============================================
export const createOrganization = async (
  input: CreateOrganizationInput,
): Promise<Organization> => {
  const now = new Date().toISOString();
  const organizationId = crypto.randomUUID();

  const organization = {
    organization_id: organizationId,
    name: input.name,
    owner_id: input.ownerId,
    members: [
      {
        userId: input.ownerId,
        email: input.ownerEmail,
        displayName: input.ownerDisplayName,
        photoURL: input.ownerPhotoURL || "",
        role: "owner",
        addedAt: now,
        status: "active",
      },
    ],
    created_at: now,
    updated_at: now,
  };

  const { data, error } = await supabase
    .from("organizations")
    .insert(organization)
    .select()
    .single();

  if (error) {
    logger.error("Failed to create organization:", error);
    throw error;
  }

  return formatOrganization(data);
};

// ============================================
// GET ORGANIZATION BY ID
// ============================================
export const getOrganization = async (
  organizationId: string,
): Promise<Organization | null> => {
  const { data, error } = await supabase
    .from("organizations")
    .select("*")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    logger.error("Failed to get organization:", error);
    return null;
  }

  if (!data) return null;

  return formatOrganization(data);
};

// ============================================
// GET USER ORGANIZATIONS
// ============================================
export const getUserOrganizations = async (
  userId: string,
): Promise<Organization[]> => {
  const { data, error } = await supabase
    .from("organizations")
    .select("*")
    .or(`owner_id.eq.${userId},members.cs.${JSON.stringify([{ userId }])}`)
    .order("created_at", { ascending: false });

  if (error) {
    logger.error("Failed to get user organizations:", error);
    return [];
  }

  return (data || []).map(formatOrganization);
};

// ============================================
// UPDATE ORGANIZATION
// ============================================
export const updateOrganization = async (
  organizationId: string,
  input: UpdateOrganizationInput,
): Promise<void> => {
  const updateData: any = {
    updated_at: new Date().toISOString(),
  };

  if (input.name) updateData.name = input.name;
  if (input.description !== undefined)
    updateData.description = input.description;
  if (input.settings) updateData.settings = input.settings;
  if (input.members) updateData.members = input.members;
  if (input.subscription) updateData.subscription = input.subscription;
  if (input.country !== undefined) updateData.country = input.country;

  const { error } = await supabase
    .from("organizations")
    .update(updateData)
    .eq("organization_id", organizationId);

  if (error) {
    // Migration 051 adds the `country` column. Until it's applied to the live
    // DB the country write fails with PGRST204 / 42703 and rolls back the
    // whole update, including the settings.currency change. Retry once
    // without `country` so the rest of the save still goes through, and
    // surface a clear hint for whoever applies migrations.
    const message = String((error as { message?: string }).message ?? "");
    const looksLikeMissingColumn =
      "country" in updateData &&
      (/column .*country.*does not exist/i.test(message) ||
        /could not find the .*country.* column/i.test(message) ||
        (error as { code?: string }).code === "42703" ||
        (error as { code?: string }).code === "PGRST204");

    if (looksLikeMissingColumn) {
      logger.warn(
        "organizations.country column missing — apply migration 051_org_country.sql. Retrying without country.",
      );
      const fallback = { ...updateData };
      delete fallback.country;
      const retry = await supabase
        .from("organizations")
        .update(fallback)
        .eq("organization_id", organizationId);
      if (retry.error) {
        logger.error("Failed to update organization (fallback):", retry.error);
        throw retry.error;
      }
      // Throw a typed-ish hint so the UI can show something actionable.
      throw new Error(
        "Country couldn't be saved: the database is missing the country column. Apply supabase/migrations/051_org_country.sql, then save again. Currency was saved.",
      );
    }

    logger.error("Failed to update organization:", error);
    throw error;
  }
};

// ============================================
// DELETE ORGANIZATION
// ============================================
export const deleteOrganization = async (
  organizationId: string,
): Promise<void> => {
  // Delete related workspaces first
  await supabase
    .from("workspaces")
    .delete()
    .eq("organization_id", organizationId);

  // Delete related projects
  await supabase
    .from("projects")
    .delete()
    .eq("organization_id", organizationId);

  // Delete organization
  const { error } = await supabase
    .from("organizations")
    .delete()
    .eq("organization_id", organizationId);

  if (error) {
    logger.error("Failed to delete organization:", error);
    throw error;
  }
};

// ============================================
// ADD ORGANIZATION MEMBER
// ============================================
export const addOrganizationMember = async (
  organizationId: string,
  member: OrganizationMember,
): Promise<void> => {
  // Get current organization
  const org = await getOrganization(organizationId);
  if (!org) throw new Error("Organization not found");

  // Add new member
  const updatedMembers = [...org.members, member];

  await updateOrganization(organizationId, {
    members: updatedMembers,
  });
};

// ============================================
// REMOVE ORGANIZATION MEMBER
// ============================================
export interface RemoveOrganizationMemberSummary {
  projects: number;
  ownedProjectsTransferred: number;
  tasksUnassigned: number;
  invitationsCancelled: number;
}

/**
 * Remove a person from the organization completely: the roster, every
 * project's member list, their task assignments, invitations, saved views,
 * drafts, notifications and connected mailboxes. Projects they owned move to
 * the organization owner. Runs the `remove_org_member` database function
 * (migration 172) so it's all-or-nothing and permission-checked server-side.
 */
export const removeOrganizationMember = async (
  organizationId: string,
  userId: string,
  options: { unassignTasks?: boolean } = {},
): Promise<RemoveOrganizationMemberSummary> => {
  const { data, error } = await supabase.rpc("remove_org_member", {
    p_org: organizationId,
    p_user: userId,
    p_unassign_tasks: options.unassignTasks ?? true,
  });
  if (error) {
    if (error.code === "PGRST202" || /could not find the function/i.test(error.message ?? "")) {
      throw new Error(
        "Removing people is not switched on yet. Please contact support.",
      );
    }
    throw new Error(error.message || "Failed to remove member");
  }
  const d = (data ?? {}) as Partial<RemoveOrganizationMemberSummary>;
  return {
    projects: d.projects ?? 0,
    ownedProjectsTransferred: d.ownedProjectsTransferred ?? 0,
    tasksUnassigned: d.tasksUnassigned ?? 0,
    invitationsCancelled: d.invitationsCancelled ?? 0,
  };
};

// ============================================
// A PERSON'S ORGANISATION ROLE
// ============================================
/**
 * Change one person's organisation role (261_admin_powers.sql). The owner may
 * choose any of the three; an Org admin only member or viewer, and never for an
 * Org admin. The database says why when it refuses. A database without that
 * file gets the whole list written, as before.
 */
export const setOrgMemberRole = async (
  organizationId: string,
  userId: string,
  role: "admin" | "member" | "viewer",
  members: OrganizationMember[],
): Promise<void> => {
  const { error } = await supabase.rpc("set_org_member_role", {
    p_org: organizationId,
    p_user: userId,
    p_role: role,
  });
  if (!error) return;
  const missing = error.code === "PGRST202" || error.code === "42883"
    || (/set_org_member_role/.test(error.message ?? "") && /not find|does not exist|schema cache/i.test(error.message ?? ""));
  if (!missing) throw new Error(error.message || "Could not change the role.");
  await updateOrganization(organizationId, {
    members: members.map((m) => (m.userId === userId ? { ...m, role } : m)),
  });
};

// ============================================
// GET OR CREATE ORGANIZATION (Helper for auth flow)
// ============================================
export const getOrCreateOrganization = async (
  userId: string,
  userEmail: string,
  userDisplayName: string,
  userPhotoURL?: string,
): Promise<Organization> => {
  // First try to find existing organization
  const existingOrg = await getUserOrganizations(userId);

  if (existingOrg.length > 0) {
    return existingOrg[0];
  }

  // If no organization exists, create one
  return createOrganization({
    name: `${userDisplayName}'s Workspace`,
    description: "",
    // country: "US",
    timezone: "UTC",
    currency: "USD",
    ownerId: userId,
    ownerEmail: userEmail,
    ownerDisplayName: userDisplayName,
    ownerPhotoURL: userPhotoURL,
    subscriptionTier: "starter",
    trialEndsAt: null,
  });
};

// ============================================
// SUBSCRIBE TO ORGANIZATION CHANGES
// ============================================
export const subscribeToOrganization = (
  organizationId: string,
  callback: (organization: Organization | null) => void,
) => {
  // Initial fetch
  getOrganization(organizationId).then(callback);

  // Subscribe to changes
  const channel = liveChannel(`organization-${organizationId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "organizations",
        filter: `organization_id=eq.${organizationId}`,
      },
      () => {
        getOrganization(organizationId).then(callback);
      },
    )
    .subscribe();

  return () => {
    channel.unsubscribe();
  };
};

// ============================================
// HELPER: Format organization data from DB
// ============================================

const formatOrganization = (data: any): Organization => {
  return {
    organizationId: data.organization_id,
    name: data.name,
    slug: data.slug || data.name?.toLowerCase().replace(/\s+/g, "-") || "",
    description: data.description || "",
    ownerId: data.owner_id,
    ownerEmail: data.owner_email || "",
    ownerName: data.owner_name || "",
    createdAt: new Date(data.created_at),
    updatedAt: new Date(data.updated_at),
    status: data.status || "active",
    subscription: data.subscription || {
      tier: "starter",
      seats: 1,
      startDate: new Date(),
      endDate: null,
      status: "active",
      autoRenew: true,
    },
    // What is saved, with the rest filled in. No currency is invented: a
    // company without one follows its country, or its owner's sign-up choice.
    settings: readOrgSettings(data.settings),
    members: (data.members || []).map((m: any) => ({
      ...m,
      joinedAt: new Date(m.addedAt || m.joinedAt || new Date()),
      addedAt: m.addedAt ? new Date(m.addedAt) : undefined,
    })),
    metrics: data.metrics || {
      totalProjects: 0,
      totalTasks: 0,
      totalMembers: 1,
      totalFiles: 0,
      storageUsed: 0,
      activeUsers: 1,
    },
    country: data.country ?? undefined,
  };
};
