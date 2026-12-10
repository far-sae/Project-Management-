// A timeline with a day to choose above it and its pages under it, so it
// never grows down the screen without end. The page that uses it draws its own
// entries (`children`, from `pages.shown`); this draws everything around them.
import React, { useId } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { dayWords, todayYmd } from '@/lib/activityPages';
import type { ActivityPages } from '@/hooks/useActivityPages';
import type { Period } from '@/hooks/usePagedList';

/**
 * What the bars need to know: a timeline (useActivityPages) and a plain list
 * (usePagedList) both have it. A plain list also has quick dates (period);
 * a timeline, which reads a day from the server, does not.
 */
type PagedBars = Pick<ActivityPages, 'day' | 'setDay' | 'total' | 'problem' | 'dayBusy' | 'capped' | 'pages' | 'page' | 'setPage'> & {
  period?: Period;
  setPeriod?: (period: Period, ahead?: boolean) => void;
};

const QUICK: Array<{ id: Period; back: string; ahead: string }> = [
  { id: 'all', back: 'All', ahead: 'All' },
  { id: 'today', back: 'Today', ahead: 'Today' },
  { id: '7', back: 'Last 7 days', ahead: '7 days ahead' },
  { id: '30', back: 'Last 30 days', ahead: '30 days ahead' },
];

/** "Nothing today." / "Nothing in the last 7 days." */
const nothingIn = (period: Period, ahead: boolean): string =>
  period === 'today' ? 'Nothing today.' : ahead ? `Nothing in the ${period} days ahead.` : `Nothing in the last ${period} days.`;

interface ActivityPagedProps {
  pages: PagedBars;
  /** What the list holds, for the words around it. A timeline when left out. */
  what?: { pagesLabel: string; nothingOn: (day: string) => string };
  /** The entries of the page on screen. */
  children: React.ReactNode;
  /** Side padding of the bars: a boxed list has it, a list in an open section does not. */
  inset?: boolean;
  /** False for a list with no dates (people): pages only, no day to choose. */
  dayPicker?: boolean;
  /** True for a list with days ahead (holidays, leave, pay runs): a day after today can be chosen, and the quick dates look ahead. */
  futureDays?: boolean;
  /** Things on the same line as the dates, first (a search box). */
  tools?: React.ReactNode;
  className?: string;
}

export const ActivityPaged: React.FC<ActivityPagedProps> = ({ pages, children, inset = true, className, what, dayPicker = true, futureDays = false, tools }) => {
  const dayId = useId();
  const pad = inset ? 'px-4' : '';
  const chosen = dayWords(pages.day);
  const quick = dayPicker && pages.setPeriod ? pages.setPeriod : null;
  const period = pages.period ?? 'all';
  const emptyPeriod = !pages.day && period !== 'all' && pages.total === 0;
  const emptyDay = (Boolean(pages.day) && pages.total === 0) || emptyPeriod;

  return (
    <div className={cn('flex flex-col', className)}>
      {(dayPicker || tools) && <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border/60 py-2', pad)}>
        {tools}
        {quick && (
          <div role="group" aria-label="Dates" className="flex flex-wrap items-center gap-1">
            {QUICK.map((q) => {
              const on = !pages.day && period === q.id;
              return (
                <Button
                  key={q.id} type="button" size="sm" variant={on ? 'secondary' : 'ghost'} aria-pressed={on}
                  className="h-8 px-2.5 text-xs" onClick={() => quick(q.id, futureDays)}
                >
                  {futureDays ? q.ahead : q.back}
                </Button>
              );
            })}
          </div>
        )}
        {dayPicker && <>
        <label htmlFor={dayId} className="text-xs font-medium text-muted-foreground">Show a day</label>
        <Input
          id={dayId} type="date" value={pages.day} max={futureDays ? undefined : todayYmd()}
          onChange={(e) => pages.setDay(e.target.value)}
          className="h-8 w-auto min-w-0 px-2 text-xs tabular-nums"
        />
        {pages.day && (
          <Button variant="ghost" size="sm" onClick={() => pages.setDay('')}>Show all days</Button>
        )}
        {pages.day && pages.total > 0 && (
          <span className="ml-auto text-xs tabular-nums text-muted-foreground" aria-live="polite">
            {pages.total} on {chosen}
          </span>
        )}
        </>}
      </div>}

      {pages.problem && (
        <p role="alert" className={cn('py-2 text-xs text-destructive', pad)}>{pages.problem}</p>
      )}

      {emptyDay ? (
        pages.dayBusy ? (
          <p className={cn('flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground', pad)}>
            <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
            Loading that day…
          </p>
        ) : !pages.problem && (
          <p className={cn('py-8 text-center text-sm text-muted-foreground', pad)}>
            {emptyPeriod ? nothingIn(period, futureDays) : what ? what.nothingOn(chosen) : `Nothing happened on ${chosen}.`}
          </p>
        )
      ) : <div>{children}</div>}

      {pages.capped && !pages.day && (
        <p className={cn('border-t border-border/60 py-2 text-xs text-muted-foreground', pad)}>
          Older activity is not listed here. Choose a day to see it.
        </p>
      )}

      {pages.pages > 1 && (
        <nav aria-label={what?.pagesLabel ?? 'Activity pages'} className={cn('flex items-center justify-between gap-2 border-t border-border/60 py-2', pad)}>
          <Button variant="outline" size="sm" disabled={pages.page <= 1} onClick={() => pages.setPage(pages.page - 1)}>
            <ChevronLeft aria-hidden />Previous
          </Button>
          <span className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
            Page {pages.page} of {pages.pages}
          </span>
          <Button variant="outline" size="sm" disabled={pages.page >= pages.pages} onClick={() => pages.setPage(pages.page + 1)}>
            Next<ChevronRight aria-hidden />
          </Button>
        </nav>
      )}
    </div>
  );
};
