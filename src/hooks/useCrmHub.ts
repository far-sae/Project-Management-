import { publicMessage } from '@/lib/publicError';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOrganization } from '@/context/OrganizationContext';
import { supabase } from '@/services/supabase/config';
import { listCompanies } from '@/services/supabase/crmHub/companies';
import { listContacts } from '@/services/supabase/crmHub/contacts';
import { listDeals } from '@/services/supabase/crmHub/deals';
import { listDealStages, seedDefaultDealStages } from '@/services/supabase/crmHub/dealStages';
import { listTasks } from '@/services/supabase/crmHub/tasks';
import { listActivities } from '@/services/supabase/crmHub/activities';
import { listTags, listContactTagsMap } from '@/services/supabase/crmHub/tags';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { concreteCrmWorkspaceId } from '@/lib/crmWorkspace';
import type { PersonKind } from '@/services/supabase/prospectColumn';
import type { CrmActivity, CrmCompany, CrmContact, CrmDeal, CrmDealStage, CrmTag, CrmTask } from '@/types/crmHub';

interface UseListResult<T> {
  items: T[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

const empty: UseListResult<never> = { items: [], loading: false, error: null, refresh: async () => {} };

/**
 * Whether a list is being read for the first time. A list shows its loading
 * state only then. A later read (after something was added or deleted, or a
 * change by somebody else) keeps what is on screen until the new list is
 * there, so the page does not blank and come back each time. Another
 * organisation or workspace is another list: that one is a first read again.
 */
function useFirstRead(scope: string): { firstRead: () => boolean; wasRead: () => void } {
  const readFor = useRef<string | null>(null);
  return useMemo(() => ({
    firstRead: () => readFor.current !== scope,
    wasRead: () => { readFor.current = scope; },
  }), [scope]);
}

const useOrgId = () => {
  const { organization } = useOrganization();
  return organization?.organizationId ?? null;
};

/**
 * Maps the sidebar workspace switcher's state to the workspace_id filter
 * every list* service uses. Semantics:
 *   isAll        → undefined (no filter — every workspace + unassigned)
 *   isUnassigned → null      (workspace_id IS NULL only — org-wide rows)
 *   selectedId   → string    (workspace_id = <id> only)
 *
 * Returning `undefined` for "All" is important — the hooks include this in
 * their dep array, and switching to "All" would otherwise keep the old
 * filter cached.
 */
export const useCrmWorkspaceId = (): string | null => {
  const { selectedId, isAll, isUnassigned } = useSelectedWorkspace();
  return concreteCrmWorkspaceId(selectedId, isAll, isUnassigned);
};

/**
 * Returns the workspace_id to tag on a newly created CRM entity. When the
 * user is on "All workspaces" or "Unassigned" we tag the row as org-wide
 * (null); when they have a specific workspace selected the entity belongs
 * to that workspace so it stays visible after creation without needing to
 * switch scopes.
 */
export const useWorkspaceForCreate = (): string | null => {
  return useCrmWorkspaceId();
};

export const useCrmCompanies = (): UseListResult<CrmCompany> => {
  const orgId = useOrgId();
  const workspaceId = useCrmWorkspaceId();
  const [items, setItems] = useState<CrmCompany[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = useFirstRead(`${orgId}|${workspaceId}`);

  const refresh = useCallback(async () => {
    if (!orgId || !workspaceId) { setItems([]); return; }
    if (read.firstRead()) setLoading(true);
    setError(null);
    try {
      setItems(await listCompanies(orgId, { workspaceId }));
    } catch (e) {
      setError(publicMessage(e, 'Failed to load companies'));
    } finally {
      read.wasRead();
      setLoading(false);
    }
  }, [orgId, workspaceId, read]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!orgId) return;
    const channel = supabase
      .channel(`crm-companies-${orgId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crm_companies', filter: `organization_id=eq.${orgId}` }, () => void refresh())
      .subscribe();
    return () => { channel.unsubscribe(); };
  }, [orgId, refresh]);

  if (!orgId) return empty as UseListResult<CrmCompany>;
  return { items, loading, error, refresh };
};

/**
 * The people of the workspace: the CRM's leads, unless told otherwise. The
 * Email page's prospects are left out of the CRM (migration 235); Find leads
 * asks for 'all', so nobody is found and paid for twice.
 */
export const useCrmContacts = (kind: PersonKind = 'leads'): UseListResult<CrmContact> => {
  const orgId = useOrgId();
  const workspaceId = useCrmWorkspaceId();
  const [items, setItems] = useState<CrmContact[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = useFirstRead(`${orgId}|${workspaceId}|${kind}`);

  const refresh = useCallback(async () => {
    if (!orgId || !workspaceId) { setItems([]); return; }
    if (read.firstRead()) setLoading(true);
    setError(null);
    try {
      setItems(await listContacts(orgId, { workspaceId, kind }));
    } catch (e) {
      setError(publicMessage(e, 'Failed to load contacts'));
    } finally {
      read.wasRead();
      setLoading(false);
    }
  }, [orgId, workspaceId, kind, read]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!orgId) return;
    const channel = supabase
      .channel(`crm-contacts-${kind}-${orgId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crm_contacts', filter: `organization_id=eq.${orgId}` }, () => void refresh())
      .subscribe();
    return () => { channel.unsubscribe(); };
  }, [orgId, refresh]);

  if (!orgId) return empty as UseListResult<CrmContact>;
  return { items, loading, error, refresh };
};

export const useCrmDealStages = (): UseListResult<CrmDealStage> => {
  const orgId = useOrgId();
  const workspaceId = useCrmWorkspaceId();
  const [items, setItems] = useState<CrmDealStage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = useFirstRead(`${orgId}|${workspaceId}`);

  const refresh = useCallback(async () => {
    if (!orgId || !workspaceId) { setItems([]); return; }
    if (read.firstRead()) setLoading(true);
    setError(null);
    try {
      let stages = await listDealStages(orgId, workspaceId);
      if (stages.length === 0) {
        // First-time visit for an org: seed the seven default HubSpot-style stages.
        await seedDefaultDealStages(orgId, workspaceId);
        stages = await listDealStages(orgId, workspaceId);
      }
      setItems(stages);
    } catch (e) {
      setError(publicMessage(e, 'Failed to load deal stages'));
    } finally {
      read.wasRead();
      setLoading(false);
    }
  }, [orgId, workspaceId, read]);

  useEffect(() => { void refresh(); }, [refresh]);

  if (!orgId) return empty as UseListResult<CrmDealStage>;
  return { items, loading, error, refresh };
};

export const useCrmDeals = (): UseListResult<CrmDeal> => {
  const orgId = useOrgId();
  const workspaceId = useCrmWorkspaceId();
  const [items, setItems] = useState<CrmDeal[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = useFirstRead(`${orgId}|${workspaceId}`);

  const refresh = useCallback(async () => {
    if (!orgId || !workspaceId) { setItems([]); return; }
    if (read.firstRead()) setLoading(true);
    setError(null);
    try {
      setItems(await listDeals(orgId, { workspaceId }));
    } catch (e) {
      setError(publicMessage(e, 'Failed to load deals'));
    } finally {
      read.wasRead();
      setLoading(false);
    }
  }, [orgId, workspaceId, read]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!orgId) return;
    const channel = supabase
      .channel(`crm-deals-${orgId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crm_deals', filter: `organization_id=eq.${orgId}` }, () => void refresh())
      .subscribe();
    return () => { channel.unsubscribe(); };
  }, [orgId, refresh]);

  if (!orgId) return empty as UseListResult<CrmDeal>;
  return { items, loading, error, refresh };
};

export const useCrmTags = (): UseListResult<CrmTag> => {
  const orgId = useOrgId();
  const workspaceId = useCrmWorkspaceId();
  const [items, setItems] = useState<CrmTag[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = useFirstRead(`${orgId}|${workspaceId}`);

  const refresh = useCallback(async () => {
    if (!orgId || !workspaceId) { setItems([]); return; }
    if (read.firstRead()) setLoading(true);
    setError(null);
    try {
      setItems(await listTags(orgId, workspaceId));
    } catch (e) {
      setError(publicMessage(e, 'Failed to load tags'));
    } finally {
      read.wasRead();
      setLoading(false);
    }
  }, [orgId, workspaceId, read]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!orgId) return;
    const channel = supabase
      .channel(`crm-tags-${orgId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crm_tags', filter: `organization_id=eq.${orgId}` }, () => void refresh())
      .subscribe();
    return () => { channel.unsubscribe(); };
  }, [orgId, refresh]);

  if (!orgId) return empty as UseListResult<CrmTag>;
  return { items, loading, error, refresh };
};

interface UseContactTagsMapResult {
  map: Map<string, string[]>;
  refresh: () => Promise<void>;
}

export const useContactTagsMap = (): UseContactTagsMapResult => {
  const orgId = useOrgId();
  const workspaceId = useCrmWorkspaceId();
  const [map, setMap] = useState<Map<string, string[]>>(new Map());

  const refresh = useCallback(async () => {
    if (!orgId || !workspaceId) { setMap(new Map()); return; }
    try {
      setMap(await listContactTagsMap(orgId, workspaceId));
    } catch {
      /* silent — the tag pills just don't render */
    }
  }, [orgId, workspaceId]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!orgId) return;
    const channel = supabase
      .channel(`crm-contact-tags-${orgId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crm_contact_tags' }, () => void refresh())
      .subscribe();
    return () => { channel.unsubscribe(); };
  }, [orgId, refresh]);

  return { map, refresh };
};

export const useCrmActivities = (limit = 200): UseListResult<CrmActivity> => {
  const orgId = useOrgId();
  const workspaceId = useCrmWorkspaceId();
  const [items, setItems] = useState<CrmActivity[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = useFirstRead(`${orgId}|${workspaceId}`);

  const refresh = useCallback(async () => {
    if (!orgId || !workspaceId) { setItems([]); return; }
    if (read.firstRead()) setLoading(true);
    setError(null);
    try {
      setItems(await listActivities(orgId, { limit, workspaceId }));
    } catch (e) {
      setError(publicMessage(e, 'Failed to load activity'));
    } finally {
      read.wasRead();
      setLoading(false);
    }
  }, [orgId, limit, workspaceId, read]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!orgId) return;
    const channel = supabase
      .channel(`crm-activities-${orgId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'crm_activities', filter: `organization_id=eq.${orgId}` }, () => void refresh())
      .subscribe();
    return () => { channel.unsubscribe(); };
  }, [orgId, refresh]);

  if (!orgId) return empty as UseListResult<CrmActivity>;
  return { items, loading, error, refresh };
};

export const useCrmTasks = (): UseListResult<CrmTask> => {
  const orgId = useOrgId();
  const workspaceId = useCrmWorkspaceId();
  const [items, setItems] = useState<CrmTask[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = useFirstRead(`${orgId}|${workspaceId}`);

  const refresh = useCallback(async () => {
    if (!orgId || !workspaceId) { setItems([]); return; }
    if (read.firstRead()) setLoading(true);
    setError(null);
    try {
      setItems(await listTasks(orgId, { workspaceId }));
    } catch (e) {
      setError(publicMessage(e, 'Failed to load tasks'));
    } finally {
      read.wasRead();
      setLoading(false);
    }
  }, [orgId, workspaceId, read]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!orgId) return;
    const channel = supabase
      .channel(`crm-tasks-${orgId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crm_tasks', filter: `organization_id=eq.${orgId}` }, () => void refresh())
      .subscribe();
    return () => { channel.unsubscribe(); };
  }, [orgId, refresh]);

  if (!orgId) return empty as UseListResult<CrmTask>;
  return { items, loading, error, refresh };
};
