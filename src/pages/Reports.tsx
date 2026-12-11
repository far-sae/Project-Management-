import { SetupHint } from '@/components/common/SetupHint';
import { MemberAvatar } from '@/components/common/MemberAvatar';
import { publicText } from '@/lib/publicError';
import { publicMessage } from '@/lib/publicError';
import React, { useCallback, useMemo, useState, useEffect } from 'react';
import { useOrgCurrency } from '@/hooks/useOrgCurrency';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  BarChart3, TrendingUp, Loader2, ArrowRight,
  Users, Briefcase, Timer, LayoutDashboard, FolderKanban, Lock,
  FileText, RefreshCw, AlertTriangle, AlertCircle, X, Download,
  Sparkles, Brain, ShieldAlert, Lightbulb, MessageSquare, Send, Trophy,
} from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useAuth } from '@/context/AuthContext';
import { useProjects } from '@/hooks/useProjects';
import { useAllTasks } from '@/hooks/useAllTasks';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { useOrganization } from '@/context/OrganizationContext';
import { useSubscription } from '@/context/SubscriptionContext';
import { usePartOpen } from '@/hooks/usePartOpen';
import { removeOrganizationMember } from '@/services/supabase/organizations';
import { canRemoveFromOrganization } from '@/lib/adminPowers';
import { fenceOf } from '@/lib/adminHome';
import { getOrganizationContracts, type Contract } from '@/services/supabase/contracts';
import { getOrganizationTimeEntries, type TimeEntry } from '@/services/supabase/timeEntries';
import { getUserComments } from '@/services/supabase/database';
import { columnsOf, isTaskDone } from '@/lib/taskStats';
import {
  addedIn,
  aiCounts,
  contractMetrics,
  decimalHours,
  formatSeconds,
  hoursReport,
  projectRows,
  statusColor,
  statusTitle,
  taskTotals,
  teamInScope,
  toCsv,
  workloadRows,
  workspaceCards,
  type CsvCell,
  type ReportComment,
} from '@/lib/reportStats';
import { format } from 'date-fns';
import { getWorkspaceDisplayName } from '@/lib/workspaceDisplay';
import {
  generateReportInsights,
  answerReportQuestion,
  isAIEnabled,
  type ReportMetricsSnapshot,
  type ReportInsightsResponse,
  type AIError,
} from '@/services/ai';
import { Input } from '@/components/ui/input';
import { AppHeader } from '@/components/layout/AppHeader';
import { PageHeader } from '@/components/common/PageHeader';
import { StatStrip } from '@/components/common/StatStrip';
import { Badge } from '@/components/ui/badge';
import {
  DateRangeFilter,
  DateRangeValue,
  ALL_TIME,
} from '@/components/common/DateRangeFilter';

const ALL_WORKSPACES_ID = '__all__';

