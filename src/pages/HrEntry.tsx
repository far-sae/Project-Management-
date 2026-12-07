import React from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { isAppOwner } from '@/lib/app-owner';
import { hrGiven } from '@/lib/memberAccess';
import { HR } from '@/pages/HR';
import { MyHR } from '@/pages/MyHR';

/**
 * The one "HR" of the menu. The owner, and a member or admin the owner gave
 * HR on the Team page, open all of HR (with a "Me" tab for their own).
 * Everybody else opens only their own hours, leave, payslips, documents and
 * expenses: that part can never be closed. The database keeps each person to
 * their own anyway (251_hr_self_service.sql, 254_hr_leavers.sql).
 */
export const HrEntry: React.FC = () => {
  const { user } = useAuth();
  const { isOwner, hrAccess, canAccessPage, loading, permissionsLoading } = useOrganization();
  if (!user) return null;
  if (isOwner || isAppOwner(user.userId)) return <HR />;
  if (loading || permissionsLoading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-background py-12">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    );
  }
  // Closing HR for a person on the Team page closes the team part only.
  if (hrGiven(hrAccess).use && canAccessPage('hr')) return <HR />;
  return <MyHR />;
};

/** Old links to My HR (/my-hr?tab=leave) open the Me part of HR on the same tab. */
export const MyHrRedirect: React.FC = () => {
  const [params] = useSearchParams();
  const next = new URLSearchParams({ tab: 'me' });
  const tab = params.get('tab');
  if (tab) next.set('me', tab);
  return <Navigate to={`/hr?${next.toString()}`} replace />;
};

export default HrEntry;
