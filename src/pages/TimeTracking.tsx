import { publicMessage } from '@/lib/publicError';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/common/StatusPill';
import { ForgotClockOutForm } from '@/components/time/ForgotClockOutForm';
import { useHeldShifts } from '@/hooks/useHeldShifts';
import { REQUEST_MARK } from '@/lib/clockOutRequest';
import { AppHeader } from '@/components/layout/AppHeader';
import { PageHeader } from '@/components/common/PageHeader';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  PlayCircle, StopCircle, Loader2, Edit, Trash2, Lock, ShieldAlert,
  Timer,
} from 'lucide-react';
import { HrScopeLine } from '@/components/hr/HrScopeLine';
import { useTimeTracking } from '@/hooks/useTimeTracking';
import { useHrWorkspacePeople } from '@/hooks/useHrWorkspacePeople';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { TimeEntry, formatDurationSeconds, type TimeEntryChange } from '@/services/supabase/timeEntries';
import { alreadyOnClockMessage, describeTimeChange, timeFixProblem } from '@/lib/hrClock';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { useCompanyTimeZone } from '@/hooks/useCompanyTimeZone';
import { formatInZone, instantFromZonedInput, ymdInZone, zonedInputValue } from '@/lib/companyTime';
import { hoursPerPersonPerDay } from '@/lib/workHours';
import { useFormerStaff } from '@/hooks/useFormerStaff';
import { LEFT_OPEN_NOTE } from '@/lib/formerStaff';
import { CloseLeftShiftDialog, type LeftShift } from '@/components/hr/leavers/CloseLeftShiftDialog';
import {
  DateRangeFilter,
  DateRangeValue,
  ALL_TIME,
} from '@/components/common/DateRangeFilter';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';
import { dayBounds } from '@/lib/activityPages';

/** Time entries on one page: a table, so more than the usual ten. */
const ENTRY_PAGE_SIZE = 25;
const ENTRY_WORDS = { pagesLabel: 'Pages of time entries', nothingOn: (day: string) => `No time entry on ${day}.` };
/** Newest shift first. */
const newestFirst = (a: TimeEntry, b: TimeEntry) => b.clockedInAt.getTime() - a.clockedInAt.getTime();

/** Live counter for the currently-open entry. */
const LiveDuration: React.FC<{ start: Date }> = ({ start }) => {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  // The start is the server's time; a device clock that is behind must not show less than nothing.
  const seconds = Math.max(0, Math.floor((Date.now() - start.getTime()) / 1000));
  return <span>{formatDurationSeconds(seconds)}</span>;
};

/** The shift a payroll warning's "Fix it" link names (`?fix=<entry id>`). */
const shiftToFix = (): string | null => {
  try {
    return new URLSearchParams(window.location.search).get('fix');
  } catch {
    return null;
  }
};

