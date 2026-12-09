import React from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { openShiftText } from '@/lib/workHours';
import type { OpenShift } from '@/services/supabase/payroll';

/** Where a shift is fixed: the time entry, open for editing, on the HR Time tracking tab. */
export const fixShiftHref = (entryId: string) => `/hr?tab=time-tracking&fix=${encodeURIComponent(entryId)}`;
/** Where a clock-out that waits for approval is decided: the requests on the HR Attendance tab. */
export const REVIEW_CLOCK_OUTS_HREF = '/hr?tab=attendance';

const FixLink: React.FC<{ to: string; children: React.ReactNode }> = ({ to, children }) => {
  const inRouter = useInRouterContext();
  const className = 'shrink-0 font-medium text-primary underline-offset-4 hover:underline';
  return inRouter ? (
    <Link to={to} className={className}>
      {children}
    </Link>
  ) : (
    <a href={to} className={className}>
      {children}
    </a>
  );
};

/**
 * Before a payroll run: the shifts nobody clocked out of, and the ones whose
 * end the person gave themselves and nobody approved yet. Their hours are not
 * paid, so each one says who and which day, with a link to put it right.
 */
export const OpenShiftsWarning: React.FC<{ shifts: OpenShift[]; timeZone: string }> = ({ shifts, timeZone }) => {
  if (shifts.length === 0) return null;
  return (
    <section
      aria-label="Shifts with no clock-out"
      className="rounded-lg border border-warning/40 bg-warning-soft text-sm"
    >
      <ul className="flex flex-col divide-y divide-warning/20">
        {shifts.map((s) => (
          <li key={s.entryId} className="flex items-start gap-2 px-4 py-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
            <span className="min-w-0 flex-1">{openShiftText(s.userName?.trim() || 'Someone', s.clockedInAt, timeZone, s.waiting)}</span>
            {s.waiting ? <FixLink to={REVIEW_CLOCK_OUTS_HREF}>Review</FixLink> : <FixLink to={fixShiftHref(s.entryId)}>Fix it</FixLink>}
          </li>
        ))}
      </ul>
    </section>
  );
};
