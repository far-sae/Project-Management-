import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Users } from 'lucide-react';
import { format } from 'date-fns';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/common/PageHeader';
import { StatStrip } from '@/components/common/StatStrip';
import { StatusPill, type StatusTone } from '@/components/common/StatusPill';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';
import { HR_PAGE_SIZE } from '@/components/hr/leave/leaveView';
import { useHeldShifts } from '@/hooks/useHeldShifts';
import { REQUEST_MARK, type HeldStatus } from '@/lib/clockOutRequest';
import { cn } from '@/lib/utils';
import { useOrganization } from '@/context/OrganizationContext';
import {
  formatDurationSeconds,
  subscribeToTimeEntries,
  type TimeEntry,
} from '@/services/supabase/timeEntries';
import { buildAttendance, summarizeAttendance, type AttendanceStatus } from '@/lib/attendance';
import { LEAVE_TYPE_LABEL, addDaysYmd, leaveOnDate, type LeaveLike } from '@/lib/leave';
import { useCompanyTimeZone } from '@/hooks/useCompanyTimeZone';
import { shortDayText, timeInZone, ymdInZone } from '@/lib/companyTime';
import { useFormerStaff } from '@/hooks/useFormerStaff';
import { LEFT_OPEN_NOTE } from '@/lib/formerStaff';
import { CloseLeftShiftDialog, type LeftShift } from '@/components/hr/leavers/CloseLeftShiftDialog';

const STATUS: Record<AttendanceStatus, { label: string; tone: StatusTone }> = {
  on_clock: { label: 'On the clock', tone: 'success' },
  out: { label: 'Clocked out', tone: 'neutral' },
  auto_out: { label: 'Clocked out automatically', tone: 'warning' },
  absent: { label: 'Not clocked in', tone: 'muted' },
  left_open: { label: LEFT_OPEN_NOTE, tone: 'muted' },
};

const PAGE_WORDS = { pagesLabel: 'Pages of attendance', nothingOn: () => '' };

/** Previous / next button inside the joined day navigator. */
const STEP_BUTTON =
  'flex w-11 shrink-0 items-center justify-center bg-background text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 md:w-8';

const hours = (s: number) => (s > 0 ? formatDurationSeconds(s) : '—');
/**
 * A time on the company's clock; a time on another day (a shift over
 * midnight) says which day.
 */
