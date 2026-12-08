import { SetupHint } from '@/components/common/SetupHint';
import { MemberAvatar } from '@/components/common/MemberAvatar';
import { publicText } from '@/lib/publicError';
import { publicMessage } from '@/lib/publicError';
import React, { useMemo, useState, useEffect } from 'react';
import { formatMoneyGroups, sumByCurrency } from '@/lib/crmCurrency';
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
  FileText, RefreshCw, AlertTriangle, AlertCircle, X,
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
import { useUserComments } from '@/hooks/useComments';
import { useWorkspaces } from '@/hooks/useWorkspaces';
import { useOrganization } from '@/context/OrganizationContext';
import { useSubscription } from '@/context/SubscriptionContext';
import { removeOrganizationMember } from '@/services/supabase/organizations';
import { canRemoveFromOrganization } from '@/lib/adminPowers';
import { DEFAULT_COLUMNS } from '@/types';
import { getOrganizationContracts, Contract } from '@/services/supabase/contracts';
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
  inRange,
} from '@/components/common/DateRangeFilter';

const ALL_WORKSPACES_ID = '__all__';

// Currency symbols mapping
const CURRENCY_SYMBOLS: Record<string, { symbol: string, name: string; }> = {
  USD: { symbol: '$', name: 'US Dollar' },
  GBP: { symbol: '£', name: 'British Pound' },
  EUR: { symbol: '€', name: 'Euro' },
  INR: { symbol: '₹', name: 'Indian Rupee' },
  AED: { symbol: 'د.إ', name: 'UAE Dirham' },
};

