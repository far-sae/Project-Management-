import React, { useCallback, useEffect, useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/common/StatusPill';
import { publicMessage } from '@/lib/publicError';
import { payYearOf, yearStartFor } from '@/lib/payLines';
import { dayText, payslipOf, yearToDate } from '@/lib/payRun';
import { payslipPdf } from '@/lib/payslipPdf';
import { ESTIMATE_NOTE_PAYSLIP, estimateFileName } from '@/lib/payrollFiling';
import { EstimateNotice } from '@/components/payroll/EstimateNotice';
import { listMyPayslips, type MyPayDetails, type MyPayslip } from '@/services/supabase/myHr';
import { TABLE_BOX, TABLE_HEAD_ROW, TABLE_ROW } from '@/components/hr/leave/leaveView';
import { EmptyBox, ErrorBox, LoadingBox } from './MyHrBits';

interface MyPayslipsTabProps {
  organizationId: string;
  company: string;
  country?: string | null;
  /** The organisation's pay year start, `MM-dd`, if it set one. */
  payrollYearStart?: string | null;
}

/** The money of a payslip, in the payslip's own currency. */
const money = (n: number, currency: string): string => {
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
};

const payDay = (s: MyPayslip): string => (s.run.payDate ?? s.run.periodEnd).toISOString().slice(0, 10);

/** Saves a PDF made in the browser. */
const savePdf = (bytes: Uint8Array, name: string) => {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

/** The person's own payslips of finalised and paid pay runs. Drafts are never shown. */
export const MyPayslipsTab: React.FC<MyPayslipsTabProps> = ({ organizationId, company, country, payrollYearStart }) => {
  const [slips, setSlips] = useState<MyPayslip[]>([]);
  const [profile, setProfile] = useState<MyPayDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await listMyPayslips(organizationId);
      setSlips(out.slips);
      setProfile(out.profile);
      setError(null);
    } catch (e) {
      setError(publicMessage(e, 'Could not load your payslips.'));
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const download = async (slip: MyPayslip) => {
    setMaking(slip.item.itemId);
    try {
      // The year to date: this payslip and the earlier ones of the same pay year.
      const day = payDay(slip);
      const year = payYearOf(day, payrollYearStart || yearStartFor(country));
      const sameYear = slips.filter((s) => payDay(s) >= year.start && payDay(s) <= day);
      const ytd = yearToDate(sameYear.map((s) => ({ run: s.run, items: [s.item] })), slip.item.userId);
      const bytes = await payslipPdf([
        payslipOf({ company, run: slip.run, item: slip.item, lines: slip.lines, profile, ytd, country }),
      ]);
      savePdf(bytes, estimateFileName(`payslip-${slip.run.periodEnd.toISOString().slice(0, 7)}.pdf`, country));
    } catch (e) {
      toast.error(publicMessage(e, 'The payslip could not be made. Please try again.'));
    } finally {
      setMaking(null);
    }
  };

  if (loading) return <LoadingBox label="Loading your payslips" />;
  if (error) return <ErrorBox message={error} onRetry={() => void load()} />;
  if (slips.length === 0) {
    return <EmptyBox icon={FileText} title="No payslips yet." note="Your payslips show here once a pay run is finished." />;
  }

  return (
    <div className="flex flex-col gap-3">
    {/* Until a payroll partner files for the employer's country, a payslip is an estimate and says so. */}
    <EstimateNotice country={country} note={ESTIMATE_NOTE_PAYSLIP} />
    <div className={TABLE_BOX}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className={TABLE_HEAD_ROW}>
              <th scope="col" className="px-4 font-medium">Pay period</th>
              <th scope="col" className="px-4 font-medium">Pay date</th>
              <th scope="col" className="px-4 text-right font-medium">Net pay</th>
              <th scope="col" className="px-4 font-medium">Status</th>
              <th scope="col" className="px-4 text-right font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {slips.map((s) => {
              const period = `${dayText(s.run.periodStart)} – ${dayText(s.run.periodEnd)}`;
              return (
                <tr key={s.item.itemId} className={TABLE_ROW}>
                  <td className="whitespace-nowrap px-4 tabular-nums">{period}</td>
                  <td className="whitespace-nowrap px-4 tabular-nums">{s.run.payDate ? dayText(s.run.payDate) : '—'}</td>
                  <td className="px-4 text-right font-medium tabular-nums">{money(s.item.netPay, s.item.currency)}</td>
                  <td className="px-4">
                    <StatusPill tone={s.run.status === 'paid' ? 'success' : 'info'}>
                      {s.run.status === 'paid' ? 'Paid' : 'Finalised'}
                    </StatusPill>
                  </td>
                  <td className="whitespace-nowrap px-4 text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={making !== null}
                      onClick={() => void download(s)}
                      aria-label={`Download payslip for ${period}`}
                    >
                      {making === s.item.itemId ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
                      Download
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
    </div>
  );
};

export default MyPayslipsTab;
