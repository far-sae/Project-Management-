import { CreditsChip } from '@/components/credits/CreditsChip';
import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  CheckSquare,
  Users,
  UserCheck,
  Calendar,
  BarChart3,
  CalendarClock,
  Settings,
  LogOut,
  CreditCard,
  Shield,
  GanttChartSquare,
  Lock,
  Unlock,
  Inbox,
  Star,
  Activity,
  Sparkles,
  ChevronUp,
  ChevronDown,
  Menu,
  X,
  TrendingUp,
  FolderKanban,
  Handshake,
  Phone,
  Mail,
  Megaphone,
  UserSearch,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { isAppOwner } from '@/lib/app-owner';
import { useOrganization } from '@/context/OrganizationContext';
import { ACCESS_AREAS, aiMenuOpen, type AccessArea } from '@/lib/memberAccess';
import { useSubscription } from '@/context/SubscriptionContext';
import type { PageKey } from '@/lib/pageCatalog';
import { useProjectChrome } from '@/context/ProjectChromeContext';
import { useProjects } from '@/hooks/useProjects';
import {
  ALL_WORKSPACES_ID,
  useSelectedWorkspace,
} from '@/hooks/useSelectedWorkspace';
import { usePinnedProjects } from '@/hooks/usePinnedProjects';
import { resolveWorkspaceMenu } from '@/lib/workspaceScope';
import { managedProjects } from '@/lib/projectManagers';
import { usePartOpen } from '@/hooks/usePartOpen';
import { QuickMenu } from './QuickMenu';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { ThemeQuickToggle } from './ThemeQuickToggle';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { TaskCalendarLogo } from '@/components/brand/TaskCalendarLogo';
import {
  isProjectLockUnlockedInSession,
  clearProjectLockUnlockedInSession,
} from '@/lib/projectLockPin';
import { toast } from 'sonner';
import { HeaderClock } from '@/components/time/HeaderClock';

const QUICK_ITEMS_FULL = [
  { icon: FolderKanban, label: 'Project Management', href: '/dashboard', page: 'dashboard' as PageKey },
  { icon: TrendingUp, label: 'Projects analytics', href: '/dashboard/projects', page: 'projects_analytics' as PageKey },
  { icon: CheckSquare, label: 'My Tasks', href: '/tasks', page: 'my_tasks' as PageKey },
  { icon: Inbox, label: 'Inbox', href: '/inbox', page: 'inbox' as PageKey },
  // Searching for new people to reach (People Data Labs). Where leads come from, so it stands before the
  // CRM and not inside it. It spends credits: the owner and admins only (it is not in
  // AREA_OF_HREF, so no member is given it), where the CRM is shown.
  { icon: UserSearch, label: 'Find leads', href: '/find-leads', feature: 'crm' as const, page: 'crm' as PageKey },
  { icon: Handshake, label: 'CRM', href: '/crm', feature: 'crm' as const, page: 'crm' as PageKey },
  // A person's own booking page, the meetings booked on it and what happened. Its own page, right after the CRM
  // (it was a tab inside it). The owner gives it to one person on the Team page ('booking' in AREA_OF_HREF); in a
  // workspace's menu setting it goes with the CRM, like Calls and Email.
  { icon: CalendarClock, label: 'Booking', href: '/booking', feature: 'crm' as const, page: 'crm' as PageKey },
  // Calling and bulk email work on the CRM's leads; each has its own page here. Both go with
  // the CRM in a workspace's menu setting: where the CRM is shown, they are shown.
  { icon: Phone, label: 'Calls', href: '/calls', feature: 'crm' as const, page: 'crm' as PageKey },
  { icon: Mail, label: 'Email', href: '/email', feature: 'email_campaigns' as const, page: 'crm' as PageKey },
  // Posting to every social platform from one place. Like Calls and Email it goes with the CRM
  // in a workspace's menu setting; it needs no plan feature of its own.
  { icon: Megaphone, label: 'Social', href: '/social', page: 'crm' as PageKey },
  { icon: Calendar, label: 'Calendar', href: '/calendar', page: 'calendar' as PageKey },
  { icon: Activity, label: 'Workload', href: '/workload', page: 'workload' as PageKey },
  { icon: BarChart3, label: 'Reports', href: '/reports', page: 'reports' as PageKey },
  { icon: Users, label: 'Team', href: '/team', feature: 'team_collaboration' as const, page: 'team' as PageKey },
];

