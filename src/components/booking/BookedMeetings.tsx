// The "Booked meetings" tab of the Booking page: every meeting people booked
// on a booking page of the workspace. A person sees their own; the owner and
// admins see the workspace's, with whose meeting each one is (the database
// decides which rows come back).
//
// One line of tools: which meetings (to come, past, cancelled), a name to
// find, and the dates (today, 7 or 30 days ahead or back, or one day). Then a
// page of meetings at a time. The dates of a cancelled meeting are the day it
// was cancelled.
//
// No motion: this list is looked at many times a day, so it is simply there.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarX2, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { NameSearch, NOBODY_FOUND, nameMatches } from '@/components/common/NameSearch';
import { StatStrip } from '@/components/common/StatStrip';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { usePagedList } from '@/hooks/usePagedList';
import { MEETINGS_VIEWS, meetingFigures, meetingMoment, meetingsOf, momentWords, type MeetingsView } from '@/lib/bookingActivity';
import { publicMessage } from '@/lib/publicError';
import { cancelBookingFromCrm, listBookings, type Booking } from '@/services/supabase/crmHub/booking';
import { rangeWords } from '../../../api/_booking/shared/slots';
import { BookingAnswers, BookingWhere, JoinBookingButton, canJoin } from './BookingParts';

interface BookedMeetingsProps {
  workspaceId: string;
  /** The signed-in person: a meeting of somebody else says whose it is. */
  userId: string | null;
  /** The zone every time is said in: the person's own booking page's. */
  timeZone: string;
  /** A member of the team by their id; '' when they are not known. */
  nameOf: (userId: string) => string;
  /** False for somebody who has Booking but not the CRM page: the lead's page is not theirs to open. */
  canOpenLead?: boolean;
}

const WORDS = { pagesLabel: 'Pages of booked meetings', nothingOn: (day: string) => `No meeting on ${day}.` };
const NONE: Record<MeetingsView, string> = { upcoming: 'No meetings to come.', past: 'No past meetings.', cancelled: 'No cancelled meetings.' };
/**
 * The columns on a wide screen. On a phone each meeting is a small block of its own; in between it is a block
 * of two columns. Every row is a grid of its own, so the last column has a fixed width: the columns line up
 * down the list.
 */
const COLUMNS = 'xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_13rem]';
const minutesOf = (b: Booking): number => Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000);

