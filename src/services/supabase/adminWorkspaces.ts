/**
 * The workspaces of Org admins (supabase/migrations/272_org_admin_workspaces.sql).
 *
 * An Org admin opens the workspace the owner put them in, every workspace
 * they made, and every workspace the owner gave them. This table holds the
 * last two: one row for each workspace of each Org admin. The owner reads and
 * writes everybody's; an Org admin reads their own, and the database writes
 * the row when they make a workspace.
 *
 * While 272 has not been run the table is not there: `available` is false and
 * the rule of before holds (see src/lib/adminHome.ts).
 */
import { supabase } from './config';
import { liveChannel } from './liveChannel';

export interface AdminWorkspace {
  userId: string;
  workspaceId: string;
}

export interface AdminWorkspacesResult {
  /** False while the table of 272 is not in the database. */
  available: boolean;
  given: AdminWorkspace[];
}

type DbError = { code?: string; message?: string } | null | undefined;

const TABLE = 'org_admin_workspaces';
const NOT_SET_UP: AdminWorkspacesResult = { available: false, given: [] };

/** True when the table of 272 is not in the database yet. */
export function isAdminWorkspacesMissing(error: DbError): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  return /org_admin_workspaces/.test(error.message ?? '') && /does not exist|could not find/i.test(error.message ?? '');
}

const hasNoDatabase = (organizationId: string) => !organizationId || organizationId.startsWith('local-');

/** What the signed-in person may read of it: the owner everybody's, an Org admin their own. */
export async function listAdminWorkspaces(organizationId: string): Promise<AdminWorkspacesResult> {
  if (hasNoDatabase(organizationId)) return NOT_SET_UP;
  const { data, error } = await supabase.from(TABLE).select('user_id, workspace_id').eq('organization_id', organizationId);
  if (error) {
    if (isAdminWorkspacesMissing(error)) return NOT_SET_UP;
    throw error;
  }
  return {
    available: true,
    given: ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({ userId: String(row.user_id), workspaceId: String(row.workspace_id) })),
  };
}

/**
 * The owner sets which workspaces an Org admin opens besides their own: the
 * ones in `workspaceIds` are given, every other one is taken. Only what
 * changed is written. Resolves to false while 272 has not been run.
 */
export async function setAdminWorkspaces(organizationId: string, userId: string, workspaceIds: string[], actorId: string | null): Promise<boolean> {
  if (hasNoDatabase(organizationId)) return false;
  const now = await supabase.from(TABLE).select('workspace_id').eq('organization_id', organizationId).eq('user_id', userId);
  if (now.error) {
    if (isAdminWorkspacesMissing(now.error)) return false;
    throw now.error;
  }
  const had = new Set(((now.data ?? []) as Array<Record<string, unknown>>).map((row) => String(row.workspace_id)));
  const wanted = new Set(workspaceIds);
  const take = [...had].filter((id) => !wanted.has(id));
  const give = [...wanted].filter((id) => !had.has(id));
  if (take.length > 0) {
    const { error } = await supabase.from(TABLE).delete().eq('organization_id', organizationId).eq('user_id', userId).in('workspace_id', take);
    if (error) throw error;
  }
  if (give.length > 0) {
    const { error } = await supabase.from(TABLE).insert(give.map((workspace_id) => ({ organization_id: organizationId, user_id: userId, workspace_id, granted_by: actorId })));
    if (error) throw error;
  }
  return true;
}

/**
 * Reads the list, then again every time it changes. When the table is missing
 * the first answer is the only one. Returns the function that stops it, and
 * `again` reads once more (after the person made a workspace, say).
 */
export const subscribeToAdminWorkspaces = (
  organizationId: string,
  callback: (result: AdminWorkspacesResult) => void,
  onError?: (error: unknown) => void,
): { stop: () => void; again: () => void } => {
  let active = true;
  let stopListening: (() => void) | null = null;

  const load = async (): Promise<AdminWorkspacesResult | null> => {
    try {
      const result = await listAdminWorkspaces(organizationId);
      if (active) callback(result);
      return result;
    } catch (error) {
      if (active) onError?.(error);
      return null;
    }
  };

  void load().then((first) => {
    if (!active || !first?.available) return;
    const channel = liveChannel(`org-admin-workspaces-${organizationId}-${Math.random().toString(36).slice(2, 9)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: TABLE, filter: `organization_id=eq.${organizationId}` }, () => {
        void load();
      })
      .subscribe();
    stopListening = () => {
      void channel.unsubscribe();
    };
  });

  return {
    stop: () => {
      active = false;
      stopListening?.();
    },
    again: () => {
      void load();
    },
  };
};