const time = (d: Date | null, day: string, tz: string) => {
  if (!d) return '—';
  const at = timeInZone(d, tz);
  return ymdInZone(d, tz) === day ? at : `${shortDayText(d, tz).split(' ')[0]} ${at}`;
};
/** A company day (yyyy-MM-dd) as a local date, only for writing it out. */
const asLocalDate = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** Team clock-in / clock-out for one day, with this week's totals. */
export const TeamAttendance: React.FC<{
  /** Leave requests; someone on approved leave that day shows as "On leave". */
  leaveRequests?: LeaveLike[];
  /**
   * Limits the team to the people in the selected workspace. Left out, the
   * whole organization is listed.
   */
  inScope?: (userId: string) => boolean;
  /** What to say when `inScope` leaves nobody to list. */
  emptyTitle?: string;
  /** Whose list it is (the workspace): another one starts again at page 1. */
  pagesKey?: string;
}> = ({ leaveRequests, inScope, emptyTitle, pagesKey = '' }) => {
  const { organization, isOwner } = useOrganization();
  const orgId = organization?.organizationId ?? '';
  // People who left are never "On the clock" (formerStaff.ts).
  const isFormer = useFormerStaff();
  const [fixing, setFixing] = useState<LeftShift | null>(null);
  // Days are the company's days, in its time zone (HR settings).
  const { timeZone } = useCompanyTimeZone();
  const [entries, setEntries] = useState<TimeEntry[] | null>(null);
  const [now, setNow] = useState(() => new Date());
  const today = ymdInZone(now, timeZone);
  const [pickedDay, setDay] = useState<string | null>(null);
  const day = pickedDay ?? today;

  useEffect(() => {
    if (!orgId) return;
    setEntries(null);
    return subscribeToTimeEntries(orgId, setEntries);
  }, [orgId]);

  // Keep "on the clock" hours ticking.
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const people = useMemo(
    () =>
      (organization?.members ?? [])
        .filter((m) => m.status !== 'removed' && (!inScope || inScope(m.userId)))
        .map((m) => ({
          userId: m.userId,
          name: m.displayName?.trim() || m.email || 'Member',
          photoURL: m.photoURL,
        })),
    [organization?.members, inScope],
  );

  // Anyone with time this week gets a row even if they are not in the member
  // list, so the entries have to be limited to the workspace as well.
  const scopedEntries = useMemo(
    () => (entries && inScope ? entries.filter((e) => inScope(e.userId)) : entries),
    [entries, inScope],
  );

  const allRows = useMemo(
    () => (scopedEntries ? buildAttendance(scopedEntries, people, day, now, timeZone, { isFormer }) : []),
    [scopedEntries, people, day, now, timeZone, isFormer],
  );
  // The still-open shift of somebody who left: the owner alone sees it, to fix it.
  const rows = useMemo(
    () => (isOwner ? allRows : allRows.filter((r) => r.status !== 'left_open')),
    [allRows, isOwner],
  );
  const summary = useMemo(() => summarizeAttendance(rows), [rows]);
  // A big team: a page of people at a time. The day is chosen above, so the pages have no day of their own.
  const pages = usePagedList(rows, { key: `${orgId}:${pagesKey}:${day}`, size: HR_PAGE_SIZE });
  // "Forgot to clock out": the person gave the end of the shift themselves and it
  // waits for approval (or was declined). Marked on the day the shift is part of.
  const held = useHeldShifts(orgId || null, entries);
  const heldByPerson = useMemo(() => {
    const out = new Map<string, HeldStatus>();
    if (held.size === 0) return out;
    for (const e of scopedEntries ?? []) {
      const state = held.get(e.entryId);
      if (!state || !e.clockedOutAt) continue;
      if (ymdInZone(e.clockedInAt, timeZone) > day || ymdInZone(e.clockedOutAt, timeZone) < day) continue;
      // Waiting comes first: it is the one somebody still has to look at.
      if (state === 'pending' || !out.has(e.userId)) out.set(e.userId, state);
    }
    return out;
  }, [held, scopedEntries, day, timeZone]);
  /** The open shift (the latest) of a person, for "Fix time". */
  const openShiftOf = (userId: string): TimeEntry | undefined =>
    (scopedEntries ?? [])
      .filter((e) => e.userId === userId && !e.clockedOutAt)
      .sort((a, b) => b.clockedInAt.getTime() - a.clockedInAt.getTime())[0];

  const shiftDay = (delta: number) => {
    const next = addDaysYmd(day, delta);
    setDay(next >= today ? null : next);
  };
  const viewingToday = day === today;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Attendance"
        description={`When your team clocked in and out. The clock runs until the person clocks out, also over midnight and for as long as it takes. Nothing clocks anybody out for them. Times are in ${timeZone}.`}
        actions={
          <>
            {!viewingToday && (
              <Button type="button" variant="ghost" onClick={() => setDay(null)}>
                Today
              </Button>
            )}
            <div className="flex h-11 items-stretch overflow-hidden rounded-md border border-input bg-background md:h-8">
              <button
                type="button"
                className={cn(STEP_BUTTON, 'border-r border-input')}
                onClick={() => shiftDay(-1)}
                aria-label="Previous day"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
              <input
                type="date"
                aria-label="Day"
                value={day}
                max={today}
                onChange={(e) => {
                  const v = e.target.value;
                  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) setDay(v >= today ? null : v);
                }}
                className="h-full min-w-0 border-0 bg-background px-2.5 text-base font-medium tabular-nums text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:text-sm"
              />
              <button
                type="button"
                className={cn(STEP_BUTTON, 'border-l border-input')}
                onClick={() => shiftDay(1)}
                disabled={viewingToday}
                aria-label="Next day"
              >
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </>
        }
      />

      <StatStrip
        items={[
          {
            label: 'On the clock now',
            value: viewingToday ? String(summary.onClock) : '—',
            tone: viewingToday ? 'default' : 'muted',
          },
          {
            label: viewingToday ? 'Clocked in today' : `Clocked in on ${format(asLocalDate(day), 'EEE d MMM')}`,
            value: `${summary.clockedIn} / ${summary.teamSize}`,
          },
          { label: 'Team hours', value: hours(summary.totalSeconds) },
        ]}
      />

      <div className="overflow-hidden rounded-lg border border-border">
        {entries === null ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading attendance" />
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
            <Users className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">{emptyTitle ?? 'No team members yet.'}</p>
            {!emptyTitle && (
              <p className="text-xs text-muted-foreground">
                People show up here once they join your organization.
              </p>
            )}
          </div>
        ) : (
          <ActivityPaged pages={pages} what={PAGE_WORDS} dayPicker={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="h-10 border-b border-border bg-surface-2 text-xs text-muted-foreground">
                  <th scope="col" className="px-4 font-medium">Member</th>
                  <th scope="col" className="px-4 font-medium">Status</th>
                  <th scope="col" className="px-4 font-medium">Clock in</th>
                  <th scope="col" className="px-4 font-medium">Clock out</th>
                  <th scope="col" className="px-4 text-right font-medium">Hours</th>
                  <th scope="col" className="px-4 text-right font-medium">This week</th>
                </tr>
              </thead>
              <tbody>
                {pages.shown.map((r) => {
                  const absent = r.status === 'absent';
                  const leftOpen = r.status === 'left_open';
                  const shift = leftOpen ? openShiftOf(r.userId) : undefined;
                  const onLeave =
                    absent && leaveRequests ? leaveOnDate(leaveRequests, r.userId, day) : undefined;
                  return (
                    <tr
                      key={r.userId}
                      className={cn(
                        'h-12 border-b border-border/60 transition-colors last:border-0 hover:bg-surface-2',
                        (absent || leftOpen) && 'text-muted-foreground',
                      )}
                    >
                      <td className="px-4">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar className="h-6 w-6 shrink-0">
                            <AvatarImage src={r.photoURL} alt="" />
                            <AvatarFallback className="text-xs font-semibold">
                              {r.name.charAt(0).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <span
                            className={cn(
                              'max-w-[16rem] truncate font-medium',
                              absent || leftOpen ? 'text-muted-foreground' : 'text-foreground',
                            )}
                            title={r.name}
                          >
                            {r.name}
                          </span>
                        </div>
                      </td>
                      <td className="px-4">
                        {leftOpen ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs text-muted-foreground">{LEFT_OPEN_NOTE}</span>
                            {shift && orgId && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setFixing({ entryId: shift.entryId, clockedInAt: shift.clockedInAt, name: r.name })}
                                aria-label={`Fix time of ${r.name}`}
                              >
                                Fix time
                              </Button>
                            )}
                          </div>
                        ) : onLeave ? (
                          <StatusPill tone="info" title={LEAVE_TYPE_LABEL[onLeave.leaveType]}>
                            On leave
                          </StatusPill>
                        ) : (
                          <StatusPill tone={STATUS[r.status].tone} pulse={r.status === 'on_clock'}>
                            {STATUS[r.status].label}
                          </StatusPill>
                        )}
                      </td>
                      <td className="px-4 tabular-nums">{time(r.firstIn, day, timeZone)}</td>
                      <td className="px-4 tabular-nums">
                        {r.status === 'on_clock' || leftOpen ? <span className="text-muted-foreground">—</span> : time(r.lastOut, day, timeZone)}
                        {heldByPerson.has(r.userId) && (
                          <StatusPill
                            className="ml-1.5"
                            tone={REQUEST_MARK[heldByPerson.get(r.userId)!].tone}
                            title={REQUEST_MARK[heldByPerson.get(r.userId)!].hint}
                          >
                            {REQUEST_MARK[heldByPerson.get(r.userId)!].label}
                          </StatusPill>
                        )}
                        {r.sessions > 1 && (
                          <span className="ml-1.5 text-xs text-muted-foreground">({r.sessions} sessions)</span>
                        )}
                      </td>
                      <td className={cn('px-4 text-right font-medium tabular-nums', !absent && !leftOpen && 'text-foreground')}>
                        {/* The open shift of somebody who left adds no hours (attendance.ts). */}
                        {hours(r.daySeconds)}
                      </td>
                      <td className="px-4 text-right tabular-nums text-muted-foreground">{hours(r.weekSeconds)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </ActivityPaged>
        )}
      </div>

      {isOwner && orgId && (
        <CloseLeftShiftDialog
          organizationId={orgId}
          shift={fixing}
          timeZone={timeZone}
          onOpenChange={(open) => { if (!open) setFixing(null); }}
        />
      )}
    </div>
  );
};
