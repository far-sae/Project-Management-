import React, { useCallback, useEffect, useState } from 'react';
import { usePartOpen } from '@/hooks/usePartOpen';
import { PageCredits } from '@/components/credits/PageCredits';
import { partForTab } from '@/lib/memberAccess';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { readCampaignHandOver, type CampaignHandOver } from '@/services/bookingShare';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import {
  ProspectsTab, GroupsTab, TemplatesTab, AccountsTab, ComposeTab, CampaignsTab,
  SequencesTab, TasksTab, RepliesTab, SuppressionTab, SettingsTab,
} from '@/components/email';
import type { EmailTemplate } from '@/lib/email/types';
import { readiness, type Readiness } from '@/lib/email/readiness';
import { queryableOrgId } from '@/lib/email/orgId';
import { listAccounts, listMailboxStatus } from '@/services/supabase/email';
import { SetupChecklist } from '@/components/email/SetupChecklist';
import { PageHeader } from '@/components/common/PageHeader';
import { WarmupServiceCard } from '@/components/email/WarmupServiceCard';
import { ReplyLabelsSetting } from '@/components/email/ReplyLabelsSetting';
import { DraftCheckSetting } from '@/components/email/DraftCheckSetting';

/**
 * The parts of the page are tabs along the top. Prospects and Groups lead, in
 * that order: they are the audience, and every tab after them is something you
 * do to it. Templates follows them: it is the last thing that exists before a
 * message does. Campaigns stays the tab the page opens on; it is what an admin
 * opens the page to check. A tab can be opened by its address
 * ("/email?tab=sequences"), so other pages can lead straight to it.
 */
const EMAIL_TABS = [
  { value: 'prospects', label: 'Prospects' }, { value: 'groups', label: 'Groups' }, { value: 'templates', label: 'Templates' },
  { value: 'campaigns', label: 'Campaigns' }, { value: 'sequences', label: 'Sequences' }, { value: 'tasks', label: 'Tasks' },
  { value: 'replies', label: 'Inbox' },
  { value: 'accounts', label: 'Accounts' }, { value: 'suppression', label: 'Suppression' }, { value: 'settings', label: 'Settings' },
] as const;
type EmailTabValue = (typeof EMAIL_TABS)[number]['value'];
const isEmailTab = (value: unknown): value is EmailTabValue => EMAIL_TABS.some((t) => t.value === value);

