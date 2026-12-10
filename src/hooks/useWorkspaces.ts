import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useAuth } from "@/context/AuthContext";
import { useOrganization } from "@/context/OrganizationContext";
import {
  createWorkspace,
  subscribeToWorkspaces,
  getOrganizationWorkspaces,
  updateWorkspace,
  deleteWorkspace,
} from "@/services/supabase/workspaces";
import {
  Workspace,
  CreateWorkspaceInput,
  UpdateWorkspaceInput,
} from "@/types/workspace";

// ✅ Static import — fixes dynamic/static conflict warning
import { checkWorkspaceLimit } from "@/services/supabase/database";
import { logger } from "@/lib/logger";
import { fenceOf, withinFence } from "@/lib/adminHome";

export const useWorkspaces = () => {
  const { user } = useAuth();
  const org = useOrganization();
  const { organization } = org;
  const refreshAdminWorkspaces = org.refreshAdminWorkspaces;
  const [allWorkspaces, setWorkspaces] = useState<Workspace[]>([]);
  // An Org admin has their own workspaces alone in every list.
  const fence = fenceOf(org);
  const fenceKey = fence ? fence.join(",") : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list of ids is compared by what is in it
  const workspaces = useMemo(() => withinFence(allWorkspaces, fence), [allWorkspaces, fenceKey]);
  const [loading, setLoading] = useState(true);
  /**
   * The organisation the list in `workspaces` was read for, or null before any
   * list has arrived. While the account or the organisation is still settling
   * (signing in, a reload, the tab coming back), `workspaces` can be empty or
   * another organisation's: only a list for the current organisation may be
   * trusted to say "this workspace is gone" or "there is no workspace".
   */
  const [listOrgId, setListOrgId] = useState<string | null>(null);
  const subscriptionRef = useRef<(() => void) | null>(null);

  const orgId = (
    organization?.organizationId ||
    user?.organizationId ||
    user?.userId ||
    ""
  ).replace("local-", "");

  const DEFAULT_WORKSPACE_ID = useMemo(() => {
    const defaultWs = workspaces.find((w) => w.isDefault);
    if (defaultWs) return defaultWs.workspaceId;
    if (workspaces.length > 0) return workspaces[0].workspaceId;
    return "__default__";
  }, [workspaces]);

  useEffect(() => {
    // console.log("🔄 useWorkspaces effect running:", { orgId });

    if (!orgId) {
      setWorkspaces([]);
      setListOrgId(null);
      setLoading(false);
      return;
    }

    if (subscriptionRef.current) {
      // console.log("⏭️ Already subscribed to workspaces, skipping");
      return;
    }

    setLoading(true);
    const unsub = subscribeToWorkspaces(orgId, (list) => {
      // console.log("✅ Workspaces updated via subscription:", list.length);
      setWorkspaces(list);
      setListOrgId(orgId);
      setLoading(false);
    });

    subscriptionRef.current = unsub;

    return () => {
      // console.log("❌ Unsubscribing from workspaces");
      if (subscriptionRef.current) {
        subscriptionRef.current();
        subscriptionRef.current = null;
      }
    };
  }, [orgId]);

  const addWorkspace = useCallback(
    async (input: CreateWorkspaceInput): Promise<Workspace | null> => {
      if (!orgId || !user) return null;

      // ✅ Check workspace limit before creating
      const limitCheck = await checkWorkspaceLimit(user.userId, orgId);
      if (!limitCheck.allowed) {
        throw new Error(limitCheck.message);
      }

      const ws = await createWorkspace({
        ...input,
        organizationId: orgId,
      });
      if (ws) {
        const list = await getOrganizationWorkspaces(orgId);
        setWorkspaces(list);
        // A workspace an Org admin makes is theirs: read their workspaces again so it shows at once.
        refreshAdminWorkspaces?.();
      }
      return ws;
    },
    [orgId, user, refreshAdminWorkspaces],
  );

  const editWorkspace = useCallback(
    async (workspaceId: string, input: UpdateWorkspaceInput): Promise<void> => {
      if (!orgId) return;
      await updateWorkspace(workspaceId, input);
      const list = await getOrganizationWorkspaces(orgId);
      setWorkspaces(list);
    },
    [orgId],
  );

  const removeWorkspace = useCallback(
    async (workspaceId: string): Promise<void> => {
      if (!orgId) return;
      await deleteWorkspace(workspaceId);
      const list = await getOrganizationWorkspaces(orgId);
      setWorkspaces(list);
    },
    [orgId],
  );

  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    // With this organisation's list already on screen a read is quiet whatever
    // was asked. "Loading" here tells the whole app that the workspaces are not
    // known, and pages that wait for them would blank and come back.
    const silent = (opts?.silent ?? false) || listOrgId === orgId;
    if (!orgId) return;
    if (!silent) setLoading(true);
    try {
      const list = await getOrganizationWorkspaces(orgId);
      setWorkspaces(list);
      setListOrgId(orgId);
    } catch (err) {
      logger.error("useWorkspaces refresh failed:", err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [orgId, listOrgId]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible" && orgId) void refresh({ silent: true });
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [refresh, orgId]);

  return {
    workspaces,
    loading,
    addWorkspace,
    editWorkspace,
    removeWorkspace,
    refresh,
    orgId,
    listOrgId,
    DEFAULT_WORKSPACE_ID,
  };
};
