import React, { useEffect, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { PageCredits } from '@/components/credits/PageCredits';
import { useOrganization } from '@/context/OrganizationContext';
import { useWorkspaceForCreate } from '@/hooks/useCrmHub';
import { publicText } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { errorSentence, prospectSetup } from '@/services/prospects/client';
import { PageHeader } from '@/components/common/PageHeader';
import { PdlLeads } from '@/components/crmHub/findLeads/PdlLeads';
import type { ProspectSetup } from '../../../api/_prospect/shared/types';

/**
 * Find leads: search People Data Labs for the people you want to reach, check
 * their emails are real, and add them to the Email page as prospects (not to
 * the CRM's leads; "Move to CRM" there makes one a lead). Each person a search
 * shows uses one People Data Labs credit, so the page says the most a search
 * can cost and asks first. For the organisation's owner and admins.
 */

const BOX = 'rounded-lg border border-border bg-card';

export const CrmFindLeadsPage: React.FC<{
  /** Kept so older callers still type-check; nothing waits any more. */
  pollDelay?: (seconds: number) => number;
}> = () => {
  const { isAdmin, organization } = useOrganization();
  const organizationId = organization?.organizationId ?? null;
  const workspaceId = useWorkspaceForCreate();

  const [setup, setSetup] = useState<ProspectSetup | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin || !workspaceId) return;
    let alive = true;
    setSetup(null);
    setSetupError(null);
    prospectSetup(workspaceId)
      .then((answer) => { if (alive) setSetup(answer); })
      .catch((err) => { if (alive) setSetupError(errorSentence(err)); });
    return () => { alive = false; };
  }, [isAdmin, workspaceId]);

  const shell = (children: React.ReactNode) => (
    <main className="min-w-0 flex-1 overflow-y-auto bg-background">
      <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
        <PageHeader
          title="Find leads"
          description="Search for the people you want to reach, check their emails are real, then add them to your Email prospects. Use the filters, or say who you want in plain words and let the AI fill them in. Each person shown is paid for with your credits."
          actions={<PageCredits />}
          clock
        />
        {children}
      </div>
    </main>
  );
  const notice = (text: React.ReactNode) => (
    <div className={cn(BOX, 'flex flex-col items-center gap-2 border-dashed px-4 py-12 text-center')}>
      <Users className="h-5 w-5 text-muted-foreground" aria-hidden />
      <p className="max-w-xl text-sm text-muted-foreground">{text}</p>
    </div>
  );

  if (!isAdmin) return shell(notice('Only the owner and admins can find leads.'));
  if (!workspaceId) return shell(notice('Pick a workspace in the sidebar first. The people you add go into that workspace.'));
  if (setupError) return shell(notice(<span role="alert">{setupError}</span>));
  if (!setup) {
    return shell(
      <div className="py-12 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label="Checking" /></div>,
    );
  }
  if (!setup.ready || !organizationId) return shell(notice(publicText(setup.problem ?? 'Finding leads is not set up yet.')));
  return shell(
    <PdlLeads
      workspaceId={workspaceId} organizationId={organizationId} deepVerify={setup.deepVerify === true}
      phoneCheck={setup.phoneCheck === true} phoneProblem={setup.phoneProblem ?? null}
    />,
  );
};

export default CrmFindLeadsPage;
