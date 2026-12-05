import React, { Suspense, useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Loader2Icon } from 'lucide-react';
import { Sidebar } from '@/components/sidebar/Sidebar';
import { ProjectChromeProvider } from '@/context/ProjectChromeContext';
import { FirstWorkspaceGate } from '@/components/workspace/FirstWorkspaceGate';
import { ChatLauncher } from '@/components/messaging/ChatLauncher';

// Pending-invite escape hatch.
//
// Background: when an invitee signs in via Google, Supabase only honors
// `redirectTo` if the URL is in the project's allow-list. Many deployments
// only whitelist the site root, so the user gets dropped at "/" — or, for
// non-admin members, redirected on to "/tasks" by ProtectedRoute — and
// never reaches AcceptInvite. Their pendingInviteToken sits in localStorage
// untouched, the project they were invited to is invisible (sidebar empty,
// dashboard empty), and the invite quietly never completes.
//
// Fix: every authenticated render checks for a pendingInviteToken in
// storage. If one exists and we're not already on /accept-invite, we hand
// the user back to AcceptInvite so the auto-accept effect can run. The
// token is cleared by AcceptInvite itself on success/decline/expiry, so
// this can't loop.
const usePendingInviteRedirect = (): string | null => {
  const location = useLocation();
  if (typeof window === 'undefined') return null;
  if (location.pathname.startsWith('/accept-invite/')) return null;
  const token =
    sessionStorage.getItem('pendingInviteToken') ||
    localStorage.getItem('pendingInviteToken');
  if (!token) return null;
  return `/accept-invite/${token}`;
};

// Layout route for every authenticated page. The sidebar mounts once here and
// stays mounted across navigation, so projects/subscriptions stay loaded and
// there is no full-screen flash between routes. The page-area Suspense
// fallback is a small inline spinner inside <main>, not a full-viewport one.
//
// There is no clock-in gate: people clock in/out with the Clock button in the
// sidebar or a project's header. Nothing clocks anybody out for them.
export const AppLayout: React.FC = () => {
  const inviteRedirect = usePendingInviteRedirect();
  // While the app is open the page behind it never scrolls (index.css, html.app-shell):
  // nothing outside the frame can push it up and leave an empty space under it.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('app-shell');
    return () => root.classList.remove('app-shell');
  }, []);
  if (inviteRedirect) {
    return <Navigate to={inviteRedirect} replace />;
  }

  return (
    // No ready-made workspace: a new organisation names its first one before anything else.
    <FirstWorkspaceGate>
    <ProjectChromeProvider>
      {/* h-screen + overflow-clip pins the shell to the viewport so the
            sidebar stays fixed and only the routed content (<main>) scrolls.
            "clip", not "hidden": a hidden box can still be scrolled by the browser
            (to show a focused field), which pushed the whole app up. */}
        <div className="flex h-screen bg-background pt-12 md:pt-0 overflow-clip">
          <Sidebar />
          <main className="flex-1 min-w-0 h-full overflow-y-auto">
            <Suspense
              fallback={
                <div className="h-full flex items-center justify-center">
                  <Loader2Icon className="h-8 w-8 animate-spin text-primary" />
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </main>
        </div>
        {/* Chat with anybody in the organisation, from every signed-in page. */}
        <ChatLauncher />
    </ProjectChromeProvider>
    </FirstWorkspaceGate>
  );
};

export default AppLayout;
