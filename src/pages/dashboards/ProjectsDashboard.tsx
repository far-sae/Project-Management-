import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppHeader } from '@/components/layout/AppHeader';
import { PageHeader } from '@/components/common/PageHeader';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { AlertTriangle, FolderKanban, Loader2 } from 'lucide-react';
import { useAllTasks } from '@/hooks/useAllTasks';
import { useProjects } from '@/hooks/useProjects';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { useOptionalTheme } from '@/context/ThemeContext';
import { publicMessage } from '@/lib/publicError';
import { columnsOf } from '@/lib/taskStats';
import {
  STALLED_DAYS,
  atRiskProjects,
  cycleByPerson,
  dailySeries,
  formatDays,
  kpis,
  projectRows,
  stalledTasks,
  statusGroups,
  statusTitle,
  weeklyTrend,
  workload,
} from '@/lib/projectAnalytics';
import { cn } from '@/lib/utils';

import { KpiTile } from '@/components/dashboards/KpiTile';
import { ChartCard } from '@/components/dashboards/ChartCard';
import { StatusDonut, DonutLegend } from '@/components/dashboards/StatusDonut';
import { StackedBar } from '@/components/dashboards/StackedBar';
import { BarHorizontal } from '@/components/dashboards/BarHorizontal';
import { palette } from '@/components/dashboards/palette';

type Range = '7d' | '30d' | '90d';
const RANGE_DAYS: Record<Range, number> = { '7d': 7, '30d': 30, '90d': 90 };
const SPARK_DAYS = 14;
const TREND_WEEKS = 12;
const CYCLE_ROWS = 8;
const STALLED_FIRST = 8;
const STALLED_MORE = 20;

const roundTo1 = (v: number) => Math.round(v * 10) / 10;

