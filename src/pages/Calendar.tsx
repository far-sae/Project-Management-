// The Calendar page: a month of the person's tasks by due date and, when the
// CRM's booking pages are open for them, the meetings people booked on a
// booking page (their own; the owner and admins see the workspace's, as the
// database allows). Both follow the selected workspace; under "All
// workspaces" both show every workspace the person can open.
//
// A booked meeting is marked as a booking (its own colour, a small calendar
// tick, its time). Clicking one opens it: who booked, when, where, what they
// answered, with "Join" for a video call and a way to the lead. The address
// /calendar?booking=<id> opens one booking straight away: that is the link a
// person is given for their own side of a video call.
//
// No motion is added here: the calendar is looked at many times a day, so a
// booking is simply there, like a task.
import { publicMessage } from '@/lib/publicError';
import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarCheck, Check, ChevronLeft, ChevronRight, Link2, Loader2, AlertCircle, Settings2 } from 'lucide-react';
import { toast } from 'sonner';

import { AppHeader } from '@/components/layout/AppHeader';
import { PageHeader } from '@/components/common/PageHeader';
import { StatStrip } from '@/components/common/StatStrip';
import { UrgentBadge } from '@/components/common/TaskBadges';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useProjects } from '@/hooks/useProjects';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { useBookingOpen } from '@/hooks/useBookingOpen';
import { useMyBookingLinkState } from '@/hooks/useMyBookingLink';
import { BookingAnswers, BookingWhere, JoinBookingButton, canJoin } from '@/components/booking/BookingParts';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getBooking, listCalendarBookings, type Booking } from '@/services/supabase/crmHub/booking';
import { rangeWords } from '../../api/_booking/shared/slots';
import {
  getOrganizationTasks,
  TASKS_SAFE_SELECT,
  taskHasLockPin,
} from '@/services/supabase/database';
import { Task } from '@/types';
import { supabase } from '@/services/supabase';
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
import { CALENDAR_CHIP_CLASS, CALENDAR_CHIP_LEGEND, calendarChipClass } from './calendarTaskChip';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Previous / next button inside the joined month navigator. */
const STEP_BUTTON =
  'flex w-11 shrink-0 items-center justify-center bg-background text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:w-8';

/** Shared chip shape for tasks in the grid and the legend. */
const CHIP = 'h-5 rounded border px-1.5 text-xs font-medium leading-[18px]';
/** A booked meeting: its own colour, so it is never taken for a task. */
const BOOKING_CHIP = 'border-primary/30 bg-primary/10 text-primary';

/** "10:00" or "10:00 AM": a time of day in the reader's own time and way of writing. */
const bookingTime = (at: Date): string => at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const browserTimeZone = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
};

const sameDay = (a: Date, b: Date): boolean => a.getDate() === b.getDate() && a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();