export const BookedMeetings: React.FC<BookedMeetingsProps> = ({ workspaceId, userId, timeZone, nameOf, canOpenLead = true }) => {
  const [rows, setRows] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [view, setView] = useState<MeetingsView>('upcoming');
  const [query, setQuery] = useState('');
  const [cancelling, setCancelling] = useState<Booking | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  // What counts as "to come" is read when the list is: a meeting does not jump to "past" while somebody is reading.
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    setLoading(true);
    setProblem(null);
    try {
      const found = await listBookings(workspaceId);
      setRows(found);
      setNow(new Date());
    } catch (error) {
      setProblem(publicMessage(error, 'The booked meetings could not be loaded. Please try again.'));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  // Another workspace: its own meetings.
  useEffect(() => { void load(); }, [load]);

  const figures = useMemo(() => meetingFigures(rows, now), [rows, now]);
  const ofView = useMemo(() => meetingsOf(rows, view, now), [rows, view, now]);
  // A name typed in the box: only that person's meetings, then the dates, then a page at a time.
  const found = useMemo(() => ofView.filter((b) => nameMatches(query, b.name, b.email)), [ofView, query]);
  const pages = usePagedList(found, { key: `${workspaceId}:${view}`, at: (b) => meetingMoment(b, view) });

  const cancel = async () => {
    if (!cancelling) return;
    setCancelBusy(true);
    try {
      const out = await cancelBookingFromCrm(cancelling.id);
      toast.success(out.emailed ? `Cancelled. ${cancelling.name} was told by email.` : `Cancelled. No email went to ${cancelling.name}: please tell them yourself.`);
      const id = cancelling.id;
      setCancelling(null);
      // It moves to the cancelled ones straight away; the Activity tab has the line when it is opened.
      setRows((old) => old.map((b) => (b.id === id ? { ...b, status: 'cancelled', cancelledAt: new Date(), cancelledBy: 'host' } : b)));
    } catch (error) {
      toast.error(publicMessage(error, 'The booking could not be cancelled. Please try again.'));
    } finally {
      setCancelBusy(false);
    }
  };

  const when = (b: Booking): string => rangeWords(b.startsAt.getTime(), minutesOf(b), timeZone);
  const host = (b: Booking): string => (b.userId !== userId ? nameOf(b.userId) : '');

  if (loading && rows.length === 0) {
    return (
      <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />Loading…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <StatStrip
        items={[
          { label: 'Upcoming', value: figures.upcoming },
          { label: 'Today', value: figures.today },
          { label: 'Next 7 days', value: figures.week },
          { label: 'Past', value: figures.past, tone: 'muted' },
          { label: 'Cancelled', value: figures.cancelled, tone: 'muted' },
        ]}
      />

      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}

      <section aria-label="Booked meetings" className="overflow-hidden rounded-lg border border-border bg-background">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
            <CalendarX2 className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">Nobody has booked yet.</p>
            <p className="text-xs text-muted-foreground">Meetings people book on a booking page are listed here.</p>
          </div>
        ) : (
          <ActivityPaged
            pages={pages}
            what={WORDS}
            // Meetings to come lie ahead: "7 days ahead". Past and cancelled ones lie behind: "Last 7 days".
            futureDays={view === 'upcoming'}
            tools={
              <>
                <div role="group" aria-label="Which meetings" className="flex flex-wrap items-center gap-1">
                  {MEETINGS_VIEWS.map((v) => (
                    <Button
                      key={v.id} type="button" size="sm" variant={view === v.id ? 'secondary' : 'ghost'} aria-pressed={view === v.id}
                      className="h-8 px-2.5 text-xs" onClick={() => setView(v.id)}
                    >
                      {v.label}
                    </Button>
                  ))}
                </div>
                <NameSearch value={query} onChange={setQuery} className="w-full sm:w-56" />
              </>
            }
          >
            {found.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">{query.trim() ? NOBODY_FOUND : NONE[view]}</p>
            ) : (
              <div role="table" aria-label={`${MEETINGS_VIEWS.find((v) => v.id === view)?.label ?? ''} meetings`} className="text-sm">
                <div role="row" className={`hidden h-10 items-center gap-4 border-b border-border bg-surface-2 px-4 text-xs font-medium text-muted-foreground xl:grid ${COLUMNS}`}>
                  <span role="columnheader">Who</span>
                  <span role="columnheader">When</span>
                  <span role="columnheader">What</span>
                  <span role="columnheader">Where</span>
                  <span role="columnheader" className="sr-only">Actions</span>
                </div>
                {pages.shown.map((b) => {
                  const withWho = host(b);
                  const open = b.status === 'booked' && b.endsAt.getTime() >= now.getTime();
                  return (
                    <div key={b.id} role="row" className={`grid grid-cols-1 gap-x-4 gap-y-1.5 border-b border-border/60 px-4 py-3 last:border-0 sm:grid-cols-2 xl:items-start ${COLUMNS}`}>
                      <div role="cell" className="min-w-0">
                        <p className="truncate font-medium text-foreground">{b.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{b.email}{b.phone ? ` · ${b.phone}` : ''}</p>
                      </div>
                      <div role="cell" className="min-w-0 tabular-nums">
                        <p className="text-pretty">{when(b)}</p>
                        {b.status === 'cancelled' && (
                          <p className="text-xs text-muted-foreground">
                            Cancelled{b.cancelledAt ? ` ${momentWords(b.cancelledAt, timeZone)}` : ''}
                            {b.cancelledBy === 'booker' ? ` by ${b.name}` : b.cancelledBy === 'host' ? ' by the team' : ''}
                          </p>
                        )}
                      </div>
                      <div role="cell" className="min-w-0">
                        <p className="truncate">{b.title}</p>
                        {withWho && <p className="truncate text-xs text-muted-foreground">with {withWho}</p>}
                        {b.answers.length > 0 && (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">Their answers ({b.answers.length})</summary>
                            <BookingAnswers answers={b.answers} className="mt-1.5" />
                          </details>
                        )}
                      </div>
                      <div role="cell" className="min-w-0 break-words text-muted-foreground">
                        <BookingWhere booking={b} />
                      </div>
                      <div role="cell" className="flex flex-wrap items-center gap-2 sm:col-span-2 xl:col-span-1 xl:justify-end">
                        {/* A video call in TaskCalendar: the person joins its room from here. */}
                        {open && canJoin(b) && <JoinBookingButton booking={b} />}
                        {b.contactId && canOpenLead && <Button asChild variant="outline" size="sm"><Link to={`/crm/contacts/${b.contactId}`}>Open lead</Link></Button>}
                        {/* A meeting that has started can no longer be cancelled: the server would refuse it. */}
                        {b.status === 'booked' && b.startsAt.getTime() > now.getTime() && (
                          <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setCancelling(b)}>Cancel</Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </ActivityPaged>
        )}
      </section>

      <AlertDialog open={!!cancelling} onOpenChange={(next) => { if (!next && !cancelBusy) setCancelling(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this meeting?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelling && `${cancelling.name}, ${when(cancelling)}. `}
              The time becomes free again. They are told by email only when the page sends confirmation emails.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelBusy}>Keep it</AlertDialogCancel>
            <AlertDialogAction disabled={cancelBusy} onClick={(e) => { e.preventDefault(); void cancel(); }}>
              {cancelBusy && <Loader2 className="animate-spin" aria-hidden />}Cancel meeting
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default BookedMeetings;
