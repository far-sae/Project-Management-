import { setInternalsVisible } from '@/lib/publicError';
import { APP_OWNERS, canSeeInternals } from '@/lib/platform';
import React, { createContext, useCallback, useContext, useState, useEffect, useMemo, ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { Organization, OrganizationMember } from '@/types/organization';
import { getOrganization } from '@/services/supabase/organizations';
import { supabase } from '@/services/supabase/config';
import { resolvePagePermissions, type BuiltinRole } from "@/lib/pagePermissions";
import { type PageKey, type PageAccessLevel } from "@/lib/pageCatalog";
import { givenIn, partOpenFor, type AccessArea, type AreaAccess, type MemberAccess } from '@/lib/memberAccess';
import { loadMyAccess } from '@/services/supabase/memberAccess';
import { adminHomeOf, adminReachOf } from '@/lib/adminHome';
import { subscribeToPersonWorkspaces } from '@/services/supabase/hrWorkspaces';
import { subscribeToAdminWorkspaces, type AdminWorkspace } from '@/services/supabase/adminWorkspaces';
import { chosenCurrency, currencyToSave } from '@/lib/preferredCurrency';
import { liveChannel } from '@/services/supabase/liveChannel';

interface OrganizationContextType {
  organization: Organization | null;
  loading: boolean;
  error: string | null;
  /** Pass `{ silent: true }` for background refresh (e.g. tab focus) to avoid global loading flashes. */
  refreshOrganization: (opts?: { silent?: boolean }) => Promise<void>;
  isOwner: boolean;
  isAdmin: boolean;
  /** Org-level role is "viewer" — read-only access; never gets clock/expense/edit. */
  isViewer: boolean;
  canInviteMembers: boolean;
  canManageBilling: boolean;
  canManageSettings: boolean;
  /**
   * The one workspace an Org admin runs: the one the owner put them in on the
   * Team page. Null for everybody who has no fence (the owner, members, and an
   * Org admin who is not placed yet). See src/lib/adminHome.ts.
   */
  homeWorkspaceId: string | null;
  /**
   * Every workspace an Org admin opens: their own, the ones they made and the
   * ones the owner gave them. Null for everybody who has no fence (the owner,
   * members). An empty list is an Org admin who was given nothing.
   */
  adminWorkspaceIds: string[] | null;
  /** Reads the workspaces of the Org admin again (after they made one). */
  refreshAdminWorkspaces: () => void;
  /** Current user's effective access to a page: 'none' | 'view' | 'edit'.
   *  Owner is always 'edit'; otherwise driven by the assigned custom role, or
   *  the built-in role's today-equivalent surface. Does NOT include the plan
   *  feature gate — apply that separately (it already exists). */
  pageLevel: (page: PageKey) => PageAccessLevel;
  canAccessPage: (page: PageKey) => boolean;
  canEditPage: (page: PageKey) => boolean;
  /** True until org + custom roles have loaded — guards should wait on this
   *  before deciding page access (avoids a wrong-access flash). */
  permissionsLoading: boolean;
  /** Whether a part of a page (a tab or a window, see ACCESS_PARTS) is open for this person. */
  partOpen?: (key: string) => boolean;
  /**
   * HR for this person. The owner has all of it. A member has what the owner
   * gave them on the Team page: 'use' (HR without pay) or 'manage' (everything).
   * An admin has 'none' here: what admins do in HR (payroll, expenses, income)
   * comes from their role, and the HR page itself stays the owner's.
   */
  hrAccess: AreaAccess;
  /** What the owner gave this person on a page (Team page, "Pages"). 'none' for a
   *  page that was closed or never chosen. The owner has 'manage' everywhere, an
   *  admin 'manage' on every page the owner did not close; a viewer has 'none'. */
  areaLevel: (area: AccessArea) => AreaAccess;
}

const OrganizationContext = createContext<OrganizationContextType | undefined>(undefined);

export const OrganizationProvider: React.FC<{ children: ReactNode; }> = ({ children }) => {
  const { user, loading: authLoading } = useAuth();
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // ============================================
  // Helper Functions
  // ============================================

  const getUserRole = () => {
    if (!user || !organization) return null;
    if (organization.ownerId === user.userId) return 'owner';
    const member = organization.members.find((m: OrganizationMember) => m.userId === user.userId);
    return member?.role || null;
  };


  // ============================================
  // Main fetch function
  // ============================================

  const fetchOrganization = async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent ?? false;
    if (authLoading || !user) return;

    // Treat any refresh as silent once we already have an org loaded — flipping
    // `loading: true` here causes ProtectedRoute (requireOrgAdmin) to unmount
    // pages like /team mid-session and remount them from scratch every time
    // user.organizationId churns (e.g. on tab refocus when the auth event
    // briefly resets it to `local-…`). Keep showing the cached org while the
    // network refetch happens in the background.
    const showLoading = !silent && !organization;

    if (showLoading) {
      setLoading(true);
      setError(null);
    } else if (!silent) {
      setError(null);
    }

    try {
      let foundOrg: Organization | null = null;

      // 1. Always prefer latest org from user profile.
      const { data: profile } = await supabase
        .from('user_profiles')
        .select('organization_id')
        .eq('id', user.userId)
        .maybeSingle();

      const profileOrgId = profile?.organization_id?.replace('local-', '');
      if (profileOrgId) {
        foundOrg = await getOrganization(profileOrgId);
        if (foundOrg) {
          // Accept this org whether user is owner OR member/admin/viewer.
          // Previously this only returned for owners, causing invited members
          // to fall through and get a local-only fallback org.
          setOrganization(foundOrg);
          return;
        }
      }

      // 2. Fallback to user.organizationId from auth context
      const orgId = user.organizationId?.replace('local-', '') || user.userId;
      if (orgId && !orgId.startsWith('local-')) {
        foundOrg = await getOrganization(orgId);
        if (foundOrg) {
          setOrganization(foundOrg);
          return;
        }
      }

      // 3. Try by owner_id
      const { data: ownerOrgs, error: ownerOrgError } = await supabase
        .from('organizations')
        .select('organization_id')
        .eq('owner_id', user.userId)
        .order('created_at', { ascending: true })
        .limit(1);

      if (ownerOrgError) {
        console.warn('Failed to lookup owner organization:', ownerOrgError);
      }

      const ownerOrgId = ownerOrgs?.[0]?.organization_id ?? null;
      if (ownerOrgId) {
        foundOrg = await getOrganization(ownerOrgId);
        if (foundOrg) {
          setOrganization(foundOrg);
          return;
        }
      }

      // 4. Try by member
      const { data: memberOrgs, error: memberOrgError } = await supabase
        .from('organizations')
        .select('organization_id')
        .filter('members', 'cs', JSON.stringify([{ userId: user.userId }]))
        .order('created_at', { ascending: true })
        .limit(1);

      if (memberOrgError) {
        console.warn('Failed to lookup membership organization:', memberOrgError);
      }

      const memberOrgId = memberOrgs?.[0]?.organization_id ?? null;
      if (memberOrgId) {
        foundOrg = await getOrganization(memberOrgId);
        if (foundOrg) {
          setOrganization(foundOrg);
          return;
        }
      }

      // Organization creation is centralized in AuthContext to avoid duplicate inserts.
      // This is expected during initial login - don't show error, just set loading
      setOrganization(null);
      setError(null); // Don't show error - this is a temporary state during login

    } catch (err) {
      console.error('❌ Failed to fetch organization:', err);
      setError('Failed to initialize organization');

      // Fallback to local-only organization (not in DB)
      setOrganization({
        organizationId: user.userId,
        name: `${user.displayName}'s Workspace`,
        slug: (user.displayName || 'user').toLowerCase().replace(/\s+/g, '-'),
        description: '',
        ownerId: user.userId,
        ownerEmail: user.email,
        ownerName: user.displayName,
        members: [{
          userId: user.userId,
          email: user.email,
          displayName: user.displayName,
          photoURL: user.photoURL || '',
          role: 'owner',
          joinedAt: new Date(),
          status: 'active',
        }],
        createdAt: new Date(),
        updatedAt: new Date(),
        status: 'active',
        subscription: {
          tier: 'starter',
          seats: 1,
          startDate: new Date(),
          endDate: null,
          status: 'active',
          autoRenew: true,
        },
        settings: {
          timezone: 'UTC',
          currency: 'USD',
          locale: 'en',
          branding: {},
          features: {
            aiEnabled: false,
            fileUploadsEnabled: false,
            advancedAnalytics: false,
          },
        },
        metrics: {
          totalProjects: 0,
          totalTasks: 0,
          totalMembers: 1,
          totalFiles: 0,
          storageUsed: 0,
          activeUsers: 1,
        },
        // country: 'US',
      });
    } finally {
      if (showLoading) {
        setLoading(false);
      }
    }
  };

  // ============================================
  // Computed values
  // ============================================

  const role = getUserRole();
  const isOwner = role === 'owner';
  const isAdmin = role === 'admin' || isOwner;
  const isViewer = role === 'viewer';
  const canManageBilling = isOwner;
  const canManageSettings = isAdmin;

  // What the owner chose for this person (Team page, "Pages"). It applies to members and
  // admins: a member is given pages, an admin has everything until the owner closes a page
  // or a part. The owner is never limited, and a viewer only reads: for a viewer the rows say
  // only whether they have Messages, whom they may message and the AI page (lib/memberAccess.ts).
  const [access, setAccess] = useState<MemberAccess>({});
  const [accessFor, setAccessFor] = useState<string | null>(null);
  const organizationId = organization?.organizationId ?? null;
  const limited = role === 'member' || role === 'admin';
  const memberId = limited || role === 'viewer' ? (user?.userId ?? null) : null;
  const accessKey = organizationId && memberId ? `${organizationId}:${memberId}` : null;
  useEffect(() => {
    if (!organizationId || !memberId) { setAccess({}); setAccessFor(null); return; }
    let alive = true;
    const read = () => {
      void loadMyAccess(organizationId, memberId).then((mine) => {
        if (!alive) return;
        setAccess(mine);
        setAccessFor(`${organizationId}:${memberId}`);
      });
    };
    read();
    // Given or taken away while the person was elsewhere: read again when they come back to the tab.
    const onVisible = () => { if (document.visibilityState === 'visible') read(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; document.removeEventListener('visibilitychange', onVisible); };
  }, [organizationId, memberId]);
  const accessLoading = accessKey !== null && accessFor !== accessKey;

  // The workspaces of an Org admin: where the owner put them, and what they made or were given.
  // Read again whenever somebody is placed or moved, or a workspace is given or taken.
  const [placedPeople, setPlacedPeople] = useState<Array<{ userId: string; workspaceId: string }> | null>(null);
  const [givenWorkspaces, setGivenWorkspaces] = useState<AdminWorkspace[] | null>(null);
  const fencedId = role === 'admin' ? (user?.userId ?? null) : null;
  const readGivenAgain = React.useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!organizationId || !fencedId) { setPlacedPeople(null); setGivenWorkspaces(null); return; }
    let stopPlaced: (() => void) | undefined;
    let stopGiven: (() => void) | undefined;
    try {
      stopPlaced = subscribeToPersonWorkspaces(organizationId, (result) => {
        setPlacedPeople(result.available ? result.assignments : null);
      });
    } catch {
      /* not known: the database still holds the fence */
    }
    try {
      const given = subscribeToAdminWorkspaces(organizationId, (result) => {
        setGivenWorkspaces(result.available ? result.given : null);
      });
      stopGiven = given.stop;
      readGivenAgain.current = given.again;
    } catch {
      /* not known: the database still holds the fence */
    }
    // Stopping must never break the page that is closing.
    return () => {
      readGivenAgain.current = () => undefined;
      try { stopPlaced?.(); } catch { /* nothing to stop */ }
      try { stopGiven?.(); } catch { /* nothing to stop */ }
    };
  }, [organizationId, fencedId]);
  const fencedWho = useMemo(() => ({ userId: fencedId, isOwner: false, isAdmin: true }), [fencedId]);
  const homeWorkspaceId = useMemo(() => adminHomeOf(fencedWho, placedPeople), [fencedWho, placedPeople]);
  const adminWorkspaceIds = useMemo(() => adminReachOf(fencedWho, placedPeople, givenWorkspaces), [fencedWho, placedPeople, givenWorkspaces]);
  const refreshAdminWorkspaces = useCallback(() => readGivenAgain.current(), []);
  // A part of a page (a tab, a window or an action) the owner closed for this person.
  const partOpen = (key: string): boolean => {
    if (isOwner) return true;
    if (role === 'member' || role === 'admin' || role === 'viewer') return partOpenFor(access, key, role);
    return true;
  };
  const canInviteMembers = isAdmin && partOpen('team_invite');

  // Set-up details (which database file to run, which server setting is missing) are for the
  // people who run the site. Everybody else reads "not switched on yet". See lib/platform.ts.
  const viewerId = user?.userId ?? null;
  useEffect(() => {
    setInternalsVisible(canSeeInternals(APP_OWNERS, viewerId, { isOwner }));
    return () => setInternalsVisible(false);
  }, [viewerId, isOwner]);

  // ============================================
  // Effects
  // ============================================

  // Realtime subscription
  useEffect(() => {
    if (!organization?.organizationId) return;

    const channel = liveChannel(`org-${organization.organizationId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'organizations',
          filter: `organization_id=eq.${organization.organizationId}`,
        },
        () => {
          void fetchOrganization({ silent: true });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel).catch(() => { });
    };
  }, [organization?.organizationId]);

  // A company made before the sign-up currency was kept: its owner's choice is
  // saved on it now, once, so the whole system is in that currency for everybody.
  useEffect(() => {
    const orgId = organization?.organizationId;
    if (!orgId || !isOwner) return;
    let alive = true;
    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const currency = currencyToSave(organization, { isOwner, chosen: chosenCurrency(data.session?.user?.user_metadata) });
        if (!currency || !alive) return;
        const { updateOrganization } = await import('@/services/supabase/organizations');
        await updateOrganization(orgId, { settings: { ...organization.settings, currency } });
        if (alive) void fetchOrganization({ silent: true });
      } catch {
        // Not saved this time: the page still shows the chosen currency in this browser.
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organization?.organizationId, organization?.settings?.currency, organization?.country, isOwner]);

  // Initial fetch
  useEffect(() => {
    if (!authLoading && user) {
      const orgId = user.organizationId;
      const hasValidOrgId = orgId && !orgId.startsWith('local-');

      if (hasValidOrgId) {
        // Real org ID available — fetch immediately. If we already have an org
        // cached, treat as silent to avoid unmounting the current page.
        fetchOrganization(organization ? { silent: true } : undefined);
      } else {
        // AuthContext is still resolving the org asynchronously. Use a short
        // delay (was 2s, now 500ms) — the profile query in fetchOrganization
        // will find the real org even without the auth-context ID.
        const timeout = setTimeout(() => {
          fetchOrganization();
        }, 500);
        return () => clearTimeout(timeout);
      }
    } else if (!user) {
      setOrganization(null);
      setLoading(false);
    }
  }, [user?.userId, user?.organizationId, authLoading]);

  // Refetch when tab becomes visible — silent so we don't flash loading across the app.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && user) void fetchOrganization({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [user?.userId]);

  // ============================================
  // Provider value
  // ============================================

  const value = useMemo(() => {
    const pagePerms = resolvePagePermissions({
      isOwner,
      builtinRole: (role as BuiltinRole | null),
      customRole: null,
      access,
    });
    const pageLevel = (page: PageKey): PageAccessLevel => pagePerms[page] ?? 'none';

    return {
      organization,
      loading,
      error,
      refreshOrganization: fetchOrganization,
      isOwner,
      isAdmin,
      isViewer,
      canInviteMembers,
      canManageBilling,
      canManageSettings,
      homeWorkspaceId,
      adminWorkspaceIds,
      refreshAdminWorkspaces,
      pageLevel,
      canAccessPage: (page: PageKey) => pageLevel(page) !== 'none',
      canEditPage: (page: PageKey) => pageLevel(page) === 'edit',
      permissionsLoading: loading || accessLoading,
      // An admin has all of a page until the owner closes it for them.
      areaLevel: (area: AccessArea): AreaAccess =>
        (isOwner ? 'manage' : isAdmin ? (access[area] === 'off' ? 'none' : 'manage') : role === 'member' ? givenIn(access, area) : 'none'),
      // HR is the owner's. A member or an admin has what the owner gave them on the Team page, nothing more.
      hrAccess: (isOwner ? 'manage' : role === 'member' || role === 'admin' ? givenIn(access, 'hr') : 'none') as AreaAccess,
      partOpen,
    };
  }, [organization, loading, error, isOwner, isAdmin, isViewer, canInviteMembers, canManageBilling, canManageSettings, role, user?.userId, access, accessLoading, homeWorkspaceId, adminWorkspaceIds, refreshAdminWorkspaces]);

  return (
    <OrganizationContext.Provider value={value}>
      {children}
    </OrganizationContext.Provider>
  );
};

export const useOrganization = (): OrganizationContextType => {
  const context = useContext(OrganizationContext);
  if (context === undefined) {
    throw new Error('useOrganization must be used within an OrganizationProvider');
  }
  return context;
};