export const ProjectsDashboard: React.FC = () => {
  const navigate = useNavigate();
  const { tasks, loading: tasksLoading, error, refresh } = useAllTasks();
  const { projects, loading: projectsLoading } = useProjects();
  const { filterProjects } = useSelectedWorkspace();
  const dark = useOptionalTheme()?.resolvedMode === 'dark';

  const [range, setRange] = useState<Range>('30d');
  const [cycleView, setCycleView] = useState<'project' | 'person'>('project');
  const [stalledShown, setStalledShown] = useState(STALLED_FIRST);

  // Only the projects of the selected workspace, and only tasks of those
  // projects: nothing of another workspace may show here.
  const visibleProjects = useMemo(() => filterProjects(projects), [filterProjects, projects]);
  const scopedTasks = useMemo(() => {
    const ids = new Set(visibleProjects.map((p) => p.projectId));
    return tasks.filter((t) => ids.has(t.projectId));
  }, [tasks, visibleProjects]);
  const columns = useMemo(() => columnsOf(visibleProjects), [visibleProjects]);
  const projectById = useMemo(
    () => new Map(visibleProjects.map((p) => [p.projectId, p])),
    [visibleProjects],
  );

  const days = RANGE_DAYS[range];
  const rangeLabel = `last ${days} days`;

  const view = useMemo(() => {
    const now = new Date();
    const rows = projectRows(visibleProjects, scopedTasks, columns, now);
    const spark = dailySeries(scopedTasks, columns, now, SPARK_DAYS);
    return {
      kpi: kpis(scopedTasks, columns, now, days),
      sparkActive: spark.map((b) => ({ value: b.active })),
      sparkCompleted: spark.map((b) => ({ value: b.completed })),
      sparkOverdue: spark.map((b) => ({ value: b.overdue })),
      status: statusGroups(scopedTasks, visibleProjects, dark ? 'dark' : 'light'),
      weeks: weeklyTrend(scopedTasks, columns, now, TREND_WEEKS).map((w) => ({
        label: w.label,
        Created: w.created,
        Completed: w.completed,
      })),
      rows,
      risky: atRiskProjects(rows),
      cycleProjects: rows
        .filter((r) => r.medianCycle != null)
        .sort((a, b) => b.medianCycle! - a.medianCycle!)
        .map((r) => ({ name: r.name, value: roundTo1(r.medianCycle!) })),
      cyclePeople: cycleByPerson(scopedTasks, columns)
        .sort((a, b) => b.median - a.median)
        .map((r) => ({ name: r.name, value: roundTo1(r.median) })),
      work: workload(scopedTasks, columns, now),
      stalled: stalledTasks(scopedTasks, columns, now),
    };
  }, [visibleProjects, scopedTasks, columns, days, dark]);

  // A later read keeps what is on screen: the loading state is for the first read only.
  const firstLoad =
    (tasksLoading && tasks.length === 0) || (projectsLoading && projects.length === 0);
  const errorText = error ? publicMessage(error, 'Tasks could not be loaded. Please try again.') : null;

  if (firstLoad && !errorText) {
    return (
      <div className="flex h-[60vh] items-center justify-center text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading dashboard…
      </div>
    );
  }

  const errorBox = errorText && (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive-soft px-4 py-3 text-sm text-destructive"
    >
      <span className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        {errorText}
      </span>
      <Button size="sm" variant="outline" onClick={() => void refresh()}>
        Try again
      </Button>
    </div>
  );

  const { kpi } = view;
  const cycleData = cycleView === 'project' ? view.cycleProjects : view.cyclePeople;
  const stalledList = view.stalled.slice(0, stalledShown);
  const nProjects = visibleProjects.length;

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <AppHeader left={<span className="text-sm font-semibold">Projects dashboard</span>} />
      <div className="flex-1 overflow-y-auto">
    <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
      <PageHeader
        title="Projects dashboard"
        description={
          <>
            Overview of {scopedTasks.length.toLocaleString()} tasks across{' '}
            {nProjects} project{nProjects === 1 ? '' : 's'}.
          </>
        }
        actions={
          <Select value={range} onValueChange={(v) => setRange(v as Range)}>
            <SelectTrigger className="w-[140px]" aria-label="Time range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="30d">Last 30 days</SelectItem>
              <SelectItem value="90d">Last 90 days</SelectItem>
            </SelectContent>
          </Select>
        }
      />

      {errorBox}

      {errorText && tasks.length === 0 ? null : (
        <>
      {/* KPI row: the first and third are right now, the other two follow the range. */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div data-testid="kpi-active">
          <KpiTile label="Open tasks" value={kpi.active.toLocaleString()} hint="right now" sparkline={view.sparkActive} />
        </div>
        <div data-testid="kpi-completed">
          <KpiTile
            label="Completed"
            value={kpi.completed.toLocaleString()}
            deltaPct={kpi.deltaPct}
            hint={rangeLabel}
            sparkline={view.sparkCompleted}
            accent
          />
        </div>
        <div data-testid="kpi-overdue">
          <KpiTile label="Overdue" value={kpi.overdue.toLocaleString()} hint="right now" sparkline={view.sparkOverdue} />
        </div>
        <div data-testid="kpi-cycle">
          <KpiTile label="Median time to finish" value={formatDays(kpi.medianCycle)} hint={rangeLabel} />
        </div>
      </div>

      {/* Row 2: status + weekly trend */}
      <div className="grid lg:grid-cols-3 gap-4">
        <ChartCard title="Task status" subtitle="Right now, by board column" bodyHeight="h-64">
          <div className="grid grid-cols-[1fr_auto] gap-3 h-full">
            <StatusDonut
              data={view.status}
              centerValue={scopedTasks.length.toLocaleString()}
              centerLabel="tasks"
            />
            <div className="self-center min-w-[140px] max-h-full overflow-y-auto" data-testid="status-legend">
              <DonutLegend data={view.status} />
            </div>
          </div>
        </ChartCard>
        <ChartCard
          title="Week by week"
          subtitle={`Tasks created and completed each week (Monday to Sunday), last ${TREND_WEEKS} weeks`}
          bodyHeight="h-64"
          className="lg:col-span-2"
        >
          <StackedBar
            data={view.weeks}
            stacked={false}
            series={[
              { key: 'Created', name: 'Created', color: palette.muted },
              { key: 'Completed', name: 'Completed', color: palette.accent },
            ]}
          />
        </ChartCard>
      </div>

      {/* Row 3: at risk + completion */}
      <div className="grid lg:grid-cols-2 gap-4">
        <ChartCard
          title="Projects at risk"
          subtitle="Overdue tasks, or less done than the time gone"
          bodyHeight="h-72"
        >
          <div data-testid="at-risk" className="h-full">
            {view.risky.length === 0 ? (
              <div className="h-full grid place-items-center text-sm text-muted-foreground">
                No project looks at risk.
              </div>
            ) : (
              <div className="space-y-1 overflow-y-auto h-full pr-1">
                {view.risky.map((p) => (
                  <button
                    key={p.projectId}
                    className="w-full text-left rounded-md border border-transparent hover:border-border p-2 transition-colors"
                    onClick={() => navigate(`/project/${p.projectId}`)}
                  >
                    <div className="flex items-center gap-2 text-sm min-w-0">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden />
                      <span className="truncate font-medium text-foreground">{p.name}</span>
                      <span className="ml-auto shrink-0 tabular-nums text-xs text-muted-foreground">
                        {p.pct}% done
                      </span>
                    </div>
                    <p className="mt-0.5 pl-5 text-xs text-muted-foreground">{p.reasons.join(' · ')}</p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </ChartCard>
        <ChartCard title="Project completion" subtitle="Every project, most done first" bodyHeight="h-72">
          {view.rows.length === 0 ? (
            <div className="h-full grid place-items-center text-sm text-muted-foreground">No projects yet</div>
          ) : (
            <div className="space-y-2 overflow-y-auto h-full pr-1">
              {view.rows.map((p) => (
                <button
                  key={p.projectId}
                  className="w-full text-left rounded-md border border-transparent hover:border-border p-2 transition-colors"
                  onClick={() => navigate(`/project/${p.projectId}`)}
                >
                  <div className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FolderKanban className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      <span className="truncate text-foreground/90">{p.name}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {p.overdue > 0 && (
                        <span className="rounded bg-destructive-soft px-1.5 py-0.5 text-[0.6875rem] font-medium text-destructive">
                          {p.overdue} overdue
                        </span>
                      )}
                      <span className="tabular-nums text-muted-foreground">{p.done}/{p.total}</span>
                      <span className="tabular-nums font-medium text-foreground">{p.pct}%</span>
                    </div>
                  </div>
                  <div className="mt-1.5 h-1 rounded-full bg-foreground/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-foreground/70"
                      style={{ width: `${p.pct}%` }}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </ChartCard>
      </div>

      {/* Row 4: workload + time to finish */}
      <div className="grid lg:grid-cols-2 gap-4">
        <ChartCard
          title="Workload per person"
          subtitle="Open tasks right now. A shared task counts for each person, the total counts it once."
          bodyHeight="h-72"
        >
          <div className="h-full overflow-y-auto pr-1">
            <table data-testid="workload" className="w-full text-xs">
              <thead className="sticky top-0 bg-card text-muted-foreground">
                <tr className="text-left">
                  <th className="py-1.5 font-medium">Person</th>
                  <th className="py-1.5 text-right font-medium">Open</th>
                  <th className="py-1.5 text-right font-medium">Overdue</th>
                  <th className="py-1.5 text-right font-medium">High priority</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {view.work.rows.map((r) => (
                  <tr key={r.key} className="border-t border-border/60">
                    <td className="py-1.5 pr-2 truncate max-w-[12rem] text-foreground/90">{r.name}</td>
                    <td className="py-1.5 text-right">{r.open}</td>
                    <td className={cn('py-1.5 text-right', r.overdue > 0 && 'text-destructive font-medium')}>{r.overdue}</td>
                    <td className="py-1.5 text-right">{r.high}</td>
                  </tr>
                ))}
                {view.work.unassigned && (
                  <tr className="border-t border-border/60 text-muted-foreground">
                    <td className="py-1.5 pr-2 italic">{view.work.unassigned.name}</td>
                    <td className="py-1.5 text-right">{view.work.unassigned.open}</td>
                    <td className="py-1.5 text-right">{view.work.unassigned.overdue}</td>
                    <td className="py-1.5 text-right">{view.work.unassigned.high}</td>
                  </tr>
                )}
                <tr className="border-t-2 border-border font-medium text-foreground">
                  <td className="py-1.5 pr-2">All open tasks</td>
                  <td className="py-1.5 text-right">{view.work.total.open}</td>
                  <td className="py-1.5 text-right">{view.work.total.overdue}</td>
                  <td className="py-1.5 text-right">{view.work.total.high}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </ChartCard>
        <ChartCard
          title="Time to finish"
          subtitle={
            `Median days from created to done, all finished tasks, slowest first` +
            (cycleData.length > CYCLE_ROWS ? ` (slowest ${CYCLE_ROWS} shown)` : '')
          }
          bodyHeight="h-72"
          action={
            <div className="flex shrink-0 rounded-md border border-border p-0.5 text-xs" role="group" aria-label="Show by">
              {(['project', 'person'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={cycleView === v}
                  onClick={() => setCycleView(v)}
                  className={cn(
                    'rounded px-2 py-0.5 transition-colors',
                    cycleView === v ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {v === 'project' ? 'By project' : 'By person'}
                </button>
              ))}
            </div>
          }
        >
          <BarHorizontal data={cycleData.slice(0, CYCLE_ROWS)} valueFormatter={(v) => formatDays(v)} />
        </ChartCard>
      </div>

      {/* Row 5: stalled tasks */}
      <ChartCard
        title="Stalled tasks"
        subtitle={`Open tasks nobody has changed for ${STALLED_DAYS} days or more, most recently changed first`}
        bodyHeight=""
      >
        <div data-testid="stalled">
          {view.stalled.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nothing has stalled.</p>
          ) : (
            <>
              <ul className="divide-y divide-border/60">
                {stalledList.map(({ task, days: idle }) => {
                  const project = projectById.get(task.projectId);
                  return (
                    <li key={task.taskId}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-3 py-2 text-left text-xs hover:bg-muted/50 rounded-md px-1"
                        onClick={() => navigate(`/project/${task.projectId}`)}
                      >
                        <span className="min-w-0 flex-1 truncate text-sm text-foreground">{task.title || 'No title'}</span>
                        <span className="hidden sm:block max-w-[12rem] truncate text-muted-foreground">
                          {project?.name}
                        </span>
                        <span className="hidden md:block max-w-[8rem] truncate text-muted-foreground">
                          {statusTitle(task, project?.columns)}
                        </span>
                        <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">
                          {idle} days
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {view.stalled.length > stalledList.length && (
                <div className="pt-2 text-center">
                  <Button variant="ghost" size="sm" onClick={() => setStalledShown((n) => n + STALLED_MORE)}>
                    Show more ({view.stalled.length - stalledList.length} left)
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </ChartCard>
        </>
      )}

    </div>
      </div>
    </main>
  );
};

export default ProjectsDashboard;
