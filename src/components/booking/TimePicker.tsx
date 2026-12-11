// Picking a time on a booking page: a month of days, the free times of the
// chosen day, and the time zone they are shown in. Used when booking and when
// moving a booking.
//
// The free times arrive as moments. They are put under the days they fall on
// for the visitor, in the visitor's own time zone, which they can change (to
// the other person's zone, or any other).
//
// Motion: the times of a day come in one after another (a short rise and
// fade, the shared `ai-rise-sm`), because a visitor sees this page once in a
// while, not all day. Buttons give under the finger. Transform and opacity
// only; with "reduce motion" the times only fade and nothing scales.
import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Globe } from 'lucide-react';
import { AiReveal } from '@/components/common/AiMotion';
import { timeZones } from '@/lib/crmEmail';
import { cn } from '@/lib/utils';
import { dayWords, groupByDay, isTimeZone } from '../../../api/_booking/shared/slots';

/** A button that gives a little when pressed. */
export const PRESS =
  'transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-colors motion-reduce:active:scale-100';

/** The visitor's own time zone, as their browser knows it. */
export const visitorTimeZone = (): string => {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isTimeZone(zone) ? zone : 'UTC';
  } catch {
    return 'UTC';
  }
};

/** "10:00" or "10:00 AM": a time of day the way the visitor's own language writes it. */
export const timeLabel = (ms: number, timeZone: string): string =>
  new Intl.DateTimeFormat(undefined, { timeZone: isTimeZone(timeZone) ? timeZone : 'UTC', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n: number): string => String(n).padStart(2, '0');

/** The days of a month as a calendar shows them, Monday first: nulls before the 1st, then each day's key. */
export function monthGrid(month: string): Array<string | null> {
  const [year, mon] = month.split('-').map(Number);
  // UTC here is only a counter of days: no clock is involved.
  const first = new Date(Date.UTC(year, mon - 1, 1));
  const days = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  return [...Array.from({ length: lead }, () => null), ...Array.from({ length: days }, (_, i) => `${month}-${two(i + 1)}`)];
}

const monthName = (month: string): string => {
  const [year, mon] = month.split('-').map(Number);
  return `${MONTHS[mon - 1]} ${year}`;
};

const shiftMonth = (month: string, by: number): string => {
  const [year, mon] = month.split('-').map(Number);
  const moved = new Date(Date.UTC(year, mon - 1 + by, 1));
  return `${moved.getUTCFullYear()}-${two(moved.getUTCMonth() + 1)}`;
};

interface Props {
  /** The start of every free time, as ISO moments. */
  slots: string[];
  timeZone: string;
  onTimeZone: (zone: string) => void;
  /** The zone of the person whose page it is: offered by name in the list. */
  hostTimeZone: string;
  hostName: string;
  /** The chosen time, as an ISO moment. */
  selected: string | null;
  onSelect: (start: string) => void;
}

export const TimePicker: React.FC<Props> = ({ slots, timeZone, onTimeZone, hostTimeZone, hostName, selected, onSelect }) => {
  const id = useId();
  const days = useMemo(() => groupByDay(slots.map((s) => Date.parse(s)).filter(Number.isFinite), timeZone), [slots, timeZone]);
  const keys = useMemo(() => [...days.keys()], [days]);
  const [day, setDay] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);

  // The first free day is open to begin with; a day that no longer has times (another zone, a newer list) gives way to it.
  const openDay = day && days.has(day) ? day : keys[0] ?? null;
  const openMonth = month ?? openDay?.slice(0, 7) ?? null;
  useEffect(() => {
    // When the zone changes, the days shift: show the month of the open day again.
    setMonth(null);
  }, [timeZone]);

  const zones = useMemo(() => {
    const own = visitorTimeZone();
    const top = [own, ...(hostTimeZone !== own ? [hostTimeZone] : [])];
    return { top, rest: timeZones(timeZone).filter((z) => !top.includes(z)) };
  }, [hostTimeZone, timeZone]);

  if (!openDay || !openMonth) {
    return <p className="rounded-lg border border-border bg-muted/40 p-4 text-center text-sm text-muted-foreground">There are no free times right now. Please try again later.</p>;
  }

  const firstMonth = keys[0].slice(0, 7);
  const lastMonth = keys[keys.length - 1].slice(0, 7);
  const times = days.get(openDay) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 id={`${id}-month`} aria-live="polite" className="text-sm font-semibold">{monthName(openMonth)}</h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Earlier month"
              disabled={openMonth <= firstMonth}
              onClick={() => setMonth(shiftMonth(openMonth, -1))}
              className={cn('grid h-11 w-11 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-30', PRESS)}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Later month"
              disabled={openMonth >= lastMonth}
              onClick={() => setMonth(shiftMonth(openMonth, 1))}
              className={cn('grid h-11 w-11 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-30', PRESS)}
            >
              <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
        <div role="group" aria-labelledby={`${id}-month`} className="mt-1 grid grid-cols-7 gap-y-1 text-center">
          {WEEKDAYS.map((name) => (
            <span key={name} aria-hidden className="pb-1 text-[0.6875rem] font-medium uppercase tracking-wide text-muted-foreground">{name}</span>
          ))}
          {monthGrid(openMonth).map((key, i) => {
            if (!key) return <span key={`gap-${i}`} aria-hidden />;
            const free = days.get(key)?.length ?? 0;
            const chosen = key === openDay;
            const number = Number(key.slice(8));
            return (
              <button
                key={key}
                type="button"
                disabled={free === 0}
                aria-pressed={chosen}
                aria-label={free ? `${dayWords(days.get(key)![0], timeZone)}, ${free} ${free === 1 ? 'time' : 'times'} free` : `${number}, no times free`}
                onClick={() => { setDay(key); setMonth(key.slice(0, 7)); }}
                className={cn(
                  'mx-auto grid h-10 w-10 place-items-center rounded-full text-sm tabular-nums',
                  PRESS,
                  chosen ? 'bg-primary font-semibold text-primary-foreground' : free ? 'bg-primary/10 font-medium text-primary hover:bg-primary/20' : 'text-muted-foreground/50',
                )}
              >
                {number}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <h3 id={`${id}-day`} className="text-sm font-semibold">{dayWords(times[0], timeZone)}</h3>
        {/* A new day's times come in again: the key makes each day its own list. */}
        <ul key={`${openDay}|${timeZone}`} aria-labelledby={`${id}-day`} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <AiReveal step={30} max={9}>
            {times.map((ms) => {
              const start = new Date(ms).toISOString();
              const chosen = start === selected;
              return (
                <li key={ms}>
                  <button
                    type="button"
                    aria-pressed={chosen}
                    onClick={() => onSelect(start)}
                    className={cn(
                      'h-11 w-full rounded-md border text-sm font-medium tabular-nums',
                      PRESS,
                      chosen ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:border-primary hover:text-primary',
                    )}
                  >
                    {timeLabel(ms, timeZone)}
                  </button>
                </li>
              );
            })}
          </AiReveal>
        </ul>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-zone`} className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Globe className="h-3.5 w-3.5" aria-hidden />Times are shown in
        </label>
        {/* 16px text on a phone: a smaller select makes iOS zoom the page. */}
        <select
          id={`${id}-zone`}
          value={timeZone}
          onChange={(e) => onTimeZone(e.target.value)}
          className="h-11 w-full rounded-md border border-input bg-background px-2 text-base md:h-9 md:text-sm"
        >
          {zones.top.map((zone, i) => (
            <option key={zone} value={zone}>
              {i === 0 ? `Your time (${zone})` : `${hostName ? `${hostName}'s` : 'Their'} time (${zone})`}
            </option>
          ))}
          {zones.rest.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
        </select>
      </div>
    </div>
  );
};

export default TimePicker;
