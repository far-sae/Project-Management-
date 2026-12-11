// UK payroll figures of a pay run: the National Insurance, pension, loan and
// statutory pay figures of each payslip, and the "Employee YTD" file that adds
// them up over the tax year.
//
// The figures are typed in from the payroll calculation. The app does not
// work out tax or National Insurance: it keeps the figures, adds them up from
// 6 April, and writes the file.
import React, { useCallback, useEffect, useId, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { SetupHint } from '@/components/common/SetupHint';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { publicMessage } from '@/lib/publicError';
import { estimateFileName, filingNotice } from '@/lib/payrollFiling';
import { saveTextFile } from '@/lib/signroom/billingCsv';
import { EMPTY_UK_FIGURES, NI_CATEGORIES, employeeYtdCsv, taxYearOf, ukDeductions, type UkAmount, type UkFigures } from '@/lib/ukPayroll';
import type { PayrollItem, PayrollRun } from '@/services/supabase/payroll';
import { listUkFigures, payDayOf, saveUkFigures, ukPayslipOf, yearPayslips } from '@/services/supabase/payrollUk';
import { usePartOpen } from '@/hooks/usePartOpen';

interface Props {
  run: PayrollRun;
  items: PayrollItem[];
  /** Whether this person may change payslips of this run. */
  canEdit: boolean;
  /** Writes an amount in pounds as the page does. */
  money: (amount: number, currency: string) => string;
  /** Sets the deductions of a payslip, so its net pay follows the figures. */
  onDeductions: (item: PayrollItem, amount: number) => Promise<void>;
}

/** The amounts of the window, in the order they are asked for. */
const GROUPS: Array<{ title: string; note?: string; fields: Array<{ key: UkAmount; label: string }> }> = [
  { title: 'Pay the figures are worked out on', fields: [{ key: 'taxablePay', label: 'Taxable pay' }, { key: 'nicablePay', label: 'NIC-able pay' }] },
  { title: 'National Insurance', fields: [{ key: 'employeeNi', label: 'Employee NI' }, { key: 'employerNi', label: 'Employer NI' }] },
  { title: 'Pension', fields: [{ key: 'employeePension', label: 'Employee pension' }, { key: 'employerPension', label: 'Employer pension' }] },
  { title: 'Loans and claims', fields: [{ key: 'studentLoan', label: 'Student loan' }, { key: 'postgraduateLoan', label: 'Postgraduate loan' }, { key: 'mileageClaim', label: 'Mileage claim' }] },
  {
    title: 'Statutory pay', note: 'Part of the gross pay of this payslip.',
    fields: [
      { key: 'smp', label: 'SMP' }, { key: 'ssp', label: 'SSP' }, { key: 'ospp', label: 'OSPP' }, { key: 'aspp', label: 'ASPP' }, { key: 'sap', label: 'SAP' },
      { key: 'sncp', label: 'SNCP' }, { key: 'spbp', label: 'SPBP' }, { key: 'spbpNire', label: 'SPBP (NIRE)' },
    ],
  },
  { title: 'Earnings in each NI band', fields: [{ key: 'atLel', label: 'At LEL' }, { key: 'lelToPt', label: 'LEL to PT' }, { key: 'ptToUel', label: 'PT to UEL' }] },
];

type Form = Record<UkAmount, string> & { payrollId: string; niCategory: string };

/** These are the United Kingdom's figures: the country the filing label goes by. */
const UK = 'GB';

const formOf = (f: UkFigures): Form => {
  const out = { payrollId: f.payrollId, niCategory: f.niCategory || 'A' } as Form;
  for (const group of GROUPS) for (const field of group.fields) out[field.key] = f[field.key] ? String(f[field.key]) : '';
  return out;
};
const figuresOf = (form: Form): UkFigures => {
  const out = { ...EMPTY_UK_FIGURES, payrollId: form.payrollId.trim(), niCategory: form.niCategory || 'A' };
  for (const group of GROUPS) for (const field of group.fields) out[field.key] = Math.max(0, Math.round((Number(form[field.key]) || 0) * 100) / 100);
  return out;
};

export const UkPayrollPanel: React.FC<Props> = ({ run, items, canEdit, money, onDeductions }) => {
  const id = useId();
  const [byItem, setByItem] = useState<Map<string, UkFigures>>(new Map());
  const [ready, setReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<PayrollItem | null>(null);
  const [form, setForm] = useState<Form>(formOf(EMPTY_UK_FIGURES));
  const [takeOff, setTakeOff] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    try {
      const got = await listUkFigures(run.organizationId, [run.runId]);
      setByItem(got.byItem);
      setReady(got.ready);
    } catch {
      toast.error('The UK payroll figures could not be loaded. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [run.organizationId, run.runId]);

  useEffect(() => { setLoading(true); void load(); }, [load]);

  const open = (item: PayrollItem) => {
    const saved = byItem.get(item.itemId);
    // A payslip with no figures yet starts from its own gross pay: that is what most figures are worked out on.
    setForm(formOf(saved ?? { ...EMPTY_UK_FIGURES, taxablePay: item.grossPay, nicablePay: item.grossPay }));
    setTakeOff(true);
    setEditing(item);
  };

  const typed = figuresOf(form);
  const off = ukDeductions(typed);

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await saveUkFigures(editing, typed);
      if (takeOff && canEdit && Math.abs(off - editing.deduction) > 0.004) await onDeductions(editing, off);
      toast.success('UK figures saved');
      setEditing(null);
      await load();
    } catch (error) {
      toast.error(publicMessage(error, 'The figures could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const payDay = payDayOf(run);
  const year = taxYearOf(payDay);

  const mayExport = usePartOpen()('action_export'); // the owner can close Export and download for one person
  // Until a payroll partner files for the United Kingdom, the file is an estimate and says so.
  const filing = filingNotice(UK);
  const download = async () => {
    setExporting(true);
    try {
      const all = await yearPayslips(run.organizationId, run);
      const own = items.map((item) => ukPayslipOf(run, item, byItem.get(item.itemId)));
      saveTextFile(estimateFileName(`employee-ytd-${payDay}.csv`, UK), employeeYtdCsv(own, all));
      toast.success(`Employee YTD file made for ${items.length} ${items.length === 1 ? 'employee' : 'employees'}.${filing ? ` ${filing.label}.` : ''}`);
    } catch (error) {
      toast.error(publicMessage(error, 'The file could not be made. Please try again.'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <section aria-label="UK payroll figures" className="rounded-lg border border-border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">UK payroll figures</h2>
          <p className="text-xs text-muted-foreground">
            National Insurance, pension, loans and statutory pay for each payslip, typed in from your payroll calculation. The file adds them up over the tax year {year.label}.
            {filing && ` The file is an estimate: it is not filed with HMRC.`}
          </p>
        </div>
        {mayExport && (
          <Button variant="outline" onClick={() => void download()} disabled={!ready || exporting || items.length === 0}>
            {exporting ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}Employee YTD file
          </Button>
        )}
      </div>

      {!ready ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">
          <SetupHint other="UK payroll figures are not switched on yet.">
            UK payroll figures need their table: run supabase/crm_setup.sql in the Supabase SQL editor, then reload.
          </SetupHint>
        </p>
      ) : loading ? (
        <div className="py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading UK payroll figures" /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm" aria-label="UK payroll figures of this run">
            <thead>
              <tr className="h-10 border-b border-border bg-surface-2 text-xs text-muted-foreground">
                <th scope="col" className="px-4 font-medium">Employee</th>
                <th scope="col" className="px-3 font-medium">Payroll ID</th>
                <th scope="col" className="px-3 font-medium">NI cat.</th>
                <th scope="col" className="px-3 text-right font-medium">Tax</th>
                <th scope="col" className="px-3 text-right font-medium">Employee NI</th>
                <th scope="col" className="px-3 text-right font-medium">Employer NI</th>
                <th scope="col" className="px-3 text-right font-medium">Pension (yours / ours)</th>
                <th scope="col" className="px-3 text-right font-medium">Loans</th>
                <th scope="col" className="px-4 text-right font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const f = byItem.get(item.itemId);
                return (
                  <tr key={item.itemId} aria-label={item.userName ?? 'Unknown'} className="h-12 border-b border-border/60 last:border-0 hover:bg-surface-2">
                    <td className="px-4 font-medium">{item.userName ?? 'Unknown'}</td>
                    {f ? (
                      <>
                        <td className="px-3 tabular-nums">{f.payrollId || '—'}</td>
                        <td className="px-3">{f.niCategory}</td>
                        <td className="whitespace-nowrap px-3 text-right tabular-nums">{money(item.taxWithholding, item.currency)}</td>
                        <td className="whitespace-nowrap px-3 text-right tabular-nums">{money(f.employeeNi, item.currency)}</td>
                        <td className="whitespace-nowrap px-3 text-right tabular-nums">{money(f.employerNi, item.currency)}</td>
                        <td className="whitespace-nowrap px-3 text-right tabular-nums">{money(f.employeePension, item.currency)} / {money(f.employerPension, item.currency)}</td>
                        <td className="whitespace-nowrap px-3 text-right tabular-nums">{money(f.studentLoan + f.postgraduateLoan, item.currency)}</td>
                      </>
                    ) : (
                      <td colSpan={7} className="px-3 text-muted-foreground">No UK figures yet.</td>
                    )}
                    <td className="px-4 text-right">
                      <Button size="sm" variant="ghost" onClick={() => open(item)} aria-label={`${f ? 'Edit' : 'Add'} the UK figures of ${item.userName ?? 'this payslip'}`}>
                        {f ? 'Edit' : 'Add'}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={editing !== null} onOpenChange={(next) => { if (!next && !saving) setEditing(null); }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>UK figures · {editing?.userName ?? ''}</DialogTitle>
            <DialogDescription>
              Type the figures of this payslip from your payroll calculation. The app does not work out tax or National Insurance.
              Income tax is the payslip&apos;s own tax field.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-payroll-id`}>Payroll ID</Label>
                <Input id={`${id}-payroll-id`} maxLength={40} value={form.payrollId} onChange={(e) => setForm({ ...form, payrollId: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-ni-category`}>NI category</Label>
                <select
                  id={`${id}-ni-category`} value={form.niCategory} onChange={(e) => setForm({ ...form, niCategory: e.target.value })}
                  className="h-11 w-full rounded-md border border-input bg-background px-2 text-sm md:h-9"
                >
                  {NI_CATEGORIES.map((letter) => <option key={letter} value={letter}>{letter}</option>)}
                </select>
              </div>
            </div>
            {GROUPS.map((group) => (
              <fieldset key={group.title} className="rounded-md border border-border p-3">
                <legend className="px-1 text-sm font-medium text-foreground">{group.title}</legend>
                {group.note && <p className="mb-2 text-xs text-muted-foreground">{group.note}</p>}
                <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
                  {group.fields.map((field) => (
                    <div key={field.key} className="space-y-1.5">
                      <Label htmlFor={`${id}-${field.key}`}>{field.label}</Label>
                      <Input
                        id={`${id}-${field.key}`} type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00"
                        value={form[field.key]} onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              </fieldset>
            ))}
            {canEdit && editing && (
              <label className="flex items-start gap-2 text-sm text-foreground">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={takeOff} onChange={(e) => setTakeOff(e.target.checked)} />
                <span className="min-w-0">
                  Take the employee&apos;s part off the pay: set this payslip&apos;s deductions to {money(off, editing.currency)}
                  <span className="block text-xs text-muted-foreground">Employee NI, employee pension and the loan payments. The employer&apos;s part is never taken off.</span>
                </span>
              </label>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving && <Loader2 className="animate-spin" aria-hidden />}Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};

export default UkPayrollPanel;
