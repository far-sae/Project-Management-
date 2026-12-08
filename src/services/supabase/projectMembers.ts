// src/services/supabase/projectMembers.ts
//
// Direct project-membership management for the Team page. Adding an existing
// org member to a project (or changing their per-project role) goes through
// the owner/admin-gated `upsert_project_member` RPC (migration 136), mirroring
// how accept_invitation / remove-member own member writes server-side.

import { supabase } from './config';

export type ProjectRole = 'admin' | 'member' | 'viewer';

/** Add an existing org member to a project, or update their project role. */
export const upsertProjectMember = async (
  projectId: string,
  organizationId: string,
  userId: string,
  role: ProjectRole,
): Promise<void> => {
  const { data, error } = await supabase.rpc('upsert_project_member', {
    p_project_id: projectId,
    p_organization_id: organizationId,
    p_user_id: userId,
    p_role: role,
  });
  if (error) throw new Error(error.message || 'Failed to update project member');
  const result = data as { ok?: boolean; error?: string } | null;
  if (!result?.ok) throw new Error(result?.error || 'Failed to update project member');
};

async function edgeErrorMessage(error: unknown): Promise<string> {
  const e = error as { message?: string; context?: unknown } | null;
  const ctx = e?.context;
  if (ctx instanceof Response) {
    try {
      const body = (await ctx.clone().json()) as { error?: string; message?: string };
      if (body?.error || body?.message) return String(body.error || body.message);
    } catch {
      /* not JSON */
    }
  }
  return e?.message || 'Unknown error';
}

/** True when the database does not have this function yet (its file has not been run). */
const isMissingFunction = (error: { code?: string; message?: string } | null | undefined, name: string): boolean =>
  !!error && (error.code === 'PGRST202' || error.code === '42883'
    || (new RegExp(name).test(error.message ?? '') && /not find|does not exist|schema cache/i.test(error.message ?? '')));

/** The older way, through the server function "remove-member", for a database without 261_admin_powers.sql. */
async function removeThroughServer(input: { projectId: string; userId: string; email: string; unassignTasks: boolean }): Promise<void> {
  const { error } = await supabase.functions.invoke('remove-member', {
    body: {
      projectId: input.projectId,
      memberUserId: input.userId,
      memberEmail: input.email,
      unassignTasks: input.unassignTasks,
    },
  });
  if (error) throw new Error(await edgeErrorMessage(error));
}

/**
 * Take one person out of one project. The project's owner, a project admin, the
 * organisation owner and every Org admin may (261_admin_powers.sql). The
 * database says why when it refuses.
 */
export const removeProjectMember = async (input: {
  projectId: string;
  userId: string;
  email: string;
  unassignTasks: boolean;
}): Promise<void> => {
  const { error } = await supabase.rpc('remove_member_from_project', {
    p_project: input.projectId,
    p_user: input.userId,
    p_unassign_tasks: input.unassignTasks,
  });
  if (!error) return;
  if (isMissingFunction(error, 'remove_member_from_project')) return removeThroughServer(input);
  throw new Error(error.message || 'Could not take them out of the project.');
};

/**
 * Move someone who was added to the wrong project into the right one, with the
 * same role, in one step (261_admin_powers.sql): all of it or nothing. On a
 * database without that file: add them to the target project first, then remove
 * them from the source. If adding fails nothing changes; if only the removal
 * fails they end up in both and the error says so.
 */
export const moveProjectMember = async (input: {
  fromProjectId: string;
  toProjectId: string;
  organizationId: string;
  userId: string;
  email: string;
  role: ProjectRole;
  unassignTasks: boolean;
}): Promise<void> => {
  const { error } = await supabase.rpc('move_member_to_project', {
    p_from: input.fromProjectId,
    p_to: input.toProjectId,
    p_user: input.userId,
    p_unassign_tasks: input.unassignTasks,
  });
  if (!error) return;
  if (!isMissingFunction(error, 'move_member_to_project')) {
    throw new Error(error.message || 'Could not move this person.');
  }

  await upsertProjectMember(input.toProjectId, input.organizationId, input.userId, input.role);
  try {
    await removeThroughServer({ projectId: input.fromProjectId, userId: input.userId, email: input.email, unassignTasks: input.unassignTasks });
  } catch (e) {
    throw new Error(
      `They were added to the new project, but couldn't be removed from the old one: ${(e as Error).message}`,
    );
  }
};