export const Calendar: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { organization } = useOrganization();
  const { projects: allProjects } = useProjects();
  const { filterProjects, filterTasks, selected, isAll, workspaces, workspacesKnown, preferredWorkspaceId } = useSelectedWorkspace();
  const projects = useMemo(() => filterProjects(allProjects), [allProjects, filterProjects]);
  // The workspaces whose booked meetings are shown: the selected one; under "All workspaces", every one the person can open (as the tasks are).
  const bookingScope = useMemo(
    () => (selected ? [selected.workspaceId] : isAll && workspacesKnown ? (workspaces ?? []).map((w) => w.workspaceId) : []),
    [selected, isAll, workspaces, workspacesKnown],
  );
  const scopeKey = bookingScope.join(',');
  // A booking link belongs to one workspace: the selected one, else the one the person works in.
  const workspaceId = selected?.workspaceId ?? preferredWorkspaceId ?? null;
  const [params, setParams] = useSearchParams();

  // Booked meetings: only for somebody the CRM's booking pages are open for.
  const bookingOpen = useBookingOpen();
  const myLink = useMyBookingLinkState(workspaceId, bookingOpen);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);

  const [currentDate, setCurrentDate] = useState(new Date());
  const [allTasks, setTasks] = useState<Task[]>([]);
  const tasks = useMemo(() => filterTasks(allTasks), [allTasks, filterTasks]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);

  const orgId =
    organization?.organizationId ||
    user?.organizationId ||
    (user ? `local-${user.userId}` : '');

  // The booked meetings of the month on screen, in the selected workspace. A week on each side, so a meeting near midnight in another time zone is not lost.
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  useEffect(() => {
    const ids = scopeKey ? scopeKey.split(',') : [];
    if (!bookingOpen || ids.length === 0) {
      setBookings([]);
      return;
    }
    let live = true;
    void listCalendarBookings(ids, new Date(year, month, -6), new Date(year, month + 1, 7)).then((found) => { if (live) setBookings(found); });
    return () => { live = false; };
  }, [bookingOpen, scopeKey, year, month]);

  // /calendar?booking=<id>: that booking is opened, on its own month. The request is then taken out of the address, so a reload does not ask again.
  const asked = params.get('booking');
  useEffect(() => {
    if (!asked || !bookingOpen) return;
    let live = true;
    void getBooking(asked).then((found) => {
      if (!live) return;
      setParams((before) => { const next = new URLSearchParams(before); next.delete('booking'); return next; }, { replace: true });
      if (!found) {
        toast.message('That booking is not there any more. It may have been cancelled.');
        return;
      }
      setCurrentDate(new Date(found.startsAt.getFullYear(), found.startsAt.getMonth(), 1));
      setSelectedBooking(found);
    });
    return () => { live = false; };
  }, [asked, bookingOpen, setParams]);

  const copyBookingLink = async () => {
    if (!myLink.link) return;
    try {
      await navigator.clipboard.writeText(myLink.link);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // The clipboard is blocked here: hand the link over so it can be copied by hand.
      toast.message('Your booking link', { description: myLink.link, duration: 60_000 });
    }
  };

  useEffect(() => {
    const fetchTasks = async () => {
      if (!user) {
        setTasks([]);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        // 1) Tasks assigned to this user across all orgs
        const { data: assignedData, error: assignedError } = await supabase
          .from('tasks')
          .select(TASKS_SAFE_SELECT)
          .filter('assignees', 'cs', `[{"userId":"${user.userId}"}]`);

        if (assignedError) throw assignedError;

        // 2) Org tasks if orgId is real (non-local)
        let orgTasks: Task[] = [];
        if (orgId && !orgId.startsWith('local-')) {
          orgTasks = await getOrganizationTasks(orgId);
        }

        // 3) Map Supabase rows to Task
        const assignedTasks: Task[] = (assignedData || []).map((task) => ({
          taskId: task.task_id,
          projectId: task.project_id,
          organizationId: task.organization_id,
          title: task.title,
          description: task.description,
          status: task.status,
          priority: task.priority,
          priorityColor: task.priority_color,
          dueDate: task.due_date ? new Date(task.due_date) : null,
          assignees: task.assignees || [],
          tags: task.tags || [],
          subtasks: task.subtasks || [],
          parentTaskId: task.parent_task_id,
          urgent: task.urgent,
          isLocked: task.is_locked || false,
          hasLockPin: taskHasLockPin(task),
          position: task.position,
          attachments: task.attachments || [],
          commentsCount: task.comments_count || 0,
          createdBy: task.created_by,
          createdAt: new Date(task.created_at),
          updatedAt: new Date(task.updated_at),
          completedAt: task.completed_at ? new Date(task.completed_at) : null,
        }));

        // 4) Merge + dedupe
        const merged = [...assignedTasks, ...orgTasks].filter(
          (t, i, arr) => arr.findIndex((x) => x.taskId === t.taskId) === i
        );

        setTasks(merged);
        toast.success(`Loaded ${merged.length} tasks`, {
          description: 'Calendar is ready',
        });
      } catch (err) {
        setTasks([]);
        const errorMsg = publicMessage(err, 'Failed to load calendar tasks');
        setError(errorMsg);
        toast.error('Failed to load tasks', {
          description: errorMsg,
        });
      } finally {
        setLoading(false);
      }
    };

    fetchTasks();
  }, [orgId, user]);

  const getDaysInMonth = (date: Date) => {
    const year = date.getFullYear();
    const month = date.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const daysInMonth = lastDay.getDate();
    const startingDay = firstDay.getDay();
    return { daysInMonth, startingDay };
  };

  const { daysInMonth, startingDay } = getDaysInMonth(currentDate);

  const prevMonth = () => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
  };

  const nextMonth = () => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));
  };

  const today = new Date();
  const isToday = (day: number) =>
    day === today.getDate() &&
    currentDate.getMonth() === today.getMonth() &&
    currentDate.getFullYear() === today.getFullYear();

  const getTasksForDay = (day: number) => {
    const date = new Date(currentDate.getFullYear(), currentDate.getMonth(), day);
    return tasks.filter((task) => {
      if (!task.dueDate) return false;
      const d = new Date(task.dueDate);
      return (
        d.getDate() === date.getDate() &&
        d.getMonth() === date.getMonth() &&
        d.getFullYear() === date.getFullYear()
      );
    });
  };

  const getBookingsForDay = (day: number) => {
    const date = new Date(currentDate.getFullYear(), currentDate.getMonth(), day);
    return bookings.filter((b) => sameDay(b.startsAt, date));
  };
  const monthBookings = bookings.filter((b) => b.startsAt.getMonth() === currentDate.getMonth() && b.startsAt.getFullYear() === currentDate.getFullYear());
  /** Whose meeting it is, for the owner and admins, who see everybody's. */
  const hostOf = (id: string): string =>
    id === user?.userId ? '' : organization?.members?.find((m) => m.userId === id)?.displayName ?? '';
  const bookingWhen = (b: Booking): string => rangeWords(b.startsAt.getTime(), Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000), browserTimeZone());

  const getProjectName = (projectId: string) => {
    const p = projects.find((x) => x.projectId === projectId);
    return p?.name || 'Unknown';
  };

  const monthTasks = useMemo(
    () =>
      tasks.filter((task) => {
        if (!task.dueDate) return false;
        const d = new Date(task.dueDate);
        return (
          d.getMonth() === currentDate.getMonth() &&
          d.getFullYear() === currentDate.getFullYear()
        );
      }),
    [currentDate, tasks],
  );

  const completedMonthTasks = monthTasks.filter((task) => task.status === 'done').length;
  const urgentMonthTasks = monthTasks.filter((task) => task.urgent).length;

  /** A greyed-out day from the month before or after, to square off the grid. */
  const outsideDay = (key: string, day: number) => (
    <div key={key} className="min-h-[104px] bg-surface-2 p-1.5" aria-hidden>
      <span className="flex h-6 w-6 items-center justify-center text-xs font-medium tabular-nums text-muted-foreground/70">
        {day}
      </span>
    </div>
  );

  const renderCalendarDays = () => {
    const days: JSX.Element[] = [];

    const daysInPrevMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 0).getDate();
    for (let i = 0; i < startingDay; i++) {
      days.push(outsideDay(`before-${i}`, daysInPrevMonth - startingDay + 1 + i));
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const dayTasks = getTasksForDay(day);
      const dayBookings = getBookingsForDay(day);
      const hidden = Math.max(0, dayBookings.length - 2) + Math.max(0, dayTasks.length - 2);

      days.push(
        <div key={day} className="flex min-h-[104px] min-w-0 flex-col gap-1 bg-background p-1.5">
          <span
            className={cn(
              'flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums',
              isToday(day) ? 'bg-foreground font-semibold text-background' : 'font-medium text-foreground',
            )}
            aria-current={isToday(day) ? 'date' : undefined}
          >
            {day}
          </span>

          {/* Booked meetings first: they have a time. Marked as bookings, with who booked. */}
          {dayBookings.slice(0, 2).map((b) => (
            <button
              key={b.id}
              type="button"
              data-booking
              className={cn(
                CHIP,
                BOOKING_CHIP,
                'flex w-full items-center gap-1 text-left transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
              )}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedBooking(b);
              }}
              aria-label={`Booking: ${b.name}, ${bookingTime(b.startsAt)}`}
              title={`Booked meeting: ${b.title} with ${b.name}, ${bookingTime(b.startsAt)}`}
            >
              <CalendarCheck className="h-3 w-3 shrink-0" aria-hidden />
              <span className="shrink-0 tabular-nums">{bookingTime(b.startsAt)}</span>
              <span className="truncate">{b.name}</span>
            </button>
          ))}

          {dayTasks.slice(0, 2).map((task) => (
            <button
              key={task.taskId}
              type="button"
              className={cn(
                CHIP,
                'block w-full truncate text-left transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
                calendarChipClass(task),
              )}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedTask(task);
              }}
              title={`${task.title} - ${getProjectName(task.projectId)} (${task.status})`}
            >
              {task.title}
            </button>
          ))}

          {hidden > 0 && (
            <span className="px-1.5 text-xs text-muted-foreground">
              +{hidden} more
            </span>
          )}
        </div>
      );
    }

    const trailing = (7 - ((startingDay + daysInMonth) % 7)) % 7;
    for (let i = 1; i <= trailing; i++) {
      days.push(outsideDay(`after-${i}`, i));
    }

    return days;
  };

  return (
    <>
      <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <AppHeader left={<span className="text-sm font-semibold">Calendar</span>} />

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
            <PageHeader
              title={`${MONTHS[currentDate.getMonth()]} ${currentDate.getFullYear()}`}
              description={bookingOpen ? 'Tasks by due date, and the meetings people booked with you' : 'View tasks by due date'}
              actions={
                <>
                  {/* The person's own booking link in this workspace: one press copies it. Without a page that is on, the way to set one up. */}
                  {bookingOpen && workspaceId && myLink.known && (
                    myLink.link ? (
                      <div className="flex h-11 items-stretch overflow-hidden rounded-md border border-input bg-background md:h-8">
                        <button
                          type="button"
                          className="flex items-center gap-1.5 border-r border-input px-3 text-sm font-medium text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          onClick={() => void copyBookingLink()}
                        >
                          {linkCopied ? <Check className="h-4 w-4" aria-hidden /> : <Link2 className="h-4 w-4" aria-hidden />}
                          {linkCopied ? 'Copied' : 'Copy booking link'}
                        </button>
                        <Link to="/booking" className={STEP_BUTTON} aria-label="Set up booking page" title="Set up booking page">
                          <Settings2 className="h-4 w-4" aria-hidden />
                        </Link>
                      </div>
                    ) : (
                      <Button asChild variant="outline">
                        <Link to="/booking"><Link2 aria-hidden />Set up booking link</Link>
                      </Button>
                    )
                  )}
                  <Button variant="ghost" onClick={() => setCurrentDate(new Date())}>
                    Today
                  </Button>
                  <div className="flex h-11 items-stretch overflow-hidden rounded-md border border-input bg-background md:h-8">
                    <button
                      type="button"
                      className={cn(STEP_BUTTON, 'border-r border-input')}
                      onClick={prevMonth}
                      aria-label="Previous month"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      className={STEP_BUTTON}
                      onClick={nextMonth}
                      aria-label="Next month"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </>
              }
            />

            <StatStrip
              items={[
                { label: 'Due this month', value: monthTasks.length },
                { label: 'Completed', value: completedMonthTasks },
                { label: 'Urgent', value: urgentMonthTasks, tone: 'danger' },
                ...(bookingOpen ? [{ label: 'Booked meetings', value: monthBookings.length }] : []),
              ]}
            />

            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <ul className="flex flex-wrap items-center gap-2" aria-label="Task colours">
                  {CALENDAR_CHIP_LEGEND.map(({ level, label }) => (
                    <li key={level} className={cn(CHIP, 'px-2 font-semibold', CALENDAR_CHIP_CLASS[level])}>
                      {label}
                    </li>
                  ))}
                </ul>
                {bookingOpen && (
                  <span className={cn(CHIP, BOOKING_CHIP, 'inline-flex items-center gap-1 px-2 font-semibold')}>
                    <CalendarCheck className="h-3 w-3" aria-hidden />Booked meeting
                  </span>
                )}
              </div>

              {error && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle>Error loading tasks</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <div className="overflow-hidden rounded-lg border border-border">
                {loading ? (
                  <div className="flex items-center justify-center py-16">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading tasks" />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <div className="min-w-[760px]">
                      <div className="grid h-9 grid-cols-7 items-center border-b border-border bg-surface-2 text-xs font-medium text-muted-foreground">
                        {DAYS.map((day) => (
                          <span key={day} className="px-2.5">
                            {day}
                          </span>
                        ))}
                      </div>
                      <div className="grid grid-cols-7 gap-px bg-border">{renderCalendarDays()}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Task Details Dialog */}
      <AlertDialog open={!!selectedTask} onOpenChange={(open) => !open && setSelectedTask(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{selectedTask?.title}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="mt-2 space-y-1.5 text-sm text-muted-foreground">
                <p>
                  <span className="font-medium text-foreground">Project:</span>{' '}
                  {selectedTask ? getProjectName(selectedTask.projectId) : '-'}
                </p>
                <p>
                  <span className="font-medium text-foreground">Status:</span>{' '}
                  <span className="capitalize">{selectedTask?.status}</span>
                </p>
                {selectedTask?.dueDate && (
                  <p>
                    <span className="font-medium text-foreground">Due Date:</span>{' '}
                    <span className="tabular-nums">{new Date(selectedTask.dueDate).toLocaleDateString()}</span>
                  </p>
                )}
                {selectedTask?.priority && (
                  <p>
                    <span className="font-medium text-foreground">Priority:</span> {selectedTask.priority}
                  </p>
                )}
                {selectedTask?.urgent && (
                  <p className="pt-1">
                    <UrgentBadge />
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setSelectedTask(null)}>Close</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (selectedTask) {
                navigate(`/project/${selectedTask.projectId}`);
              }
            }}>
              View in Project
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* A booked meeting: who booked, when, where and what they answered. A stranger wrote the answers: they are words only. */}
      <Dialog open={!!selectedBooking} onOpenChange={(open) => !open && setSelectedBooking(null)}>
        <DialogContent>
          {selectedBooking && (
            <>
              <DialogHeader>
                <p className="flex items-center gap-1.5 text-xs font-medium text-primary"><CalendarCheck className="h-3.5 w-3.5" aria-hidden />Booked meeting</p>
                <DialogTitle>{selectedBooking.title} with {selectedBooking.name}</DialogTitle>
                <DialogDescription>{bookingWhen(selectedBooking)}</DialogDescription>
              </DialogHeader>
              <div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto text-sm">
                <dl className="flex flex-col gap-1.5">
                  {hostOf(selectedBooking.userId) && (
                    <div><dt className="text-xs font-medium text-muted-foreground">With</dt><dd>{hostOf(selectedBooking.userId)}</dd></div>
                  )}
                  <div><dt className="text-xs font-medium text-muted-foreground">Where</dt><dd><BookingWhere booking={selectedBooking} /></dd></div>
                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">Booked by</dt>
                    <dd className="break-words">{selectedBooking.name} · {selectedBooking.email}{selectedBooking.phone ? ` · ${selectedBooking.phone}` : ''}</dd>
                  </div>
                </dl>
                <BookingAnswers answers={selectedBooking.answers} className="border-t border-border pt-3" />
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => { setSelectedBooking(null); navigate('/booking?tab=meetings'); }}>Open booked meetings</Button>
                {selectedBooking.contactId && (
                  <Button variant="outline" onClick={() => { const id = selectedBooking.contactId; setSelectedBooking(null); navigate(`/crm/contacts/${id}`); }}>Open lead</Button>
                )}
                {canJoin(selectedBooking) && <JoinBookingButton booking={selectedBooking} size="default" />}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};

export default Calendar;