// HR: one item for everybody who works in the team, whatever the role or the workspace's
// menu. The owner and the people given HR (Team page) see all of HR there; everybody else
// sees only their own hours, leave, payslips, documents and expenses ("Me"), which can never
// be closed. See src/pages/HrEntry.tsx.
const HR_ITEM = { icon: UserCheck, label: 'HR', href: '/hr', page: 'my_hr' as PageKey };

// Which of the owner's per-person choices (Team page, "Pages") opens which menu item.
const AREA_OF_HREF: Record<string, AccessArea> = {
  '/dashboard': 'dashboard', '/dashboard/projects': 'projects_analytics', '/inbox': 'inbox', '/crm': 'crm', '/booking': 'booking', '/calls': 'calls',
  '/email': 'email', '/social': 'social', '/workload': 'workload', '/reports': 'reports',
};

// Members get a deliberately small surface: just the personal-productivity
// pages. No Dashboard / Inbox / Reports — those are admin/owner views.
const QUICK_ITEMS_MEMBER = [
  { icon: CheckSquare, label: 'My Tasks', href: '/tasks', page: 'my_tasks' as PageKey },
  { icon: Calendar, label: 'Calendar', href: '/calendar', page: 'calendar' as PageKey },
  { icon: Activity, label: 'Workload', href: '/workload', page: 'workload' as PageKey },
];

// Viewers are read-only observers (clients, auditors). They don't get tasks
// assigned, don't clock in, don't have a workload. Just Calendar to see what's
// scheduled — the project list in the sidebar handles browsing.
const QUICK_ITEMS_VIEWER = [
  { icon: Calendar, label: 'Calendar', href: '/calendar', page: 'calendar' as PageKey },
];

