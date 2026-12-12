// Who may use which agent on the AI page, and what an agent needs to read and
// act as the person: their team, their workspace, their rights. All of it from
// the app's own contexts, so the page agrees with the menu and the Team page.
import { useMemo } from 'react';
import { AGENTS, AI_PART, agentPart, type AgentId } from '../../../api/_automation/shared/aiChat';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useSubscription } from '@/context/SubscriptionContext';
import { useWorkspaceScope } from '@/context/WorkspaceContext';
import { useOrgCurrency } from '@/hooks/useOrgCurrency';
import { isValidTimeZone } from '@/lib/companyTime';
import { hrRights } from '@/lib/memberAccess';
import type { AiActor } from '@/lib/aiChat/apply';
import type { ReadEnv } from '@/lib/aiChat/read';
import { browserTimeZone } from '@/services/projectAi';

export type AiSetup = {
  /** False while the team and the person's rights are still being read. */
  ready: boolean;
  /** The owner closed the AI page for this person (Team page → AI agents), or there is no team. */
  closed: boolean;
  /** The agents this person may use, in the usual order. Empty: none is switched on for them. */
  agents: AgentId[];
  organizationId: string | null;
  /** The workspace a new chat is filed under: the one the person is in, or the one they used last. */
  workspaceId: string | null;
  /** The workspace chosen in the switcher, or null under "All workspaces": the page shows and reads only that one. */
  onlyWorkspaceId: string | null;
  /** What an agent reads with; `focusProjectId` and `now` are filled in per message. */
  env: (focusProjectId: string | null) => ReadEnv | null;
  actor: AiActor | null;
  /**
   * May ask for a reel or a picture to be made ("make a reel for me"): has the
   * Social agent and may make posts in Social media, its AI Studio not closed. The owner always; an Org admin unless one of them was closed;
   * a member only when given them. The server says the same.
   */
  canMakeMedia: boolean;
  /** Chooses a workspace in the switcher (a reel opens New post in the workspace it was made for). */
  selectWorkspace: (workspaceId: string) => void;
  /** Reads the team again, after a change to its people or its own settings. */
  refresh: () => Promise<void>;
};

