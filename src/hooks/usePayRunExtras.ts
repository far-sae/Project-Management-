// What a pay run's screen needs beyond its own payslips: the payslips of the
// run before (to compare), the pay lines of each payslip (to itemise them and
// add up what the employer pays on top), and, when payslips are made, the
// year so far for each person.
import { useCallback, useEffect, useState } from 'react';
import { payYearOf, type PayLine } from '@/lib/payLines';
import { previousRunOf, yearToDate } from '@/lib/payRun';
import { getPayrollRun, type PayrollItem, type PayrollRun } from '@/services/supabase/payroll';
import { listPayLines } from '@/services/supabase/payrollLines';

const payDay = (r: PayrollRun): string => (r.payDate ?? r.periodEnd).toISOString().slice(0, 10);

export function usePayRunExtras(run: PayrollRun | null, runs: PayrollRun[]) {
  const [previousItems, setPreviousItems] = useState<PayrollItem[] | null>(null);
  const [linesByItem, setLinesByItem] = useState<Map<string, PayLine[]>>(() => new Map());
  const previousRun = run ? previousRunOf(runs, run) : null;
  const orgId = run?.organizationId ?? null;
  const previousId = previousRun?.runId ?? null;
  const runId = run?.runId ?? null;
  const updated = run?.updatedAt.getTime() ?? 0;

  useEffect(() => {
    let alive = true;
    if (!orgId || !previousId) {
      setPreviousItems(null);
      return;
    }
    getPayrollRun(orgId, previousId)
      .then((d) => { if (alive) setPreviousItems(d.items); })
      .catch(() => { if (alive) setPreviousItems(null); });
    return () => { alive = false; };
  }, [orgId, previousId]);

  useEffect(() => {
    let alive = true;
    if (!orgId || !runId) return;
    listPayLines(orgId, [runId])
      .then(({ byItem }) => { if (alive) setLinesByItem(byItem); })
      .catch(() => { /* The payslips show without their lines. */ });
    return () => { alive = false; };
  }, [orgId, runId, updated]);

  /** Each person's pay over the pay year so far: finalised and paid runs up to this one, and this one. */
  const loadYearToDate = useCallback(async (items: PayrollItem[], yearStart: string): Promise<Map<string, { gross: number; tax: number; net: number }>> => {
    const out = new Map<string, { gross: number; tax: number; net: number }>();
    if (!run) return out;
    const day = payDay(run);
    const year = payYearOf(day, yearStart);
    const others = runs.filter((r) => r.runId !== run.runId && r.status !== 'draft' && payDay(r) >= year.start && payDay(r) <= day);
    const loaded = await Promise.all(others.map(async (r) => ({ run: r, items: (await getPayrollRun(r.organizationId, r.runId)).items })));
    const all = [...loaded, { run, items }];
    for (const i of items) out.set(i.userId, yearToDate(all, i.userId));
    return out;
  }, [run, runs]);

  return { previousRun, previousItems, linesByItem, loadYearToDate };
}
