import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { isAppOwner } from '@/lib/app-owner';
import { useOrganization } from '@/context/OrganizationContext';
import { useSubscription, AppFeature } from '@/context/SubscriptionContext';
import { Loader2, Lock } from 'lucide-react';
import type { PageKey } from '@/lib/pageCatalog';
import { TwoFactorGate } from './TwoFactorGate';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requireSubscription?: boolean;
  requireAdmin?: boolean;
  /** Restrict to organization owner + admin (not regular members). */
  requireOrgAdmin?: boolean;
  /** Block the route unless the user's plan includes this feature. */
  requireFeature?: AppFeature;
  /** Block unless the user's role grants access (view or edit) to this page.
   *  Drives custom-role / per-page gating; supersedes requireOrgAdmin where set. */
  requirePage?: PageKey;
  /** A part of a page (see ACCESS_PARTS) the owner can close for one person: closed, the page says it is not open. */
  requirePart?: string;
}

/**
 * A page that needs a log-in. First: is somebody logged in, and, for an
 * account with two-factor, was the code given in this log-in (TwoFactorGate)?
 * Only then the rest is looked at: the plan, the role, the pages that are open.
 */
export const ProtectedRoute: React.FC<ProtectedRouteProps> = (props) => {
  const { user, loading: authLoading } = useAuth();
  // While it is not known who is here, and for nobody, the checks below say what to show (a spinner, the log-in page).
  if (authLoading || !user) return <GuardedRoute {...props} />;
  return (
    <TwoFactorGate userId={user.userId}>
      <GuardedRoute {...props} />
    </TwoFactorGate>
  );
};

const GuardedRoute: React.FC<ProtectedRouteProps> = ({
  children,
  requireSubscription = false,
  requireAdmin = false,
  requireOrgAdmin = false,
  requireFeature,
  requirePage,
  requirePart,
}) => {
  const { user, loading: authLoading } = useAuth();
  const { canAccessFeatures, hasFeature, loading: subLoading } = useSubscription();
  const {
    isAdmin: isOrgAdminOrOwner, loading: orgLoading,
    canAccessPage, permissionsLoading, partOpen,
  } = useOrganization();
  const location = useLocation();

  // ── Loading state ──────────────────────────────────
  // Only block on auth — subscription/org load in the background to avoid
  // full-page unmount/remount flashes on every state transition.
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto" />
          <p className="mt-2 text-sm text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }

  // ── Not authenticated ──────────────────────────────
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // ── Admin required ─────────────────────────────────
  const canAccessAdmin = user.role === 'admin' || isAppOwner(user.userId);
  if (requireAdmin && !canAccessAdmin) {
    return <Navigate to="/dashboard" replace />;
  }

  // ── Subscription required ──────────────────────────
  // Don't redirect while subscription is still loading — avoids flash to /pricing
  if (requireSubscription && !canAccessFeatures && !subLoading && !orgLoading) {
    return <Navigate to="/pricing" state={{ from: location }} replace />;
  }

  // ── Feature required (plan gate) ───────────────────
  // Wait for subscription to finish loading so we don't false-redirect during
  // the initial fetch. App owner always passes (acts as global override).
  if (requireFeature && !subLoading && !hasFeature(requireFeature) && !isAppOwner(user.userId)) {
    return <Navigate to="/pricing" state={{ from: location, requiredFeature: requireFeature }} replace />;
  }

  // ── Org-admin required (Dashboard / HR / Payroll / Time / Expenses /
  //    Reports / Contracts / Team / Files / Comments / Inbox) ─────────
  // Do not render the route until org role is known — otherwise
  // restricted UI can flash before we redirect members to /tasks.
  if (requireOrgAdmin && orgLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto" />
          <p className="mt-2 text-sm text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }
  // Wait for org info before deciding so we don't redirect during the
  // initial fetch race. Members land on /tasks (their personal home).
  if (requireOrgAdmin && !isOrgAdminOrOwner && !isAppOwner(user.userId)) {
    return <Navigate to="/tasks" replace />;
  }

  // ── Per-page access (custom roles) ─────────────────
  // Wait until org + custom roles are loaded so we don't decide on stale
  // (member-fallback) permissions for a custom-role user. App owner bypasses.
  if (requirePage && permissionsLoading && !isAppOwner(user.userId)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto" />
          <p className="mt-2 text-sm text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }
  // my_tasks is always available, so /tasks is a safe landing page for anyone
  // bounced from a page their role doesn't grant.
  if (requirePage && !canAccessPage(requirePage) && !isAppOwner(user.userId)) {
    return <Navigate to="/tasks" replace />;
  }

  if (requirePart && partOpen && !partOpen(requirePart) && !isAppOwner(user.userId)) {
    return (
      <div role="status" className="grid flex-1 place-items-center p-6 text-center">
        <div className="flex max-w-sm flex-col items-center gap-2">
          <Lock className="h-5 w-5 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-foreground">This page is not open for you.</p>
          <p className="text-sm text-muted-foreground">Ask the owner of your organisation if you need it.</p>
        </div>
      </div>
    );
  }

  // The clock-in gate used to wrap children here, but ProtectedRoute is the
  // per-route `element` so it (and the gate) re-mounted on every navigation.
  // That made `useTimeTracking()` re-fetch and flash the full-screen
  // "Loading your workspace…" spinner each time the user clicked a sidebar
  // link. The gate is now hoisted into AppLayout so it mounts once for the
  // whole authenticated session.
  return <>{children}</>;
};

export default ProtectedRoute;