/** Hands a CSV file to the browser to save. */
function downloadCsv(name: string, rows: CsvCell[][]): void {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}-${format(new Date(), 'yyyy-MM-dd')}.csv`;
  document.body.appendChild(link);
  try {
    link.click();
  } catch {
    /* a browser without downloads: nothing to do */
  }
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const CsvButton: React.FC<{ onClick: () => void; label: string }> = ({ onClick, label }) => (
  <Button variant="outline" size="sm" onClick={onClick} aria-label={`Download CSV: ${label}`}>
    <Download className="w-3.5 h-3.5" />
    Download CSV
  </Button>
);

const th = 'py-2 pr-3 text-left text-xs font-medium text-muted-foreground';
const thNum = 'py-2 pl-3 text-right text-xs font-medium text-muted-foreground';
const td = 'py-2 pr-3 text-sm';
const tdNum = 'py-2 pl-3 text-right text-sm tabular-nums';

export const Reports: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { projects: allProjects } = useProjects();
  const { tasks: allTasks, loading, error: tasksError } = useAllTasks();
  const {
    filterProjects, filterTasks, isAll, selected: sidebarWorkspace, select: selectWorkspace, workspaces,
  } = useSelectedWorkspace();
  const org = useOrganization();
  const { organization, refreshOrganization, isAdmin, isOwner: isOrgOwner, canAccessPage } = org;
  const { hasFeature } = useSubscription();
  const companyCurrency = useOrgCurrency();
  const mayExport = usePartOpen()('action_export');
  // Contracts are shown only to people who may open the Contracts page.
  const mayContracts = Boolean(canAccessPage?.('contracts'));

  // Tab state
  const [activeTab, setActiveTab] = useState<'projects' | 'business'>('projects');
  const [reportWorkspaceId, setReportWorkspaceId] = useState<string>(ALL_WORKSPACES_ID);
  // The sidebar already scopes the projects and tasks to one workspace; while
  // it does, the report covers exactly that workspace: drop any in-page choice.
  useEffect(() => {
    if (!isAll) setReportWorkspaceId(ALL_WORKSPACES_ID);
  }, [isAll]);
  useEffect(() => {
    if (!mayContracts) setActiveTab('projects');
  }, [mayContracts]);
  const [dateRange, setDateRange] = useState<DateRangeValue>(ALL_TIME);
  const range = useMemo(() => ({ start: dateRange.start, end: dateRange.end }), [dateRange]);
  const rangeNote = dateRange.preset === 'all' ? 'All time' : 'In the chosen time';

  // Business reports state
  const [businessContracts, setBusinessContracts] = useState<Contract[] | null>(null);
  const [businessLoading, setBusinessLoading] = useState(false);
  const [businessError, setBusinessError] = useState<string | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState<string>('ALL');

  // Hours: shifts from the clock and time noted with comments.
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [noteComments, setNoteComments] = useState<ReportComment[]>([]);
  const [hoursLoading, setHoursLoading] = useState(false);
  const [hoursError, setHoursError] = useState<string | null>(null);

  // Remove member dialog state
  const [memberToRemove, setMemberToRemove] = useState<{ userId: string; displayName: string } | null>(null);
  const [removeMemberLoading, setRemoveMemberLoading] = useState(false);

  // AI insights state
  const aiAvailable = isAIEnabled();
  const [aiInsights, setAiInsights] = useState<ReportInsightsResponse | null>(null);
  const [aiInsightsLoading, setAiInsightsLoading] = useState(false);
  const [aiInsightsError, setAiInsightsError] = useState<string | null>(null);
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [aiAskLoading, setAiAskLoading] = useState(false);
  const [aiAskError, setAiAskError] = useState<string | null>(null);

  const orgId = organization?.organizationId || user?.organizationId || (user ? `local-${user.userId}` : '');
  const userId = user?.userId ?? null;

  // Refresh organization (members, etc.) on mount and when tab becomes visible so report shows current users
  useEffect(() => {
    refreshOrganization();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refreshOrganization({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadHours = useCallback(async () => {
    if (!userId || !orgId || orgId.startsWith('local-')) return;
    setHoursLoading(true);
    try {
      const [shifts, comments] = await Promise.all([
        getOrganizationTimeEntries(orgId, { throwOnError: true }),
        getUserComments(userId, orgId, { throwOnError: true }),
      ]);
      setEntries(shifts);
      setNoteComments(comments as ReportComment[]);
      setHoursError(null);
    } catch (err) {
      setHoursError(publicMessage(err, 'Please try again.'));
    } finally {
      setHoursLoading(false);
    }
  }, [orgId, userId]);

  useEffect(() => {
    void loadHours();
  }, [loadHours]);

  const fetchBusinessData = useCallback(async () => {
    if (!orgId || orgId.startsWith('local-')) return;
    setBusinessLoading(true);
    setBusinessError(null);
    try {
      setBusinessContracts(await getOrganizationContracts(orgId));
    } catch (error) {
      setBusinessError(publicMessage(error, 'Please try again.'));
    } finally {
      setBusinessLoading(false);
    }
  }, [orgId]);

  // Fetch business data when the tab is opened (only for people who may see contracts).
  useEffect(() => {
    if (activeTab === 'business' && mayContracts) void fetchBusinessData();
  }, [activeTab, mayContracts, fetchBusinessData]);

  // ── what the report covers ───────────────────────────────────────────────
  const columns = useMemo(() => columnsOf(allProjects), [allProjects]);
  const scopedProjects = useMemo(() => filterProjects(allProjects), [allProjects, filterProjects]);
  const filteredProjects = useMemo(
    () => (reportWorkspaceId === ALL_WORKSPACES_ID
      ? scopedProjects
      : scopedProjects.filter((p) => p.workspaceId === reportWorkspaceId)),
    [scopedProjects, reportWorkspaceId],
  );
  const filteredProjectIds = useMemo(() => new Set(filteredProjects.map((p) => p.projectId)), [filteredProjects]);
  /** Every task of the projects covered, whenever it was added. */
  const scopedTasks = useMemo(
    () => filterTasks(allTasks).filter((t) => filteredProjectIds.has(t.projectId)),
    [allTasks, filterTasks, filteredProjectIds],
  );
  const coversAll = isAll && reportWorkspaceId === ALL_WORKSPACES_ID;
  const scopeName = coversAll
    ? 'All workspaces'
    : !isAll
      ? (sidebarWorkspace ? getWorkspaceDisplayName(sidebarWorkspace) : 'This workspace')
      : (() => {
        const ws = workspaces.find((w) => w.workspaceId === reportWorkspaceId);
        return ws ? getWorkspaceDisplayName(ws) : 'This workspace';
      })();

  const totals = useMemo(() => taskTotals(scopedTasks, columns, range, new Date()), [scopedTasks, columns, range]);
  const totalProjects = filteredProjects.length;
  const totalTasks = totals.added;
  const perProject = useMemo(
    () => projectRows(filteredProjects, scopedTasks, columns, range, new Date()),
    [filteredProjects, scopedTasks, columns, range],
  );
  const workload = useMemo(() => workloadRows(scopedTasks, columns, range, new Date()), [scopedTasks, columns, range]);
  const workloadOf = useMemo(() => new Map(workload.map((w) => [w.key, w])), [workload]);

  const workspaceStats = useMemo(
    () => workspaceCards(
      workspaces.map((w) => ({ workspaceId: w.workspaceId, name: getWorkspaceDisplayName(w) })),
      scopedProjects,
      filterTasks(allTasks),
      columns,
      range,
    ),
    [workspaces, scopedProjects, allTasks, filterTasks, columns, range],
  );

  const team = useMemo(
    () => teamInScope(organization?.members ?? [], { all: coversAll, projects: filteredProjects, tasks: scopedTasks }),
    [organization?.members, coversAll, filteredProjects, scopedTasks],
  );
  const memberName = useMemo(() => {
    const names = new Map((organization?.members ?? []).map((m) => [m.userId, m.displayName || m.email]));
    return (id: string) => names.get(id) || undefined;
  }, [organization?.members]);

  // A shift on no project cannot be put in a workspace: it counts only for all
  // workspaces, and never for an Org admin who sees only some of them.
  const includeNoProject = coversAll && !fenceOf(org);
  const hours = useMemo(
    () => hoursReport({
      entries,
      comments: noteComments,
      projects: filteredProjects,
      tasks: scopedTasks,
      range,
      now: new Date(),
      includeNoProject,
      nameOf: memberName,
    }),
    [entries, noteComments, filteredProjects, scopedTasks, range, includeNoProject, memberName],
  );

  // Latest changes among the tasks added in the chosen time.
  const recentTasks = useMemo(
    () => scopedTasks
      .filter((t) => addedIn(t, range))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 8),
    [scopedTasks, range],
  );

  /** Aggregated snapshot for the AI insight call. Recomputes when filters change. */
  const aiSnapshot = useMemo<ReportMetricsSnapshot>(() => {
    const counts = aiCounts(scopedTasks, columns, new Date());
    const inTime = scopedTasks.filter((t) => addedIn(t, range));
    const byStatus: Record<string, number> = {};
    for (const t of inTime) {
      const title = statusTitle(t, columns);
      byStatus[title] = (byStatus[title] || 0) + 1;
    }
    const byPriority = { high: 0, medium: 0, low: 0 } as { high: number; medium: number; low: number };
    for (const t of inTime) {
      if (t.priority === 'high') byPriority.high++;
      else if (t.priority === 'low') byPriority.low++;
      else byPriority.medium++;
    }
    return {
      workspaceLabel: scopeName,
      totalProjects,
      totalTasks: totals.added,
      completedTasks: totals.finished,
      completionRate: totals.rate,
      overdueTasks: counts.overdue,
      stalledTasks: counts.stalled,
      unassignedTasks: workloadOf.get('unassigned')?.tasks ?? 0,
      highPriorityOpen: scopedTasks.filter((t) => t.priority === 'high' && !isTaskDone(t, columns)).length,
      timeLoggedMinutes: hours.totals.notedMinutes,
      recentlyCompleted7d: counts.recentlyCompleted7d,
      recentlyCreated7d: counts.recentlyCreated7d,
      byStatus,
      byPriority,
      topAssignees: workload
        .filter((w) => w.userId)
        .slice(0, 5)
        .map((u) => ({ name: u.name, total: u.tasks, done: u.done })),
      topProjects: [...perProject]
        .sort((a, b) => b.added - a.added)
        .slice(0, 5)
        .map((p) => ({ name: p.name, total: p.added, done: p.doneOfAdded, rate: p.rate })),
    };
  }, [scopedTasks, columns, range, scopeName, totalProjects, totals, workloadOf, hours, workload, perProject]);

  const handleGenerateAiInsights = async () => {
    if (!user) return;
    setAiInsightsLoading(true);
    setAiInsightsError(null);
    try {
      const insights = await generateReportInsights(user.userId, aiSnapshot);
      setAiInsights(insights);
    } catch (err) {
      const aiErr = err as AIError;
      setAiInsightsError(publicText(aiErr.message ?? '', 'Failed to generate insights.'));
    } finally {
      setAiInsightsLoading(false);
    }
  };

  const handleAskAi = async () => {
    if (!user || !aiQuestion.trim()) return;
    setAiAskLoading(true);
    setAiAskError(null);
    setAiAnswer(null);
    try {
      const answer = await answerReportQuestion(user.userId, aiSnapshot, aiQuestion);
      setAiAnswer(answer);
    } catch (err) {
      const aiErr = err as AIError;
      setAiAskError(publicText(aiErr.message ?? '', 'Could not answer that.'));
    } finally {
      setAiAskLoading(false);
    }
  };

  const businessMetrics = useMemo(
    () => contractMetrics(businessContracts ?? [], { currency: selectedCurrency, now: new Date(), companyCurrency }),
    [businessContracts, selectedCurrency, companyCurrency],
  );

  // ── CSV ──────────────────────────────────────────────────────────────────
  const csvProjects = () =>
    downloadCsv('report-projects', [
      ['Project', 'Tasks added', 'Tasks finished', 'Open now', 'Overdue now', 'Done rate %'],
      ...perProject.map((p) => [p.name, p.added, p.finished, p.open, p.overdue, p.rate]),
    ]);
  const csvWorkload = () =>
    downloadCsv('report-workload', [
      ['Person', 'Tasks', 'Done', 'Open', 'Overdue', 'On % of tasks'],
      ...workload.map((w) => [w.name, w.tasks, w.done, w.open, w.overdue, w.share]),
    ]);
  const csvHours = () =>
    downloadCsv('report-hours', [
      ['Kind', 'Name', 'Hours clocked in', 'Hours noted on tasks'],
      ...hours.byProject.map((r) => ['Project', r.name, decimalHours(r.clockSeconds), decimalHours(r.notedMinutes * 60)]),
      ...hours.byPerson.map((r) => ['Person', r.name, decimalHours(r.clockSeconds), decimalHours(r.notedMinutes * 60)]),
    ]);

  // Feature gate
  if (!hasFeature('reports')) {
    return (
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <AppHeader left={<span className="text-sm font-semibold">Reports</span>} />
        <div className="flex-1 overflow-y-auto">
          <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
            <PageHeader title="Reports" description="Productivity insights and analytics" />
            <div className="flex flex-col items-center justify-center rounded-lg border border-border py-16 text-center">
              <Lock className="mb-3 h-5 w-5 text-muted-foreground" />
              <p className="text-sm font-medium text-foreground">Reports &amp; Analytics</p>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                Get productivity insights — task overview, workload per user, time tracking, and workspace dashboards.
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Available on Basic plan and above</p>
              <Button className="mt-4" onClick={() => navigate('/pricing')}>
                Upgrade to Basic
              </Button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  // A spinner only on the first read; once tasks are on screen they stay while being read again.
  const firstLoad = loading && allTasks.length === 0 && !tasksError;
  const nothingToShow = Boolean(tasksError) && allTasks.length === 0;

  return (
    <>
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <AppHeader left={<span className="text-sm font-semibold">Reports</span>} />
        <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
        <PageHeader
          title="Reports"
          description={
            activeTab === 'projects'
              ? 'Tasks, workload, hours and workspaces'
              : 'Contracts: values and clients'
          }
          actions={
            activeTab === 'projects' ? (
              <>
                <DateRangeFilter value={dateRange} onChange={setDateRange} />
                {/* Only offer the in-page workspace filter while the sidebar
                    shows all workspaces — otherwise the sidebar owns the scope. */}
                {isAll && (
                  <>
                    <span className="text-sm font-medium text-foreground">Workspace</span>
                    <Select value={reportWorkspaceId} onValueChange={setReportWorkspaceId}>
                      <SelectTrigger className="w-[220px] bg-background">
                        <SelectValue placeholder="All workspaces" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL_WORKSPACES_ID}>All workspaces</SelectItem>
                        {workspaces.map((w) => (
                          <SelectItem key={w.workspaceId} value={w.workspaceId}>
                            {getWorkspaceDisplayName(w)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </>
                )}
              </>
            ) : undefined
          }
        />

        {/* Tab Navigation */}
        <div className="border-b">
          <div className="flex gap-4">
            <button
              onClick={() => setActiveTab('projects')}
              className={`-mb-px px-1 py-2 font-medium text-sm border-b-2 transition-colors ${activeTab === 'projects'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
            >
              Project Analytics
            </button>
            {mayContracts && (
              <button
                onClick={() => setActiveTab('business')}
                className={`-mb-px px-1 py-2 font-medium text-sm border-b-2 transition-colors ${activeTab === 'business'
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
              >
                Business Reports
              </button>
            )}
            <button
              onClick={() => navigate('/workload')}
              className="-mb-px px-1 py-2 font-medium text-sm border-b-2 transition-colors border-transparent text-muted-foreground hover:text-foreground"
            >
              Workload →
            </button>
          </div>
        </div>

        {/* Project Analytics Tab */}
        {activeTab === 'projects' && (
          <>
            {tasksError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>Tasks could not be loaded</AlertTitle>
                <AlertDescription>{tasksError}</AlertDescription>
              </Alert>
            )}
            {firstLoad ? (
              <div className="flex justify-center py-16">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : nothingToShow ? null : (
              <>
                {/* KPI Cards */}
                <StatStrip
                  items={[
                    { label: 'Projects', value: totalProjects, note: scopeName },
                    { label: 'Tasks added', value: totals.added, note: rangeNote },
                    { label: 'Tasks finished', value: totals.finished, note: rangeNote, tone: 'success' },
                    { label: 'Done rate', value: `${totals.rate}%`, note: 'Of tasks added, done now' },
                    { label: 'Overdue', value: totals.overdue, note: 'Open and past the due date', tone: totals.overdue > 0 ? 'danger' : 'default' },
                  ]}
                />

                {/* AI Insights */}
                <Card className="border border-primary/30 overflow-hidden">
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-primary/10 ring-1 ring-primary/30 text-primary flex items-center justify-center">
                          <Brain className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <CardTitle className="text-base">AI Insights</CardTitle>
                            <Badge variant="outline" className="border-primary/40 text-primary bg-primary/10 text-[0.6875rem]">
                              Beta
                            </Badge>
                          </div>
                          <p className="text-sm text-muted-foreground mt-0.5">
                            Executive summary, risks, and recommendations from your live metrics.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {aiInsights && (
                          <span className="text-xs text-muted-foreground hidden md:inline">
                            Generated {format(new Date(aiInsights.generatedAt), 'MMM d, p')}
                          </span>
                        )}
                        <Button
                          size="sm"
                          disabled={!aiAvailable || aiInsightsLoading || totalTasks === 0}
                          onClick={handleGenerateAiInsights}
                         
                        >
                          {aiInsightsLoading ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              Analyzing…
                            </>
                          ) : aiInsights ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5" />
                              Regenerate
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3.5 h-3.5" />
                              Generate insights
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {!aiAvailable && (
                      <Alert>
                        <AlertCircle className="h-4 w-4" />
                        <AlertTitle>AI insights are not switched on yet</AlertTitle>
                        <AlertDescription>
                          <SetupHint other="Please contact support to switch them on.">
                            Deploy the <code className="text-xs">ai-chat</code> Supabase Edge
                            Function and set <code className="text-xs">OPENAI_API_KEY</code> to
                            unlock AI insights.
                          </SetupHint>
                        </AlertDescription>
                      </Alert>
                    )}
                    {aiInsightsError && (
                      <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertTitle>Couldn't generate insights</AlertTitle>
                        <AlertDescription>{aiInsightsError}</AlertDescription>
                      </Alert>
                    )}
                    {!aiInsights && !aiInsightsLoading && !aiInsightsError && (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {[
                          { icon: Trophy, label: 'Wins', desc: 'What\'s working well right now' },
                          { icon: ShieldAlert, label: 'Risks', desc: 'Overdue, stalled, or unassigned' },
                          { icon: Lightbulb, label: 'Actions', desc: 'Concrete next steps for the team' },
                        ].map(({ icon: Icon, label, desc }) => (
                          <div
                            key={label}
                            className="rounded-lg border border-border/60 bg-card/60 p-3 flex items-start gap-2.5"
                          >
                            <Icon className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                            <div>
                              <p className="text-sm font-medium">{label}</p>
                              <p className="text-xs text-muted-foreground">{desc}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {aiInsightsLoading && (
                      <div className="space-y-3">
                        <div className="h-3 rounded bg-muted/70 animate-pulse w-3/4" />
                        <div className="h-3 rounded bg-muted/70 animate-pulse w-2/3" />
                        <div className="h-3 rounded bg-muted/70 animate-pulse w-5/6" />
                      </div>
                    )}
                    {aiInsights && (
                      <>
                        <div className="rounded-lg border border-border/60 bg-card p-4">
                          <p className="text-xs font-medium text-muted-foreground mb-1.5">
                            Executive summary
                          </p>
                          <p className="text-sm leading-relaxed">{aiInsights.summary}</p>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {aiInsights.highlights.map((h, idx) => {
                            const tone =
                              h.type === 'win'
                                ? { Icon: Trophy, ring: 'ring-success/30', text: 'text-success', bg: 'bg-success/10' }
                                : h.type === 'risk'
                                  ? { Icon: ShieldAlert, ring: 'ring-destructive/30', text: 'text-destructive', bg: 'bg-destructive/10' }
                                  : h.type === 'forecast'
                                    ? { Icon: TrendingUp, ring: 'ring-info/30', text: 'text-info', bg: 'bg-info/10' }
                                    : { Icon: Lightbulb, ring: 'ring-warning/30', text: 'text-warning-soft-foreground', bg: 'bg-warning/10' };
                            const Icon = tone.Icon;
                            return (
                              <div
                                key={`${h.title}-${idx}`}
                                className={`rounded-lg border border-border/60 bg-card p-3 flex gap-2.5 ring-1 ${tone.ring}`}
                              >
                                <div className={`w-8 h-8 rounded-lg ${tone.bg} ${tone.text} flex items-center justify-center shrink-0`}>
                                  <Icon className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold leading-snug">{h.title}</p>
                                  <p className="text-xs text-muted-foreground leading-relaxed mt-0.5">{h.detail}</p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        {aiInsights.forecast && (
                          <div className="rounded-lg border border-info/30 bg-info/5 p-3 flex gap-2.5">
                            <TrendingUp className="w-4 h-4 text-info mt-0.5 shrink-0" />
                            <div>
                              <p className="text-xs font-medium text-info mb-0.5">
                                Forecast
                              </p>
                              <p className="text-sm leading-relaxed">{aiInsights.forecast}</p>
                            </div>
                          </div>
                        )}
                        {aiInsights.recommendations.length > 0 && (
                          <div>
                            <p className="text-xs font-medium text-muted-foreground mb-2">
                              Recommended next steps
                            </p>
                            <ol className="space-y-1.5">
                              {aiInsights.recommendations.map((rec, idx) => (
                                <li
                                  key={`${idx}-${rec.slice(0, 12)}`}
                                  className="flex items-start gap-2 text-sm"
                                >
                                  <span className="mt-0.5 inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary/15 text-primary text-xs font-semibold shrink-0">
                                    {idx + 1}
                                  </span>
                                  <span className="leading-relaxed">{rec}</span>
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}
                      </>
                    )}

                    {/* Ask AI follow-up */}
                    <div className="pt-3 border-t border-border/60">
                      <p className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1.5">
                        <MessageSquare className="w-3 h-3" />
                        Ask anything about your data
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <Input
                          value={aiQuestion}
                          placeholder="e.g. Which person has the most overdue work?"
                          onChange={(e) => setAiQuestion(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !aiAskLoading) {
                              e.preventDefault();
                              void handleAskAi();
                            }
                          }}
                          disabled={!aiAvailable || aiAskLoading}
                          className="flex-1"
                        />
                        <Button
                          size="default"
                          onClick={() => void handleAskAi()}
                          disabled={!aiAvailable || aiAskLoading || !aiQuestion.trim()}
                          variant="outline"
                        >
                          {aiAskLoading ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <>
                              <Send className="w-3.5 h-3.5" />
                              Ask
                            </>
                          )}
                        </Button>
                      </div>
                      {aiAskError && (
                        <p className="text-xs text-destructive mt-2">{aiAskError}</p>
                      )}
                      {aiAnswer && (
                        <div className="mt-3 rounded-lg border border-border/60 bg-card p-3">
                          <p className="text-xs font-medium text-muted-foreground mb-1">
                            Answer
                          </p>
                          <p className="text-sm leading-relaxed whitespace-pre-wrap">{aiAnswer}</p>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>

                {/* Hours */}
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <Timer className="h-4 w-4 text-muted-foreground" />
                          <CardTitle>Hours</CardTitle>
                        </div>
                        <p className="text-sm text-muted-foreground">
                          Clocked in: shifts from the clock. A shift still open counts until now (24 hours at most).
                          Noted on tasks: time people wrote with a comment, on the day of the comment.
                          {!isAdmin && ' You see only your own shifts.'}
                        </p>
                      </div>
                      {mayExport && <CsvButton onClick={csvHours} label="hours" />}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {hoursError && (
                      <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertTitle>Hours could not be loaded</AlertTitle>
                        <AlertDescription>{hoursError}</AlertDescription>
                      </Alert>
                    )}
                    <div className="flex flex-wrap gap-6">
                      <div>
                        <p className="text-xs text-muted-foreground">Clocked in</p>
                        <p className="text-2xl font-semibold tabular-nums">{formatSeconds(hours.totals.clockSeconds)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Noted on tasks</p>
                        <p className="text-2xl font-semibold tabular-nums">{formatSeconds(hours.totals.notedMinutes * 60)}</p>
                      </div>
                      {hoursLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground self-center" />}
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                      {([
                        { id: 'hours-by-project', title: 'By project', head: 'Project', rows: hours.byProject.map((r) => ({ key: r.projectId ?? 'none', ...r })) },
                        { id: 'hours-by-person', title: 'By person', head: 'Person', rows: hours.byPerson.map((r) => ({ key: r.userId, ...r })) },
                      ]).map((table) => (
                        <div key={table.id} data-testid={table.id} className="min-w-0 overflow-x-auto">
                          <p className="text-sm font-medium mb-1">{table.title}</p>
                          {table.rows.length === 0 ? (
                            <p className="text-sm text-muted-foreground py-2">No hours in this time</p>
                          ) : (
                            <table className="w-full">
                              <thead>
                                <tr className="border-b border-border">
                                  <th className={th}>{table.head}</th>
                                  <th className={thNum}>Clocked in</th>
                                  <th className={thNum}>Noted on tasks</th>
                                </tr>
                              </thead>
                              <tbody>
                                {table.rows.map((r) => (
                                  <tr key={r.key} className="border-b border-border/60 last:border-0">
                                    <td className={td}>{r.name}</td>
                                    <td className={tdNum}>{formatSeconds(r.clockSeconds)}</td>
                                    <td className={tdNum}>{formatSeconds(r.notedMinutes * 60)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                {/* Task Overview and User Workload */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <Card>
                    <CardHeader className="pb-2">
                      <div className="flex items-center gap-2">
                        <LayoutDashboard className="h-4 w-4 text-muted-foreground" />
                        <CardTitle>Latest changes</CardTitle>
                      </div>
                      <p className="text-sm text-muted-foreground">Tasks added in this time, last changed first</p>
                    </CardHeader>
                    <CardContent data-testid="recent-tasks">
                      {recentTasks.length === 0 ? (
                        <p className="text-sm text-muted-foreground py-4">No tasks yet</p>
                      ) : (
                        <ul className="space-y-2">
                          {recentTasks.map((t) => (
                            <li
                              key={t.taskId}
                              onClick={() => navigate(`/project/${t.projectId}`)}
                              className="flex items-center justify-between p-3 rounded-lg cursor-pointer hover:bg-muted/50 border border-transparent hover:border-border"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="font-medium text-foreground truncate">{t.title}</p>
                                <p className="text-xs text-muted-foreground">
                                  {t.assignees?.length ? t.assignees.map((a) => a.displayName).join(', ') : 'Unassigned'} · {statusTitle(t, columns)}
                                </p>
                              </div>
                              <div className="w-2 h-2 rounded-full shrink-0 ml-2" style={{ backgroundColor: statusColor(t, columns) }} />
                              <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0 ml-2" />
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <Users className="h-4 w-4 text-muted-foreground" />
                            <CardTitle>Tasks by person</CardTitle>
                          </div>
                          <p className="text-sm text-muted-foreground">Tasks added in this time. A task with two people counts for both.</p>
                        </div>
                        {mayExport && <CsvButton onClick={csvWorkload} label="tasks by person" />}
                      </div>
                    </CardHeader>
                    <CardContent data-testid="workload">
                      {workload.length === 0 ? (
                        <p className="text-sm text-muted-foreground py-4">No tasks in this time</p>
                      ) : (
                        <div className="space-y-3">
                          {workload.map((w) => (
                            <div key={w.key} className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-8 h-8 rounded-full bg-info-soft flex items-center justify-center text-info-soft-foreground font-medium text-sm shrink-0">
                                  {w.userId ? w.name.charAt(0).toUpperCase() : '–'}
                                </div>
                                <div className="min-w-0">
                                  <p className="font-medium text-foreground truncate">{w.name}</p>
                                  <p className="text-xs text-muted-foreground">
                                    {w.done} done · {w.open} open{w.overdue > 0 ? ` · ${w.overdue} overdue` : ''}
                                  </p>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="font-semibold text-foreground">{w.tasks}</span>
                                <span className="text-xs text-muted-foreground ml-1">tasks · on {w.share}%</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>

                {/* Workspaces — a per-workspace breakdown only makes sense
                    while the report covers all workspaces. Real workspaces only. */}
                {coversAll && workspaceStats.length > 0 && (
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-2">
                      <Briefcase className="h-4 w-4 text-muted-foreground" />
                      <CardTitle>Workspaces</CardTitle>
                    </div>
                    <p className="text-sm text-muted-foreground">Projects, and tasks added in this time, per workspace</p>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {workspaceStats.map((ws) => (
                        <button
                          type="button"
                          key={ws.workspaceId}
                          aria-label={`Open ${ws.name}`}
                          onClick={() => {
                            selectWorkspace(ws.workspaceId);
                            navigate('/dashboard');
                          }}
                          className="text-left p-4 rounded-lg border border-border hover:border-primary/50 hover:bg-primary/10 cursor-pointer transition-all"
                        >
                          <div className="flex items-center gap-2 mb-2">
                            <FolderKanban className="w-4 h-4 text-primary" />
                            <span className="font-medium text-foreground">{ws.name}</span>
                          </div>
                          <div className="flex gap-4 text-sm">
                            <span className="text-muted-foreground">{ws.projectCount} projects</span>
                            <span className="text-muted-foreground">{ws.added} tasks added</span>
                          </div>
                          <div className="mt-2 h-1 bg-foreground/10 rounded-full overflow-hidden">
                            <div className="h-full rounded-full bg-foreground/70" style={{ width: `${ws.rate}%` }} />
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">{ws.rate}% of them done</p>
                        </button>
                      ))}
                    </div>
                  </CardContent>
                </Card>
                )}

                {/* Tasks per project, and the team */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <Card>
                    <CardHeader>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <CardTitle>Tasks per project</CardTitle>
                          <p className="text-sm text-muted-foreground">Added and finished in this time; open and overdue now</p>
                        </div>
                        {mayExport && <CsvButton onClick={csvProjects} label="tasks per project" />}
                      </div>
                    </CardHeader>
                    <CardContent data-testid="project-table" className="overflow-x-auto">
                      {perProject.length === 0 ? (
                        <div className="text-center py-12 text-muted-foreground">
                          <BarChart3 className="h-5 w-5 mx-auto mb-3 text-muted-foreground" />
                          <p>{coversAll ? 'No projects yet' : 'No projects in this workspace'}</p>
                        </div>
                      ) : (
                        <table className="w-full">
                          <thead>
                            <tr className="border-b border-border">
                              <th className={th}>Project</th>
                              <th className={thNum}>Added</th>
                              <th className={thNum}>Finished</th>
                              <th className={thNum}>Open</th>
                              <th className={thNum}>Overdue</th>
                              <th className={thNum}>Done rate</th>
                            </tr>
                          </thead>
                          <tbody>
                            {perProject.map((p) => (
                              <tr
                                key={p.projectId}
                                onClick={() => navigate(`/project/${p.projectId}`)}
                                className="border-b border-border/60 last:border-0 cursor-pointer hover:bg-muted/50"
                              >
                                <td className={`${td} font-medium`}>{p.name}</td>
                                <td className={tdNum}>{p.added}</td>
                                <td className={tdNum}>{p.finished}</td>
                                <td className={tdNum}>{p.open}</td>
                                <td className={`${tdNum} ${p.overdue > 0 ? 'text-destructive' : ''}`}>{p.overdue}</td>
                                <td className={tdNum}>{p.rate}%</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle>Team</CardTitle>
                      <p className="text-sm text-muted-foreground">
                        {coversAll ? 'Everybody in the organisation' : `People on the projects of ${scopeName}`}
                      </p>
                    </CardHeader>
                    <CardContent data-testid="team-list">
                      {team.length === 0 || !organization ? (
                        <div className="text-center py-12 text-muted-foreground">
                          <Users className="h-5 w-5 mx-auto mb-3 text-muted-foreground" />
                          <p>No team members yet</p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {team.map((m) => {
                            const count = workloadOf.get(m.userId)?.tasks ?? 0;
                            const isOwner = m.userId === organization.ownerId;
                            const displayName = m.displayName || m.email || 'Unknown';
                            return (
                              <div
                                key={m.userId}
                                className="flex items-center justify-between p-3 rounded-lg hover:bg-muted/50 transition-colors group"
                              >
                                <div
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => navigate('/team')}
                                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate('/team'); } }}
                                  className="flex flex-1 items-center gap-3 cursor-pointer min-w-0"
                                >
                                  <MemberAvatar name={m.displayName || m.email || '?'} photoURL={m.photoURL} />
                                  <div className="min-w-0">
                                    <span className="font-medium">{displayName}</span>
                                    {isOwner && <span className="ml-2 text-xs text-primary font-medium">Owner</span>}
                                    <p className="text-xs text-muted-foreground">{m.role || 'member'}</p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-medium">{count}</span>
                                  <span className="text-xs text-muted-foreground">tasks</span>
                                  {canRemoveFromOrganization({ userId: user?.userId, isOwner: isOrgOwner, isAdmin }, { userId: m.userId, role: m.role }, organization.ownerId) ? (
                                    <button
                                      type="button"
                                      onClick={(e) => { e.stopPropagation(); setMemberToRemove({ userId: m.userId, displayName }); }}
                                      className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive-soft transition-colors"
                                      aria-label={`Remove ${displayName} from organization`}
                                    >
                                      <X className="w-4 h-4" />
                                    </button>
                                  ) : (
                                    <ArrowRight className="w-4 h-4 text-muted-foreground" aria-hidden />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </>
            )}
          </>
        )}

        {/* Business Reports Tab */}
        {activeTab === 'business' && mayContracts && (
          <>
            {businessError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>Contracts could not be loaded</AlertTitle>
                <AlertDescription>{businessError}</AlertDescription>
              </Alert>
            )}
            {businessLoading && businessContracts === null ? (
              <div className="flex justify-center py-16">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : businessContracts === null ? null : businessContracts.length === 0 ? (
              <div className="text-center py-16 text-muted-foreground border border-border rounded-lg">
                <FileText className="h-5 w-5 mx-auto mb-3 text-muted-foreground" />
                <p className="text-sm font-medium text-foreground">No contracts yet</p>
                <p className="text-xs">Create contracts to see business metrics</p>
                <Button
                  className="mt-4"
                  onClick={() => navigate('/contracts')}
                >
                  Go to Contracts
                </Button>
              </div>
            ) : (
              <div className="space-y-6">
                {/* Header with Currency Filter and Refresh */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-4">
                    <Select value={selectedCurrency} onValueChange={setSelectedCurrency}>
                      <SelectTrigger className="w-[220px]">
                        <SelectValue placeholder="All currencies" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All currencies</SelectItem>
                        {businessMetrics.byCurrency.map((c) => (
                          <SelectItem key={c.currency} value={c.currency}>
                            {c.symbol} {c.currency}{c.label !== c.currency ? ` - ${c.label}` : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-sm text-muted-foreground">
                      Contracts are for the whole organisation, not one workspace. Rejected contracts are not counted as money.
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => void fetchBusinessData()} disabled={businessLoading}>
                    <RefreshCw className={`w-4 h-4 ${businessLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </Button>
                </div>

                {/* KPI Cards */}
                <StatStrip
                  items={[
                    { label: 'Contracts', value: businessMetrics.total },
                    { label: 'Total value', value: businessMetrics.totalValueText },
                    { label: 'Average value', value: businessMetrics.avgValueText },
                    { label: 'Active', value: businessMetrics.active, note: 'Accepted and not ended', tone: 'success' },
                  ]}
                />

                {/* Status and Currency Distribution */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <Card>
                    <CardHeader>
                      <CardTitle>Contract status</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-3">
                        {[
                          { status: 'Draft', count: businessMetrics.byStatus.draft, color: 'bg-muted-foreground/40' },
                          { status: 'Pending', count: businessMetrics.byStatus.pending, color: 'bg-warning' },
                          { status: 'Accepted', count: businessMetrics.byStatus.accepted, color: 'bg-success' },
                          { status: 'Rejected', count: businessMetrics.byStatus.rejected, color: 'bg-destructive' },
                          { status: 'Expired', count: businessMetrics.byStatus.expired, color: 'bg-muted-foreground' },
                        ].map((item) => (
                          <div key={item.status} className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <div className={`w-3 h-3 rounded-full ${item.color}`} />
                              <span>{item.status}</span>
                            </div>
                            <span className="font-medium">{item.count}</span>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle>By currency</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-3">
                        {businessMetrics.byCurrency.map((c) => (
                          <div key={c.currency} className="flex items-center justify-between">
                            <span>{c.symbol} {c.currency}</span>
                            <div className="text-right">
                              <span className="font-medium block">{c.count} contracts</span>
                              <span className="text-sm text-muted-foreground">{c.valueText}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                </div>

                {/* Top Clients, ranked inside each currency */}
                {businessMetrics.topClients.length > 0 && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Top clients by value</CardTitle>
                      <p className="text-sm text-muted-foreground">Ranked inside each currency</p>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {businessMetrics.topClients.map((group) => (
                        <div key={group.currency} className="space-y-2">
                          {businessMetrics.topClients.length > 1 && (
                            <p className="text-xs font-medium text-muted-foreground">{group.currency}</p>
                          )}
                          {group.clients.map((client) => (
                            <div key={`${group.currency}-${client.name}`} className="flex items-center justify-between p-3 bg-muted/40 rounded-lg">
                              <div>
                                <p className="font-medium">{client.name}</p>
                                <p className="text-sm text-muted-foreground">{client.count} contracts</p>
                              </div>
                              <p className="font-semibold text-primary">{client.valueText}</p>
                            </div>
                          ))}
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                )}

                {/* Expiring Soon Alert */}
                {businessMetrics.expiringSoon.length > 0 && (
                  <Card className="border-warning/30 bg-warning-soft">
                    <CardHeader>
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-warning-soft-foreground" />
                        <CardTitle className="text-warning-soft-foreground">Contracts ending soon</CardTitle>
                      </div>
                      <p className="text-sm text-warning-soft-foreground">
                        {businessMetrics.expiringSoon.length} contract(s) end in the next 30 days
                      </p>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2">
                        {businessMetrics.expiringSoon.slice(0, 5).map((contract) => (
                          <div key={contract.contractId} className="flex items-center justify-between p-2 bg-card rounded border border-warning/50">
                            <div>
                              <p className="font-medium">{contract.title}</p>
                              <p className="text-sm text-muted-foreground">{contract.client}</p>
                            </div>
                            <div className="text-right">
                              <p className="text-sm font-medium text-warning-soft-foreground">
                                {format(new Date(contract.endDate!), 'MMM d, yyyy')}
                              </p>
                              {contract.valueText && (
                                <p className="text-xs text-muted-foreground">{contract.valueText}</p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            )}
          </>
        )}
        </div>
        </div>
      </main>

      {/* Remove Member Dialog */}
      <AlertDialog open={!!memberToRemove} onOpenChange={(open) => !open && setMemberToRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove team member</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to remove <strong>{memberToRemove?.displayName}</strong> from the organization? They lose access to every project straight away, are unassigned from their tasks and their invitations are cancelled. Projects they own move to the organization owner. Their past work (tasks, comments, files) stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeMemberLoading} onClick={() => setMemberToRemove(null)}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={removeMemberLoading}
              onClick={async () => {
                if (!memberToRemove || !organization?.organizationId) return;
                setRemoveMemberLoading(true);
                try {
                  await removeOrganizationMember(organization.organizationId, memberToRemove.userId);
                  await refreshOrganization();
                  toast.success(`${memberToRemove.displayName} has been removed from the organization`);
                  setMemberToRemove(null);
                } catch (err) {
                  toast.error(publicMessage(err, 'Failed to remove member'));
                } finally {
                  setRemoveMemberLoading(false);
                }
              }}
              className="bg-destructive hover:bg-destructive/90"
            >
              {removeMemberLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Removing...
                </>
              ) : (
                'Remove'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default Reports;
