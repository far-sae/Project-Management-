import { SeatsCard } from '@/components/team/SeatsCard';
import { fetchPlan, type PlanUsage } from '@/services/plan';
import { CHECKOUT_FAILED, startSeatCheckout } from '@/services/billing';
import { priceText } from '@/types/subscription';
import { publicMessage } from '@/lib/publicError';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { SetupHint } from '@/components/common/SetupHint';
import { MemberPagesDialog } from '@/components/team/MemberPagesDialog';
import { ADMIN_GIVABLE_KEYS, hasOwnPages, keysAdminMayGive, pagesFor, pagesOn } from '@/lib/memberAccess';
import { usePartOpen } from '@/hooks/usePartOpen';
import { loadOrgAccess, type OrgAccess } from '@/services/supabase/memberAccess';
import { removeOrganizationMember, setOrgMemberRole } from '@/services/supabase/organizations';
import { removeProjectMember, upsertProjectMember, type ProjectRole } from '@/services/supabase/projectMembers';
import { canMovePersonBetweenProjects, canPlacePeopleInWorkspaces, canRemoveFromOrganization, orgRoleChoices, type OrgRole, canPlacePerson } from '@/lib/adminPowers';
import { fenceOf, reachesPlaced } from '@/lib/adminHome';
import { AdminWorkspaces } from '@/components/team/AdminWorkspaces';
import { listAdminWorkspaces, setAdminWorkspaces, type AdminWorkspace } from '@/services/supabase/adminWorkspaces';
import { useHrWorkspacePeople } from '@/hooks/useHrWorkspacePeople';
import { PersonWorkspaceSelect } from '@/components/team/PersonWorkspaceSelect';
import type { Organization } from '@/types/organization';
import { recordAuditEvent } from '@/services/supabase/auditLog';
import { useProjects } from '@/hooks/useProjects';
import { managedProjects } from '@/lib/projectManagers';
import { useSubscription } from '@/context/SubscriptionContext';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Users, UserPlus, Crown, Shield, User, Loader2,
  Clock, XCircle, Check, Copy, Lock, ArrowRightLeft, Trash2, X, LayoutGrid,
  type LucideIcon,
} from 'lucide-react';
import {
  createInvitation, getProjectInvitations, cancelInvitation,
} from '@/services/supabase/invitations';
import { ProjectInvitation } from '@/types/invitation';
import { ProjectMember } from '@/types/project';
import { AppHeader } from '@/components/layout/AppHeader';
import { PageHeader } from '@/components/common/PageHeader';
import { StatStrip } from '@/components/common/StatStrip';
import { StatusPill } from '@/components/common/StatusPill';
import { MemberContactActions } from '@/components/team/MemberContactActions';
import { MoveMemberDialog } from '@/components/team/MoveMemberDialog';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';
import { InviteRolePicker } from '@/components/team/InviteRolePicker';
import { DEFAULT_INVITE_CHOICE, rolesFor, type InviteChoice } from '@/lib/inviteRoles';
import { getInvitationEmailFailureHint, sendInvitationEmail } from '@/services/email/emailService';
import { checkTeamMemberLimit, supabase } from '@/services/supabase';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  Select as RoleSelect, SelectContent as RoleSelectContent, SelectItem as RoleSelectItem,
  SelectTrigger as RoleSelectTrigger, SelectValue as RoleSelectValue,
} from '@/components/ui/select';
import { resolveMemberDisplayName } from '@/lib/memberIdentity';
import {
  getProjectMemberProfiles,
  type ProjectMemberProfile,
} from '@/services/supabase/projectMemberProfiles';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { liveChannel } from '@/services/supabase/liveChannel';

const MEMBER_PAGE_WORDS = { pagesLabel: 'Pages of team members', nothingOn: () => '' };
const INVITATION_PAGE_WORDS = { pagesLabel: 'Pages of invitations', nothingOn: () => '' };

const INVITATION_DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
});

/** Small square tag (4px corners) for a person's role. */
const ROLE_TAG =
  'inline-flex h-[22px] shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border px-1.5 text-xs font-medium text-muted-foreground';

/** 28px select inside a table row (touch-sized on phones). */
const ROW_SELECT = 'md:h-7 md:px-2 md:text-xs';

/** 28px square icon button in a row (touch-sized on phones). */
const ROW_ICON_BUTTON = 'w-10 px-0 text-muted-foreground md:w-7';
const DANGER_ICON_BUTTON = 'text-destructive hover:bg-destructive-soft hover:text-destructive';

const ROLE_TAGS: Record<string, { label: string; Icon: LucideIcon }> = {
  owner: { label: 'Owner', Icon: Crown },
  admin: { label: 'Admin', Icon: Shield },
  viewer: { label: 'Viewer', Icon: User },
};

const getRoleBadge = (role: string) => {
  const { label, Icon } = ROLE_TAGS[role] ?? { label: 'Member', Icon: User };
  return (
    <span className={ROLE_TAG}>
      <Icon className="h-3 w-3" aria-hidden />
      {label}
    </span>
  );
};

const ORG_ROLE_LABELS: Record<Exclude<OrgRole, 'owner'>, string> = {
  admin: 'Org admin · all projects',
  member: 'Org member',
  viewer: 'Org viewer',
};

/**
 * Inline role picker for a member row — assigns a built-in organisation role.
 * Only the roles this person may give are offered: the owner all three, an Org
 * admin member or viewer (lib/adminPowers.ts).
 */
