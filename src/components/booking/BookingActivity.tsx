// The "Activity" tab of the Booking page: what happened, the latest first.
// Who created the booking page, who switched it on or off, who changed its
// link name or its settings; who booked, moved or cancelled a meeting (the
// person who booked, or which member of the team); which reminders were sent.
//
// Every line was written by the database or the server, never by a page, so
// who did it can be trusted. A person sees the lines of their own page and
// meetings; the owner and admins see the workspace's.
//
// A page at a time, with the dates to choose. No motion: it is a record.
import React, { useEffect, useMemo, useState } from 'react';
import { Bell, BellOff, CalendarCheck, CalendarClock, CalendarX2, Loader2, Mail, Settings2 } from 'lucide-react';
import { SetupHint } from '@/components/common/SetupHint';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import { usePagedList } from '@/hooks/usePagedList';
import { ACTIVITY_TONE, activityWords, momentWords } from '@/lib/bookingActivity';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { BOOKING_ACTIVITY_SETUP_MESSAGE, listBookingActivity, type BookingActivity as Line } from '@/services/supabase/crmHub/booking';

interface BookingActivityProps {
  workspaceId: string;
  /** The signed-in person: their own lines say "you". */
  userId: string | null;
  /** The zone every time is said in: the person's own booking page's. */
  timeZone: string;
  /** A member of the team by their id; '' when they are not known. */
  nameOf: (userId: string) => string;
}

const WORDS = { pagesLabel: 'Pages of booking activity', nothingOn: (day: string) => `Nothing happened on ${day}.` };

const MARK: Record<(typeof ACTIVITY_TONE)[Line['kind']], { icon: React.ElementType; className: string }> = {
  page: { icon: Settings2, className: 'bg-muted text-muted-foreground' },
  booked: { icon: CalendarCheck, className: 'bg-success-soft text-success-soft-foreground' },
  moved: { icon: CalendarClock, className: 'bg-info-soft text-info-soft-foreground' },
  cancelled: { icon: CalendarX2, className: 'bg-destructive-soft text-destructive-soft-foreground' },
  reminder: { icon: Bell, className: 'bg-muted text-muted-foreground' },
  problem: { icon: BellOff, className: 'bg-warning-soft text-warning-soft-foreground' },
  emailed: { icon: Mail, className: 'bg-info-soft text-info-soft-foreground' },
};

export const BookingActivity: React.FC<BookingActivityProps> = ({ workspaceId, userId, timeZone, nameOf }) => {
  const [lines, setLines] = useState<Line[]>([]);
  const [ready, setReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const internals = useInternalsVisible();

  // Another workspace: its own record.
  useEffect(() => {
    let live = true;
    setLoading(true);
    setProblem(null);
    listBookingActivity(workspaceId)
      .then((got) => {
        if (!live) return;
        setReady(got.ready);
        setLines(got.events);
      })
      .catch((error) => { if (live) setProblem(publicMessage(error, 'The activity could not be loaded. Please try again.')); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [workspaceId]);

  const pages = usePagedList(lines, { key: workspaceId, at: (line) => line.at });
  const who = useMemo(() => ({ me: userId, nameOf, timeZone }), [userId, nameOf, timeZone]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />Loading…
      </div>
    );
  }

  return (
    <section aria-label="Booking activity" className="overflow-hidden rounded-lg border border-border bg-background">
      {problem ? (
        <p role="alert" className="p-4 text-sm text-destructive">{problem}</p>
      ) : lines.length === 0 ? (
        <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
          <p className="text-sm font-medium">Nothing has happened yet.</p>
          <p className="text-xs text-muted-foreground">When a booking page is created or changed, and when somebody books, it is written here.</p>
          {/* Before the database has the record (migration 284): the people who run the site read what to do. */}
          {!ready && internals && <p className="mt-2 max-w-xl text-xs text-muted-foreground"><SetupHint>{BOOKING_ACTIVITY_SETUP_MESSAGE}</SetupHint></p>}
        </div>
      ) : (
        <ActivityPaged pages={pages} what={WORDS}>
          <ul className="divide-y divide-border/60">
            {pages.shown.map((line) => {
              const mark = MARK[ACTIVITY_TONE[line.kind]];
              const Icon = mark.icon;
              return (
                <li key={line.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                  <span aria-hidden className={cn('mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full', mark.className)}>
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    {/* Names of people who booked are a stranger's words: plain text, never a page. */}
                    <p className="text-pretty break-words text-foreground">{activityWords(line, who)}</p>
                    <p className="text-xs tabular-nums text-muted-foreground">{momentWords(line.at, timeZone)}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </ActivityPaged>
      )}
    </section>
  );
};

export default BookingActivity;