export function useAiSetup(): AiSetup {
  const { user } = useAuth();
  const org = useOrganization();
  const { hasFeature } = useSubscription();
  const scope = useWorkspaceScope();
  const currency = useOrgCurrency();
  const organization = org.organization;
  const rawId = organization?.organizationId ?? null;
  const organizationId = rawId && !rawId.startsWith('local-') ? rawId : null;
  const partOpen = org.partOpen ?? (() => true);
  const ready = Boolean(user) && !org.loading && !org.permissionsLoading;
  const closed = !organizationId || !partOpen(AI_PART);

  const open = useMemo(() => {
    const crm = hasFeature('crm') && org.canAccessPage('crm');
    return {
      projects: org.canAccessPage('dashboard'),
      crm,
      email: hasFeature('email_campaigns') && org.canAccessPage('email'),
      invoices: crm && partOpen('crm_invoices'),
    };
    // partOpen and canAccessPage change with the person's rows; the org object carries them.
  }, [org, hasFeature, partOpen]);

  const agents = useMemo<AgentId[]>(() => {
    if (closed) return [];
    const viewer = org.isViewer;
    const can: Record<AgentId, boolean> = {
      projects: open.projects,
      sales: !viewer && open.crm,
      email: !viewer && open.email,
      // The Social agent needs the Social page, as the Email agent needs the Email page.
      social: !viewer && org.canAccessPage('social'),
      hr: !viewer,
      money: !viewer && open.invoices,
      reports: true,
    };
    // Each agent also has its own switch (Team page, "Pages": "AI · Sales"…): off for a member and a viewer
    // until given, on for an admin until closed. Only the agents the person has are shown anywhere on the page.
    return AGENTS.map((a) => a.id).filter((id) => can[id] && partOpen(agentPart(id)));
    // canAccessPage changes with the person's rows; the org object carries it.
  }, [closed, org, open, partOpen]);

  const workspaceId = scope.selected?.workspaceId ?? scope.preferredWorkspaceId ?? null;
  const onlyWorkspaceId = scope.isAll ? null : scope.selected?.workspaceId ?? null;
  const rights = useMemo(() => ({
    viewer: org.isViewer,
    canDelete: partOpen('action_delete'),
    owner: org.isOwner,
    seesTeamTime: hrRights({ isOwner: org.isOwner, isAdmin: org.isAdmin, hrAccess: org.hrAccess }).seeAllTime,
    // The same switches as the buttons on a lead's page (Team page, "Pages").
    canEmailLeads: !org.isViewer && partOpen('crm_lead_email'),
    canPlanMeetings: !org.isViewer && partOpen('crm_lead_meetings'),
    canAddIncome: hrRights({ isOwner: org.isOwner, isAdmin: org.isAdmin, hrAccess: org.hrAccess }).seeIncome,
    canRunPayroll: hrRights({ isOwner: org.isOwner, isAdmin: org.isAdmin, hrAccess: org.hrAccess }).payroll,
    // The owner or an Org admin: roles in the team, and the company's own settings.
    admin: org.isAdmin,
    // The same switches as the Invite button on the Team page and "Record payment" on an invoice.
    canInvite: !org.isViewer && partOpen('team_invite'),
    canRecordPayment: !org.isViewer && partOpen('action_record_payment'),
    canPostSocial: !org.isViewer && (org.areaLevel?.('social') ?? 'none') !== 'none',
    // A reel is made by Social media's AI Studio: the page with the right to make posts, and that tab not closed.
    canMakeMedia: !org.isViewer && (org.areaLevel?.('social') ?? 'none') !== 'none' && partOpen('social_studio'),
    seesHrPeople: hrRights({ isOwner: org.isOwner, isAdmin: org.isAdmin, hrAccess: org.hrAccess }).seePeople,
    // areaLevel changes with the person's rows; the org object carries it.
  }), [org, partOpen]);

  const env = (focusProjectId: string | null): ReadEnv | null => {
    if (!user || !organizationId || !organization) return null;
    return {
      organizationId,
      organizationName: organization.name ?? '',
      workspaceId,
      onlyWorkspaceId,
      me: { userId: user.userId, name: user.displayName || user.email || 'You', email: user.email ?? '', photoURL: user.photoURL ?? '' },
      timeZone: browserTimeZone(),
      now: new Date(),
      rights,
      admin: org.isAdmin,
      focusProjectId,
      open,
      people: (organization.members ?? [])
        .filter((m) => m && m.userId && (m.status === undefined || m.status === 'active'))
        .map((m) => ({ userId: m.userId, name: m.displayName || m.email || '', email: m.email ?? '', photoURL: m.photoURL ?? '', role: m.role })),
      currency,
      teamOwnerId: organization.ownerId ?? null,
      companyTimeZone: isValidTimeZone(organization.settings?.companyTimeZone) ? organization.settings.companyTimeZone : null,
      country: organization.country ?? null,
    };
  };

  const actor: AiActor | null = user && organizationId
    ? {
        userId: user.userId, displayName: user.displayName || 'Someone', email: user.email ?? '', photoURL: user.photoURL ?? '', organizationId,
        hr: org.isOwner || org.hrAccess !== 'none',
      }
    : null;

  const refresh = async () => {
    await org.refreshOrganization?.({ silent: true });
  };

  const canMakeMedia = agents.includes('social') && rights.canMakeMedia;
  const selectWorkspace = (id: string) => scope.select?.(id);

  return { ready, closed, agents, organizationId, workspaceId, onlyWorkspaceId, env, actor, canMakeMedia, selectWorkspace, refresh };
}
