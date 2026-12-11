import React, { Suspense } from 'react';
import { createBrowserRouter, RouterProvider, Navigate, Outlet, useLocation, useParams } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { OrganizationProvider } from '@/context/OrganizationContext';
import { OrgPresenceProvider } from '@/context/OrgPresenceContext';
import { SubscriptionProvider } from '@/context/SubscriptionContext';
import { WorkspaceProvider } from '@/context/WorkspaceContext';
import { useAppVersion } from '@/hooks/useAppVersion';
import { ThemeProvider, useTheme } from '@/context/ThemeContext';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { TeamAccessGate } from '@/components/auth/TeamAccessGate';

// Public and authenticated pages are fetched on demand. This keeps the startup
// bundle to the app shell and loads page code only when a route needs it.
const Login = React.lazy(() => import('@/pages/auth/Login').then((m) => ({ default: m.Login })));
const Signup = React.lazy(() => import('@/pages/auth/Signup').then((m) => ({ default: m.Signup })));
const ForgotPassword = React.lazy(() => import('@/pages/auth/ForgotPassword'));
const ResetPassword = React.lazy(() => import('@/pages/auth/ResetPassword'));
const LandingPage = React.lazy(() => import('@/pages/landing/LandingPage'));
const Dashboard = React.lazy(() => import('@/pages/kanban/Dashboard').then((m) => ({ default: m.Dashboard })));
const ProjectView = React.lazy(() => import('@/pages/kanban/ProjectView').then((m) => ({ default: m.ProjectView })));
const MyTasks = React.lazy(() => import('@/pages/MyTasks').then((m) => ({ default: m.MyTasks })));
const Team = React.lazy(() => import('@/pages/Team').then((m) => ({ default: m.Team })));
const CalendarPage = React.lazy(() => import('@/pages/Calendar').then((m) => ({ default: m.Calendar })));
const Files = React.lazy(() => import('@/pages/Files').then((m) => ({ default: m.Files })));
const Comments = React.lazy(() => import('@/pages/Comments').then((m) => ({ default: m.Comments })));
const Contracts = React.lazy(() => import('@/pages/Contracts').then((m) => ({ default: m.Contracts })));
const Reports = React.lazy(() => import('@/pages/Reports').then((m) => ({ default: m.Reports })));
const TimelineOverview = React.lazy(() => import('@/pages/TimelineOverview').then((m) => ({ default: m.TimelineOverview })));
const Settings = React.lazy(() => import('@/pages/Settings').then((m) => ({ default: m.Settings })));
const CallCheck = React.lazy(() => import('@/pages/CallCheck').then((m) => ({ default: m.CallCheck })));
const Inbox = React.lazy(() => import('@/pages/Inbox').then((m) => ({ default: m.Inbox })));
const AiPage = React.lazy(() => import('@/pages/AiPage').then((m) => ({ default: m.AiPage })));
const Workload = React.lazy(() => import('@/pages/Workload').then((m) => ({ default: m.Workload })));
const TimeTracking = React.lazy(() => import('@/pages/TimeTracking').then((m) => ({ default: m.TimeTracking })));
const ExpensesPage = React.lazy(() => import('@/pages/Expenses').then((m) => ({ default: m.Expenses })));
const IncomePage = React.lazy(() => import('@/pages/Income').then((m) => ({ default: m.Income })));
const HrEntryPage = React.lazy(() => import('@/pages/HrEntry').then((m) => ({ default: m.HrEntry })));
const PayrollPage = React.lazy(() => import('@/pages/Payroll').then((m) => ({ default: m.Payroll })));
const MyHrRedirectPage = React.lazy(() => import('@/pages/HrEntry').then((m) => ({ default: m.MyHrRedirect })));
const GoogleCallback = React.lazy(() => import('@/pages/auth/GoogleCallback').then((m) => ({ default: m.GoogleCallback })));
const GuestJoin = React.lazy(() => import('@/pages/GuestJoin').then((m) => ({ default: m.GuestJoin })));
const MeetingShortLinkPage = React.lazy(() => import('@/pages/MeetingShortLink').then((m) => ({ default: m.MeetingShortLinkPage })));
const AcceptInvite = React.lazy(() => import('@/pages/AcceptInvite').then((m) => ({ default: m.AcceptInvite })));
const CrmContactsPage = React.lazy(() => import('@/pages/crmHub/Contacts').then((m) => ({ default: m.CrmContactsPage })));
const CrmCompaniesPage = React.lazy(() => import('@/pages/crmHub/Companies').then((m) => ({ default: m.CrmCompaniesPage })));
const CrmDealsPage = React.lazy(() => import('@/pages/crmHub/Deals').then((m) => ({ default: m.CrmDealsPage })));
const CrmTasksPage = React.lazy(() => import('@/pages/crmHub/Tasks').then((m) => ({ default: m.CrmTasksPage })));
const CrmAccountsPage = React.lazy(() => import('@/pages/crmHub/Accounts').then((m) => ({ default: m.CrmAccountsPage })));
const CrmReportsPage = React.lazy(() => import('@/pages/crmHub/Reports').then((m) => ({ default: m.CrmReportsPage })));
const CrmCallsPage = React.lazy(() => import('@/pages/crmHub/Calls').then((m) => ({ default: m.CrmCallsPage })));
const CrmActivityPage = React.lazy(() => import('@/pages/crmHub/Activity').then((m) => ({ default: m.CrmActivityPage })));
const CrmInboxPage = React.lazy(() => import('@/pages/crmHub/Inbox').then((m) => ({ default: m.CrmInboxPage })));
const CrmFindLeadsPage = React.lazy(() => import('@/pages/crmHub/FindLeads').then((m) => ({ default: m.CrmFindLeadsPage })));
const CrmTagsPage = React.lazy(() => import('@/pages/crmHub/Tags').then((m) => ({ default: m.CrmTagsPage })));
const CrmLayout = React.lazy(() => import('@/pages/crmHub/CrmLayout').then((m) => ({ default: m.CrmLayout })));
const CrmContactDetailPage = React.lazy(() => import('@/pages/crmHub/ContactDetail').then((m) => ({ default: m.CrmContactDetailPage })));
const CrmCompanyDetailPage = React.lazy(() => import('@/pages/crmHub/CompanyDetail').then((m) => ({ default: m.CrmCompanyDetailPage })));
const CrmDealDetailPage = React.lazy(() => import('@/pages/crmHub/DealDetail').then((m) => ({ default: m.CrmDealDetailPage })));
const CrmDashboardPage = React.lazy(() => import('@/pages/crmHub/Dashboard').then((m) => ({ default: m.CrmDashboardPage })));
const CrmSettingsPage = React.lazy(() => import('@/pages/crmHub/Settings').then((m) => ({ default: m.CrmSettingsPage })));
// Booking: its own page in the app (set-up, booked meetings, activity), and the public pages a lead books and changes a meeting on.
const CrmBookingPage = React.lazy(() => import('@/pages/crmHub/Booking').then((m) => ({ default: m.CrmBookingPage })));
const BookingPage = React.lazy(() => import('@/pages/BookingPage').then((m) => ({ default: m.BookingPage })));
const BookedPage = React.lazy(() => import('@/pages/BookingPage').then((m) => ({ default: m.BookedPage })));
// Agreements with e-signing and invoices, raised from CRM companies and deals.
const AgreementsPage = React.lazy(() => import('@/pages/signroom/Agreements').then((m) => ({ default: m.AgreementsPage })));
const AgreementDetailPage = React.lazy(() => import('@/pages/signroom/AgreementDetail').then((m) => ({ default: m.AgreementDetailPage })));
const AgreementEditorPage = React.lazy(() => import('@/pages/signroom/AgreementEditor').then((m) => ({ default: m.AgreementEditorPage })));
const TemplatesPage = React.lazy(() => import('@/pages/signroom/Templates').then((m) => ({ default: m.TemplatesPage })));
const InvoicesPage = React.lazy(() => import('@/pages/signroom/Invoices').then((m) => ({ default: m.InvoicesPage })));
const AccountsOverviewPage = React.lazy(() => import('@/pages/signroom/AccountsOverview').then((m) => ({ default: m.AccountsOverviewPage })));
const InvoiceDetailPage = React.lazy(() => import('@/pages/signroom/InvoiceDetail').then((m) => ({ default: m.InvoiceDetailPage })));
// AI automation: agents that carry a lead to a project, per workspace.
const AutomationOverviewPage = React.lazy(() => import('@/pages/automation/Overview').then((m) => ({ default: m.AutomationOverviewPage })));
const AutomationAssistantPage = React.lazy(() => import('@/pages/automation/Assistant').then((m) => ({ default: m.AutomationAssistantPage })));
const AutomationAgentsPage = React.lazy(() => import('@/pages/automation/Agents').then((m) => ({ default: m.AutomationAgentsPage })));
const AutomationRunsPage = React.lazy(() => import('@/pages/automation/Runs').then((m) => ({ default: m.AutomationRunsPage })));
const AutomationRunPage = React.lazy(() => import('@/pages/automation/RunDetail').then((m) => ({ default: m.AutomationRunPage })));
const AutomationRulesPage = React.lazy(() => import('@/pages/automation/Rules').then((m) => ({ default: m.AutomationRulesPage })));
const DocumentSettingsPage = React.lazy(() => import('@/pages/signroom/DocumentSettings').then((m) => ({ default: m.DocumentSettingsPage })));
// Public pages a customer opens from an emailed link: no sign-in, no sidebar.
const LeadFormPage = React.lazy(() => import('@/pages/LeadFormPage').then((m) => ({ default: m.LeadFormPage })));
const ConnectClaude = React.lazy(() => import('@/pages/ConnectClaude').then((m) => ({ default: m.ConnectClaude })));
const GuestSignPage = React.lazy(() => import('@/pages/signroom/GuestSign').then((m) => ({ default: m.GuestSignPage })));
const InvoiceGuestPage = React.lazy(() => import('@/pages/signroom/InvoiceGuest').then((m) => ({ default: m.InvoiceGuestPage })));
const EmailPage = React.lazy(() => import('@/pages/Email').then((m) => ({ default: m.Email })));
const SocialMediaPage = React.lazy(() => import('@/pages/SocialMedia').then((m) => ({ default: m.SocialMedia })));
const Pricing = React.lazy(() => import('@/pages/subscription/Pricing').then((m) => ({ default: m.Pricing })));
const AdminDashboard = React.lazy(() => import('@/pages/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const ProjectsDashboard = React.lazy(() => import('@/pages/dashboards/ProjectsDashboard').then((m) => ({ default: m.ProjectsDashboard })));
const AboutPage = React.lazy(() => import('@/pages/legal/AboutPage'));
const ContractsInfoPage = React.lazy(() => import('@/pages/legal/ContractsInfoPage'));
const PrivacyPolicyPage = React.lazy(() => import('@/pages/legal/PrivacyPolicyPage'));
const CookiePolicyPage = React.lazy(() => import('@/pages/legal/CookiePolicyPage'));
const TermsPage = React.lazy(() => import('@/pages/legal/TermsPage'));

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { Loader2Icon } from 'lucide-react';
import { Toaster } from './components/ui/sonner';
import { AuthReturnErrorNotice } from '@/components/auth/AuthReturnErrorNotice';
import { PasswordRecoveryWatcher } from '@/components/auth/PasswordRecoveryWatcher';
import CookieBanner from '@/components/landing/CookieBanner';
import { CallProvider } from '@/components/calling/CallProvider';
import { ChatDockProvider } from '@/components/messaging/ChatDock';
import { AppLayout } from '@/components/layout/AppLayout';
const CommandPalette = React.lazy(() =>
  import('@/components/command/CommandPalette').then((m) => ({ default: m.CommandPalette })),
);
const CallOverlay = React.lazy(() =>
  import('@/components/calling/CallOverlay').then((m) => ({ default: m.CallOverlay })),
);
// A lead calling one of the team's numbers back rings here too, on any page.
const CallBackRinger = React.lazy(() =>
  import('@/components/crmHub/CallBackRinger').then((m) => ({ default: m.CallBackRinger })),
);
// Used for non-app routes (auth, landing, legal). Authenticated routes get
// their own scoped fallback inside <AppLayout> so the sidebar stays visible
// while the page area lazy-loads.
const RouteFallback: React.FC = () => (
  <div className="min-h-screen flex items-center justify-center bg-background">
    <Loader2Icon className="h-8 w-8 animate-spin text-primary" />
  </div>
);

// Project view shares one route pattern (`/project/:projectId`) for every
// project, so React Router reuses the same component instance when the user
// switches between projects from the sidebar. That left old subscriptions
// (tasks, presence, chat) racing with the new ones and produced the "stuck"
// behaviour on mobile after the second click. Keying by `projectId` forces
// a clean unmount/remount so every per-project hook resets cleanly.
const KeyedProjectView: React.FC = () => {
  const { projectId } = useParams<{ projectId: string }>();
  return <ProjectView key={projectId ?? 'no-project'} />;
};

const lazyRoute = (node: React.ReactNode) => (
  <Suspense fallback={<RouteFallback />}>{node}</Suspense>
);

// Inside <AppLayout>, the layout owns a single <Suspense> wrapping <Outlet>,
// so each authenticated route just needs the lazy component itself.
const lazyAppRoute = (node: React.ReactNode) => node;

/** Booking was a tab of the CRM (/crm/booking): an old link, with whatever it asked for, still arrives at the page. */
const BookingRedirect: React.FC = () => {
  const { search } = useLocation();
  return <Navigate to={`/booking${search}`} replace />;
};


const RootRedirect: React.FC = () => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2Icon className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // After OAuth roundtrip Supabase drops the user back at "/" — if they were
  // mid-invite-accept we need to send them to the accept page instead of the
  // dashboard, otherwise the token gets stranded and the project never links.
  const pendingInviteToken =
    typeof window !== 'undefined'
      ? sessionStorage.getItem('pendingInviteToken') ||
        localStorage.getItem('pendingInviteToken')
      : null;

  if (pendingInviteToken) {
    return <Navigate to={`/accept-invite/${pendingInviteToken}`} replace />;
  }

  return <Navigate to={user ? '/dashboard' : '/login'} replace />;
};

const RouterShell: React.FC = () => {
  const { user } = useAuth();
  // An open tab takes a new version of the site by itself, instead of running the old one for days.
  useAppVersion();
  return (
    <WorkspaceProvider>
      <Outlet />
      {/* Command palette is global but only useful while authenticated */}
      {user && (
        <Suspense fallback={null}>
          <CommandPalette />
        </Suspense>
      )}
    </WorkspaceProvider>
  );
};

// Router is created once at module level — NOT inside App() — so it is stable
// across re-renders. Previously it was recreated on every render, which caused
// the entire component tree to remount (the biggest performance issue).
const router = createBrowserRouter(
  [
    {
      element: <RouterShell />,
      errorElement: <ErrorBoundary />,
      children: [
        // Public lead-capture form pages — mounted OUTSIDE the authenticated
        // AppLayout so they render with no sidebar / no auth guard. Placed
        // first so they match before any catch-alls.
        { path: '/login', element: lazyRoute(<Login />) },
        { path: '/signup', element: lazyRoute(<Signup />) },
        // A forgotten password: ask for the link, then set the new one on the page the link opens.
        { path: '/forgot-password', element: lazyRoute(<ForgotPassword />) },
        { path: '/reset-password', element: lazyRoute(<ResetPassword />) },
        { path: '/pricing', element: lazyRoute(<Pricing />) },
        { path: '/about', element: lazyRoute(<AboutPage />) },
        { path: '/contracts-info', element: lazyRoute(<ContractsInfoPage />) },
        { path: '/privacy', element: lazyRoute(<PrivacyPolicyPage />) },
        { path: '/cookies', element: lazyRoute(<CookiePolicyPage />) },
        { path: '/terms', element: lazyRoute(<TermsPage />) },
        { path: '/accept-invite/:token', element: lazyRoute(<AcceptInvite />) },
        { path: '/join/:token', element: lazyRoute(<GuestJoin />) },
        // A meeting's short link (like Google Meet): opens the meeting's own join page.
        { path: '/m/:code', element: lazyRoute(<MeetingShortLinkPage />) },
        { path: '/sign', element: lazyRoute(<GuestSignPage />) },
        // A web form's own page: public, for visitors who are not signed in.
        { path: '/f/:formId', element: lazyRoute(<LeadFormPage />) },
        // A person's booking page, and a booking's own private page: public, for visitors who are not signed in.
        { path: '/book/:slug', element: lazyRoute(<BookingPage />) },
        { path: '/booked/:token', element: lazyRoute(<BookedPage />) },
        // Where Claude sends a person to say yes or no to its connection. It has
        // no menu and asks for the sign-in itself, so the request it came with is kept.
        { path: '/connect/authorize', element: lazyRoute(<ConnectClaude />) },
        { path: '/invoice', element: lazyRoute(<InvoiceGuestPage />) },
        { path: '/auth/google', element: lazyRoute(<GoogleCallback />) },
        { path: '/', element: lazyRoute(<LandingPage />) },
        // Dev-only component preview (not in the production bundle).
        ...(import.meta.env.DEV
          ? [
              {
                path: '/__preview',
                element: lazyRoute(
                  React.createElement(React.lazy(() => import('@/dev/DesignPreview'))),
                ),
              },
            ]
          : []),
        {
          // All authenticated app routes share a single layout — the sidebar
          // mounts once here and stays mounted across navigation. Without
          // this, every page imported its own <Sidebar /> and the projects
          // list re-fetched / flashed on every click.
          element: <AppLayout />,
          children: [
            {
              path: '/dashboard',
              element: (
                <ProtectedRoute requireSubscription requirePage="dashboard">
                  {lazyAppRoute(<Dashboard />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/dashboard/projects',
              element: (
                <ProtectedRoute requireSubscription requirePage="projects_analytics">
                  {lazyAppRoute(<ProjectsDashboard />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/project/:projectId',
              element: (
                <ProtectedRoute requireSubscription requirePage="project_management">
                  {lazyAppRoute(<KeyedProjectView />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/tasks',
              element: (
                <ProtectedRoute requireSubscription requirePage="my_tasks">
                  {lazyAppRoute(<MyTasks />)}
                </ProtectedRoute>
              ),
            },
            {
              // The AI page: open to everybody in a team unless the owner closed it (Team page → AI agents); the page itself says so.
              path: '/ai',
              element: (
                <ProtectedRoute requireSubscription>
                  {lazyAppRoute(<AiPage />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/inbox',
              element: (
                <ProtectedRoute requireSubscription requirePage="inbox">
                  {lazyAppRoute(<Inbox />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/workload',
              element: (
                <ProtectedRoute requireSubscription requirePage="workload">
                  {lazyAppRoute(<Workload />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/team',
              element: (
                <ProtectedRoute requireSubscription>
                  <TeamAccessGate>{lazyAppRoute(<Team />)}</TeamAccessGate>
                </ProtectedRoute>
              ),
            },
            {
              path: '/calendar',
              element: (
                <ProtectedRoute requireSubscription requirePage="calendar">
                  {lazyAppRoute(<CalendarPage />)}
                </ProtectedRoute>
              ),
            },
            {
              // Files is now per-user personal storage — owner, admin, and
              // member each see only their own uploads. Viewers are blocked
              // inside the page itself (they're redirected to /tasks).
              path: '/files',
              element: (
                <ProtectedRoute requireSubscription requirePage="files">
                  {lazyAppRoute(<Files />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/comments',
              element: (
                <ProtectedRoute requireSubscription requirePage="comments">
                  {lazyAppRoute(<Comments />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/contracts',
              element: (
                <ProtectedRoute requireSubscription requirePage="contracts">
                  {lazyAppRoute(<Contracts />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/time',
              element: (
                <ProtectedRoute requireSubscription requirePage="hr">
                  {lazyAppRoute(<TimeTracking />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/expenses',
              element: (
                <ProtectedRoute requireSubscription requirePage="hr">
                  {lazyAppRoute(<ExpensesPage />)}
                </ProtectedRoute>
              ),
            },
            {
              // Money in, next to money out: what was received and what is still to come.
              path: '/income',
              element: (
                <ProtectedRoute requireSubscription requirePage="hr">
                  {lazyAppRoute(<IncomePage />)}
                </ProtectedRoute>
              ),
            },
            {
              // One HR for everybody: all of it for the owner and the people given HR, and
              // only their own ("Me") for everybody else. That part can never be closed.
              path: '/hr',
              element: (
                <ProtectedRoute requireSubscription requirePage="my_hr">
                  {lazyAppRoute(<HrEntryPage />)}
                </ProtectedRoute>
              ),
            },
            {
              // Old links to My HR open the Me part of HR.
              path: '/my-hr',
              element: (
                <ProtectedRoute requireSubscription requirePage="my_hr">
                  {lazyAppRoute(<MyHrRedirectPage />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/payroll',
              element: (
                <ProtectedRoute requireSubscription requirePage="hr">
                  {lazyAppRoute(<PayrollPage />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/reports',
              element: (
                <ProtectedRoute requireSubscription requirePage="reports">
                  {lazyAppRoute(<Reports />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/crm',
              element: (
                <ProtectedRoute requireSubscription requireFeature="crm" requirePage="crm">
                  {lazyAppRoute(<CrmLayout />)}
                </ProtectedRoute>
              ),
              children: [
                { index: true, element: <Navigate to="/crm/dashboard" replace /> },
                { path: 'dashboard',    element: lazyAppRoute(<CrmDashboardPage />) },
                { path: 'reports',      element: lazyAppRoute(<CrmReportsPage />) },
                { path: 'contacts',     element: lazyAppRoute(<CrmContactsPage />) },
                { path: 'inbox',        element: lazyAppRoute(<CrmInboxPage />) },
                // Find leads moved out of the CRM to its own place in the menu. An old link still arrives.
                { path: 'find-leads',   element: <Navigate to="/find-leads" replace /> },
                { path: 'contacts/:id', element: lazyAppRoute(<CrmContactDetailPage />) },
                { path: 'companies',    element: lazyAppRoute(<CrmCompaniesPage />) },
                { path: 'companies/:id', element: lazyAppRoute(<CrmCompanyDetailPage />) },
                { path: 'deals',        element: lazyAppRoute(<CrmDealsPage />) },
                { path: 'deals/:id',    element: lazyAppRoute(<CrmDealDetailPage />) },
                { path: 'agreements',          element: lazyAppRoute(<AgreementsPage />) },
                { path: 'agreements/:id',      element: lazyAppRoute(<AgreementDetailPage />) },
                { path: 'agreements/:id/edit', element: lazyAppRoute(<AgreementEditorPage />) },
                { path: 'templates',           element: lazyAppRoute(<TemplatesPage />) },
                { path: 'invoices',            element: lazyAppRoute(<InvoicesPage />) },
                { path: 'invoices/:id',        element: lazyAppRoute(<InvoiceDetailPage />) },
                { path: 'accounts-overview',   element: lazyAppRoute(<AccountsOverviewPage />) },
                { path: 'accounts',            element: lazyAppRoute(<CrmAccountsPage />) },
                { path: 'document-settings',   element: lazyAppRoute(<DocumentSettingsPage />) },
                { path: 'automation',           element: lazyAppRoute(<AutomationOverviewPage />) },
                { path: 'automation/assistant', element: lazyAppRoute(<AutomationAssistantPage />) },
                { path: 'automation/agents',    element: lazyAppRoute(<AutomationAgentsPage />) },
                { path: 'automation/runs',      element: lazyAppRoute(<AutomationRunsPage />) },
                { path: 'automation/runs/:id',  element: lazyAppRoute(<AutomationRunPage />) },
                { path: 'automation/rules',     element: lazyAppRoute(<AutomationRulesPage />) },
                { path: 'tasks',        element: lazyAppRoute(<CrmTasksPage />) },
                { path: 'activity',     element: lazyAppRoute(<CrmActivityPage />) },
                { path: 'tags',         element: lazyAppRoute(<CrmTagsPage />) },
                { path: 'calendar',     element: <Navigate to="/calendar" replace /> },
                { path: 'settings',     element: lazyAppRoute(<CrmSettingsPage />) },
              ],
            },
            {
              // Booking: its own page in the sidebar, right after the CRM. A booking makes a lead in the CRM, so it needs
              // a plan with the CRM; the owner opens or closes the page itself for one person (Team page, "Booking").
              path: '/booking',
              element: (
                <ProtectedRoute requireSubscription requireFeature="crm" requirePage="booking">
                  {lazyAppRoute(<CrmBookingPage />)}
                </ProtectedRoute>
              ),
            },
            // It was a tab of the CRM. Outside the CRM's own guard, so somebody with Booking and without the CRM arrives too.
            { path: '/crm/booking', element: <BookingRedirect /> },
            {
              // Searching for new people to reach: its own page in the sidebar, before the CRM.
              // The page itself is for the owner and admins (it spends credits) and says so.
              path: '/find-leads',
              element: (
                <ProtectedRoute requireSubscription requireFeature="crm" requirePage="crm" requirePart="crm_find_leads">
                  {lazyAppRoute(<CrmFindLeadsPage />)}
                </ProtectedRoute>
              ),
            },
            {
              // Calls placed from the CRM: its own page in the sidebar, under the CRM's permission.
              path: '/calls',
              element: (
                <ProtectedRoute requireSubscription requireFeature="crm" requirePage="calls">
                  {lazyAppRoute(<CrmCallsPage />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/email',
              element: (
                <ProtectedRoute requireSubscription requireFeature="email_campaigns" requirePage="email">
                  {lazyAppRoute(<EmailPage />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/social',
              element: (
                <ProtectedRoute requireSubscription requirePage="social">
                  {lazyAppRoute(<SocialMediaPage />)}
                </ProtectedRoute>
              ),
            },
            {
              path: '/timeline',
              element: (
                <ProtectedRoute requireSubscription requirePage="timeline">
                  {lazyAppRoute(<TimelineOverview />)}
                </ProtectedRoute>
              ),
            },
            {
              // Any signed-in person: troubleshoot calls on this computer.
              path: '/call-check',
              element: <ProtectedRoute>{lazyAppRoute(<CallCheck />)}</ProtectedRoute>,
            },
            {
              path: '/settings',
              element: (
                <ProtectedRoute requireSubscription requirePage="settings">
                  {lazyAppRoute(<Settings />)}
                </ProtectedRoute>
              ),
            },
          ],
        },
        {
          // Admin dashboard is its own self-contained shell — keep it outside
          // the app layout so it is not double-wrapped in the sidebar.
          path: '/admin',
          element: (
            <ProtectedRoute requireAdmin>
              {lazyRoute(<AdminDashboard />)}
            </ProtectedRoute>
          ),
        },
        { path: '*', element: <RootRedirect /> },
      ],
    },
  ],
  {
    future: {
      v7_relativeSplatPath: true,
    },
  }
);

export default function App() {
  return (
    <ThemeProvider>
      <MotionGate>
        <AuthProvider>
          <OrganizationProvider>
            <OrgPresenceProvider>
            <SubscriptionProvider>
              <CallProvider>
                <ChatDockProvider>
                  <RouterProvider router={router} future={{ v7_startTransition: true }} />
                </ChatDockProvider>
                <Suspense fallback={null}>
                  <CallOverlay />
                  <CallBackRinger />
                </Suspense>
                <Toaster position='bottom-right' />
                <AuthReturnErrorNotice />
                <PasswordRecoveryWatcher />
                <CookieBanner />
              </CallProvider>
            </SubscriptionProvider>
            </OrgPresenceProvider>
          </OrganizationProvider>
        </AuthProvider>
      </MotionGate>
    </ThemeProvider>
  );
}

const MotionGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { reducedMotion } = useTheme();
  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      {children}
    </MotionConfig>
  );
};