export const Reports: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { projects: allProjects } = useProjects();
  const { tasks: allTasks, loading } = useAllTasks();
  const { filterProjects, filterTasks, isAll, selected: sidebarWorkspace } = useSelectedWorkspace();
  const projects = useMemo(() => filterProjects(allProjects), [allProjects, filterProjects]);
  const tasks = useMemo(() => filterTasks(allTasks), [allTasks, filterTasks]);
  const { comments } = useUserComments(user?.userId ?? null);
  const { organization, refreshOrganization, isAdmin, isOwner: isOrgOwner } = useOrganization();
  const { hasFeature } = useSubscription();
  const companyCurrency = useOrgCurrency();

  const { workspaces, DEFAULT_WORKSPACE_ID: RAW_DEFAULT_WS_ID } = useWorkspaces();
  const DEFAULT_WORKSPACE_ID = RAW_DEFAULT_WS_ID || '__default__';

  // Tab state
  const [activeTab, setActiveTab] = useState<'projects' | 'business'>('projects');
  const [reportWorkspaceId, setReportWorkspaceId] = useState<string>(ALL_WORKSPACES_ID);
  // The sidebar already scopes `projects`/`tasks` to one workspace; a second,
  // independent in-page filter on top of that can only subtract (and would
  // report 0 for every other workspace). While the sidebar scopes, the report
  // covers exactly that workspace: drop any stale in-page filter.
  useEffect(() => {
    if (!isAll) setReportWorkspaceId(ALL_WORKSPACES_ID);
  }, [isAll]);
  // Filters tasks/contracts by their creation date. AI snapshot windows
  // (7d/14d) keep their absolute meaning — they're computed off `now`, not
  // off this filter — so insights still show "what happened in the last 7
  // days" even when the user is looking at a custom range above.
  const [dateRange, setDateRange] = useState<DateRangeValue>(ALL_TIME);

  // Business reports state
  const [businessContracts, setBusinessContracts] = useState<Contract[]>([]);
  const [businessLoading, setBusinessLoading] = useState(false);
  const [businessError, setBusinessError] = useState<string | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState<string>('ALL'); // 'ALL' or specific currency

  // Remove member dialog state
  const [memberToRemove, setMemberToRemove] = useState<{ userId: string; displayName: string } | null>(null);
  const [removeMemberLoading, setRemoveMemberLoading] = useState(false);

  // Confirmation dialog state
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    description: string;
    onConfirm: () => void;
  }>({ open: false, title: '', description: '', onConfirm: () => { } });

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

  // Refresh organization (members, etc.) on mount and when tab becomes visible so report shows current users
  useEffect(() => {
    refreshOrganization();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refreshOrganization({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Fetch business data when tab changes
  useEffect(() => {
    if (activeTab === 'business' && orgId && !orgId.startsWith('local-')) {
      fetchBusinessData();
    }
  }, [activeTab, orgId]);

  const fetchBusinessData = async () => {
    if (!orgId) return;

    setBusinessLoading(true);
    setBusinessError(null);
    const toastId = toast.loading('Fetching business reports...');

    try {
      const contracts = await getOrganizationContracts(orgId);
      setBusinessContracts(contracts);
      toast.success(`Loaded ${contracts.length} contracts`, { id: toastId });
    } catch (error) {
      const errorMsg = publicMessage(error, 'Failed to fetch contracts');
      setBusinessError(errorMsg);
      toast.error('Failed to load business data', {
        description: errorMsg,
        id: toastId,
      });
    } finally {
      setBusinessLoading(false);
    }
  };

  // Workspace list for filter
  const workspaceListForSelect = useMemo(() => {
    const list = [...workspaces];
    if (!list.some((w) => w.workspaceId === DEFAULT_WORKSPACE_ID)) {
      list.unshift({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Default',
        organizationId: '',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as (typeof workspaces)[0]);
    }
    return list;
  }, [workspaces]);

  // Filter projects by workspace
  const filteredProjects = useMemo(() => {
    if (reportWorkspaceId === ALL_WORKSPACES_ID) return projects;
    if (reportWorkspaceId === DEFAULT_WORKSPACE_ID) {
      return projects.filter(
        (p) => !(p as any).workspaceId || (p as any).workspaceId === '' || (p as any).workspaceId === DEFAULT_WORKSPACE_ID
      );
    }
    return projects.filter((p) => (p as any).workspaceId === reportWorkspaceId);
  }, [projects, reportWorkspaceId, DEFAULT_WORKSPACE_ID]);

  const filteredProjectIds = useMemo(() => new Set(filteredProjects.map((p) => p.projectId)), [filteredProjects]);
  const filteredTasks = useMemo(
    () =>
      tasks
        .filter((t) => filteredProjectIds.has(t.projectId))
        .filter((t) => inRange(new Date(t.createdAt), dateRange)),
    [tasks, filteredProjectIds, dateRange]
  );

  /** Per-project task counts within the same dateRange + workspace as `filteredTasks`. */
  const projectTaskStatsInRange = useMemo(() => {
    const map = new Map<string, { totalTasks: number; completedTasks: number }>();
    for (const t of filteredTasks) {
      const cur = map.get(t.projectId) ?? { totalTasks: 0, completedTasks: 0 };
      cur.totalTasks += 1;
      if (t.status === 'done') cur.completedTasks += 1;
      map.set(t.projectId, cur);
    }
    return map;
  }, [filteredTasks]);
  const totalProjects = filteredProjects.length;
  const totalTasks = filteredTasks.length;
  const completedTasks = filteredTasks.filter((t) => t.status === 'done').length;
  const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const statusLabels: Record<string, string> = {
    undefined: 'Undefined', todo: 'To-do', inprogress: 'In Progress',
    done: 'Done', needreview: 'Need Review',
  };

  // Tasks by user
  const tasksByUser = useMemo(() => {
    const map = new Map<string, { displayName: string; count: number; done: number; }>();
    filteredTasks.forEach((t) => {
      if (t.assignees?.length) {
        t.assignees.forEach((a) => {
          const cur = map.get(a.userId) || { displayName: a.displayName || 'Unknown', count: 0, done: 0 };
          cur.count++;
          if (t.status === 'done') cur.done++;
          map.set(a.userId, cur);
        });
      }
    });
    return Array.from(map.entries()).map(([userId, data]) => ({ userId, ...data }));
  }, [filteredTasks]);

  // Time logged
  const timeLoggedMinutes = useMemo(() => {
    const taskIds = new Set(filteredTasks.map((t) => t.taskId));
    return (comments || []).reduce((sum, c) => (taskIds.has(c.taskId) ? sum + (c.timeSpentMinutes ?? 0) : sum), 0);
  }, [comments, filteredTasks]);

  // Workspace stats
  const workspaceStats = useMemo(() => {
    const withDefault = [...workspaces];
    if (!withDefault.some((w) => w.workspaceId === DEFAULT_WORKSPACE_ID)) {
      withDefault.unshift({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Unassigned projects',
        organizationId: '',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
    return withDefault.map((ws) => {
      const wsProjects = projects.filter(
        (p) => (p as { workspaceId?: string; }).workspaceId === ws.workspaceId ||
          (!(p as { workspaceId?: string; }).workspaceId && ws.workspaceId === DEFAULT_WORKSPACE_ID)
      );
      const wsProjectIds = new Set(wsProjects.map((p) => p.projectId));
      const wsTasks = tasks
        .filter((t) => wsProjectIds.has(t.projectId))
        .filter((t) => inRange(new Date(t.createdAt), dateRange));
      return {
        workspaceId: ws.workspaceId,
        name: getWorkspaceDisplayName(ws),
        projectCount: wsProjects.length,
        taskCount: wsTasks.length,
        completedCount: wsTasks.filter((t) => t.status === 'done').length,
      };
    });
  }, [workspaces, projects, tasks, dateRange, DEFAULT_WORKSPACE_ID]);

  // Recent tasks
  const recentTasks = useMemo(
    () => [...filteredTasks].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, 8),
    [filteredTasks]
  );

  /** Aggregated snapshot for the AI insight call. Recomputes when filters change. */
  const aiSnapshot = useMemo<ReportMetricsSnapshot>(() => {
    const now = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;

    const overdueTasks = filteredTasks.filter(
      (t) => t.dueDate && new Date(t.dueDate).getTime() < now && t.status !== 'done',
    ).length;

    const stalledTasks = filteredTasks.filter(
      (t) => t.status !== 'done' && now - new Date(t.updatedAt).getTime() > fourteenDaysMs,
    ).length;

    const unassignedTasks = filteredTasks.filter(
      (t) => !t.assignees || t.assignees.length === 0,
    ).length;

    const highPriorityOpen = filteredTasks.filter(
      (t) => t.priority === 'high' && t.status !== 'done',
    ).length;

    const recentlyCompleted7d = filteredTasks.filter(
      (t) => t.status === 'done' && now - new Date(t.updatedAt).getTime() <= sevenDaysMs,
    ).length;

    const recentlyCreated7d = filteredTasks.filter(
      (t) => now - new Date(t.createdAt).getTime() <= sevenDaysMs,
    ).length;

    const byStatus: Record<string, number> = {};
    for (const t of filteredTasks) {
      byStatus[t.status] = (byStatus[t.status] || 0) + 1;
    }

    const byPriority = { high: 0, medium: 0, low: 0 } as { high: number; medium: number; low: number };
    for (const t of filteredTasks) {
      if (t.priority === 'high') byPriority.high++;
      else if (t.priority === 'low') byPriority.low++;
      else byPriority.medium++;
    }

    const topAssignees = [...tasksByUser]
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
      .map((u) => ({ name: u.displayName, total: u.count, done: u.done }));

    const topProjects = filteredProjects
      .map((p) => {
        const scoped = projectTaskStatsInRange.get(p.projectId) ?? {
          totalTasks: 0,
          completedTasks: 0,
        };
        const total = scoped.totalTasks;
        const done = scoped.completedTasks;
        return {
          name: p.name,
          total,
          done,
          rate: total > 0 ? Math.round((done / total) * 100) : 0,
        };
      })
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    const workspaceLabel =
      reportWorkspaceId === ALL_WORKSPACES_ID
        // The sidebar scope, when there is one, is what this report covers.
        ? (isAll ? 'All workspaces' : sidebarWorkspace?.name || 'Workspace')
        : workspaces.find((w) => w.workspaceId === reportWorkspaceId)?.name || 'Workspace';

    return {
      workspaceLabel,
      totalProjects,
      totalTasks,
      completedTasks,
      completionRate,
      overdueTasks,
      stalledTasks,
      unassignedTasks,
      highPriorityOpen,
      timeLoggedMinutes,
      recentlyCompleted7d,
      recentlyCreated7d,
      byStatus,
      byPriority,
      topAssignees,
      topProjects,
    };
  }, [
    filteredTasks,
    filteredProjects,
    projectTaskStatsInRange,
    tasksByUser,
    totalProjects,
    totalTasks,
    completedTasks,
    completionRate,
    timeLoggedMinutes,
    reportWorkspaceId,
    workspaces,
    isAll,
    sidebarWorkspace,
  ]);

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

  // Business metrics calculations with multi-currency support
  const businessMetrics = useMemo(() => {
    const contracts = businessContracts;

    // Get unique currencies
    const currencies = Array.from(new Set(contracts.map(c => c.currency || 'USD')));

    // Filter contracts by selected currency
    const filteredContracts = selectedCurrency === 'ALL'
      ? contracts
      : contracts.filter(c => (c.currency || 'USD') === selectedCurrency);

    // Basic stats
    const totalContracts = filteredContracts.length;
    const totalValue = filteredContracts.reduce((sum, c) => sum + (c.value || 0), 0);
    const avgValue = totalContracts > 0 ? totalValue / totalContracts : 0;

    // By status
    const byStatus = {
      draft: filteredContracts.filter(c => c.status === 'draft').length,
      pending: filteredContracts.filter(c => c.status === 'pending').length,
      accepted: filteredContracts.filter(c => c.status === 'accepted').length,
      expired: filteredContracts.filter(c => c.status === 'expired').length,
    };

    // By currency (for all contracts)
    const byCurrency = contracts.reduce((acc, c) => {
      const curr = c.currency || 'USD';
      if (!acc[curr]) {
        acc[curr] = {
          count: 0,
          value: 0,
          symbol: CURRENCY_SYMBOLS[curr]?.symbol || '$'
        };
      }
      acc[curr].count += 1;
      acc[curr].value += c.value || 0;
      return acc;
    }, {} as Record<string, { count: number; value: number; symbol: string; }>);

    // Money in two currencies is never added together: "£4,200 + $1,150".
    const moneyParts = (list: typeof filteredContracts) =>
      list.map((c) => ({ amount: c.value || 0, currency: c.currency || 'USD' }));
    const totalValueText = formatMoneyGroups(moneyParts(filteredContracts), companyCurrency);
    // The average of each currency on its own.
    const avgValueText = formatMoneyGroups(
      sumByCurrency(moneyParts(filteredContracts), companyCurrency).map((g) => ({
        currency: g.currency,
        amount: g.amount / filteredContracts.filter((c) => (c.currency || 'USD').toUpperCase() === g.currency).length,
      })),
      companyCurrency,
    );

    // By client (filtered by selected currency)
    const byClient = filteredContracts.reduce((acc, c) => {
      const client = c.client;
      if (!acc[client]) {
        acc[client] = { count: 0, value: 0, contracts: [] as typeof filteredContracts };
      }
      acc[client].count += 1;
      acc[client].value += c.value || 0;
      acc[client].contracts.push(c);
      return acc;
    }, {} as Record<string, { count: number; value: number; contracts: typeof filteredContracts }>);

    const topClients = Object.entries(byClient)
      .map(([name, data]) => ({ name, count: data.count, value: data.value, valueText: formatMoneyGroups(moneyParts(data.contracts), companyCurrency) }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);

    // Expiring soon
    const today = new Date();
    const next30Days = new Date();
    next30Days.setDate(today.getDate() + 30);

    const expiringSoon = filteredContracts.filter(c =>
      c.status === 'accepted' &&
      c.endDate &&
      new Date(c.endDate) >= today &&
      new Date(c.endDate) <= next30Days
    );

    // Get the current currency symbol
    const currentSymbol = selectedCurrency === 'ALL'
      ? '$'
      : CURRENCY_SYMBOLS[selectedCurrency]?.symbol || '$';

    return {
      totalContracts,
      totalValue,
      avgValue,
      totalValueText,
      avgValueText,
      byStatus,
      byCurrency,
      topClients,
      expiringSoon,
      currencies,
      currentSymbol,
      selectedCurrency,
    };
  }, [businessContracts, selectedCurrency, companyCurrency]);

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
              ? 'Productivity insights – task overview, workload, time tracking, and workspace dashboard'
              : 'Business metrics – contracts, values, and client insights'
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
                        {workspaceListForSelect.map((w) => (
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
            <button
              onClick={() => setActiveTab('business')}
              className={`-mb-px px-1 py-2 font-medium text-sm border-b-2 transition-colors ${activeTab === 'business'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
            >
              Business Reports
            </button>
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
            {loading ? (
              <div className="flex justify-center py-16">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <>
                {/* KPI Cards */}
                <StatStrip
                  items={[
                    { label: 'Total projects', value: totalProjects, note: reportWorkspaceId === ALL_WORKSPACES_ID ? 'Active projects' : 'In selected workspace' },
                    { label: 'Total tasks', value: totalTasks, note: reportWorkspaceId === ALL_WORKSPACES_ID ? 'Across all projects' : 'In selected workspace' },
                    { label: 'Completed', value: completedTasks, note: 'Tasks completed', tone: 'success' },
                    { label: 'Completion rate', value: `${completionRate}%`, note: 'Overall progress' },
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

                {/* Time Tracking Card */}
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-2">
                      <Timer className="h-4 w-4 text-muted-foreground" />
                      <CardTitle>Time tracking</CardTitle>
                    </div>
                    <p className="text-sm text-muted-foreground">Time logged in comments</p>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center gap-4">
                      <div className="text-3xl font-semibold text-foreground">
                        {Math.floor(timeLoggedMinutes / 60)}h {timeLoggedMinutes % 60}m
                      </div>
                      <p className="text-sm text-muted-foreground">total from your comments</p>
                    </div>
                  </CardContent>
                </Card>

                {/* Task Overview and User Workload */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <Card>
                    <CardHeader className="pb-2">
                      <div className="flex items-center gap-2">
                        <LayoutDashboard className="h-4 w-4 text-muted-foreground" />
                        <CardTitle>Task overview</CardTitle>
                      </div>
                      <p className="text-sm text-muted-foreground">Recent activity</p>
                    </CardHeader>
                    <CardContent>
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
                                  {t.assignees?.length ? t.assignees.map((a) => a.displayName).join(', ') : 'Unassigned'} · {statusLabels[t.status] || t.status}
                                </p>
                              </div>
                              <div className="w-2 h-2 rounded-full shrink-0 ml-2" style={{ backgroundColor: DEFAULT_COLUMNS.find((c) => c.id === t.status)?.color || '#9E9E9E' }} />
                              <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0 ml-2" />
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-2">
                      <div className="flex items-center gap-2">
                        <Users className="h-4 w-4 text-muted-foreground" />
                        <CardTitle>Tasks by user</CardTitle>
                      </div>
                      <p className="text-sm text-muted-foreground">Workload per assignee</p>
                    </CardHeader>
                    <CardContent>
                      {tasksByUser.length === 0 ? (
                        <p className="text-sm text-muted-foreground py-4">No assigned tasks</p>
                      ) : (
                        <div className="space-y-3">
                          {tasksByUser.map(({ userId, displayName, count, done }) => {
                            const pct = totalTasks > 0 ? Math.round((count / totalTasks) * 100) : 0;
                            const donePct = count > 0 ? Math.round((done / count) * 100) : 0;
                            return (
                              <div key={userId} className="flex items-center justify-between p-3 rounded-lg bg-muted/50 hover:bg-muted/80 transition-colors">
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="w-8 h-8 rounded-full bg-info-soft flex items-center justify-center text-info-soft-foreground font-medium text-sm shrink-0">
                                    {displayName.charAt(0).toUpperCase()}
                                  </div>
                                  <div>
                                    <p className="font-medium text-foreground truncate">{displayName}</p>
                                    <p className="text-xs text-muted-foreground">{count} tasks · {donePct}% done</p>
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <span className="font-semibold text-foreground">{count}</span>
                                  <span className="text-xs text-muted-foreground ml-1">({pct}%)</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>

                {/* Workspace Dashboard — a per-workspace breakdown only makes
                    sense while the sidebar isn't already scoping to one. */}
                {isAll && (
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-2">
                      <Briefcase className="h-4 w-4 text-muted-foreground" />
                      <CardTitle>Workspace dashboard</CardTitle>
                    </div>
                    <p className="text-sm text-muted-foreground">Projects and tasks per workspace</p>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {workspaceStats.map((ws) => {
                        const rate = ws.taskCount > 0 ? Math.round((ws.completedCount / ws.taskCount) * 100) : 0;
                        return (
                          <div key={ws.workspaceId} onClick={() => navigate('/dashboard')} className="p-4 rounded-lg border border-border hover:border-primary/50 hover:bg-primary/10 cursor-pointer transition-all">
                            <div className="flex items-center gap-2 mb-2">
                              <FolderKanban className="w-4 h-4 text-primary" />
                              <span className="font-medium text-foreground">{ws.name}</span>
                            </div>
                            <div className="flex gap-4 text-sm">
                              <span className="text-muted-foreground">{ws.projectCount} projects</span>
                              <span className="text-muted-foreground">{ws.taskCount} tasks</span>
                            </div>
                            <div className="mt-2 h-1 bg-foreground/10 rounded-full overflow-hidden">
                              <div className="h-full rounded-full bg-foreground/70" style={{ width: `${rate}%` }} />
                            </div>
                            <p className="text-xs text-muted-foreground mt-1">{rate}% complete</p>
                          </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
                )}

                {/* Organization Members */}
                {organization?.members && organization.members.length > 0 && (
                  <Card>
                    <CardHeader className="pb-2">
                      <div className="flex items-center gap-2">
                        <Users className="h-4 w-4 text-muted-foreground" />
                        <CardTitle>Users</CardTitle>
                      </div>
                      <p className="text-sm text-muted-foreground">Organization members</p>
                    </CardHeader>
                    <CardContent>
                      <div className="flex flex-wrap gap-3">
                        {Array.from(
                          new Map(
                            organization.members.map((m: { userId: string; displayName?: string; email?: string; role?: string; photoURL?: string; }) => [m.userId, m])
                          ).values()
                        )
                          // Hide stale members that have no workload, but always keep the owner visible
                          .filter((m: { userId: string; }) => {
                            const workload = tasksByUser.find((w) => w.userId === m.userId);
                            const count = workload?.count ?? 0;
                            return count > 0 || m.userId === organization.ownerId;
                          })
                          .map((m: { userId: string; displayName?: string; email?: string; role?: string; photoURL?: string; }) => {
                          const workload = tasksByUser.find((w) => w.userId === m.userId);
                          return (
                            <div key={m.userId} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-muted/40 border border-border">
                              <MemberAvatar name={m.displayName || m.email || '?'} photoURL={m.photoURL} />
                              <div>
                                <p className="font-medium text-foreground text-sm">{m.displayName || m.email || 'Unknown'}</p>
                                <p className="text-xs text-muted-foreground">{workload?.count ?? 0} tasks · {m.role || 'member'}</p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Project Progress and Task Distribution */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <Card>
                    <CardHeader>
                      <CardTitle>Project progress</CardTitle>
                      <p className="text-sm text-muted-foreground">Completion by project</p>
                    </CardHeader>
                    <CardContent>
                      {filteredProjects.length === 0 ? (
                        <div className="text-center py-12 text-muted-foreground">
                          <BarChart3 className="h-5 w-5 mx-auto mb-3 text-muted-foreground" />
                          <p>{reportWorkspaceId === ALL_WORKSPACES_ID ? 'No projects to display' : 'No projects in this workspace'}</p>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {filteredProjects.map((project) => {
                            const scoped = projectTaskStatsInRange.get(project.projectId) ?? {
                              totalTasks: 0,
                              completedTasks: 0,
                            };
                            const progress = scoped.totalTasks > 0
                              ? Math.round((scoped.completedTasks / scoped.totalTasks) * 100) : 0;
                            return (
                              <div key={project.projectId} onClick={() => navigate(`/project/${project.projectId}`)} className="cursor-pointer hover:bg-muted/50 rounded-lg p-2 -mx-2 transition-colors">
                                <div className="flex items-center justify-between mb-2">
                                  <span className="font-medium">{project.name}</span>
                                  <span className="text-sm text-muted-foreground">{progress}%</span>
                                </div>
                                <div className="h-1 bg-foreground/10 rounded-full overflow-hidden">
                                  <div className="h-full rounded-full bg-foreground/70 transition-all" style={{ width: `${progress}%` }} />
                                </div>
                                <p className="text-xs text-muted-foreground mt-1">{scoped.completedTasks} of {scoped.totalTasks} tasks completed</p>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle>Team members</CardTitle>
                      <p className="text-sm text-muted-foreground">Organization members</p>
                    </CardHeader>
                    <CardContent>
                      {!organization?.members || organization.members.length === 0 ? (
                        <div className="text-center py-12 text-muted-foreground">
                          <Users className="h-5 w-5 mx-auto mb-3 text-muted-foreground" />
                          <p>No team members yet</p>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {Array.from(
                            new Map(
                              organization.members.map((m: { userId: string; displayName?: string; email?: string; role?: string; photoURL?: string; }) => [m.userId, m])
                            ).values()
                          )
                            .filter((m: { userId: string }) => {
                              const workload = tasksByUser.find((w) => w.userId === m.userId);
                              const count = workload?.count ?? 0;
                              return count > 0 || m.userId === organization.ownerId;
                            })
                            .map((m: { userId: string; displayName?: string; email?: string; role?: string; photoURL?: string; }) => {
                            const workload = tasksByUser.find((w) => w.userId === m.userId);
                            const count = workload?.count ?? 0;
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
        {activeTab === 'business' && (
          <>
            {businessError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>Error loading business data</AlertTitle>
                <AlertDescription>{businessError}</AlertDescription>
              </Alert>
            )}
            {businessLoading ? (
              <div className="flex justify-center py-16">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : businessContracts.length === 0 ? (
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
                      <SelectTrigger className="w-[180px]">
                        <SelectValue placeholder="All Currencies" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All Currencies</SelectItem>
                        {businessMetrics.currencies.map((currency) => (
                          <SelectItem key={currency} value={currency}>
                            {CURRENCY_SYMBOLS[currency]?.symbol || '$'} {currency} - {CURRENCY_SYMBOLS[currency]?.name || currency}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-sm text-muted-foreground">
                      Showing {businessMetrics.selectedCurrency === 'ALL' ? 'all currencies' : businessMetrics.selectedCurrency}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={fetchBusinessData}>
                    <RefreshCw className="w-4 h-4" />
                    Refresh
                  </Button>
                </div>

                {/* KPI Cards */}
                <StatStrip
                  items={[
                    { label: 'Total contracts', value: businessMetrics.totalContracts },
                    { label: 'Total value', value: businessMetrics.totalValueText },
                    { label: 'Average value', value: businessMetrics.avgValueText },
                    { label: 'Active contracts', value: businessMetrics.byStatus.accepted, tone: 'success' },
                  ]}
                />

                {/* Status and Currency Distribution */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <Card>
                    <CardHeader>
                      <CardTitle>Contract Status</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-3">
                        {[
                          { status: 'Draft', count: businessMetrics.byStatus.draft, color: 'bg-muted-foreground/40' },
                          { status: 'Pending', count: businessMetrics.byStatus.pending, color: 'bg-warning' },
                          { status: 'Accepted', count: businessMetrics.byStatus.accepted, color: 'bg-success' },
                          { status: 'Expired', count: businessMetrics.byStatus.expired, color: 'bg-destructive' },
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
                      <CardTitle>By Currency</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-3">
                        {Object.entries(businessMetrics.byCurrency).map(([currency, data]) => (
                          <div key={currency} className="flex items-center justify-between">
                            <span>{data.symbol} {currency}</span>
                            <div className="text-right">
                              <span className="font-medium block">{data.count} contracts</span>
                              <span className="text-sm text-muted-foreground">
                                {data.symbol}{data.value.toLocaleString()}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                </div>

                {/* Top Clients */}
                {businessMetrics.topClients.length > 0 && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Top Clients by Value ({businessMetrics.selectedCurrency === 'ALL' ? 'All Currencies' : businessMetrics.selectedCurrency})</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-3">
                        {businessMetrics.topClients.map((client) => (
                          <div key={client.name} className="flex items-center justify-between p-3 bg-muted/40 rounded-lg">
                            <div>
                              <p className="font-medium">{client.name}</p>
                              <p className="text-sm text-muted-foreground">{client.count} contracts</p>
                            </div>
                            <p className="font-semibold text-primary">
                              {client.valueText}
                            </p>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Expiring Soon Alert */}
                {businessMetrics.expiringSoon.length > 0 && (
                  <Card className="border-warning/30 bg-warning-soft">
                    <CardHeader>
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-warning-soft-foreground" />
                        <CardTitle className="text-warning-soft-foreground">Contracts Expiring Soon</CardTitle>
                      </div>
                      <p className="text-sm text-warning-soft-foreground">
                        {businessMetrics.expiringSoon.length} contract(s) expiring in the next 30 days
                      </p>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2">
                        {businessMetrics.expiringSoon.slice(0, 5).map((contract) => {
                          const currencySymbol = CURRENCY_SYMBOLS[contract.currency || 'USD']?.symbol || '$';
                          return (
                            <div key={contract.contractId} className="flex items-center justify-between p-2 bg-card rounded border border-warning/50">
                              <div>
                                <p className="font-medium">{contract.title}</p>
                                <p className="text-sm text-muted-foreground">{contract.client}</p>
                              </div>
                              <div className="text-right">
                                <p className="text-sm font-medium text-warning-soft-foreground">
                                  {format(new Date(contract.endDate!), 'MMM d, yyyy')}
                                </p>
                                {contract.value && (
                                  <p className="text-xs text-muted-foreground">
                                    {currencySymbol}{contract.value.toLocaleString()}
                                  </p>
                                )}
                              </div>
                            </div>
                          );
                        })}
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

      {/* Confirmation Dialog */}
      <AlertDialog open={confirmDialog.open} onOpenChange={(open) => !open && setConfirmDialog({ ...confirmDialog, open: false })}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmDialog.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmDialog.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmDialog({ ...confirmDialog, open: false })}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                confirmDialog.onConfirm();
                setConfirmDialog({ ...confirmDialog, open: false });
              }}
              className="bg-destructive hover:bg-destructive/90"
            >
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