export const Email: React.FC = () => {
  const { user } = useAuth();
  const { organization, isAdmin, loading: orgLoading } = useOrganization();
  const { selected, isAll, isUnassigned, select, loading: workspaceLoading, preferredWorkspaceId } = useSelectedWorkspace();
  const [params, setParams] = useSearchParams();
  const named = params.get('tab');
  // The owner can close one tab for one person (Team page): it is not shown, and its address opens another.
  const partOpen = usePartOpen();
  const shownTabs = EMAIL_TABS.filter((t) => partOpen(partForTab('email', t.value)));
  const firstTab: EmailTabValue = shownTabs.some((t) => t.value === 'campaigns') ? 'campaigns' : shownTabs[0]?.value ?? 'campaigns';
  const activeTab: EmailTabValue = isEmailTab(named) && shownTabs.some((t) => t.value === named) ? named : firstTab;
  const setActiveTab = useCallback((tab: EmailTabValue) => {
    setParams((before) => {
      const next = new URLSearchParams(before);
      next.set('tab', tab);
      return next;
    }, { replace: true });
  }, [setParams]);
  /**
   * A template on its way into the composer. Held here rather than in
   * TemplatesTab because the hand-off crosses tabs, and cleared by ComposeTab
   * the moment it lands so that picking the same template twice registers as
   * a second request rather than as no change at all.
   */
  const [pendingTemplate, setPendingTemplate] = useState<EmailTemplate | null>(null);
  /**
   * An email the Booking page handed over ("Send as a campaign"): its words
   * and its people, carried in the router's own memory. The composer opens
   * with it; nothing is made or sent until its usual review is pressed. It is
   * taken out of the router's memory at once, so coming back to this page
   * later never opens the same email again.
   */
  const location = useLocation();
  const navigate = useNavigate();
  const [handOver, setHandOver] = useState<CampaignHandOver | null>(() => readCampaignHandOver(location.state));
  useEffect(() => {
    if (readCampaignHandOver(location.state)) navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [location.pathname, location.search, location.state, navigate]);
  /** True while the campaign composer is open in place of the campaign list. */
  const [composing, setComposing] = useState(() => handOver !== null);
  const closeComposer = useCallback(() => { setComposing(false); setHandOver(null); }, []);

  const useTemplate = useCallback((template: EmailTemplate) => {
    setPendingTemplate(template);
    // Campaigns, in its composing state — there is no Compose tab to go to
    // any more, and a template is wording for a campaign or for a sequence
    // step, both of which are reached from the thing they belong to.
    setComposing(true);
    setActiveTab('campaigns');
  }, [setActiveTab]);
  const clearPendingTemplate = useCallback(() => setPendingTemplate(null), []);

  /**
   * The organization to query with, or '' while one is still resolving.
   *
   * AuthContext fills `user.organizationId` with `local-<user id>` the instant
   * a session exists, so the interface has something to render against before
   * OrganizationContext finishes. Passing that through to a query does not
   * return nothing — it returns 400, because every organization_id in this
   * feature is a uuid column and `local-…` is not a uuid. Campaigns, accounts
   * and mailbox health all failed together and it read like a broken feature
   * rather than a page that asked a few hundred milliseconds too early.
   *
   * Every screen here already guards on `if (!orgId)`, so '' takes the path
   * those guards were written for.
   */
  const orgId = queryableOrgId(organization?.organizationId ?? user?.organizationId);
  useEffect(() => {
    if (workspaceLoading || (!isAll && !isUnassigned)) return;
    // The workspace used last, never simply the oldest one (see WorkspaceContext).
    const wanted = preferredWorkspaceId ?? null;
    if (wanted) select(wanted);
  }, [isAll, isUnassigned, select, workspaceLoading, preferredWorkspaceId]);
  const workspaceId = selected?.workspaceId ?? null;

  /**
   * Where setup has got to, read once here and shown above the tabs.
   *
   * Above them, not inside Accounts, because the tabs are in the order they
   * were built rather than the order somebody works: Accounts sits near the
   * end and Compose will take a campaign from an organization that has no
   * mailbox at all. Somebody can write most of an email before anything tells
   * them it cannot be sent.
   *
   * A failure to read it is swallowed: this annotates the page and must never
   * be the reason the page does not load.
   */
  const [setup, setSetup] = useState<Readiness | null>(null);

  const loadReadiness = useCallback(async () => {
    if (!orgId) { setSetup(null); return; }
    try {
      const [accounts, health] = await Promise.all([
        listAccounts(orgId, workspaceId),
        listMailboxStatus(orgId, workspaceId),
      ]);
      setSetup(readiness(accounts, health));
    } catch {
      setSetup(null);
    }
  }, [orgId, workspaceId]);

  useEffect(() => { void loadReadiness(); }, [loadReadiness]);

  return (
    <main className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden bg-background px-4 py-6 lg:px-6">
      <PageHeader
        className="mb-6"
        title="Email"
        description={`Send one email to many leads, or a sequence of follow-ups that stops when they reply, for ${selected?.name ?? 'this workspace'}.`}
        actions={<PageCredits />}
        clock
      />

      {/*
        Nothing is queried, and nothing claims to be empty, until there is a
        real organization to query for. Rendering the tabs against a
        not-yet-resolved organization means every list shows its "nothing yet"
        state for a person who may well have hundreds of things — which is the
        same lie as an error rendered as an empty list, arriving a different
        way.
      */}
      {!orgId || !workspaceId ? (
        <div className="py-16 text-center text-muted-foreground">
          {orgLoading || workspaceLoading ? (
            <>
              <Loader2 className="mx-auto mb-4 h-10 w-10 animate-spin text-muted-foreground/60" />
              <p>Loading your workspace…</p>
            </>
          ) : (
            // A workspace is all this page needs. Leads are emailed long before a deal is won and a project exists.
            <p>Select or create a workspace to use email marketing.</p>
          )}
        </div>
      ) : (
      <>
      <div className="mb-6">
        {setup && (
          <SetupChecklist readiness={setup} onGoToAccounts={() => setActiveTab('accounts')} />
        )}
      </div>

      <Tabs value={activeTab} onValueChange={(v) => { if (isEmailTab(v)) setActiveTab(v); }}>
        <TabsList>
          {shownTabs.map((t) => <TabsTrigger key={t.value} value={t.value}>{t.label}</TabsTrigger>)}
        </TabsList>

        <TabsContent value="prospects">
          <ProspectsTab orgId={orgId} workspaceId={workspaceId} />
        </TabsContent>

        <TabsContent value="groups">
          <GroupsTab orgId={orgId} workspaceId={workspaceId} />
        </TabsContent>

        <TabsContent value="templates">
          <TemplatesTab orgId={orgId} workspaceId={workspaceId} onUseTemplate={useTemplate} />
        </TabsContent>

        <TabsContent value="campaigns">
          {/* One surface, two states: the list, or the composer that adds to
              it. Compose was a tab of its own, which read as a third place to
              write an email beside Campaigns and Sequences — and it is not
              one, it is the form that creates a campaign. */}
          {composing ? (
            <ComposeTab
              orgId={orgId}
              workspaceId={workspaceId}
              isAdmin={isAdmin}
              onSent={closeComposer}
              onCancel={closeComposer}
              pendingTemplate={pendingTemplate}
              onTemplateLoaded={clearPendingTemplate}
              handOver={handOver}
            />
          ) : (
            <CampaignsTab
              orgId={orgId}
              workspaceId={workspaceId}
              canManageCredits={isAdmin}
              onNewCampaign={() => setComposing(true)}
            />
          )}
        </TabsContent>

        <TabsContent value="sequences">
          <SequencesTab orgId={orgId} workspaceId={workspaceId} />
        </TabsContent>

        <TabsContent value="tasks">
          <TasksTab orgId={orgId} workspaceId={workspaceId} />
        </TabsContent>

        <TabsContent value="replies">
          <RepliesTab orgId={orgId} workspaceId={workspaceId} />
        </TabsContent>

        <TabsContent value="accounts">
          <AccountsTab orgId={orgId} workspaceId={workspaceId} isAdmin={isAdmin} />
        </TabsContent>

        <TabsContent value="suppression">
          <SuppressionTab orgId={orgId} isAdmin={isAdmin} />
        </TabsContent>

        <TabsContent value="settings">
          <SettingsTab orgId={orgId} isAdmin={isAdmin} orgTimezone={organization?.settings?.timezone ?? 'UTC'} />
          {/* This workspace's own switch: the AI gives each new reply a label (off until an owner or admin turns it on). */}
          <ReplyLabelsSetting workspaceId={workspaceId} isAdmin={isAdmin} />
          {/* This workspace's own switch: an AI draft is read against what the business offers (on from the start: no extra credits). */}
          <DraftCheckSetting workspaceId={workspaceId} isAdmin={isAdmin} />
          <WarmupServiceCard orgId={orgId} isAdmin={isAdmin} />
          <p className="mt-6 text-sm text-muted-foreground">
            To let Claude or ChatGPT send email for you, go to <Link className="font-medium text-foreground underline underline-offset-2" to="/settings?tab=connectors">Settings, Connectors</Link>.
          </p>
        </TabsContent>
      </Tabs>
      </>
      )}
    </main>
  );
};

export default Email;
