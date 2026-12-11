// Pay lines of a pay run, for any country: what is taken off each payslip
// (social security, pension, insurance…) and what the employer pays on top,
// and the year-to-date file that adds them up over the pay year.
//
// The amounts are typed in from the payroll calculation. The app does not
// work out tax or social security: it keeps the lines, adds them up from the
// first day of the pay year, and writes the file.
import React, { useCallback, useEffect, useId, useState } from 'react';
import { Download, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { SetupHint } from '@/components/common/SetupHint';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { publicMessage } from '@/lib/publicError';
import { estimateFileName, filingNotice } from '@/lib/payrollFiling';
import { saveTextFile } from '@/lib/signroom/billingCsv';
import {
  COUNTRY_LINES, KIND_LABEL, LINE_LABEL_MAX, lineTotals, linesFor, payLinesCsv, payYearOf, tidyLines,
  type PayLine, type PayLineKind, type StoredLine,
} from '@/lib/payLines';
import type { PayrollItem, PayrollRun } from '@/services/supabase/payroll';
import { listPayLines, linePayslipOf, savePayLines, yearLinePayslips } from '@/services/supabase/payrollLines';
import { payDayOf } from '@/services/supabase/payrollUk';
import { usePartOpen } from '@/hooks/usePartOpen';

interface Props {
  run: PayrollRun;
  items: PayrollItem[];
  /** Whether this person may change payslips of this run. */
  canEdit: boolean;
  /** Writes an amount of money as the page does. */
  money: (amount: number, currency: string) => string;
  /** Sets the deductions of a payslip, so its net pay follows the lines. */
  onDeductions: (item: PayrollItem, amount: number) => Promise<void>;
  /** The organisation's country (ISO, "PK"): which usual lines are offered. */
  country?: string | null;
  /** The day the pay year starts on ("07-01"). */
  yearStart: string;
}

/** A line while it is typed: the amount is the text of its box. */
interface Draft { key: number; label: string; kind: PayLineKind; amount: string }

let nextKey = 1;
const draftOf = (line: PayLine): Draft => ({ key: nextKey++, label: line.label, kind: line.kind, amount: line.amount ? String(line.amount) : '' });
/** The lines that are kept: the ones with a name and an amount. */
const linesOf = (drafts: Draft[]): PayLine[] =>
  tidyLines(drafts.map((d) => ({ label: d.label, kind: d.kind, amount: Number(d.amount) || 0 }))).filter((line) => line.amount > 0);

export const PayLinesPanel: React.FC<Props> = ({ run, items, canEdit, money, onDeductions, country, yearStart }) => {
  const id = useId();
  const [byItem, setByItem] = useState<Map<string, StoredLine[]>>(new Map());
  const [ready, setReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<PayrollItem | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [takeOff, setTakeOff] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    try {
      const got = await listPayLines(run.organizationId, [run.runId]);
      setByItem(got.byItem);
      setReady(got.ready);
    } catch {
      toast.error('The pay lines could not be loaded. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [run.organizationId, run.runId]);

  useEffect(() => { setLoading(true); void load(); }, [load]);

  const countryName = COUNTRY_LINES[(country ?? '').trim().toUpperCase()]?.name;

  /** Lines to start a payslip from: the ones the run already uses (names only), else the usual ones of the country. */
  const startingLines = (): PayLine[] => {
    const used: PayLine[] = [];
    for (const item of items) {
      for (const line of byItem.get(item.itemId) ?? []) {
        if (!used.some((u) => u.kind === line.kind && u.label.toLowerCase() === line.label.toLowerCase())) used.push({ label: line.label, kind: line.kind, amount: 0 });
      }
    }
    return used.length > 0 ? used : linesFor(country);
  };

  const open = (item: PayrollItem) => {
    const saved = byItem.get(item.itemId) ?? [];
    setDrafts((saved.length > 0 ? saved : startingLines()).map(draftOf));
    setTakeOff(true);
    setEditing(item);
  };

  const change = (key: number, patch: Partial<Draft>) => setDrafts((all) => all.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const addUsual = () => setDrafts((all) => [
    ...all,
    ...linesFor(country).filter((line) => !all.some((d) => d.kind === line.kind && d.label.trim().toLowerCase() === line.label.toLowerCase())).map(draftOf),
  ]);

  const typed = linesOf(drafts);
  const off = lineTotals(typed).deductions;

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await savePayLines(editing, byItem.get(editing.itemId) ?? [], typed);
      if (takeOff && canEdit && Math.abs(off - editing.deduction) > 0.004) await onDeductions(editing, off);
      toast.success('Pay lines saved');
      setEditing(null);
      await load();
    } catch (error) {
      toast.error(publicMessage(error, 'The lines could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const payDay = payDayOf(run);
  const year = payYearOf(payDay, yearStart);

  const mayExport = usePartOpen()('action_export'); // the owner can close Export and download for one person
  // Until a payroll partner files for the country, the file is an estimate and says so.
  const filing = filingNotice(country);
  const download = async () => {
    setExporting(true);
    try {
      const all = await yearLinePayslips(run.organizationId, run, yearStart);
      const own = items.map((item) => linePayslipOf(run, item, byItem.get(item.itemId)));
      saveTextFile(estimateFileName(`pay-year-to-date-${payDay}.csv`, country), payLinesCsv(own, all, yearStart));
      toast.success(`Year to date file made for ${items.length} ${items.length === 1 ? 'employee' : 'employees'}.${filing ? ` ${filing.label}.` : ''}`);
    } catch (error) {
      toast.error(publicMessage(error, 'The file could not be made. Please try again.'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <section aria-label="Pay lines" className="rounded-lg border border-border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">Pay lines</h2>
          <p className="text-xs text-muted-foreground">
            Social security, pension, insurance and what the employer pays for each payslip, typed in from your payroll calculation. The file adds them up over the pay year {year.label}.
            {filing && ` The file is an estimate: it is not filed with the tax office.`}
          </p>
        </div>
        {mayExport && (
          <Button variant="outline" onClick={() => void download()} disabled={!ready || exporting || items.length === 0}>
            {exporting ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}Year to date file
          </Button>
        )}
      </div>

      {!ready ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">
          <SetupHint other="Pay lines are not switched on yet.">
            Pay lines need their table: run supabase/crm_setup.sql in the Supabase SQL editor, then reload.
          </SetupHint>
        </p>
      ) : loading ? (
        <div className="py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading pay lines" /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm" aria-label="Pay lines of this run">
            <thead>
              <tr className="h-10 border-b border-border bg-surface-2 text-xs text-muted-foreground">
                <th scope="col" className="px-4 font-medium">Employee</th>
                <th scope="col" className="px-3 text-right font-medium">Tax</th>
                <th scope="col" className="px-3 text-right font-medium">Taken off the pay</th>
                <th scope="col" className="px-3 text-right font-medium">Paid by the employer</th>
                <th scope="col" className="px-3 font-medium">Lines</th>
                <th scope="col" className="px-4 text-right font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const lines = byItem.get(item.itemId) ?? [];
                const totals = lineTotals(lines);
                const has = lines.length > 0;
                return (
                  <tr key={item.itemId} aria-label={item.userName ?? 'Unknown'} className="h-12 border-b border-border/60 last:border-0 hover:bg-surface-2">
                    <td className="px-4 font-medium">{item.userName ?? 'Unknown'}</td>
                    {has ? (
                      <>
                        <td className="whitespace-nowrap px-3 text-right tabular-nums">{money(item.taxWithholding, item.currency)}</td>
                        <td className="whitespace-nowrap px-3 text-right tabular-nums">{money(totals.deductions, item.currency)}</td>
                        <td className="whitespace-nowrap px-3 text-right tabular-nums">{money(totals.employer, item.currency)}</td>
                        <td className="max-w-[320px] truncate px-3 text-muted-foreground" title={lines.map((l) => l.label).join(', ')}>{lines.map((l) => l.label).join(', ')}</td>
                      </>
                    ) : (
                      <td colSpan={4} className="px-3 text-muted-foreground">No pay lines yet.</td>
                    )}
                    <td className="px-4 text-right">
                      <Button size="sm" variant="ghost" onClick={() => open(item)} aria-label={`${has ? 'Edit' : 'Add'} the pay lines of ${item.userName ?? 'this payslip'}`}>
                        {has ? 'Edit' : 'Add'}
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
            <DialogTitle>Pay lines · {editing?.userName ?? ''}</DialogTitle>
            <DialogDescription>
              Type the amounts of this payslip from your payroll calculation. The app does not work out tax or social security.
              Income tax is the payslip&apos;s own tax field. A line with no amount is not kept.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {drafts.length === 0 && <p className="text-sm text-muted-foreground">No lines yet. Add one below.</p>}
            {drafts.map((d, index) => {
              const n = index + 1;
              return (
                <div key={d.key} role="group" aria-label={`Line ${n}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_190px_120px_auto]">
                  <Input
                    id={`${id}-label-${d.key}`} aria-label={`Name of line ${n}`} maxLength={LINE_LABEL_MAX} placeholder="Name, such as Pension (employee)"
                    value={d.label} onChange={(e) => change(d.key, { label: e.target.value })}
                  />
                  <select
                    aria-label={`Kind of line ${n}`} value={d.kind} onChange={(e) => change(d.key, { kind: e.target.value === 'employer' ? 'employer' : 'deduction' })}
                    className="order-3 h-11 w-full rounded-md border border-input bg-background px-2 text-sm sm:order-none md:h-9"
                  >
                    <option value="deduction">{KIND_LABEL.deduction}</option>
                    <option value="employer">{KIND_LABEL.employer}</option>
                  </select>
                  <Input
                    aria-label={`Amount of line ${n}`} type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00"
                    className="order-4 text-right tabular-nums sm:order-none" value={d.amount} onChange={(e) => change(d.key, { amount: e.target.value })}
                  />
                  <Button
                    type="button" size="icon" variant="ghost" className="order-2 sm:order-none" aria-label={`Remove line ${n}`}
                    onClick={() => setDrafts((all) => all.filter((x) => x.key !== d.key))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              );
            })}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setDrafts((all) => [...all, draftOf({ label: '', kind: 'deduction', amount: 0 })])}>
                <Plus aria-hidden />Add a line
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={addUsual}>
                {countryName ? `Add the usual lines of ${countryName}` : 'Add the usual lines'}
              </Button>
            </div>
            {canEdit && editing && (
              <label className="flex items-start gap-2 text-sm text-foreground">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={takeOff} onChange={(e) => setTakeOff(e.target.checked)} />
                <span className="min-w-0">
                  Take the employee&apos;s lines off the pay: set this payslip&apos;s deductions to {money(off, editing.currency)}
                  <span className="block text-xs text-muted-foreground">Only the lines taken off the pay. What the employer pays is never taken off.</span>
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

export default PayLinesPanel;
