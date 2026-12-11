// "Estimate — not filed with the tax office": what every pay run and payslip
// says until a licensed payroll partner files for the country. Whether it
// shows is decided in one place (lib/payrollFiling.ts); when a partner is
// connected for the country the notice is simply gone.
import React from 'react';
import { Info } from 'lucide-react';
import { ESTIMATE_NOTE, filingNotice } from '@/lib/payrollFiling';
import { cn } from '@/lib/utils';

export const EstimateNotice: React.FC<{
  /** The country of the employer (the organisation's country). */
  country: string | null | undefined;
  /** The one line under the label, when it is not the usual one. */
  note?: string;
  className?: string;
}> = ({ country, note, className }) => {
  const notice = filingNotice(country);
  if (!notice) return null;
  return (
    <div role="note" aria-label="Filing status" className={cn('flex items-start gap-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-soft-foreground', className)}>
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0">
        <strong className="font-semibold">{notice.label}.</strong>{' '}
        <span>{note ?? ESTIMATE_NOTE}</span>
      </p>
    </div>
  );
};

export default EstimateNotice;