export const TimeTracking: React.FC<{
  /** Inside the HR tabs: the page's own header bar is left out. */
  embedded?: boolean;
}> = ({ embedded = false }) => {
  const { user } = useAuth();
  const { organization } = useOrganization();
  const {
    loading, entries, ownEntries, openEntry,
    clockIn, clockOut, fixEntry, entryChanges, deleteEntry,
    canViewAll, isOwner, canEditEntries, forgot, sendForgotten,
  } = useTimeTracking();
  // A shift that was left open is not ended with Clock out: the person says when they stopped and why.
  const forgotOut = Boolean(openEntry && forgot && sendForgotten);
  // Shifts whose end the person gave themselves and that wait for approval (or were declined).
  const held = useHeldShifts(organization?.organizationId, entries);
  // Who may change and delete entries: the owner, and a member the owner gave all of HR to.
  const mayEdit = canEditEntries ?? isOwner;

  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState('');
  const [activeTab, setActiveTab] = useState<'me' | 'team'>('me');
  const [dateRange, setDateRange] = useState<DateRangeValue>(ALL_TIME);
  // Days start and end in the company time zone, the same as Attendance and Payroll.
  const { timeZone } = useCompanyTimeZone();
  // Open shifts count up to now: keep the totals moving.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // The picked range as company days (yyyy-MM-dd), or null for all time.
  const rangeDays = useMemo(
    () =>
      dateRange.start && dateRange.end
        ? { from: format(dateRange.start, 'yyyy-MM-dd'), to: format(dateRange.end, 'yyyy-MM-dd') }
        : null,
    [dateRange],
  );
  /** True when a shift has a part on one of the picked days. */
  const inPickedDays = useMemo(
    () => (e: TimeEntry) => {
      if (!rangeDays) return true;
      const first = ymdInZone(e.clockedInAt, timeZone);
      // A shift that ended at midnight on the dot is not part of the next day.
      const end = Math.max(e.clockedInAt.getTime(), (e.clockedOutAt ?? now).getTime() - 1);
      const last = ymdInZone(new Date(end), timeZone);
      return first <= rangeDays.to && last >= rangeDays.from;
    },
    [rangeDays, timeZone, now],
  );

  const filteredOwnEntries = useMemo(
    () => ownEntries.filter(inPickedDays),
    [ownEntries, inPickedDays],
  );
  // The team view follows the workspace picked in the sidebar: only the
  // people in it are listed and totalled. "My hours" is the person's own time
  // and always shows.
  const hrScope = useHrWorkspacePeople();
  const { inScope } = hrScope;
  const teamIsScoped = hrScope.scopedUserIds !== null;
  // Somebody who left is never "on the clock". Their shift that is still open
  // is shown to the owner alone, to fix it, and adds no hours anywhere.
  const isFormer = useFormerStaff();
  const leftOpen = useMemo(
    () => (e: TimeEntry) => !e.clockedOutAt && isFormer(e.userId),
    [isFormer],
  );
  const [fixingLeft, setFixingLeft] = useState<LeftShift | null>(null);
  const scopedTeamEntries = useMemo(
    () => (teamIsScoped ? entries.filter((e) => inScope(e.userId)) : entries),
    [entries, teamIsScoped, inScope],
  );
  const teamEntries = useMemo(
    () => scopedTeamEntries.filter((e) => !leftOpen(e)),
    [scopedTeamEntries, leftOpen],
  );
  /** People who left with a shift still open (the owner sees a note by their name). */
  const leftOpenIds = useMemo(
    () => new Set(scopedTeamEntries.filter((e) => leftOpen(e)).map((e) => e.userId)),
    [scopedTeamEntries, leftOpen],
  );
  /** The list of entries: for the owner also the open shifts of people who left. */
  const listedTeamEntries = useMemo(
    () => (isOwner ? scopedTeamEntries : teamEntries),
    [isOwner, scopedTeamEntries, teamEntries],
  );
  const filteredEntries = useMemo(
    () => listedTeamEntries.filter(inPickedDays),
    [listedTeamEntries, inPickedDays],
  );
  // Long lists a page at a time, newest first, with a day to choose. A shift
  // belongs to the day it started on the company clock, as it is shown.
  // The totals above add up every entry, not only the page on screen.
  const entryDay = useMemo(
    () => (e: TimeEntry) => dayBounds(ymdInZone(e.clockedInAt, timeZone))?.from ?? e.clockedInAt,
    [timeZone],
  );
  const listKey = `${organization?.organizationId ?? ''}|${hrScope.label ?? ''}|${rangeDays ? `${rangeDays.from}..${rangeDays.to}` : 'all'}|${timeZone}`;
  const sortedOwnEntries = useMemo(() => [...filteredOwnEntries].sort(newestFirst), [filteredOwnEntries]);
  const sortedEntries = useMemo(() => [...filteredEntries].sort(newestFirst), [filteredEntries]);
  const ownPages = usePagedList(sortedOwnEntries, { key: `me|${listKey}`, at: entryDay, size: ENTRY_PAGE_SIZE });
  const teamPages = usePagedList(sortedEntries, { key: `team|${listKey}`, at: entryDay, size: ENTRY_PAGE_SIZE });
  const [editing, setEditing] = useState<TimeEntry | null>(null);
  const [editForm, setEditForm] = useState({
    clockedInAt: '',
    clockedOutAt: '',
    notes: '',
    reason: '',
  });
  const [editBusy, setEditBusy] = useState(false);
  const [editProblem, setEditProblem] = useState<string | null>(null);
  // Every earlier fix of the shift in the dialog, newest first.
  const [editChanges, setEditChanges] = useState<TimeEntryChange[]>([]);
  const [deleting, setDeleting] = useState<TimeEntry | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const handleClockIn = async () => {
    setBusy(true);
    try {
      const result = await clockIn({ notes: notes.trim() || null });
      if (result?.alreadyOpen) toast.info(alreadyOnClockMessage(result.entry.clockedInAt));
      else if (result) toast.success('Clocked in');
    } catch (e) {
      toast.error(publicMessage(e, 'Failed to clock in'));
    } finally {
      setBusy(false);
    }
  };

  const handleClockOut = async () => {
    setBusy(true);
    try {
      await clockOut(notes.trim() || null);
      toast.success('Clocked out');
      setNotes('');
    } catch (e) {
      toast.error(publicMessage(e, 'Failed to clock out'));
    } finally {
      setBusy(false);
    }
  };

  const openEdit = (entry: TimeEntry) => {
    setEditing(entry);
    setEditProblem(null);
    setEditChanges([]);
    setEditForm({
      clockedInAt: zonedInputValue(entry.clockedInAt, timeZone),
      clockedOutAt: entry.clockedOutAt ? zonedInputValue(entry.clockedOutAt, timeZone) : '',
      notes: entry.notes ?? '',
      reason: '',
    });
  };

  // Load the earlier fixes of the shift that is open in the dialog.
  const editingId = editing?.entryId ?? null;
  useEffect(() => {
    if (!editingId || !entryChanges) return;
    let cancelled = false;
    entryChanges(editingId)
      .then((list) => {
        if (!cancelled) setEditChanges(list);
      })
      .catch(() => {
        if (!cancelled) setEditChanges([]);
      });
    return () => {
      cancelled = true;
    };
  }, [editingId, entryChanges]);

  // A payroll warning's "Fix it" link opens that shift for editing, once.
  const fixHandled = useRef(false);
  useEffect(() => {
    if (fixHandled.current || loading) return;
    const id = shiftToFix();
    if (!id) return;
    const entry = entries.find((e) => e.entryId === id) ?? ownEntries.find((e) => e.entryId === id);
    if (!entry) return;
    fixHandled.current = true;
    if (canViewAll) setActiveTab('team');
    if (mayEdit) openEdit(entry);
    // openEdit only reads the time zone; it does not need to be listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, ownEntries, loading, canViewAll, mayEdit]);

  const saveEdit = async () => {
    if (!editing) return;
    if (!mayEdit) {
      toast.error('Only the owner can fix time entries.');
      return;
    }
    // The boxes show the company's clock, so they are read on it too.
    const clockedInAt = (editForm.clockedInAt.trim() ? instantFromZonedInput(editForm.clockedInAt, timeZone) : null) ?? new Date(NaN);
    const clockedOutAt = editForm.clockedOutAt.trim()
      ? instantFromZonedInput(editForm.clockedOutAt, timeZone) ?? new Date(NaN)
      : null;
    // The same checks as the database, said at once.
    const problem = timeFixProblem({
      clockedInAt,
      clockedOutAt,
      wasOpen: !editing.clockedOutAt,
      reason: editForm.reason,
    });
    if (problem) {
      setEditProblem(problem);
      return;
    }
    setEditProblem(null);
    setEditBusy(true);
    try {
      await fixEntry(editing.entryId, {
        clockedInAt,
        clockedOutAt,
        notes: editForm.notes,
        reason: editForm.reason.trim(),
      });
      toast.success('Time fixed');
      setEditing(null);
    } catch (e) {
      setEditProblem(publicMessage(e, 'Could not fix the time. Please try again.'));
    } finally {
      setEditBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting || !mayEdit) return;
    setDeleteBusy(true);
    try {
      await deleteEntry(deleting.entryId);
      toast.success('Time entry deleted');
      setDeleting(null);
    } catch (e) {
      toast.error(publicMessage(e, 'Failed to delete'));
    } finally {
      setDeleteBusy(false);
    }
  };

  // Per-user totals for the team view (owner + admin only), for the picked
  // days. The same count as Attendance and Payroll: hours per person per day
  // in the company time zone, a night shift split at midnight, a shift with
  // no clock-out counted up to now and marked open.
  const memberTotals = useMemo(() => {
    const names = new Map(teamEntries.map((e) => [e.userId, e.userName ?? e.userId]));
    const map = new Map<string, { userId: string; userName: string; total: number; open: boolean }>();
    for (const d of hoursPerPersonPerDay(teamEntries, { timeZone, now })) {
      if (rangeDays && (d.day < rangeDays.from || d.day > rangeDays.to)) continue;
      const cur = map.get(d.userId) ?? { userId: d.userId, userName: names.get(d.userId) ?? d.userId, total: 0, open: false };
      cur.total += d.seconds;
      cur.open = cur.open || d.open;
      map.set(d.userId, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [teamEntries, timeZone, now, rangeDays]);

  const memberPhoto = (uid: string) =>
    organization?.members?.find((m) => m.userId === uid)?.photoURL ?? '';

  const renderEntryRow = (e: TimeEntry) => {
    const userIsSelf = e.userId === user?.userId;
    const canEdit = mayEdit;
    const leftStillOpen = leftOpen(e);
    return (
      <tr key={e.entryId} className="min-h-12 border-b border-border/60 last:border-0 text-sm hover:bg-surface-2">
        <td className="px-4 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <Avatar className="w-7 h-7 shrink-0">
              <AvatarImage src={memberPhoto(e.userId)} alt={e.userName ?? ''} />
              <AvatarFallback className="text-xs">
                {(e.userName ?? '?').charAt(0).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">
                {e.userName ?? 'Unknown'}{userIsSelf ? ' (you)' : ''}
              </p>
              {e.notes && (
                <p className="text-xs text-muted-foreground truncate">
                  {e.notes}
                </p>
              )}
            </div>
          </div>
        </td>
        <td className="px-4 py-2">
          {formatInZone(e.clockedInAt, timeZone)}
        </td>
        <td className="px-4 py-2">
          {e.clockedOutAt && held.has(e.entryId) && (
            <StatusPill className="mr-1.5" tone={REQUEST_MARK[held.get(e.entryId)!].tone} title={REQUEST_MARK[held.get(e.entryId)!].hint}>
              {REQUEST_MARK[held.get(e.entryId)!].label}
            </StatusPill>
          )}
          {e.clockedOutAt ? formatInZone(e.clockedOutAt, timeZone) : leftStillOpen ? (
            <span className="text-xs text-muted-foreground">{LEFT_OPEN_NOTE}</span>
          ) : (
            <StatusPill tone="success" dot={false}>
              <Timer className="h-3 w-3" /> on the clock
            </StatusPill>
          )}
        </td>
        <td className="px-4 py-2 font-mono tabular-nums">
          {e.clockedOutAt
            ? formatDurationSeconds(e.durationSeconds)
            : leftStillOpen
              ? <span className="text-muted-foreground">—</span>
              : <LiveDuration start={e.clockedInAt} />}
        </td>
        <td className="px-4 py-2 text-right">
          {leftStillOpen && isOwner ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setFixingLeft({ entryId: e.entryId, clockedInAt: e.clockedInAt, name: e.userName ?? 'This person' })}
              aria-label={`Fix time of ${e.userName ?? 'this person'}`}
            >
              Fix time
            </Button>
          ) : canEdit ? (
            <div className="inline-flex gap-1">
              <Button
                size="icon" variant="ghost"
                onClick={() => openEdit(e)}
                aria-label="Fix time"
                title="Fix time"
              >
                <Edit className="w-4 h-4" />
              </Button>
              <Button
                size="icon" variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => setDeleting(e)}
                aria-label="Delete time entry"
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            </div>
          ) : (
            <span title="Only the owner can fix time entries">
              <Lock className="w-3.5 h-3.5 text-muted-foreground inline" />
            </span>
          )}
        </td>
      </tr>
    );
  };

  return (
    <>
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {!embedded && <AppHeader left={<span className="text-sm font-semibold">Time Tracking</span>} />}
        <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
          <PageHeader
            title="Time Tracking"
            description={
              <>
                Clock in / clock out, see your hours.
                {canViewAll && ' Owner + admin can view the whole team.'}
                {!mayEdit && ' Only the owner can fix time entries.'}
              </>
            }
            actions={<DateRangeFilter value={dateRange} onChange={setDateRange} />}
          />

          {/* Clock in/out card */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center justify-between">
                <span>Your status</span>
                {forgotOut ? (
                  <StatusPill tone="warning">Did not clock out</StatusPill>
                ) : openEntry ? (
                  <StatusPill tone="success" dot={false}>
                    <Timer className="h-3 w-3" /> On the clock
                  </StatusPill>
                ) : (
                  <StatusPill tone="muted">Off the clock</StatusPill>
                )}
              </CardTitle>
            </CardHeader>
            {forgotOut && openEntry ? (
            <CardContent>
              <ForgotClockOutForm
                entry={openEntry}
                timeZone={timeZone}
                onSend={(stoppedAt, reason) => sendForgotten(stoppedAt, reason)}
                className="flex max-w-xl flex-col gap-3"
              />
            </CardContent>
            ) : (
            <CardContent className="space-y-3">
              {openEntry && (
                <div className="rounded-lg border border-success/30 bg-success-soft p-3 text-sm">
                  Started {formatInZone(openEntry.clockedInAt, timeZone)} — running for{' '}
                  <span className="font-mono font-semibold">
                    <LiveDuration start={openEntry.clockedInAt} />
                  </span>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="time-notes">Notes (optional)</Label>
                <Input
                  id="time-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="What are you working on?"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {!openEntry ? (
                  <Button onClick={handleClockIn} disabled={busy}>
                    {busy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <PlayCircle className="w-4 h-4" />
                    )}
                    Clock in
                  </Button>
                ) : (
                  <Button
                    onClick={handleClockOut}
                    disabled={busy}
                    variant="destructive"
                  >
                    {busy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <StopCircle className="w-4 h-4" />
                    )}
                    Clock out
                  </Button>
                )}
              </div>
            </CardContent>
            )}
          </Card>

          {/* Tabs: Me / Team */}
          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'me' | 'team')}>
            <TabsList>
              <TabsTrigger value="me">My hours</TabsTrigger>
              {canViewAll && <TabsTrigger value="team">Everyone</TabsTrigger>}
            </TabsList>

            <TabsContent value="me" className="mt-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">Your time entries</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  {loading ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                    </div>
                  ) : filteredOwnEntries.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-6">
                      {ownEntries.length === 0
                        ? 'No time entries yet — clock in above to start tracking.'
                        : 'No time entries in this date range.'}
                    </p>
                  ) : (
                    <ActivityPaged pages={ownPages} what={ENTRY_WORDS}>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left">
                          <thead className="h-10 bg-surface-2 text-xs font-medium text-muted-foreground border-b border-border">
                            <tr>
                              <th className="px-4 py-2 font-medium">Member</th>
                              <th className="px-4 py-2 font-medium">Clock in</th>
                              <th className="px-4 py-2 font-medium">Clock out</th>
                              <th className="px-4 py-2 font-medium">Duration</th>
                              <th className="px-4 py-2 text-right font-medium">Actions</th>
                            </tr>
                          </thead>
                          <tbody>{ownPages.shown.map(renderEntryRow)}</tbody>
                        </table>
                      </div>
                    </ActivityPaged>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {canViewAll && (
              <TabsContent value="team" className="mt-4 space-y-4">
                <HrScopeLine scope={hrScope} />
                {hrScope.waiting ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading team hours" />
                  </div>
                ) : (
                <>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-semibold">Totals by member</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {memberTotals.length === 0 ? (
                      <p className="text-sm text-muted-foreground text-center py-6">
                        Nobody has clocked time yet.
                      </p>
                    ) : (
                      <ul className="divide-y divide-border">
                        {memberTotals.map((m) => (
                          <li key={m.userId} className="flex items-center gap-3 py-2">
                            <Avatar className="w-8 h-8">
                              <AvatarImage src={memberPhoto(m.userId)} alt={m.userName} />
                              <AvatarFallback className="text-xs">
                                {m.userName.charAt(0).toUpperCase()}
                              </AvatarFallback>
                            </Avatar>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium truncate">
                                {m.userName}
                              </p>
                              {m.open && (
                                <p className="text-xs text-success">
                                  Currently on the clock
                                </p>
                              )}
                              {isOwner && leftOpenIds.has(m.userId) && (
                                <p className="text-xs text-muted-foreground">{LEFT_OPEN_NOTE}</p>
                              )}
                            </div>
                            {m.open && (
                              <StatusPill tone="success" dot={false} title="No clock-out yet: hours up to now">
                                open
                              </StatusPill>
                            )}
                            <span className="text-sm font-mono tabular-nums">
                              {formatDurationSeconds(m.total)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2 flex-row items-center justify-between">
                    <CardTitle className="text-sm font-semibold">All time entries</CardTitle>
                    {!mayEdit && (
                      <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        View-only — owner edits
                      </span>
                    )}
                  </CardHeader>
                  <CardContent className="p-0">
                    {filteredEntries.length === 0 ? (
                      <p className="text-sm text-muted-foreground text-center py-6">
                        {listedTeamEntries.length === 0
                          ? 'No entries yet.'
                          : 'No entries in this date range.'}
                      </p>
                    ) : (
                      <ActivityPaged pages={teamPages} what={ENTRY_WORDS}>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left">
                            <thead className="h-10 bg-surface-2 text-xs font-medium text-muted-foreground border-b border-border">
                              <tr>
                                <th className="px-4 py-2 font-medium">Member</th>
                                <th className="px-4 py-2 font-medium">Clock in</th>
                                <th className="px-4 py-2 font-medium">Clock out</th>
                                <th className="px-4 py-2 font-medium">Duration</th>
                                <th className="px-4 py-2 text-right font-medium">Actions</th>
                              </tr>
                            </thead>
                            <tbody>{teamPages.shown.map(renderEntryRow)}</tbody>
                          </table>
                        </div>
                      </ActivityPaged>
                    )}
                  </CardContent>
                </Card>
                </>
                )}
              </TabsContent>
            )}
          </Tabs>
        </div>
        </div>
      </main>

      {isOwner && organization?.organizationId && (
        <CloseLeftShiftDialog
          organizationId={organization.organizationId}
          shift={fixingLeft}
          timeZone={timeZone}
          onOpenChange={(open) => { if (!open) setFixingLeft(null); }}
        />
      )}

      {/* Fix time: the owner, or a member with all of HR. Every fix is kept. */}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Fix time</DialogTitle>
            <DialogDescription>
              Put a shift right, for example a forgotten clock-out. Not in the
              future, and 24 hours at most. Every change is kept. Times are in {timeZone}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="edit-in">Clocked in</Label>
              <Input
                id="edit-in"
                type="datetime-local"
                value={editForm.clockedInAt}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, clockedInAt: e.target.value }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-out">Clocked out</Label>
              <Input
                id="edit-out"
                type="datetime-local"
                value={editForm.clockedOutAt}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, clockedOutAt: e.target.value }))
                }
              />
              {editing && !editing.clockedOutAt && (
                <p className="text-xs text-muted-foreground">
                  Leave empty if the person is still on the clock.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-notes">Notes</Label>
              <Textarea
                id="edit-notes"
                value={editForm.notes}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, notes: e.target.value }))
                }
                rows={2}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-reason">Reason</Label>
              <Input
                id="edit-reason"
                value={editForm.reason}
                placeholder="For example: forgot to clock out"
                maxLength={300}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, reason: e.target.value }))
                }
              />
            </div>
            {editProblem && (
              <p role="alert" className="text-sm text-destructive">
                {editProblem}
              </p>
            )}
            {editChanges.length > 0 && (
              <div className="space-y-1 border-t border-border pt-3">
                <p className="text-xs font-medium text-muted-foreground">Changes</p>
                <ul className="space-y-1">
                  {editChanges.map((c) => (
                    <li key={c.changeId} className="text-xs text-muted-foreground">
                      {describeTimeChange(c)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button onClick={saveEdit} disabled={editBusy}>
              {editBusy && <Loader2 className="w-4 h-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!deleting}
        onOpenChange={(o) => {
          if (!o && !deleteBusy) setDeleting(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete time entry?</DialogTitle>
            <DialogDescription>
              This permanently removes the entry for{' '}
              <strong>{deleting?.userName ?? 'this member'}</strong>. This action
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleting(null)}
              disabled={deleteBusy}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirmDelete()}
              disabled={deleteBusy || !mayEdit}
              aria-busy={deleteBusy}
            >
              {deleteBusy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default TimeTracking;