const MemberRoleSelect: React.FC<{
  userId: string;
  organization: Organization;
  choices: OrgRole[];
  onChanged: () => Promise<void> | void;
}> = ({ userId, organization, choices, onChanged }) => {
  const [busy, setBusy] = useState(false);
  const orgMember = (organization.members ?? []).find((m) => m.userId === userId);
  const role = orgMember?.role ?? 'member';
  const value = `builtin:${role}`;
  const offered = choices.filter((c): c is Exclude<OrgRole, 'owner'> => c !== 'owner');

  const assign = async (v: string) => {
    const next = v.slice('builtin:'.length) as Exclude<OrgRole, 'owner'>;
    if (next === role) return;
    setBusy(true);
    try {
      await setOrgMemberRole(organization.organizationId, userId, next, organization.members ?? []);
      await onChanged();
    } catch (err) {
      toast.error(publicMessage(err, 'Could not change the role'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-1.5">
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      <RoleSelect value={value} onValueChange={(v) => void assign(v)}>
        <RoleSelectTrigger
          className={cn(ROW_SELECT, 'w-44')}
          aria-label="Organization role"
          title="Organization role — an organization admin can see and manage every project"
        >
          <RoleSelectValue />
        </RoleSelectTrigger>
        <RoleSelectContent>
          {offered.map((r) => (
            <RoleSelectItem key={r} value={`builtin:${r}`}>{ORG_ROLE_LABELS[r]}</RoleSelectItem>
          ))}
        </RoleSelectContent>
      </RoleSelect>
    </div>
  );
};

export const Team: React.FC = () => {
  const { user } = useAuth();
  const org = useOrganization();
  const { organization, refreshOrganization, isAdmin, isOwner, canAccessPage } = org;
  // The workspaces the signed-in Org admin opens (null: no fence).
  const fence = fenceOf(org);
  // The owner can close "Invite people" for one person (Team page, "Pages").
  const partOpen = usePartOpen();
  const mayInvite = partOpen('team_invite');
  const runner = { userId: user?.userId, isOwner, isAdmin };
  // Which workspace each person is in (hr_person_workspaces): the owner and Org admins move people here.
  const placeScope = useHrWorkspacePeople();
  const showWorkspaceColumn = canPlacePeopleInWorkspaces(runner) && placeScope.available;
  // What Org admins made or were given (272), for the owner, who gives and takes workspaces here.
  // Null while it is not known, or on a database older than 272.
  const [adminGiven, setAdminGiven] = useState<AdminWorkspace[] | null>(null);
  const ownerOrgId = isOwner ? (organization?.organizationId ?? null) : null;
  const readAdminGiven = useCallback(async () => {
    if (!ownerOrgId) { setAdminGiven(null); return; }
    try {
      const result = await listAdminWorkspaces(ownerOrgId);
      setAdminGiven(result.available ? result.given : null);
    } catch {
      setAdminGiven(null);
    }
  }, [ownerOrgId]);
  useEffect(() => { void readAdminGiven(); }, [readAdminGiven]);
  const saveAdminWorkspaces = async (person: { userId: string; displayName?: string; email?: string }, workspaceIds: string[]) => {
    if (!ownerOrgId) return;
    try {
      await setAdminWorkspaces(ownerOrgId, person.userId, workspaceIds, user?.userId ?? null);
      await readAdminGiven();
      toast.success(`Workspaces of ${person.displayName || person.email || 'this person'} saved`);
    } catch (err) {
      toast.error(publicMessage(err, 'The workspaces could not be saved. Please try again.'));
      throw err;
    }
  };
  const { projects, refreshProjects } = useProjects();
  // The pages chosen for each person (the "Pages" button on the row of a member, an admin or a viewer). The owner
  // chooses everything; an admin may set only the switches of a member or a viewer that are off until given
  // (the AI, buyer groups, payroll tax), and only those they have themselves.
  const [orgAccess, setOrgAccess] = useState<OrgAccess | null>(null);
  /** The person whose pages are being chosen. */
  const [pagesOf, setPagesOf] = useState<{ userId: string; name: string; admin: boolean; viewer: boolean } | null>(null);
  const orgIdForAccess = isOwner || isAdmin ? organization?.organizationId ?? null : null;
  const mayGive = useMemo(
    () => (isOwner ? [...ADMIN_GIVABLE_KEYS] : keysAdminMayGive({ partOpen, canAccessPage: (page) => (canAccessPage ? canAccessPage(page) : true) })),
    [isOwner, partOpen, canAccessPage],
  );
  useEffect(() => {
    if (!orgIdForAccess) { setOrgAccess(null); return; }
    let alive = true;
    loadOrgAccess(orgIdForAccess).then((found) => { if (alive) setOrgAccess(found); }).catch(() => { if (alive) setOrgAccess(null); });
    return () => { alive = false; };
  }, [orgIdForAccess]);
  /** The organisation role of a person whose pages can be chosen: a member, an admin or a viewer (only Messages and the AI); null for anybody else. */
  const orgRoleOf = (userId: string): 'member' | 'admin' | 'viewer' | null => {
    const role = (organization?.members ?? []).find((m) => m.userId === userId)?.role;
    return role === 'member' || role === 'admin' || role === 'viewer' ? role : null;
  };
  const { hasFeature, currentTier, pricing } = useSubscription();
  const navigate = useNavigate();

  // The seats of the team's plan, read again whenever people are invited.
  const [plan, setPlan] = useState<PlanUsage | null>(null);
  const readPlan = useCallback(() => { void fetchPlan().then(setPlan); }, []);
  useEffect(() => { readPlan(); }, [readPlan]);

  const [showInviteModal, setShowInviteModal] = useState(false);
  // Add-existing-member-to-project dialog + per-row project-role busy flag.
  const [openAddMember, setOpenAddMember] = useState(false);
  const [addUserId, setAddUserId] = useState<string>('');
  const [addRole, setAddRole] = useState<ProjectRole>('member');
  const [addBusy, setAddBusy] = useState(false);
  const [roleBusyUserId, setRoleBusyUserId] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  // The one "Role" choice: it stands for a role in the whole team and a role in
  // this project. Only the owner may invite an admin of the whole team.
  const [inviteChoice, setInviteChoice] = useState<InviteChoice>(DEFAULT_INVITE_CHOICE);
  const [selectedProject, setSelectedProject] = useState<string>('');
  const [invitations, setInvitations] = useState<ProjectInvitation[]>([]);
  const [projectMembers, setProjectMembers] = useState<ProjectMember[]>([]);
  const [projectOwnerId, setProjectOwnerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);

  const [removeMemberId, setRemoveMemberId] = useState<string | null>(null);
  const [moveMember, setMoveMember] = useState<ProjectMember | null>(null);

  const [infoDialog, setInfoDialog] = useState<{
    open: boolean;
    title: string;
    message: string;
  }>({
    open: false,
    title: "",
    message: "",
  });

  const [cancelInviteId, setCancelInviteId] = useState<string | null>(null);

  const [limitModal, setLimitModal] = useState<{ open: boolean; message: string; max: number | null }>({
    open: false,
    message: '',
    max: null,
  });
  const [addSeatLoading, setAddSeatLoading] = useState(false);
  /** Opens the payment page for one more seat, at the price of the plan the team is on (the server decides it). */
  const buySeat = async () => {
    setAddSeatLoading(true);
    const toastId = toast.loading('Opening the payment page...');
    try {
      const url = await startSeatCheckout(1, pricing.currency);
      toast.dismiss(toastId);
      window.location.href = url;
    } catch (e) {
      toast.error(publicMessage(e, CHECKOUT_FAILED), { id: toastId });
    } finally {
      setAddSeatLoading(false);
    }
  };
  /** What one more seat costs a month on the plan the team is on (Advanced and Premium sell them). */
  const seatPrice = pricing.tiers[currentTier === 'premium' ? 'premium' : 'advanced'].extraUserPrice ?? 0;

  // CRM access (Deals/Leads) is governed by the member's assigned role — see
  // the "Roles & access" section above (RolesAndAccessSection + the per-member
  // role picker). Owners/admins always have full access. The old per-member
  // Deals/Leads grant matrix was removed in favour of custom roles.

  // ✅ Check feature access
  const canUseTeam = hasFeature('team_collaboration');

  useEffect(() => {
    if (!selectedProject) return;

    const channel = liveChannel(`team-${selectedProject}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "invitations",
          filter: `project_id=eq.${selectedProject}`,
        },
        () => {
          // Background refresh — don't blank the team list while the user is
          // looking at it. Realtime can fire repeatedly when another tab/window
          // is editing the same project.
          loadTeamData({ silent: true });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "projects",
          filter: `project_id=eq.${selectedProject}`,
        },
        () => {
          loadTeamData({ silent: true });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedProject]);


  // Organization admins see every project; project owners / project admins
  // only the projects whose people they manage.
  const { filterProjects, workspaces: allWorkspaces } = useSelectedWorkspace();
  const selectableProjects = useMemo(
    () => filterProjects(isAdmin ? projects : managedProjects(projects, user?.userId)),
    [isAdmin, projects, user?.userId, filterProjects],
  );

  useEffect(() => {
    if (selectableProjects.length === 0) return;
    if (!selectedProject || !selectableProjects.some((p) => p.projectId === selectedProject)) {
      setSelectedProject(selectableProjects[0].projectId);
    }
  }, [selectableProjects, selectedProject]);

  const loadTeamData = async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent ?? false;
    const selectedProjectData = projects.find((p) => p.projectId === selectedProject);
    const projectOrgId = selectedProjectData?.organizationId?.replace('local-', '') || '';
    if (!selectedProject) return;
    if (!silent) setLoading(true);
    try {
      type ProjectTeamRow = { owner_id?: string; members?: Array<any>; };
      let projectRow: ProjectTeamRow | null = null;

      // Prefer org-scoped read, but fallback to project_id-only to avoid stale org mismatches.
      if (projectOrgId) {
        const { data } = await supabase
          .from('projects')
          .select('owner_id, members')
          .eq('project_id', selectedProject)
          .eq('organization_id', projectOrgId)
          .maybeSingle();
        projectRow = (data as ProjectTeamRow | null);
      }

      if (!projectRow) {
        const { data } = await supabase
          .from('projects')
          .select('owner_id, members')
          .eq('project_id', selectedProject)
          .maybeSingle();
        projectRow = (data as ProjectTeamRow | null);
      }

      const ownerId = projectRow?.owner_id || selectedProjectData?.ownerId || null;
      // Prefer DB row only when fetch succeeded — avoid stale hook cache showing removed members.
      const membersFromProject = (
        projectRow != null
          ? (projectRow.members || [])
          : (selectedProjectData?.members || [])
      ) as Array<any>;
      setProjectOwnerId(ownerId);

      const [projectInvitations, profiles] = await Promise.all([
        projectOrgId
          ? getProjectInvitations(selectedProject, projectOrgId)
          : Promise.resolve([] as ProjectInvitation[]),
        getProjectMemberProfiles(selectedProject),
      ]);
      setInvitations(projectInvitations);
      const profileMap = new Map<string, ProjectMemberProfile>(
        profiles.map((profile) => [profile.userId, profile]),
      );

      const ownerOrgMember = ownerId
        ? (organization?.members || []).find((m) => m.userId === ownerId)
        : null;

      const assembledMembers: ProjectMember[] = [];
      if (ownerId) {
        const ownerProfile = profileMap.get(ownerId);
        const ownerEmail =
          ownerProfile?.email ||
          ownerOrgMember?.email ||
          (organization?.ownerId === ownerId ? organization.ownerEmail : '') ||
          (ownerId === user?.userId ? user.email : '');
        assembledMembers.push({
          userId: ownerId,
          email: ownerEmail,
          displayName: resolveMemberDisplayName(
            ownerId,
            ownerEmail,
            ownerProfile?.displayName,
            ownerOrgMember?.displayName,
            organization?.ownerId === ownerId ? organization.ownerName : null,
            ownerId === user?.userId ? user.displayName : null,
          ),
          photoURL:
            ownerProfile?.photoURL ||
            ownerOrgMember?.photoURL ||
            (ownerId === user?.userId ? (user.photoURL || '') : ''),
          role: 'owner',
          addedAt: ownerOrgMember?.joinedAt || new Date(),
        });
      }

      for (const member of membersFromProject) {
        const memberId = member?.userId || member?.user_id;
        if (!memberId || (ownerId && memberId === ownerId)) continue;
        const profile = profileMap.get(memberId);
        const orgMember = (organization?.members || []).find((m) => m.userId === memberId);
        const memberEmail = profile?.email || orgMember?.email || member.email || '';
        assembledMembers.push({
          userId: memberId,
          email: memberEmail,
          displayName: resolveMemberDisplayName(
            memberId,
            memberEmail,
            profile?.displayName,
            orgMember?.displayName,
            member.displayName,
            member.display_name,
          ),
          photoURL: profile?.photoURL || orgMember?.photoURL || member.photoURL || member.photo_url || '',
          role: (member.role || 'member') as ProjectMember['role'],
          addedAt: member.addedAt || member.added_at ? new Date(member.addedAt || member.added_at) : new Date(),
        });
      }

      setProjectMembers(assembledMembers);
    } catch (error) {
      console.error('Error loading team data:', error);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // Re-run only when the project being viewed (or org/user identity) changes.
  // We intentionally do NOT depend on the `projects` array reference: the
  // visibility-change handlers in useProjects and OrganizationContext silently
  // refetch when a tab regains focus, which would replace the `projects`
  // reference and otherwise loop this effect — flashing the team list back to
  // a loading state every time you switch windows. In-tab project edits stay
  // fresh via the realtime subscription effect above.
  useEffect(() => {
    loadTeamData();
  }, [selectedProject, organization?.organizationId, user?.organizationId, user?.userId]);

  const currentProject = projects.find((p) => p.projectId === selectedProject);
  const organizationMemberMap = new Map(
    (organization?.members || []).map((member) => [member.userId, member])
  );
  const allMembersMap = new Map<string, ProjectMember>();

  for (const member of projectMembers as Array<any>) {
    const memberUserId = member.userId || member.user_id;
    if (!memberUserId) continue;
    const orgMember = organizationMemberMap.get(memberUserId);
    const memberEmail =
      member.email ||
      orgMember?.email ||
      (organization && organization.ownerId === memberUserId ? organization.ownerEmail : '');
    allMembersMap.set(memberUserId, {
      ...member,
      userId: memberUserId,
      email: memberEmail,
      displayName: resolveMemberDisplayName(
        memberUserId,
        memberEmail,
        member.displayName,
        member.display_name,
        orgMember?.displayName,
        organization && organization.ownerId === memberUserId ? organization.ownerName : null,
      ),
      photoURL: member.photoURL || member.photo_url || orgMember?.photoURL || '',
      role: memberUserId === currentProject?.ownerId ? 'owner' : (member.role || 'member'),
      addedAt: member.addedAt || member.added_at || orgMember?.joinedAt || new Date(),
    });
  }

  const effectiveOwnerId = projectOwnerId || currentProject?.ownerId || null;
  if (effectiveOwnerId && !allMembersMap.has(effectiveOwnerId)) {
    const ownerFromOrg = organizationMemberMap.get(effectiveOwnerId);
    const ownerEmail =
      ownerFromOrg?.email ||
      (organization?.ownerId === effectiveOwnerId ? organization.ownerEmail : '') ||
      (effectiveOwnerId === user?.userId ? user.email : '');
    allMembersMap.set(effectiveOwnerId, {
      userId: effectiveOwnerId,
      email: ownerEmail,
      displayName: resolveMemberDisplayName(
        effectiveOwnerId,
        ownerEmail,
        ownerFromOrg?.displayName,
        organization?.ownerId === effectiveOwnerId ? organization.ownerName : null,
        effectiveOwnerId === user?.userId ? user.displayName : null,
      ),
      photoURL:
        ownerFromOrg?.photoURL ||
        (effectiveOwnerId === user?.userId ? (user.photoURL || '') : ''),
      role: 'owner',
      addedAt: ownerFromOrg?.joinedAt || new Date(),
    });
  }

  const allMembers = Array.from(allMembersMap.values());

  // Existing org members who aren't already on this project (for "Add member").
  const inProjectIds = new Set(allMembers.map((m) => m.userId));
  const availableToAdd = (organization?.members ?? []).filter(
    (m) => m.status !== 'removed'
      && m.userId !== effectiveOwnerId
      && !inProjectIds.has(m.userId)
      // An Org admin adds the people of their workspaces, and people who are in no workspace yet.
      && reachesPlaced(fence, placeScope.workspaceOf(m.userId)),
  );

  const pendingInvitations = invitations.filter(
    (inv) => inv.status === "pending"
  );
  // A long team, and a long list of invitations, are shown a page at a time (people: no day to choose).
  // Another project starts again at page 1. The figures above still count everybody.
  const memberPages = usePagedList(allMembers, { key: selectedProject, size: 25 });
  const invitationPages = usePagedList(pendingInvitations, { key: selectedProject });
  // Use effectiveOwnerId (from DB + project list) so project owner can always invite
  const isProjectOwner = !!user?.userId && effectiveOwnerId === user.userId;
  /** Project admins manage THIS project's people only (invite, add, remove, roles). */
  const isProjectAdmin = !!user?.userId && allMembers.some(
    (m) => m.userId === user.userId && m.role === 'admin',
  );
  const canManageMembers = isProjectOwner || isAdmin || isProjectAdmin;
  // Taking somebody out of the whole organisation: an Org admin only by the owner.
  const mayRemoveFromOrg = !!removeMemberId && canRemoveFromOrganization(
    runner, { userId: removeMemberId, role: orgRoleOf(removeMemberId) ?? undefined }, organization?.ownerId,
  );

  const handleAddMember = async () => {
    if (!selectedProject || !organization || !addUserId) {
      toast.error('Pick a teammate to add');
      return;
    }
    setAddBusy(true);
    try {
      await upsertProjectMember(selectedProject, organization.organizationId, addUserId, addRole);
      setOpenAddMember(false);
      setAddUserId('');
      setAddRole('member');
      await loadTeamData();
      toast.success('Member added to project');
    } catch (err) {
      toast.error(publicMessage(err, 'Failed to add member'));
    } finally {
      setAddBusy(false);
    }
  };

  const handleChangeProjectRole = async (userId: string, role: ProjectRole) => {
    if (!selectedProject || !organization) return;
    setRoleBusyUserId(userId);
    try {
      await upsertProjectMember(selectedProject, organization.organizationId, userId, role);
      await loadTeamData();
    } catch (err) {
      toast.error(publicMessage(err, 'Failed to change project role'));
    } finally {
      setRoleBusyUserId(null);
    }
  };

  const handleRemoveMember = async (member: ProjectMember, unassignTasks: boolean) => {
    if (!selectedProject) return;
    if (!canManageMembers) {
      toast.error('Only the project owner, a project admin or an Org admin can remove people.');
      return;
    }

    try {
      // The owner, Org admins, the project's owner and project admins (261_admin_powers.sql).
      await removeProjectMember({
        projectId: selectedProject,
        userId: member.userId,
        email: member.email,
        unassignTasks,
      });

      // Optimistically update local state so the removed member disappears immediately.
      setProjectMembers((prev) =>
        prev.filter((m) => m.userId !== member.userId),
      );

      void recordAuditEvent(
        organization?.organizationId ?? null,
        { userId: user?.userId ?? null, displayName: user?.displayName ?? null },
        {
          action: 'member_removed',
          targetType: 'user',
          targetId: member.userId,
          targetLabel: member.displayName ?? member.email ?? null,
          metadata: { projectId: selectedProject, unassignTasks },
        },
      );

      await refreshProjects();
      await refreshOrganization();
      await loadTeamData();
    } catch (error) {
      setInfoDialog({
        open: true,
        title: "Failed to Remove Member",
        message: publicMessage(error, "Something went wrong while removing the member."),
      });
    }
  };


  /** Put one person in a workspace, or take them out of every workspace (null). The owner and Org admins. */
  const placeInWorkspace = async (member: ProjectMember, workspaceId: string | null) => {
    try {
      await placeScope.assign(member.userId, workspaceId);
      const name = (allWorkspaces ?? []).find((w) => w.workspaceId === workspaceId)?.name;
      toast.success(name ? `${member.displayName} moved to ${name}` : `${member.displayName} is no longer in a workspace`);
    } catch (err) {
      toast.error(publicMessage(err, 'Could not change the workspace. Try again.'));
    }
  };

  /** Remove from the whole organization: every project, task, invitation. */
  const handleRemoveFromOrganization = async (member: ProjectMember) => {
    if (!organization) return;
    try {
      const summary = await removeOrganizationMember(organization.organizationId, member.userId);
      setProjectMembers((prev) => prev.filter((m) => m.userId !== member.userId));
      void recordAuditEvent(
        organization.organizationId,
        { userId: user?.userId ?? null, displayName: user?.displayName ?? null },
        {
          action: 'member_removed',
          targetType: 'user',
          targetId: member.userId,
          targetLabel: member.displayName ?? member.email ?? null,
          metadata: { scope: 'organization', ...summary },
        },
      );
      toast.success(
        `${member.displayName} was removed from the organization and ${summary.projects} project${summary.projects === 1 ? '' : 's'}`,
      );
      await refreshProjects();
      await refreshOrganization();
      await loadTeamData();
    } catch (err) {
      toast.error(publicMessage(err, 'Failed to remove member'));
    }
  };

  const handleInvite = async () => {
    if (!user || !selectedProject || !currentProject || !inviteEmail.trim()) return;
    if (!canManageMembers) {
      toast.error('Only the project owner or a project admin can invite members.');
      return;
    }

    // Allow comma- / newline- / semicolon-separated emails so the inviter can
    // bulk-invite the whole crew in one go.
    const rawList = inviteEmail
      .split(/[\s,;]+/)
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    // Dedupe + basic email-shape filter
    const emails = Array.from(new Set(rawList)).filter((e) =>
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),
    );

    if (emails.length === 0) {
      setInfoDialog({
        open: true,
        title: 'No valid emails',
        message:
          'Enter one or more email addresses separated by spaces, commas, or new lines.',
      });
      return;
    }

    const selfEmail = user.email?.toLowerCase().trim() ?? '';
    const filtered = emails.filter((e) => e !== selfEmail);
    if (filtered.length === 0) {
      setInfoDialog({
        open: true,
        title: 'Invalid Action',
        message: 'You cannot invite yourself.',
      });
      return;
    }

    const projectOrgId = (currentProject?.organizationId || '').replace('local-', '');
    if (!projectOrgId) return;

    // Do the people being invited fit in the plan's seats? The whole batch is counted, and the
    // database counts the team (every project of it), not this one project.
    const limitCheck = await checkTeamMemberLimit(
      user.userId,
      filtered,
      organization?.organizationId,
    );
    if (!limitCheck.allowed) {
      setLimitModal({ open: true, message: limitCheck.message, max: limitCheck.max ?? null });
      return;
    }

    setSending(true);
    const sentTo: string[] = [];
    const failed: { email: string; reason: string }[] = [];
    const manualLinks: { email: string; link: string; reason: string }[] = [];

    // Somebody who is not the owner never sends an admin of the whole team (the database refuses it too).
    const { teamRole, projectRole } = rolesFor(inviteChoice, isOwner);

    try {
      // Sequential — gives each createInvitation a clean turn for RLS / DB writes.
      for (const email of filtered) {
        try {
          const invitation = await createInvitation(
            selectedProject, currentProject.name, user.userId,
            user.displayName, user.email, projectOrgId,
            {
              projectId: selectedProject, inviteeEmail: email,
              role: projectRole, orgRole: teamRole,
            },
          );
          setInvitations((prev) => [invitation, ...prev]);
          const inviteLink = `${window.location.origin}/accept-invite/${invitation.token}`;
          const emailResult = await sendInvitationEmail({
            toEmail: email, inviterName: user.displayName,
            projectName: currentProject.name, inviteLink, role: projectRole, teamRole,
          });
          if (emailResult.ok) {
            sentTo.push(email);
          } else {
            const oAuthHint =
              emailResult.status === 412
                ? `\n${getInvitationEmailFailureHint(emailResult)}`
                : '';
            const serverHint = emailResult.text ? `\nServer: ${emailResult.text}` : '';
            manualLinks.push({
              email,
              link: inviteLink,
              reason: `${oAuthHint}${serverHint}`.trim() || 'Email send failed',
            });
          }
        } catch (perEmailErr) {
          failed.push({
            email,
            reason: publicMessage(perEmailErr, 'unknown error'),
          });
        }
      }

      setInviteEmail('');
      setShowInviteModal(false);

      // Summarize the batch in one dialog
      const lines: string[] = [];
      if (sentTo.length > 0) {
        lines.push(`✅ Sent to ${sentTo.length}: ${sentTo.join(', ')}`);
      }
      if (manualLinks.length > 0) {
        lines.push(
          `⚠️ ${manualLinks.length} invite(s) created but email didn't send. Share these links manually:`,
        );
        manualLinks.forEach((m) => lines.push(`• ${m.email}\n  ${m.link}`));
      }
      if (failed.length > 0) {
        lines.push(`❌ ${failed.length} failed:`);
        failed.forEach((f) => lines.push(`• ${f.email} — ${f.reason}`));
      }

      setInfoDialog({
        open: true,
        title:
          failed.length === 0 && manualLinks.length === 0
            ? 'Invitations Sent'
            : 'Invitations Processed',
        message: lines.join('\n\n'),
      });
    } catch (error) {
      console.error('Error sending invitation:', error);
      setInfoDialog({
        open: true,
        title: 'Invitation Failed',
        message: 'Failed to send invitations. Please try again.',
      });
    } finally {
      setSending(false);
      readPlan();
    }
  };

  const handleCancelInvitation = async (invitationId: string) => {
    if (!canManageMembers) {
      toast.error('Only the project owner or a project admin can manage invitations.');
      return;
    }

    const projectOrgId = (currentProject?.organizationId || '').replace('local-', '');
    if (!projectOrgId) return;
    try {
      await cancelInvitation(invitationId, projectOrgId);
      setInvitations((prev) =>
        prev.map((inv) => inv.invitationId === invitationId ? { ...inv, status: 'expired' } : inv)
      );
    } catch (error) {
      console.error('Error cancelling invitation:', error);
    }
  };

  const copyInviteLink = async (token: string, invitationId: string) => {
    const link = `${window.location.origin}/accept-invite/${token}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(invitationId);
      setTimeout(() => setCopiedLink(null), 3000);
    } catch (err) {
      console.error('copyInviteLink: clipboard write failed', err);
      toast.error(
        'Could not copy the invite link. Copy it manually or check browser permissions.',
      );
    }
  };

  // Shown only when the plan does not open team work.
  if (!canUseTeam) {
    return (
      <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <AppHeader left={<span className="text-sm font-semibold">Team</span>} />
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
            <PageHeader title="Team" description="Manage your team members and their roles" />
            <div className="flex flex-col items-center gap-1 rounded-lg border border-border px-4 py-16 text-center">
              <Lock className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
              <h2 className="text-sm font-medium text-foreground">Team Collaboration</h2>
              <p className="max-w-md text-xs text-muted-foreground">
                Invite team members, assign roles, and collaborate on projects together.
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                Available on Basic plan and above (3 members on Basic, 10 on Advanced)
              </p>
              <Button className="mt-3" onClick={() => navigate('/pricing')}>
                Upgrade to Basic or Advanced
              </Button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <AppHeader left={<span className="text-sm font-semibold">Team</span>} />
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
          <PageHeader
            title="Team"
            description={
              canManageMembers && selectedProject
                ? "You can invite people to this project by email and manage their roles."
                : "Manage your team members and their roles"
            }
            actions={
              <>
                <Select value={selectedProject} onValueChange={setSelectedProject}>
                  <SelectTrigger className="w-full sm:w-52" aria-label="Select project">
                    <SelectValue placeholder="Select project" />
                  </SelectTrigger>
                  <SelectContent>
                    {selectableProjects.map((project) => (
                      <SelectItem key={project.projectId} value={project.projectId}>
                        {project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  onClick={() => { setAddUserId(''); setAddRole('member'); setOpenAddMember(true); }}
                  disabled={!selectedProject || !canManageMembers}
                  title="Add an existing teammate to this project"
                >
                  Add Member
                </Button>
                {mayInvite && (
                  <Button
                    onClick={() => setShowInviteModal(true)}
                    disabled={!selectedProject || !canManageMembers}
                    title={!canManageMembers ? "Only the project owner or a project admin can invite" : "Invite people to this project by email"}
                  >
                    <UserPlus aria-hidden />
                    Invite Member
                  </Button>
                )}
              </>
            }
          />

          {/* The seats of the team's plan. Nothing is shown while the plan is not known. */}
          <SeatsCard
            plan={plan}
            canManage={isOwner}
            seatPrice={priceText(pricing.currencySymbol, seatPrice)}
            buying={addSeatLoading}
            onBuySeat={() => void buySeat()}
          />

          <StatStrip
            items={[
              { label: 'Total Members', value: allMembers.length },
              {
                label: 'Admins',
                value: allMembers.filter((m) => m.role === 'admin' || m.role === 'owner').length,
              },
              { label: 'Pending Invites', value: pendingInvitations.length ?? 0 },
            ]}
          />

          <section className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">Team Members</h2>
            <div className="overflow-hidden rounded-lg border border-border">
              {!selectedProject ? (
                <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
                  <Users className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
                  <p className="text-sm font-medium">Select a project to view team members</p>
                </div>
              ) : loading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading team members" />
                </div>
              ) : allMembers.length === 0 ? (
                <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
                  <Users className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
                  <p className="text-sm font-medium">No team members yet</p>
                </div>
              ) : (
                <ActivityPaged pages={memberPages} what={MEMBER_PAGE_WORDS} dayPicker={false}>
                  <div className="overflow-x-auto">
                    {isOwner && orgAccess && !orgAccess.ready && (
                      <p role="status" className="border-b border-border bg-warning-soft px-4 py-2 text-sm text-warning-soft-foreground">
                        Choosing which pages one person sees is not switched on yet.{' '}
                        <SetupHint other="">Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.</SetupHint>
                      </p>
                    )}
                    <table className="w-full min-w-[760px] text-left text-sm" aria-label="Team members">
                      <thead>
                        <tr className="h-10 border-b border-border bg-surface-2 text-xs text-muted-foreground">
                          <th scope="col" className="px-4 font-medium">Member</th>
                          <th scope="col" className="px-4 font-medium">Email</th>
                          <th scope="col" className="px-4 font-medium">Role</th>
                          {showWorkspaceColumn && <th scope="col" className="px-4 font-medium">Workspace</th>}
                          <th scope="col" className="px-4 text-right font-medium">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {memberPages.shown.map((member) => {
                          const isSelf = member.userId === user?.userId;
                          const isOwnerRow = member.role === 'owner';
                          const inOrg = !!organization && (organization.members ?? []).some((m) => m.userId === member.userId);
                          // An Org admin changes the people of their own workspaces only (268, 272): somebody of another workspace is shown, not changed.
                          const ofAnotherWorkspace = !reachesPlaced(fence, placeScope.workspaceOf(member.userId));
                          const roleChoices = inOrg && !ofAnotherWorkspace
                            ? orgRoleChoices(runner, { userId: member.userId, role: orgRoleOf(member.userId) ?? undefined }, organization?.ownerId)
                            : null;
                          const canSetOrgRole = roleChoices !== null;
                          return (
                            <tr
                              key={member.userId}
                              className="border-b border-border/60 transition-colors last:border-0 hover:bg-surface-2"
                            >
                              <td className="px-4 py-2.5">
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <Avatar className="h-7 w-7 shrink-0">
                                    <AvatarImage src={member.photoURL} alt="" />
                                    <AvatarFallback className="text-xs font-semibold">
                                      {member.displayName.charAt(0).toUpperCase() || 'T'}
                                    </AvatarFallback>
                                  </Avatar>
                                  <p className="max-w-[16rem] truncate font-medium text-foreground">
                                    {member.displayName}
                                    {isSelf && (
                                      <span className="ml-1.5 text-xs font-normal text-muted-foreground">(You)</span>
                                    )}
                                  </p>
                                  {isOwnerRow && <span className={ROLE_TAG}>Owner</span>}
                                </div>
                              </td>
                              <td className="px-4 py-2.5 text-muted-foreground">
                                {member.email ? (
                                  <p className="max-w-[18rem] truncate">{member.email}</p>
                                ) : null}
                              </td>
                              <td className="px-4 py-2.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  {roleChoices && organization ? (
                                    <MemberRoleSelect
                                      userId={member.userId}
                                      organization={organization}
                                      choices={roleChoices}
                                      onChanged={refreshOrganization}
                                    />
                                  ) : (
                                    // The owner is already tagged next to their name.
                                    !isOwnerRow && getRoleBadge(member.role)
                                  )}

                                  {/* Which pages this one person sees: the owner chooses, for a member, an admin or a viewer. An admin
                                      may open it for a member or a viewer, to set only the switches the admin has themselves. */}
                                  {canSetOrgRole && organization && orgAccess?.ready && orgRoleOf(member.userId)
                                    && (isOwner || (orgRoleOf(member.userId) !== 'admin' && member.userId !== user?.userId && mayGive.length > 0)) && (() => {
                                    const asAdmin = orgRoleOf(member.userId) === 'admin';
                                    const asViewer = orgRoleOf(member.userId) === 'viewer';
                                    const rows = orgAccess.byUser[member.userId];
                                    return (
                                      <Button
                                        type="button" variant="outline" size="sm" className={ROW_SELECT}
                                        aria-label={`Pages of ${member.displayName || member.email || 'this person'}`}
                                        title={asViewer ? "Choose Messages and the AI for this viewer" : "Choose which pages this person sees and can use"}
                                        onClick={() => setPagesOf({ userId: member.userId, name: member.displayName || member.email || 'This person', admin: asAdmin, viewer: asViewer })}
                                      >
                                        <LayoutGrid aria-hidden />
                                        {asViewer ? 'Messages and AI' : hasOwnPages(rows) ? `Pages: ${pagesOn(pagesFor(rows, { admin: asAdmin }))} on` : asAdmin ? 'Pages: all' : 'Pages: standard'}
                                      </Button>
                                    );
                                  })()}

                                  {/* Per-project role (separate from the org-wide role). */}
                                  {canManageMembers && !isOwnerRow && !isSelf && (
                                    <RoleSelect
                                      value={member.role}
                                      onValueChange={(v) => void handleChangeProjectRole(member.userId, v as ProjectRole)}
                                    >
                                      <RoleSelectTrigger
                                        className={cn(ROW_SELECT, 'w-40')}
                                        aria-label="Role in this project"
                                        title="Role in this project only — a project admin manages this project's people"
                                      >
                                        {roleBusyUserId === member.userId
                                          ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                          : <RoleSelectValue />}
                                      </RoleSelectTrigger>
                                      <RoleSelectContent>
                                        <RoleSelectItem value="admin">Project admin</RoleSelectItem>
                                        <RoleSelectItem value="member">Project member</RoleSelectItem>
                                        <RoleSelectItem value="viewer">Project viewer</RoleSelectItem>
                                      </RoleSelectContent>
                                    </RoleSelect>
                                  )}
                                </div>
                              </td>
                              {showWorkspaceColumn && (
                                <td className="px-4 py-2.5">
                                  {inOrg ? (() => {
                                    const placedIn = placeScope.workspaceOf(member.userId);
                                    const rowRole = orgRoleOf(member.userId) ?? undefined;
                                    // Only the owner places an Org admin, and an Org admin places people in their own workspaces.
                                    const mayPlace = canPlacePerson(runner, { userId: member.userId, role: rowRole }) && reachesPlaced(fence, placedIn);
                                    return mayPlace ? (
                                      <>
                                        <PersonWorkspaceSelect
                                          name={member.displayName || member.email || 'this person'}
                                          value={placedIn}
                                          workspaces={allWorkspaces ?? []}
                                          onChange={(workspaceId) => void placeInWorkspace(member, workspaceId)}
                                        />
                                        {isOwner && rowRole === 'admin' && (adminGiven ? (
                                          <AdminWorkspaces
                                            name={member.displayName || member.email || 'this person'}
                                            workspaces={allWorkspaces ?? []}
                                            home={placedIn}
                                            given={adminGiven.filter((g) => g.userId === member.userId).map((g) => g.workspaceId)}
                                            onSave={(workspaceIds) => saveAdminWorkspaces(member, workspaceIds)}
                                          />
                                        ) : (
                                          <p className="mt-1 max-w-40 text-xs text-muted-foreground">
                                            {placedIn ? 'Org admin of this workspace only.' : 'Sees every workspace until you choose one.'}
                                          </p>
                                        ))}
                                      </>
                                    ) : (
                                      <span className="text-xs text-muted-foreground">
                                        {placedIn
                                          ? (allWorkspaces ?? []).find((w) => w.workspaceId === placedIn)?.name ?? 'Another workspace'
                                          : 'No workspace'}
                                      </span>
                                    );
                                  })() : null}
                                </td>
                              )}
                              <td className="px-4 py-2.5">
                                <div className="flex items-center justify-end gap-1">
                                  {/* Message / call this person only (never on your own row). */}
                                  <MemberContactActions
                                    member={{
                                      userId: member.userId,
                                      displayName: member.displayName,
                                      email: member.email,
                                      photoURL: member.photoURL,
                                    }}
                                    currentUserId={user?.userId}
                                    organizationId={
                                      currentProject?.organizationId ?? organization?.organizationId ?? null
                                    }
                                  />

                                  {/* Move to the right project - for people added to the wrong one */}
                                  {canMovePersonBetweenProjects(runner, isProjectOwner) && member.role !== "owner" && !isSelf && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className={ROW_ICON_BUTTON}
                                      aria-label={`Move ${member.displayName} to another project`}
                                      title="Move to another project"
                                      onClick={() => setMoveMember(member)}
                                    >
                                      <ArrowRightLeft aria-hidden />
                                    </Button>
                                  )}

                                  {/* Remove button - hide for owner */}
                                  {canManageMembers && member.role !== "owner"
                                    && member.userId !== user?.userId && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      aria-label={`Remove ${member.displayName} from this project`}
                                      title="Remove from project"
                                      className={cn(ROW_ICON_BUTTON, DANGER_ICON_BUTTON)}
                                      onClick={() => setRemoveMemberId(member.userId)}
                                    >
                                      <Trash2 aria-hidden />
                                    </Button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </ActivityPaged>
              )}
            </div>
          </section>

          {pendingInvitations.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="text-base font-semibold">Pending Invitations</h2>
              <ActivityPaged pages={invitationPages} what={INVITATION_PAGE_WORDS} dayPicker={false} className="overflow-hidden rounded-lg border border-border">
                <ul>
                  {invitationPages.shown.map((invitation) => (
                    <li
                      key={invitation.invitationId}
                      className="flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border/60 px-4 py-2 text-sm transition-colors last:border-0 hover:bg-surface-2"
                    >
                      <div className="min-w-0 flex-1 basis-52">
                        <p className="truncate font-medium text-foreground">{invitation.inviteeEmail}</p>
                        <p className="flex items-center gap-1 text-xs text-muted-foreground">
                          <Clock className="h-3 w-3 shrink-0" aria-hidden />
                          <span className="truncate">
                            Expires {INVITATION_DATE_FORMATTER.format(new Date(invitation.expiresAt))}
                          </span>
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {getRoleBadge(invitation.role)}
                        <StatusPill tone="warning">Pending</StatusPill>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className={ROW_ICON_BUTTON}
                            aria-label={`Copy invitation link for ${invitation.inviteeEmail}`}
                            title="Copy invitation link"
                            onClick={() => copyInviteLink(invitation.token, invitation.invitationId)}
                          >
                            {copiedLink === invitation.invitationId
                              ? <Check className="text-success" aria-hidden />
                              : <Copy aria-hidden />}
                          </Button>
                          {canManageMembers && (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Cancel invitation for ${invitation.inviteeEmail}`}
                              title="Cancel invitation"
                              className={cn(ROW_ICON_BUTTON, DANGER_ICON_BUTTON)}
                              onClick={() => setCancelInviteId(invitation.invitationId)}
                            >
                              <X aria-hidden />
                            </Button>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </ActivityPaged>
            </section>
          )}
        </div>
      </div>

      {/* Add an existing teammate to this project (no email). */}
      <Dialog open={openAddMember} onOpenChange={(o) => { if (!addBusy) setOpenAddMember(o); }}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Add a member to this project</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-sm text-muted-foreground">
              Add an existing teammate to{' '}
              <strong className="text-foreground">{currentProject?.name ?? 'this project'}</strong>{' '}
              and set their project role.
            </p>
            <div>
              <Label className="text-xs">Member</Label>
              <RoleSelect value={addUserId} onValueChange={setAddUserId}>
                <RoleSelectTrigger><RoleSelectValue placeholder="Pick a teammate" /></RoleSelectTrigger>
                <RoleSelectContent>
                  {availableToAdd.length === 0 ? (
                    <div className="px-2 py-1.5 text-sm text-muted-foreground">
                      Everyone in the org is already on this project.
                    </div>
                  ) : availableToAdd.map((m) => (
                    <RoleSelectItem key={m.userId} value={m.userId}>
                      {m.displayName || m.email}
                    </RoleSelectItem>
                  ))}
                </RoleSelectContent>
              </RoleSelect>
            </div>
            <div>
              <Label className="text-xs">Project role</Label>
              <RoleSelect value={addRole} onValueChange={(v) => setAddRole(v as ProjectRole)}>
                <RoleSelectTrigger><RoleSelectValue /></RoleSelectTrigger>
                <RoleSelectContent>
                  <RoleSelectItem value="admin">Admin</RoleSelectItem>
                  <RoleSelectItem value="member">Member</RoleSelectItem>
                  <RoleSelectItem value="viewer">Viewer</RoleSelectItem>
                </RoleSelectContent>
              </RoleSelect>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpenAddMember(false)} disabled={addBusy}>Cancel</Button>
            <Button onClick={handleAddMember} disabled={addBusy || !addUserId}>
              {addBusy && <Loader2 className="animate-spin" aria-hidden />}
              Add to project
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showInviteModal} onOpenChange={setShowInviteModal}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Invite Team Member(s)</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email address(es)</Label>
              <Textarea
                id="email"
                placeholder={"alice@example.com\nbob@example.com, carol@example.com"}
                rows={3}
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Separate multiple invitees with commas, spaces, or new lines. Everyone gets the role you pick below.
              </p>
              {inviteEmail.trim() && inviteEmail.toLowerCase().trim() === user?.email?.toLowerCase().trim() && (
                <p className="mt-1 flex items-center gap-1 text-xs text-destructive">
                  <XCircle className="h-3 w-3" aria-hidden />You cannot invite yourself
                </p>
              )}
            </div>
            <InviteRolePicker isOwner={isOwner} value={inviteChoice} onChange={setInviteChoice} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowInviteModal(false)}>Cancel</Button>
            <Button
              onClick={handleInvite}
              disabled={!inviteEmail.trim() || sending || inviteEmail.toLowerCase().trim() === user?.email?.toLowerCase().trim()}
            >
              {sending ? <><Loader2 className="animate-spin" aria-hidden />Sending...</> : 'Send Invite'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {organization && (
        <MemberPagesDialog
          member={pagesOf} organizationId={organization.organizationId} access={pagesOf ? orgAccess?.byUser[pagesOf.userId] : undefined}
          grantedBy={user?.userId} hasFeature={hasFeature}
          editor={isOwner ? 'owner' : 'admin'} mayGive={mayGive}
          onOpenChange={(open) => { if (!open) setPagesOf(null); }}
          onSaved={(next) => {
            const id = pagesOf?.userId;
            if (!id) return;
            setOrgAccess((old) => {
              if (!old) return old;
              const byUser = { ...old.byUser };
              if (next) byUser[id] = next; else delete byUser[id];
              return { ...old, byUser };
            });
          }}
        />
      )}

      <AlertDialog
        open={infoDialog.open}
        onOpenChange={(open) =>
          setInfoDialog((prev) => ({ ...prev, open }))
        }
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{infoDialog.title}</AlertDialogTitle>
            <AlertDialogDescription className="whitespace-pre-line break-words">
              {infoDialog.message}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              onClick={() =>
                setInfoDialog({ open: false, title: "", message: "" })
              }
            >
              OK
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>


      <AlertDialog
        open={!!cancelInviteId}
        onOpenChange={() => setCancelInviteId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel Invitation?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to cancel this invitation?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setCancelInviteId(null)}>
              No
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (cancelInviteId) {
                  await handleCancelInvitation(cancelInviteId);
                  setCancelInviteId(null);
                }
              }}
            >
              Yes, Cancel
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={limitModal.open}
        onOpenChange={(open) => setLimitModal((p) => ({ ...p, open }))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Team member limit reached</AlertDialogTitle>
            <AlertDialogDescription>
              {limitModal.message}
              {currentTier === 'basic' && limitModal.max === 3 && (
                <span className="block mt-2 text-sm">Upgrade to Advanced for up to 10 team members.</span>
              )}
              {(currentTier === 'advanced' || currentTier === 'premium') && (
                <span className="block mt-2 text-sm">
                  Add more seats for {priceText(pricing.currencySymbol, seatPrice)} for each person a month.
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setLimitModal({ open: false, message: '', max: null })}>
              Close
            </AlertDialogCancel>
            {currentTier === 'basic' && limitModal.max === 3 && (
              <AlertDialogAction onClick={() => { setLimitModal({ open: false, message: '', max: null }); navigate('/pricing'); }}>
                Upgrade to Advanced
              </AlertDialogAction>
            )}
            {isOwner && (currentTier === 'advanced' || currentTier === 'premium') && (
              <AlertDialogAction
                disabled={addSeatLoading}
                onClick={() => { setLimitModal({ open: false, message: '', max: null }); void buySeat(); }}
              >
                {addSeatLoading ? <><Loader2 className="animate-spin" aria-hidden />Processing...</> : `Add a seat: ${priceText(pricing.currencySymbol, seatPrice)} a month`}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {moveMember && organization && selectedProject && moveMember.role !== 'owner' && (
        <MoveMemberDialog
          open={!!moveMember}
          onOpenChange={(o) => !o && setMoveMember(null)}
          member={{
            userId: moveMember.userId,
            email: moveMember.email,
            displayName: moveMember.displayName,
            role: moveMember.role,
          }}
          currentProjectId={selectedProject}
          organizationId={organization.organizationId}
          projects={projects}
          onMoved={() => {
            void refreshProjects();
            void refreshOrganization();
            void loadTeamData();
          }}
        />
      )}

      <AlertDialog
        open={!!removeMemberId}
        onOpenChange={() => setRemoveMemberId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Team Member?</AlertDialogTitle>
            <AlertDialogDescription>
              {canManageMembers
                ? 'Remove them from this project only (choose whether their tasks stay assigned), or from the whole organization.'
                : 'Remove them from the whole organization.'}
              {mayRemoveFromOrg && ' Removing from the organization takes away access to every project, unassigns their tasks and cancels their invitations. Projects they own move to the organization owner.'}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <AlertDialogFooter className="flex-wrap gap-2">
            <AlertDialogCancel onClick={() => setRemoveMemberId(null)}>
              Cancel
            </AlertDialogCancel>

            {mayRemoveFromOrg && (
              <Button
                variant="outline"
                className="border-destructive/30 text-destructive hover:bg-destructive-soft hover:text-destructive"
                onClick={async () => {
                  if (removeMemberId) {
                    const member = allMembers.find((m) => m.userId === removeMemberId);
                    if (member) await handleRemoveFromOrganization(member);
                    setRemoveMemberId(null);
                  }
                }}
              >
                Remove from organization
              </Button>
            )}

            {canManageMembers && (
            <Button
              variant="outline"
              onClick={async () => {
                if (removeMemberId) {
                  const member = allMembers.find((m) => m.userId === removeMemberId);
                  if (member) await handleRemoveMember(member, false);
                  setRemoveMemberId(null);
                }
              }}
            >
              Remove from project (keep tasks)
            </Button>
            )}

            {canManageMembers && (
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (removeMemberId) {
                  const member = allMembers.find((m) => m.userId === removeMemberId);
                  if (member) await handleRemoveMember(member, true);
                  setRemoveMemberId(null);
                }
              }}
            >
              Remove from project & unassign
            </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
};

export default Team;
