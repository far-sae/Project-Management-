// "Estimate — not filed with the tax office" as a small tag, for a line that
// is about a pay run outside the Payroll page (a plan of the AI page, its
// result). The page puts it there itself, from the state kept with the line:
// it never depends on what an AI wrote. Gone once a partner files for the
// country. For the full notice with its one line, see EstimateNotice.
import React from 'react';
import { ESTIMATE_LABEL, type FilingState } from '@/lib/payrollFiling';
import { cn } from '@/lib/utils';

export const EstimateTag: React.FC<{
  /** The filing state kept with the line. Not set (a line from before the label): an estimate. */
  state: FilingState | undefined;
  className?: string;
}> = ({ state, className }) => {
  if ((state ?? 'estimate') !== 'estimate') return null;
  return (
    <span role="note" className={cn('inline-block w-fit rounded-full border border-warning/40 bg-warning-soft px-2 py-0.5 text-[11px] font-medium leading-4 text-warning-soft-foreground', className)}>
      {ESTIMATE_LABEL}
    </span>
  );
};

export default EstimateTag;
