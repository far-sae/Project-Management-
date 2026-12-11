import React, { useEffect, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { PageCredits } from '@/components/credits/PageCredits';
import { useOrganization } from '@/context/OrganizationContext';
import { useWorkspaceForCreate } from '@/hooks/useCrmHub';
import { usePartOpen } from '@/hooks/usePartOpen';
import { publicText } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { errorSentence, prospectSetup } from '@/services/prospects/client';
import { PageHeader } from '@/components/common/PageHeader';
import { BuyerGroups } from '@/components/crmHub/findLeads/BuyerGroups';
import { GroupResults } from '@/components/crmHub/findLeads/GroupResults';
import { PdlLeads } from '@/components/crmHub/findLeads/PdlLeads';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ProspectFilters, ProspectSetup } from '../../../api/_prospect/shared/types';

/**
 * Find leads: search People Data Labs for the people you want to reach, check
 * their emails are real, and add them to the Email page as prospects (not to
 * the CRM's leads; "Move to CRM" there makes one a lead). Each person a search
 * shows uses one People Data Labs credit, so the page says the most a search
 * can cost and asks first. For the organisation's owner and admins.
 *
 * Three views, as tabs on top:
 *   Search         the filters, the people found and the saved searches;
 *   Buyer groups   the AI names who to sell to, from the person's website or
 *                  like the clients already won, as searches to save. Only for
 *                  somebody who has the part "Buyer groups and lookalikes (AI)"
 *                  (Team page, Pages; the server checks the same);
 *   Results        what became of the people each saved search found.
 *
 * The search stays as it is while another tab is open: the people on it were
 * paid for, so looking at another tab never throws them away.
 */

const BOX = 'rounded-lg border border-border bg-card';
type View = 'search' | 'groups' | 'results';

export const CrmFindLeadsPage: React.FC<{
  /** Kept so older callers still type-check; nothing waits any more. */
  pollDelay?: (seconds: number) => number;
}> = () => {
  const { isAdmin, organization } = useOrganization();
  const organizationId = organization?.organizationId ?? null;
  const workspaceId = useWorkspaceForCreate();
  const mayGroup = usePartOpen()('crm_buyer_groups');

  const [setup, setSetup] = useState<ProspectSetup | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [view, setView] = useState<View>('search');
  /** The views that were opened: each is made when first opened, and kept from then on. */
  const [opened, setOpened] = useState<View[]>(['search']);
  /** A buyer group to put in the search form, and a count that goes up when groups were saved. */
  const [incoming, setIncoming] = useState<{ filters: ProspectFilters; at: number } | null>(null);
  const [savedKey, setSavedKey] = useState(0);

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

  // Pages follow the workspace: a group of another workspace is not put in this one's search.
  useEffect(() => { setIncoming(null); }, [workspaceId]);

  // Somebody the part was closed for is not left on its tab.
  const shown: View = view === 'groups' && !mayGroup ? 'search' : view;
  const open = (next: View) => {
    setView(next);
    setOpened((old) => (old.includes(next) ? old : [...old, next]));
  };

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
    <>
      <Tabs value={shown} onValueChange={(v) => open(v as View)}>
        <TabsList aria-label="Find leads">
          <TabsTrigger value="search">Search</TabsTrigger>
          {mayGroup && <TabsTrigger value="groups">Buyer groups</TabsTrigger>}
          <TabsTrigger value="results">Results</TabsTrigger>
        </TabsList>
      </Tabs>
      <div role="tabpanel" aria-label="Search" hidden={shown !== 'search'} className={cn(shown === 'search' && 'flex flex-col gap-6')}>
        <PdlLeads
          workspaceId={workspaceId} organizationId={organizationId} deepVerify={setup.deepVerify === true}
          phoneCheck={setup.phoneCheck === true} phoneProblem={setup.phoneProblem ?? null}
          incoming={incoming} savedKey={savedKey}
        />
      </div>
      {mayGroup && opened.includes('groups') && (
        <div role="tabpanel" aria-label="Buyer groups" hidden={shown !== 'groups'}>
          <BuyerGroups
            workspaceId={workspaceId} organizationId={organizationId}
            onSaved={() => setSavedKey((n) => n + 1)}
            onUse={(filters) => { setIncoming({ filters, at: Date.now() }); setView('search'); }}
          />
        </div>
      )}
      {opened.includes('results') && (
        <div role="tabpanel" aria-label="Results" hidden={shown !== 'results'}>
          <GroupResults workspaceId={workspaceId} active={shown === 'results'} />
        </div>
      )}
    </>,
  );
};

export default CrmFindLeadsPage;
