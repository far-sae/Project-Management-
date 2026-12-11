import React, { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { PageCredits } from '@/components/credits/PageCredits';
import { HeaderClock } from '@/components/time/HeaderClock';
import { Loader2, Layers, Lock } from 'lucide-react';
import { usePartOpen } from '@/hooks/usePartOpen';
import { partForPath } from '@/lib/memberAccess';
import { CrmCurrencyProvider } from '@/context/CrmCurrencyContext';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { cn } from '@/lib/utils';

/** In the order the work flows: a lead becomes a deal, a deal is agreed and invoiced, a won deal becomes a project. */
export const CRM_TABS: Array<{ to: string; label: string }> = [
  { to: '/crm/dashboard', label: 'Overview' },
  { to: '/crm/contacts', label: 'Leads' },
  // What the people who were emailed wrote back, from every connected mailbox.
  { to: '/crm/inbox', label: 'Inbox' },
  { to: '/crm/companies', label: 'Companies' },
  { to: '/crm/deals', label: 'Deals' },
  { to: '/crm/agreements', label: 'Agreements' },
  { to: '/crm/invoices', label: 'Invoices' },
  { to: '/crm/accounts', label: 'Accounts' },
  { to: '/crm/tasks', label: 'Follow-ups' },
  // Each person's own page where a lead picks a free time for a meeting.
  { to: '/crm/booking', label: 'Booking' },
  { to: '/crm/automation', label: 'Automation' },
  { to: '/crm/activity', label: 'Activity' },
  { to: '/crm/reports', label: 'Reports' },
  { to: '/crm/tags', label: 'Tags' },
  { to: '/crm/settings', label: 'Settings' },
];

export const CrmLayout: React.FC = () => (
  <CrmCurrencyProvider>
    <CrmLayoutInner />
  </CrmCurrencyProvider>
);

const CrmLayoutInner: React.FC = () => {
  const { selected, isAll, isUnassigned, select, DEFAULT_WORKSPACE_ID, workspaces, loading } = useSelectedWorkspace();
  // The owner can close one part of the CRM for one person (Team page): it leaves the menu and its pages stay shut.
  const partOpen = usePartOpen();
  const { pathname } = useLocation();
  const openHere = (path: string) => {
    const part = partForPath(path);
    return !part || partOpen(part);
  };
  const tabs = CRM_TABS.filter(({ to }) => openHere(to));

  // The CRM always works inside one workspace: leads, deals and the projects
  // they turn into belong together.
  useEffect(() => {
    if (loading || (!isAll && !isUnassigned)) return;
    const target = workspaces.find((workspace) => workspace.workspaceId === DEFAULT_WORKSPACE_ID)
      ?? workspaces[0];
    if (target) select(target.workspaceId);
  }, [DEFAULT_WORKSPACE_ID, isAll, isUnassigned, loading, select, workspaces]);

  if (loading || !selected) {
    return (
      <div className="grid flex-1 place-items-center bg-background">
        <div className="text-center text-sm text-muted-foreground">
          {workspaces.length === 0 && !loading ? (
            'Create a workspace to use the CRM.'
          ) : (
            <Loader2 className="mx-auto h-6 w-6 animate-spin" />
          )}
        </div>
      </div>
    );
  }

  return (
    // --crm-bar: how tall the row of tabs is. What a CRM page keeps in view while it scrolls (a toolbar, a
    // preview) starts that far down, under the row and not behind it.
    <div className="flex min-w-0 flex-1 flex-col overflow-clip [--crm-bar:2.5rem]">
      {/* The row of tabs stays at the top, whole, while the page scrolls under it. It used to move up with the
          page: a small scroll cut the top off the credits, the workspace and the clock. */}
      <div className="sticky top-0 z-20 flex items-end justify-between gap-3 border-b border-border bg-background px-4 lg:px-6">
        <nav aria-label="CRM sections" className="-mb-px flex min-w-0 items-stretch gap-1 overflow-x-auto">
          {tabs.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  'inline-flex h-10 items-center whitespace-nowrap border-b-2 px-2.5 text-sm font-medium transition-colors',
                  isActive
                    ? 'border-foreground text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )
              }
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mb-2 flex shrink-0 items-center gap-3">
          {/* The team's credits: they go down straight after something is used (a call, a lead found, AI). */}
          <PageCredits />
          <div
            className="hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex"
            title="Change workspace from the switcher in the sidebar"
          >
            <Layers className="h-3.5 w-3.5" />
            <span className="max-w-[14rem] truncate font-medium text-foreground">{selected.name}</span>
          </div>
          {/* The clock, once for every CRM page (they have no top bar of their own). */}
          <HeaderClock />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-clip">
        {openHere(pathname) ? <Outlet /> : (
          <div role="status" className="grid flex-1 place-items-center p-6 text-center">
            <div className="flex max-w-sm flex-col items-center gap-2">
              <Lock className="h-5 w-5 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium text-foreground">This part of the CRM is not open for you.</p>
              <p className="text-sm text-muted-foreground">Ask the owner of your organisation if you need it.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CrmLayout;
