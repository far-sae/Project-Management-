// The dates of a booking page, on top of its weekly hours:
//
//   - Dates off: days (one, or a run of days) when nothing can be booked,
//     a holiday for example.
//   - Extra dates: single dates with hours of their own. They are used on
//     that date in place of the weekly hours, also on a day that is off every
//     week, and also inside dates off.
//
// All dates are days in the page's own time zone. The sums are in
// api/_booking/shared/slots; this is only the form.
//
// No motion: rows are added and removed where the reader is looking, and
// nothing here is seen for the first time.
import React from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { clockOf, dayKey, isDateKey, minutesOf } from '../../../api/_booking/shared/slots';
import { DAYS_OFF_AT_MOST, EXTRA_DAYS_AT_MOST, RANGES_PER_DAY, type DayRange, type DaysOff, type ExtraDay } from '../../../api/_booking/shared/types';

/** The stretch "More hours" adds after the last one: an hour later, two hours long, so the two do not run into one. */
export function nextStretch(last: DayRange): DayRange {
  const from = Math.min((minutesOf(last.to) ?? 17 * 60) + 60, 21 * 60);
  return { from: clockOf(from), to: clockOf(Math.min(from + 120, 23 * 60 + 45)) };
}

/** What is wrong with the dates before they are saved, in one sentence, or null. */
export function datesProblem(daysOff: DaysOff[], extraDays: ExtraDay[]): string | null {
  if (daysOff.some((d) => !isDateKey(d.from) || !isDateKey(d.to))) return 'Choose both dates for each time off, or remove the row.';
  if (extraDays.some((d) => !isDateKey(d.date))) return 'Choose the date for each extra date, or remove the row.';
  if (extraDays.some((d) => d.ranges.some((r) => (minutesOf(r.from) ?? 0) >= (minutesOf(r.to) ?? 0)))) return 'On an extra date, the hours must end after they start.';
  if (new Set(extraDays.map((d) => d.date)).size !== extraDays.length) return 'Two extra dates are the same day. Keep one of them.';
  return null;
}

interface Props {
  daysOff: DaysOff[];
  extraDays: ExtraDay[];
  onDaysOff: (next: DaysOff[]) => void;
  onExtraDays: (next: ExtraDay[]) => void;
  /** The page's own time zone: "today" is today there. */
  timeZone: string;
}

export const DateChoices: React.FC<Props> = ({ daysOff, extraDays, onDaysOff, onExtraDays, timeZone }) => {
  const today = dayKey(Date.now(), timeZone);
  const setOff = (index: number, patch: Partial<DaysOff>) => onDaysOff(daysOff.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  const setExtra = (index: number, patch: Partial<ExtraDay>) => onExtraDays(extraDays.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  const setRange = (index: number, at: number, patch: Partial<DayRange>) =>
    setExtra(index, { ranges: extraDays[index].ranges.map((r, i) => (i === at ? { ...r, ...patch } : r)) });

  return (
    <div className="flex flex-col divide-y divide-border">
      <div className="flex flex-col gap-2 p-4">
        <div>
          <h3 className="text-sm font-medium">Dates off</h3>
          <p className="text-xs text-muted-foreground">Nothing can be booked on these days: a holiday, a trip, a day at a fair.</p>
        </div>
        {daysOff.map((off, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Input
              type="date" aria-label={`Time off ${i + 1} from`} className="w-[10.5rem]" min={today} value={off.from}
              // A later start takes the end with it, so one day off stays one day.
              onChange={(e) => setOff(i, { from: e.target.value, to: off.to < e.target.value || off.to === off.from ? e.target.value : off.to })}
            />
            <span className="text-sm text-muted-foreground">to</span>
            <Input type="date" aria-label={`Time off ${i + 1} until`} className="w-[10.5rem]" min={off.from || today} value={off.to} onChange={(e) => setOff(i, { to: e.target.value })} />
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove time off ${i + 1}`} onClick={() => onDaysOff(daysOff.filter((_, k) => k !== i))}>
              <X aria-hidden />
            </Button>
          </div>
        ))}
        {daysOff.length < DAYS_OFF_AT_MOST && (
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => onDaysOff([...daysOff, { from: today, to: today }])}>
            <Plus aria-hidden />Add dates off
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2 p-4">
        <div>
          <h3 className="text-sm font-medium">Extra dates</h3>
          <p className="text-xs text-muted-foreground">One date with its own hours. They are used on that date in place of your weekly hours, also on a day off.</p>
        </div>
        {extraDays.map((extra, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-md border border-border p-2.5">
            <div className="flex items-center justify-between gap-2">
              <Input type="date" aria-label={`Extra date ${i + 1}`} className="w-[10.5rem]" min={today} value={extra.date} onChange={(e) => setExtra(i, { date: e.target.value })} />
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove extra date ${i + 1}`} onClick={() => onExtraDays(extraDays.filter((_, k) => k !== i))}>
                <X aria-hidden />
              </Button>
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              {extra.ranges.map((range, at) => (
                <div key={at} className="flex flex-wrap items-center gap-2">
                  <Input type="time" step={900} aria-label={`Extra date ${i + 1} from`} className="w-[7.5rem]" value={range.from} onChange={(e) => setRange(i, at, { from: e.target.value })} />
                  <span className="text-sm text-muted-foreground">to</span>
                  <Input type="time" step={900} aria-label={`Extra date ${i + 1} until`} className="w-[7.5rem]" value={range.to === '24:00' ? '23:59' : range.to} onChange={(e) => setRange(i, at, { to: e.target.value })} />
                  {extra.ranges.length > 1 && (
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove these hours of extra date ${i + 1}`} onClick={() => setExtra(i, { ranges: extra.ranges.filter((_, k) => k !== at) })}>
                      <X aria-hidden />
                    </Button>
                  )}
                  {at === extra.ranges.length - 1 && extra.ranges.length < RANGES_PER_DAY && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setExtra(i, { ranges: [...extra.ranges, nextStretch(range)] })}>
                      <Plus aria-hidden />More hours
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
        {extraDays.length < EXTRA_DAYS_AT_MOST && (
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => onExtraDays([...extraDays, { date: today, ranges: [{ from: '09:00', to: '17:00' }] }])}>
            <Plus aria-hidden />Add an extra date
          </Button>
        )}
      </div>
    </div>
  );
};

export default DateChoices;