export const Sidebar: React.FC = () => {
  const { project } = useProjectChrome();
  const { user, signOut } = useAuth();
  const { trialInfo, hasFeature } = useSubscription();
  const {
    isAdmin: isOrgAdminOrOwner, isViewer, isOwner: isOrgOwner, areaLevel, canAccessPage,
  } = useOrganization();
  // The pages the owner switched on for this member (Team page, "Pages"), as one word
  // that changes when the choice does.
  const givenPages = isOrgAdminOrOwner || isViewer ? '' : ACCESS_AREAS.filter((a) => areaLevel(a) !== 'none').join(',');
  // A standard page of a member that the owner closed for this person.
  const closedPages = isOrgAdminOrOwner || isViewer ? '' : QUICK_ITEMS_MEMBER.filter((i) => !canAccessPage(i.page)).map((i) => i.href).join(',');
  // A page or Find leads that the owner closed for this admin (the owner is never limited).
  const partOpen = usePartOpen();
  // The AI page: the owner gives it (and one agent at least) to a member or a viewer; an admin has it until closed.
  const aiOpen = aiMenuOpen(partOpen);
  const closedForAdmin = isOrgAdminOrOwner && !isOrgOwner
    ? QUICK_ITEMS_FULL.filter((i) => {
        const area = AREA_OF_HREF[i.href] ?? (i.href === '/find-leads' ? 'crm' : undefined);
        return (area && !canAccessPage(area)) || (i.href === '/find-leads' && !partOpen('crm_find_leads'));
      }).map((i) => i.href).join(',')
    : '';
  const navigate = useNavigate();
  const location = useLocation();
  // Owner + admin see HR / Payroll / Time / Expenses; members must use the
  // task-level "Add expense" dialog instead.
  const canSeePeopleOps = isOrgAdminOrOwner || isAppOwner(user?.userId);

  const { projects } = useProjects();
  // Project owners / project admins get the Team page for their projects.
  const managesProjects = useMemo(
    () => managedProjects(projects, user?.userId).length > 0,
    [projects, user?.userId],
  );
  const { selectedId: selectedWorkspaceId, isAll, isUnassigned, menuPages } =
    useSelectedWorkspace();
  const { pinnedIds, isPinned, toggle: togglePin } = usePinnedProjects();

  const visibleProjects = useMemo(() => {
    if (isAll) return projects;
    if (isUnassigned) return projects.filter((p) => !p.workspaceId);
    return projects.filter((p) => p.workspaceId === selectedWorkspaceId);
  }, [projects, selectedWorkspaceId, isAll, isUnassigned]);

  const sortedProjects = useMemo(() => {
    const pinnedSet = new Set(pinnedIds);
    return [...visibleProjects].sort((a, b) => {
      const ap = pinnedSet.has(a.projectId) ? 0 : 1;
      const bp = pinnedSet.has(b.projectId) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return a.name.localeCompare(b.name);
    });
  }, [visibleProjects, pinnedIds]);

  /** Current project first when viewing a board, then the rest (for quick switching). */
  const projectsForNav = useMemo(() => {
    if (!project) return sortedProjects;
    const others = sortedProjects.filter((p) => p.projectId !== project.projectId);
    const self = sortedProjects.find((p) => p.projectId === project.projectId) ?? project;
    return [self, ...others];
  }, [sortedProjects, project]);

  // Quick Menu = role/plan surface (may only shrink) ∩ the workspace's enabled
  // items. Under "All workspaces" menuPages is null and the role list shows whole.
  const quickItems = useMemo(() => {
    const teamItem = QUICK_ITEMS_FULL.find((i) => i.href === '/team');
    // A member: the standard pages (unless the owner closed one), and every page the owner
    // switched on, in the order of the full menu.
    const given = new Set(givenPages ? givenPages.split(',') : []);
    const closed = new Set(closedPages ? closedPages.split(',') : []);
    const standard = new Set(QUICK_ITEMS_MEMBER.map((i) => i.href));
    const memberItems = QUICK_ITEMS_FULL.filter((i) =>
      (standard.has(i.href) && !closed.has(i.href))
      || (given.has(AREA_OF_HREF[i.href] ?? '') && (!('feature' in i) || !i.feature || hasFeature(i.feature))));
    const closedAdmin = new Set(closedForAdmin ? closedForAdmin.split(',') : []);
    const roleItems = canSeePeopleOps
      ? QUICK_ITEMS_FULL.filter(
          (i) =>
            !closedAdmin.has(i.href) &&
            (i.href !== '/team' || hasFeature('team_collaboration')) &&
            (i.href !== '/crm' || hasFeature('crm')) &&
            (i.href !== '/booking' || hasFeature('crm')) &&
            (i.href !== '/find-leads' || hasFeature('crm')) &&
            (i.href !== '/calls' || hasFeature('crm')) &&
            (i.href !== '/email' || hasFeature('email_campaigns')),
        )
      : isViewer
        ? QUICK_ITEMS_VIEWER
        : managesProjects && teamItem && hasFeature('team_collaboration')
          // Project owners / project admins manage their projects' people.
          ? (memberItems.includes(teamItem) ? memberItems : [...memberItems, teamItem])
          : memberItems;
    // The CRM comes before projects (a won deal becomes one), so it does not
    // wait for the workspace to have a project.
    const workspaceReady = isAll ? projects.length > 0 : !isUnassigned && visibleProjects.length > 0;
    const flowItems = workspaceReady
      ? roleItems
      : roleItems.filter((item) => !['email', 'social'].includes(item.page));
    const menu = resolveWorkspaceMenu(flowItems, menuPages);
    // A viewer (a client looking at projects) has no HR of their own.
    const withHr = isViewer && !canSeePeopleOps ? menu : [...menu, HR_ITEM];
    // The AI page comes first, for everybody the owner did not close it for (Team page → AI agents).
    return aiOpen ? [{ icon: Sparkles, label: 'AI Assistant', href: '/ai', page: 'my_tasks' as PageKey }, ...withHr] : withHr;
  }, [aiOpen, canSeePeopleOps, isViewer, managesProjects, givenPages, closedPages, closedForAdmin, hasFeature, isAll, isUnassigned, menuPages, projects.length, visibleProjects.length]);

  const [footerExpanded, setFooterExpanded] = useState(false);
  const [projectsSectionOpen, setProjectsSectionOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Auto-close the mobile drawer on route change so a tap on a nav link doesn't
  // leave the overlay obscuring the page they just navigated to.
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  // Lock body scroll while the mobile drawer is open so the page underneath
  // doesn't scroll behind the overlay.
  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  const bottomMenuItems = canSeePeopleOps
    ? ([
        { icon: GanttChartSquare, label: 'Timeline', href: '/timeline', feature: 'timeline_overview' as const },
      ] as const)
    : isViewer
      ? ([
          // Viewers get Timeline only; no Clients (read-only access there is
          // still subject to other product decisions). Project list in the
          // sidebar above is enough to navigate the projects they were given.
          // Not subscription-gated — members inherit the owner's plan, and
          // hiding Timeline behind the owner's tier means an invited viewer
          // on a Basic-plan org has no link to view the projects they were
          // granted access to. Timeline is essentially a project-info view
          // for invitees, not a premium-tier feature here.
          { icon: GanttChartSquare, label: 'Timeline', href: '/timeline', feature: null },
        ] as const)
      : ([
          { icon: GanttChartSquare, label: 'Timeline', href: '/timeline', feature: null },
        ] as const);

  const handleSignOut = async () => {
    await signOut();
    navigate('/login');
  };

  const isAdmin = user?.role === 'admin' || isAppOwner(user?.userId);

  // The body of the sidebar is rendered once and reused inside both the
  // desktop static aside and the mobile slide-in drawer. Each wrapper supplies
  // its own width / position classes; everything inside is layout-agnostic.
  const body = (
    <>
      {/* Brand + workspace switcher */}
      <div className="space-y-2 px-3 pb-1 pt-3">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/dashboard"
            className="flex min-w-0 items-center gap-2 leading-none"
          >
            <TaskCalendarLogo sizeClass="h-6 w-6" />
            <span className="truncate text-sm font-semibold text-foreground">TaskCalendar</span>
          </Link>
          <NotificationBell />
        </div>
        <WorkspaceSwitcher />
      </div>

      {trialInfo && trialInfo.isInTrial && canSeePeopleOps && (
        <div className="mx-3 mt-3 p-3 bg-primary-soft border border-primary/20 rounded-lg">
          <p className="text-sm font-medium text-primary-soft-foreground">
            Trial: {trialInfo.daysRemaining} days left
          </p>
          <Button
            variant="link"
            className="text-xs text-primary p-0 h-auto"
            onClick={() => navigate('/pricing')}
          >
            <CreditCard className="w-3 h-3 mr-1" />
            Upgrade now
          </Button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-4">
        {/* Quick navigation — full / member / viewer surfaces, narrowed per workspace. */}
        <QuickMenu items={quickItems} />

        {/* Projects list — also on project board for quick switching */}
        <div>
          <div className="flex items-stretch gap-1 mb-0">
            <button
              type="button"
              onClick={() => setProjectsSectionOpen((v) => !v)}
              className="flex h-7 min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-2 text-left transition-colors hover:bg-foreground/[0.05]"
              aria-expanded={projectsSectionOpen}
            >
              <h3 className="text-xs font-medium text-muted-foreground">
                {project ? 'Switch project' : 'Projects'}
              </h3>
              <span className="inline-flex items-center gap-1 shrink-0">
                <span className="text-xs text-muted-foreground/70">
                  {projectsForNav.length}
                </span>
                <ChevronDown
                  className={cn(
                    'w-4 h-4 text-muted-foreground transition-transform duration-300 ease-out',
                    projectsSectionOpen && 'rotate-180',
                  )}
                  aria-hidden
                />
              </span>
            </button>
          </div>
          <div
            className="grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none"
            style={{ gridTemplateRows: projectsSectionOpen ? '1fr' : '0fr' }}
          >
            <div className="min-h-0 overflow-hidden">
              <nav
                className={cn(
                  'space-y-0.5 pt-1',
                  project && 'max-h-44 overflow-y-auto pr-0.5',
                )}
              >
                {projectsForNav.length === 0 && (
                  <p className="text-xs text-muted-foreground px-3 py-2">
                    No projects yet
                  </p>
                )}
                {projectsForNav.slice(0, 30).map((p) => {
                  const active = location.pathname === `/project/${p.projectId}`;
                  const pinned = isPinned(p.projectId);
                  const sessionUnlocked =
                    p.isLocked &&
                    p.hasLockPin &&
                    isProjectLockUnlockedInSession(
                      p.projectId,
                      p.lockPinVersion ?? 0,
                    );
                  return (
                    <div
                      key={p.projectId}
                      className={cn(
                        'group flex items-center gap-1 rounded-md pr-1 transition-colors',
                        active
                          ? 'bg-foreground/[0.07] text-foreground'
                          : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground',
                      )}
                    >
                      <Link
                        to={`/project/${p.projectId}`}
                        className="flex h-10 min-w-0 flex-1 items-center gap-2.5 px-2 md:h-8"
                      >
                        <span
                          className="h-2 w-2 shrink-0 rounded-[2px]"
                          style={{ background: p.coverColor || 'hsl(var(--primary))' }}
                        />
                        <span className="truncate text-sm font-medium">{p.name}</span>
                        {p.isLocked && p.hasLockPin && !sessionUnlocked && (
                          <span title="PIN required to open" className="inline-flex">
                            <Lock className="w-3.5 h-3.5 shrink-0 text-muted-foreground" aria-label="Project locked with PIN" />
                          </span>
                        )}
                      </Link>
                      {p.isLocked && p.hasLockPin && sessionUnlocked && (
                        <button
                          type="button"
                          title="Session unlocked — click to require PIN again"
                          className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary shrink-0"
                          aria-label="Lock project again for this session"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            clearProjectLockUnlockedInSession(
                              p.projectId,
                              p.lockPinVersion ?? 0,
                            );
                            toast.success('PIN will be required again when you open this project.');
                          }}
                        >
                          <Unlock className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          togglePin(p.projectId);
                        }}
                        className={cn(
                          'p-1 rounded-md opacity-0 group-hover:opacity-100 transition',
                          pinned && 'opacity-100 text-warning',
                          'hover:text-warning',
                        )}
                        aria-label={pinned ? 'Unpin project' : 'Pin project'}
                        title={pinned ? 'Unpin' : 'Pin'}
                      >
                        <Star
                          className={cn('w-3.5 h-3.5', pinned && 'fill-current')}
                        />
                      </button>
                    </div>
                  );
                })}
                {projectsForNav.length > 30 && (
                  <Link
                    to="/dashboard"
                    className="block text-xs text-muted-foreground hover:text-foreground px-3 py-1.5"
                  >
                    + {projectsForNav.length - 30} more on Dashboard
                  </Link>
                )}
              </nav>
            </div>
          </div>
        </div>

        <Separator />

        {/* Secondary nav */}
        <nav className="space-y-0.5">
          <h3 className="mb-1 flex h-7 items-center px-2 text-xs font-medium text-muted-foreground">
            Workspace
          </h3>
          {bottomMenuItems.map((item) => {
            const Icon = item.icon;
            const locked = item.feature ? !hasFeature(item.feature as any) : false;
            const active = location.pathname === item.href;

            // Hide locked items entirely for members — they have no path to
            // upgrade and the "click to upgrade" CTA shouldn't reach them.
            if (locked && !canSeePeopleOps) return null;

            return locked ? (
              <button
                key={item.href}
                onClick={() => navigate('/pricing')}
                className="flex h-10 w-full items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground/70 transition-colors hover:bg-foreground/[0.05] md:h-8"
              >
                <Icon className="w-4 h-4" />
                <span className="flex-1 text-left">{item.label}</span>
                <Lock className="w-3 h-3" />
              </button>
            ) : (
              <Link
                key={item.href}
                to={item.href}
                className={cn(
                  'flex h-10 items-center gap-2 rounded-md px-2 text-sm font-medium transition-colors md:h-8',
                  active
                    ? 'bg-foreground/[0.07] text-foreground'
                    : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground',
                )}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* The clock is in the top bar of the pages now (AppHeader, HeaderClock). */}

      {/* Bottom: account panel slides up from bottom on open */}
      <div className="shrink-0 overflow-hidden border-t border-border p-2">
        <AnimatePresence mode="wait" initial={false}>
          {!footerExpanded ? (
            <motion.button
              key="account-collapsed"
              type="button"
              onClick={() => setFooterExpanded(true)}
              className="flex h-11 w-full items-center gap-2 rounded-md px-2 text-left transition-colors hover:bg-foreground/[0.05]"
              aria-expanded={false}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
            >
              <Avatar className="h-7 w-7 shrink-0">
                <AvatarImage src={user?.photoURL} alt={user?.displayName} />
                <AvatarFallback className="bg-primary-soft text-primary-soft-foreground text-xs">
                  {user?.displayName?.charAt(0).toUpperCase() || 'U'}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-foreground truncate">Account</p>
                <p className="truncate text-xs text-muted-foreground">
                  Theme, settings, sign out
                </p>
              </div>
              <ChevronUp className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden />
            </motion.button>
          ) : (
            <motion.div
              key="account-expanded"
              className="space-y-2"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            >
              <button
                type="button"
                onClick={() => setFooterExpanded(false)}
                className="flex h-7 w-full items-center justify-between rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground"
                aria-expanded
              >
                <span className="font-medium">Account &amp; workspace</span>
                <ChevronDown className="w-4 h-4" aria-hidden />
              </button>
              <ThemeQuickToggle />

              {isAdmin && (
                <Link
                  to="/admin"
                  className="flex h-10 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground md:h-8"
                >
                  <Shield className="w-4 h-4" />
                  <span>Admin Panel</span>
                </Link>
              )}

              {/* How many credits the team has left. Nothing is shown until credits exist. */}
              <CreditsChip canManage={isOrgOwner} seesUse={isOrgAdminOrOwner && !isOrgOwner} />

              <Link
                to="/settings"
                className={cn(
                  'flex h-10 items-center gap-2 rounded-md px-2 text-sm font-medium transition-colors md:h-8',
                  location.pathname === '/settings'
                    ? 'bg-foreground/[0.07] text-foreground'
                    : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground',
                )}
              >
                <Settings className="w-4 h-4" />
                <span>Settings</span>
              </Link>

              <Separator />

              <div className="flex items-center gap-2">
                <Avatar className="w-8 h-8">
                  <AvatarImage src={user?.photoURL} alt={user?.displayName} />
                  <AvatarFallback className="bg-primary-soft text-primary-soft-foreground text-xs">
                    {user?.displayName?.charAt(0).toUpperCase() || 'U'}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">
                    {user?.displayName}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">{user?.email}</p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive shrink-0"
                  onClick={handleSignOut}
                  aria-label="Sign out"
                >
                  <LogOut className="w-4 h-4" />
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );

  return (
    <>
      {/* Mobile-only top bar: keeps the hamburger reachable from anywhere on
          the page without each page having to opt in. The bar is sticky-fixed
          at the top so it stays visible while content underneath scrolls. */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-30 flex items-center gap-2 px-3 h-12 bg-background border-b border-border">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="p-2 -ml-2 rounded-md text-foreground hover:bg-secondary"
          aria-label="Open menu"
          aria-expanded={mobileOpen}
        >
          <Menu className="w-5 h-5" />
        </button>
        <Link to="/dashboard" className="flex items-center gap-2 min-w-0 flex-1">
          <TaskCalendarLogo sizeClass="h-6 w-6" />
          <span className="font-semibold text-sm text-foreground truncate">TaskCalendar</span>
        </Link>
        {/* The clock on a phone (the pages' top rows show it from md up, never at the same width). */}
        <HeaderClock variant="icon" />
        <NotificationBell />
      </div>
      {/* Spacer so page content below the fixed mobile top bar isn't covered. */}
      <div className="md:hidden h-12 shrink-0" aria-hidden="true" />

      {/* Desktop sidebar — unchanged width and behaviour for >= md screens.
          overflow-y-auto so a long projects list can scroll inside the sidebar
          itself without pushing the page's main scroll. */}
      <aside data-sidebar className="hidden h-screen w-60 shrink-0 flex-col overflow-y-auto border-r border-border bg-surface-2 md:flex">
        {body}
      </aside>

      {/* Mobile drawer — off-canvas slide-in. Renders only when open so the
          DOM stays light on mobile. The backdrop dismisses the drawer; the
          panel itself caps at 85vw so a sliver of page is visible behind it
          (a familiar drawer UX pattern). z-50 sits above the project chat
          dock (z-40) so opening the sidebar covers it cleanly. Dialogs /
          popovers (also z-50) opened from inside the drawer render later
          in DOM order, so they sit on top via the natural stacking rule. */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex" role="dialog" aria-modal="true">
          <div
            className="absolute inset-0 bg-black/40 animate-in fade-in duration-150"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative flex h-full w-72 max-w-[85vw] flex-col border-r border-border bg-surface-2 animate-in slide-in-from-left-2 duration-200">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute top-2 right-2 z-10 p-2 rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
              aria-label="Close menu"
            >
              <X className="w-4 h-4" />
            </button>
            {body}
          </aside>
        </div>
      )}
    </>
  );
};

export default Sidebar;

// Re-export id constant for any callers that want it
export { ALL_WORKSPACES_ID };
