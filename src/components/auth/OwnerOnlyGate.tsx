import React from 'react';
import { Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { isAppOwner } from '@/lib/app-owner';
import { hrGiven } from '@/lib/memberAccess';

/**
 * Only the organization owner (and the app owner) may open the wrapped page,
 * and, with `orHr`, a member the owner gave HR to on the Team page.
 */
export const OwnerOnlyGate: React.FC<{ children: React.ReactNode; orHr?: boolean }> = ({ children, orHr }) => {
  const { user } = useAuth();
  const { isOwner, loading, hrAccess, permissionsLoading } = useOrganization();
  if (!user) return null;
  if (isOwner || isAppOwner(user.userId)) return <>{children}</>;
  if (orHr && hrGiven(hrAccess).use) return <>{children}</>;
  // What a member was given is read after the organisation: nobody is sent away before the answer is there.
  if (loading || (orHr && permissionsLoading)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    );
  }
  return <Navigate to="/tasks" replace />;
};
