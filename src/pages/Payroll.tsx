import { publicMessage } from '@/lib/publicError';
import React, { useEffect, useMemo, useState } from 'react';
import { PayrollFigures } from '@/components/payroll/PayrollFigures';
import { EstimateNotice } from '@/components/payroll/EstimateNotice';
import { IndiaPayrollPanel } from '@/components/payroll/IndiaPayrollPanel';
import { TaxFilingSection } from '@/components/payroll/tax/TaxFilingSection';
import { usePayrollTaxAccess } from '@/hooks/usePayrollTaxAccess';
import { estimateFileName } from '@/lib/payrollFiling';
import { OpenShiftsWarning } from '@/components/payroll/OpenShiftsWarning';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useCompanyTimeZone } from '@/hooks/useCompanyTimeZone';
import { ymdInZone } from '@/lib/companyTime';
import { addDaysYmd } from '@/lib/leave';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Wallet, Plus, Loader2, ChevronLeft, Lock, ShieldAlert, CheckCircle2,
  Trash2, AlertTriangle, XCircle, FileDown, Download, RefreshCw,
} from 'lucide-react';
import { AppHeader } from '@/components/layout/AppHeader';
import { PageHeader } from '@/components/common/PageHeader';
import { StatStrip } from '@/components/common/StatStrip';
import { StatusPill } from '@/components/common/StatusPill';
import { HrScopeLine } from '@/components/hr/HrScopeLine';
import { usePayrollRuns, usePayrollRunDetail } from '@/hooks/usePayroll';
import { useEmployees } from '@/hooks/useEmployees';
import { useFormatMoney } from '@/hooks/useFormatMoney';
import { useHrWorkspacePeople } from '@/hooks/useHrWorkspacePeople';
import { usePayRunExtras } from '@/hooks/usePayRunExtras';
import { useOrganization } from '@/context/OrganizationContext';
import { downloadCSV } from '@/lib/csv';
import { yearStartFor } from '@/lib/payLines';
import { dayText, paymentListCsv, payslipCompany, payslipOf, runChecks, runSummary, variance, type PayProfile } from '@/lib/payRun';
import { payslipPdf } from '@/lib/payslipPdf';
import { formatMoneyGroupsWith } from '@/lib/crmCurrency';
import { runTotalsByCurrency } from '@/lib/payRunCurrency';
import {
  PayrollItem, PayrollRun, PayrollStatus, computeRunTotals, getPayrollRun, type OpenShift,
} from '@/services/supabase/payroll';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { usePartOpen } from '@/hooks/usePartOpen';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';

/** The words around the list of pay runs (ten to a page, as the other short lists). */
const RUN_WORDS = { pagesLabel: 'Pages of pay runs', nothingOn: (day: string) => `No pay run ends on ${day}.` };
/** Payslips on one page: a table, so more. */
const PAYSLIP_PAGE_SIZE = 25;
const PAYSLIP_WORDS = { pagesLabel: 'Pages of payslips', nothingOn: () => '' };

const statusBadge = (s: PayrollStatus) => {
  if (s === 'paid') return <StatusPill tone="success">Paid</StatusPill>;
  if (s === 'finalized') return <StatusPill tone="info">Finalized</StatusPill>;
  return <StatusPill tone="warning">Draft</StatusPill>;
};

/**
 * A run's dates are plain days, kept as midnight UTC. Read in the viewer's
 * zone they could show the day before, so they are read as the day they are.
 */
const runDay = (d: Date) => new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

/** Today in the company time zone, as `yyyy-MM-dd`. */
const todayIn = (timeZone: string) => ymdInZone(new Date(), timeZone);

const NewRunDialog: React.FC<{
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: (runId: string) => void;
}> = ({ open, onOpenChange, onCreated }) => {
  const { create, findOpenShifts } = usePayrollRuns();
  const { profiles } = useEmployees();
  const { timeZone } = useCompanyTimeZone();
  // A run is one record for the whole company, whichever workspace is showing.
  const showingPartOfCompany = useHrWorkspacePeople().scopedUserIds !== null;
  // The period is in company days: the last two weeks up to today.
  const [periodStart, setPeriodStart] = useState(() => addDaysYmd(todayIn(timeZone), -13));
  const [periodEnd, setPeriodEnd] = useState(() => todayIn(timeZone));
  // Shifts with no clock-out in the period: they are named before the run is made.
  const [openShifts, setOpenShifts] = useState<OpenShift[]>([]);
  useEffect(() => {
    if (!open || !findOpenShifts || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) {
      setOpenShifts([]);
      return;
    }
    let cancelled = false;
    findOpenShifts(new Date(periodEnd))
      .then((list) => {
        if (!cancelled) setOpenShifts(list ?? []);
      })
      .catch(() => {
        if (!cancelled) setOpenShifts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, periodEnd, findOpenShifts]);
  const [payDate, setPayDate] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!periodStart || !periodEnd) return;
    if (new Date(periodStart) > new Date(periodEnd)) {
      toast.error('Period start must be before period end');
      return;
    }
    if (profiles.length === 0) {
      toast.error('Set up employees in HR first');
      return;
    }
    setBusy(true);
    try {
      const { run } = await create({
        periodStart: new Date(periodStart),
        periodEnd: new Date(periodEnd),
        payDate: payDate ? new Date(payDate) : null,
        notes: notes.trim() || null,
        employees: profiles,
      });
      toast.success('Draft payroll created');
      onOpenChange(false);
      onCreated(run.runId);
    } catch (err) {
      toast.error(publicMessage(err, 'Failed to create run'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New payroll run</DialogTitle>
          <DialogDescription>
            We'll pull clocked time and approved expense reimbursements from
            this date range to build a draft payslip per employee.
            {showingPartOfCompany &&
              ' A run covers the whole company, not only the people showing.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pr-start">Period start</Label>
              <Input
                id="pr-start"
                type="date"
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pr-end">Period end</Label>
              <Input
                id="pr-end"
                type="date"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-paydate">Pay date (optional)</Label>
            <Input
              id="pr-paydate"
              type="date"
              value={payDate}
              onChange={(e) => setPayDate(e.target.value)}
            />
          </div>
          <OpenShiftsWarning shifts={openShifts} timeZone={timeZone} />
          <div className="space-y-1.5">
            <Label htmlFor="pr-notes">Notes</Label>
            <Textarea
              id="pr-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              Create draft
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

/** Saves a PDF made in the browser. */
const savePdfFile = (bytes: Uint8Array, name: string) => {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

/** "▲ 12%" or "▼ 5%" against the last run; "New" for someone who was not on it. */
const ChangeCell: React.FC<{ change: number | null | 'new' }> = ({ change }) => {
  if (change === 'new') return <span className="text-xs text-muted-foreground">New</span>;
  if (change === null || change === 0) return <span className="text-muted-foreground">—</span>;
  const big = Math.abs(change) > 20;
  return (
    <span className={big ? 'font-medium text-warning' : 'text-muted-foreground'}>
      {change > 0 ? '▲' : '▼'} {Math.abs(change)}%
    </span>
  );
};

const RunDetail: React.FC<{ runId: string; onBack: () => void }> = ({
  runId,
  onBack,
}) => {
  const {
    run, items, loading, reload, updateItem, openShifts, pullHours,
    canEdit, canFinalize, canMarkPaid, canUnmarkPaid, isOwner,
  } = usePayrollRunDetail(runId);
  const { timeZone } = useCompanyTimeZone();
  // "Pull hours again": after a time fix, read the hours of a draft again.
  const [confirmPull, setConfirmPull] = useState(false);
  const [pulling, setPulling] = useState(false);
  const { runs, updateRun, remove } = usePayrollRuns();
  const { organization } = useOrganization();
  const { profiles } = useEmployees();
  const fmt = useFormatMoney();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<PayrollItem | null>(null);
  const [editForm, setEditForm] = useState({
    regularHours: '',
    overtimeHours: '',
    hourlyRate: '',
    salaryAmount: '',
    bonus: '',
    deduction: '',
    taxWithholding: '',
    expenseReimbursementTotal: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Hoisted above the early-return below so the hook order is stable across
  // renders (React #310 fired when this lived after the loading guard).
  const [confirmUnmark, setConfirmUnmark] = useState(false);

  // A run is one record for the whole company. With a workspace selected only
  // its people's payslips show, and the totals are worked out from those.
  const hrScope = useHrWorkspacePeople();
  const { inScope } = hrScope;
  const scoped = hrScope.scopedUserIds !== null;
  const shownItems = useMemo(
    () => (scoped ? items.filter((i) => inScope(i.userId)) : items),
    [scoped, items, inScope],
  );
  const shownTotals = useMemo(() => (scoped ? computeRunTotals(shownItems) : null), [scoped, shownItems]);
  // The payslips table a page at a time (a list of people: no day to choose).
  // Totals, checks, the payslip PDFs and the payment list take every payslip shown, not only the page.
  const payslipPages = usePagedList(shownItems, { key: `${runId}|${hrScope.label ?? ''}`, size: PAYSLIP_PAGE_SIZE });

  // As payroll tools do: the run before to compare with, checks before finalising, and the cost to the company.
  const extras = usePayRunExtras(run, runs);
  const payProfiles: PayProfile[] = useMemo(
    () => profiles.map((p) => ({ userId: p.userId, bankLast4: p.bankLast4, taxIdLast4: p.taxIdLast4, department: p.department })),
    [profiles],
  );
  const shownPrevious = useMemo(
    () => (extras.previousItems ? extras.previousItems.filter((i) => !scoped || inScope(i.userId)) : null),
    [extras.previousItems, scoped, inScope],
  );
  const checks = useMemo(
    () => (run ? runChecks({ run, items: shownItems, previous: shownPrevious, money: fmt, profiles: payProfiles }) : []),
    [run, shownItems, shownPrevious, fmt, payProfiles],
  );
  const summary = useMemo(() => runSummary(shownItems, extras.linesByItem), [shownItems, extras.linesByItem]);
  const [confirmFinalize, setConfirmFinalize] = useState(false);
  const [making, setMaking] = useState<string | null>(null);
  const mayExport = usePartOpen()('action_export'); // the owner can close Export and download for one person
  // The tax numbers and the files for the government: the owner, and people given that part.
  const taxAccess = usePayrollTaxAccess();
  // Until a payroll partner files for the employer's country, everything of a run says it is an estimate.
  const country = organization?.country;

  if (loading || !run || hrScope.waiting) {
    return (
      <div className="flex items-center justify-center py-10">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading payroll run" />
      </div>
    );
  }

  const totalsCurrency = run.currency || 'USD';
  const totals = shownTotals ?? run;
  // Each person is paid in their own currency. When the payslips are in more
  // than one, every total is worked out one currency at a time and never added.
  const byCurrency = runTotalsByCurrency(shownItems, extras.linesByItem, totalsCurrency);
  const mixed = byCurrency.length > 1;
  const runMoney = (single: number, pick: (g: (typeof byCurrency)[number]) => number): string =>
    mixed
      ? formatMoneyGroupsWith(byCurrency.map((g) => ({ amount: pick(g), currency: g.currency })), totalsCurrency, fmt)
      : fmt(single, totalsCurrency);

  const openEdit = (item: PayrollItem) => {
    setEditing(item);
    setEditForm({
      regularHours: String(item.regularHours),
      overtimeHours: String(item.overtimeHours),
      hourlyRate: String(item.hourlyRate),
      salaryAmount: String(item.salaryAmount),
      bonus: String(item.bonus),
      deduction: String(item.deduction),
      taxWithholding: String(item.taxWithholding),
      expenseReimbursementTotal: String(item.expenseReimbursementTotal),
      notes: item.notes ?? '',
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const num = (s: string) => {
        const n = Number(s);
        return Number.isFinite(n) ? n : 0;
      };
      await updateItem(editing.itemId, {
        regularHours: num(editForm.regularHours),
        overtimeHours: num(editForm.overtimeHours),
        hourlyRate: num(editForm.hourlyRate),
        salaryAmount: num(editForm.salaryAmount),
        bonus: num(editForm.bonus),
        deduction: num(editForm.deduction),
        taxWithholding: num(editForm.taxWithholding),
        expenseReimbursementTotal: num(editForm.expenseReimbursementTotal),
        notes: editForm.notes.trim() || null,
      });
      toast.success('Payslip updated');
      setEditing(null);
    } catch (e) {
      toast.error(publicMessage(e, 'Failed to save'));
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (status: PayrollStatus) => {
    setBusy(status);
    try {
      await updateRun(runId, { status });
      const wasUnmark = run?.status === 'paid' && status === 'finalized';
      toast.success(
        wasUnmark
          ? 'Reverted to finalized — run is editable again'
          : status === 'finalized' ? 'Run finalized'
          : status === 'paid' ? 'Run marked as paid'
          : 'Status updated',
      );
      reload();
    } catch (e) {
      toast.error(publicMessage(e, 'Failed to update'));
    } finally {
      setBusy(null);
    }
  };

  const mayPull = run.status === 'draft' && canEdit && typeof pullHours === 'function';
  const pullAgain = async () => {
    if (!pullHours) return;
    setPulling(true);
    try {
      await pullHours(profiles);
      toast.success('Hours updated from Time tracking');
      setConfirmPull(false);
    } catch (e) {
      toast.error(publicMessage(e, 'The hours could not be read again. Please try again.'));
    } finally {
      setPulling(false);
    }
  };

  const errors = checks.filter((c) => c.level === 'error');
  const previousNet = new Map((shownPrevious ?? []).map((i) => [i.userId, i.netPay]));
  const changeFor = (i: PayrollItem): number | null | 'new' => {
    if (!shownPrevious) return null;
    if (!previousNet.has(i.userId)) return 'new';
    return variance(i.netPay, previousNet.get(i.userId));
  };
  const periodName = format(runDay(run.periodEnd), 'yyyy-MM');

  /** Payslips as a PDF: one person, or everyone shown on the run. */
  const makePayslips = async (who: PayrollItem[], key: string) => {
    setMaking(key);
    try {
      const yearStart = organization?.settings?.payrollYearStart || yearStartFor(organization?.country);
      let ytd = new Map<string, { gross: number; tax: number; net: number }>();
      try {
        ytd = await extras.loadYearToDate(shownItems, yearStart);
      } catch {
        // The payslips are still made, without the year to date.
      }
      const slips = who.map((item) => payslipOf({
        company: payslipCompany(organization),
        run,
        item,
        lines: extras.linesByItem.get(item.itemId) ?? [],
        profile: payProfiles.find((p) => p.userId === item.userId) ?? null,
        ytd: ytd.get(item.userId) ?? null,
        country,
      }));
      const bytes = await payslipPdf(slips);
      const name = who.length === 1 ? `payslip-${(who[0]!.userName || 'employee').replace(/[^\w-]+/g, '-').toLowerCase()}-${periodName}.pdf` : `payslips-${periodName}.pdf`;
      // A payslip is the employee's own paper: its file is not called an estimate (the payment list still is).
      savePdfFile(bytes, name);
    } catch (e) {
      toast.error(publicMessage(e, 'The payslips could not be made. Please try again.'));
    } finally {
      setMaking(null);
    }
  };

  const handleDelete = async () => {
    try {
      await remove(runId);
      toast.success('Payroll run deleted');
      onBack();
    } catch (e) {
      toast.error(publicMessage(e, 'Failed to delete'));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div>
          <Button variant="ghost" size="sm" className="-ml-2" onClick={onBack}>
            <ChevronLeft aria-hidden /> Runs
          </Button>
        </div>
        <PageHeader
          title={
            <span className="tabular-nums">
              {format(runDay(run.periodStart), 'MMM d')} – {format(runDay(run.periodEnd), 'MMM d, yyyy')}
            </span>
          }
          description={
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              {statusBadge(run.status)}
              {run.payDate && <span>Pay {format(runDay(run.payDate), 'MMM d, yyyy')}</span>}
              {run.finalizedAt && (
                <span>Finalized {format(run.finalizedAt, 'MMM d')} by {run.finalizedByName ?? '—'}</span>
              )}
              {run.paidAt && (
                <span>Paid {format(run.paidAt, 'MMM d')} by {run.paidByName ?? '—'}</span>
              )}
            </span>
          }
          actions={
            <>
              {canUnmarkPaid && (
                <Button
                  variant="outline"
                  onClick={() => setConfirmUnmark(true)}
                  disabled={busy === 'finalized'}
                >
                  {busy === 'finalized' && <Loader2 className="animate-spin" aria-hidden />}
                  Unmark as paid
                </Button>
              )}
              {(run.status === 'draft' || isOwner) && (
                <Button
                  variant="outline"
                  className="text-destructive hover:bg-destructive-soft hover:text-destructive"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 aria-hidden /> Delete
                </Button>
              )}
              {mayPull && (
                <Button variant="outline" onClick={() => setConfirmPull(true)} disabled={pulling}>
                  {pulling ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
                  Pull hours again
                </Button>
              )}
              {mayExport && shownItems.length > 0 && (
                <>
                  <Button variant="outline" onClick={() => void makePayslips(shownItems, 'all')} disabled={making !== null}>
                    {making === 'all' ? <Loader2 className="animate-spin" aria-hidden /> : <FileDown aria-hidden />}
                    All payslips
                  </Button>
                  <Button variant="outline" onClick={() => downloadCSV(estimateFileName(`payment-list-${periodName}.csv`, country), paymentListCsv(run, shownItems, payProfiles, country))}>
                    <Download aria-hidden /> Payment list
                  </Button>
                </>
              )}
              {canFinalize && (
                <Button onClick={() => setConfirmFinalize(true)} disabled={busy === 'finalized' || errors.length > 0}>
                  {busy === 'finalized' && <Loader2 className="animate-spin" aria-hidden />}
                  Finalize
                </Button>
              )}
              {canMarkPaid && (
                <Button onClick={() => setStatus('paid')} disabled={busy === 'paid'}>
                  {busy === 'paid' ? (
                    <Loader2 className="animate-spin" aria-hidden />
                  ) : (
                    <CheckCircle2 aria-hidden />
                  )}
                  Mark as paid
                </Button>
              )}
            </>
          }
        />
      </div>

      <EstimateNotice country={country} />

      {/* Totals */}
      <div className="flex flex-col gap-2">
        <StatStrip
          items={[
            { label: 'People paid', value: String(summary.people) },
            { label: 'Gross', value: runMoney(totals.totalGross, (g) => g.gross) },
            { label: 'Reimbursements', value: runMoney(totals.totalReimbursement, (g) => g.reimbursements) },
            { label: 'Deductions', value: runMoney(totals.totalDeduction, (g) => g.deductions) },
            { label: 'Net pay', value: runMoney(totals.totalNet, (g) => g.net) },
            {
              label: 'Employer cost',
              value: runMoney(summary.cost, (g) => g.cost),
              note: summary.employer > 0 ? `Includes ${runMoney(summary.employer, (g) => g.employer)} paid by the employer` : 'Pay, bonuses and expenses',
            },
          ]}
        />
        {scoped && hrScope.figureNote && (
          <p className="text-xs text-muted-foreground">
            {hrScope.figureNote}. Finalizing, marking as paid or deleting applies to the whole run.
          </p>
        )}
      </div>

      {run.status === 'draft' && (
        <OpenShiftsWarning
          shifts={(openShifts ?? []).filter((s) => !scoped || inScope(s.userId))}
          timeZone={timeZone}
        />
      )}

      {run.status === 'draft' && shownItems.length > 0 && (
        <section aria-label="Checks before finalizing" className="rounded-lg border border-border">
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <h2 className="text-sm font-semibold">Checks before finalizing</h2>
            <span className="text-xs text-muted-foreground">
              {checks.length === 0 ? 'Nothing to look at' : `${errors.length} to fix · ${checks.length - errors.length} to look at`}
            </span>
          </div>
          {checks.length === 0 ? (
            <p className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground">
              <CheckCircle2 className="h-4 w-4 text-success" aria-hidden /> All checks passed.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {checks.map((c, n) => (
                <li key={n} className="flex items-start gap-2 px-4 py-2 text-sm">
                  {c.level === 'error'
                    ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-label="Must be fixed" />
                    : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-label="Worth a look" />}
                  <span>{c.text}</span>
                </li>
              ))}
            </ul>
          )}
          {errors.length > 0 && (
            <p className="border-t border-border px-4 py-2 text-xs font-medium text-destructive">Fix the errors above before you finalize.</p>
          )}
        </section>
      )}

      {/* Items table */}
      <div className="overflow-hidden rounded-lg border border-border">
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
            <Wallet className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">No payslips on this run.</p>
            <p className="text-xs text-muted-foreground">Add employees in HR and recreate.</p>
          </div>
        ) : shownItems.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
            <Wallet className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">Nobody here is on this run.</p>
            <p className="text-xs text-muted-foreground">
              Its payslips are for people in other workspaces. Switch to All workspaces to see them.
            </p>
          </div>
        ) : (
          <ActivityPaged pages={payslipPages} what={PAYSLIP_WORDS} dayPicker={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-sm">
              <thead>
                <tr className="h-10 border-b border-border bg-surface-2 text-xs text-muted-foreground">
                  <th scope="col" className="px-4 font-medium">Employee</th>
                  <th scope="col" className="px-4 text-right font-medium">Hours</th>
                  <th scope="col" className="px-4 text-right font-medium">Rate</th>
                  <th scope="col" className="px-4 text-right font-medium">Gross</th>
                  <th scope="col" className="px-4 text-right font-medium">Reimb.</th>
                  <th scope="col" className="px-4 text-right font-medium">Deductions</th>
                  <th scope="col" className="px-4 text-right font-medium">Net</th>
                  <th scope="col" className="px-4 text-right font-medium">vs last run</th>
                  <th scope="col" className="px-4 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {payslipPages.shown.map((i) => (
                  <tr
                    key={i.itemId}
                    className="h-12 border-b border-border/60 transition-colors last:border-0 hover:bg-surface-2"
                  >
                    <td className="px-4 py-1.5">
                      <div className="font-medium">{i.userName ?? 'Unknown'}</div>
                      {i.jobTitle && (
                        <div className="text-xs text-muted-foreground">{i.jobTitle}</div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 text-right tabular-nums">
                      {i.payType === 'hourly'
                        ? `${i.regularHours.toFixed(2)}${i.overtimeHours > 0 ? ` + ${i.overtimeHours.toFixed(2)} OT` : ''}`
                        : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 text-right tabular-nums">
                      {i.payType === 'hourly'
                        ? fmt(i.hourlyRate, i.currency)
                        : fmt(i.salaryAmount, i.currency)}
                    </td>
                    <td className="whitespace-nowrap px-4 text-right tabular-nums">
                      {fmt(i.grossPay, i.currency)}
                    </td>
                    <td className="whitespace-nowrap px-4 text-right tabular-nums">
                      {fmt(i.expenseReimbursementTotal, i.currency)}
                    </td>
                    <td className="whitespace-nowrap px-4 text-right tabular-nums">
                      {fmt(i.deduction + i.taxWithholding, i.currency)}
                    </td>
                    <td className="whitespace-nowrap px-4 text-right font-semibold tabular-nums">
                      {fmt(i.netPay, i.currency)}
                    </td>
                    <td className="whitespace-nowrap px-4 text-right text-xs tabular-nums">
                      <ChangeCell change={changeFor(i)} />
                    </td>
                    <td className="whitespace-nowrap px-4 text-right">
                      {mayExport && (
                        <Button
                          size="sm" variant="ghost" aria-label={`Payslip for ${i.userName ?? 'Unknown'}`} title="Payslip (PDF)"
                          disabled={making !== null} onClick={() => void makePayslips([i], i.itemId)}
                        >
                          {making === i.itemId ? <Loader2 className="animate-spin" aria-hidden /> : <FileDown aria-hidden />}
                        </Button>
                      )}
                      {canEdit ? (
                        <Button size="sm" variant="ghost" onClick={() => openEdit(i)}>
                          Edit
                        </Button>
                      ) : (
                        <span title="Editing is restricted to owner + admin">
                          <Lock className="inline h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </ActivityPaged>
        )}
      </div>

      {/* What is taken off each payslip and what the employer pays, for the organisation's country, and the year-to-date file. */}
      {(canEdit || isOwner) && shownItems.length > 0 && (
        <PayrollFigures
          run={run} items={shownItems} canEdit={canEdit} money={fmt}
          onDeductions={async (item, amount) => { await updateItem(item.itemId, { deduction: amount }); }}
        />
      )}

      {/* India: PF and ESI figures and the two files for the government portals. Shows itself only for an employer in India. */}
      {taxAccess && shownItems.length > 0 && <IndiaPayrollPanel run={run} items={shownItems} />}

      {/* Edit item dialog */}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit payslip · {editing?.userName ?? ''}</DialogTitle>
            <DialogDescription>
              Tweak hours, rate, bonus or deductions. Gross + net recalculate
              automatically.
            </DialogDescription>
          </DialogHeader>
          {editing && (
            <div className="space-y-3">
              {run.status === 'finalized' && (
                <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-soft p-2.5 text-xs text-warning-soft-foreground">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span>
                    This run is finalized. Edits made here are post-finalization
                    corrections — totals will recalculate and the run will keep
                    its finalized status. Save only after you've reviewed the
                    new amounts.
                  </span>
                </div>
              )}
              {run.status === 'paid' && (
                <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive-soft p-2.5 text-xs text-destructive-soft-foreground">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span>
                    This run is <strong>paid</strong>. Editing now records a
                    correction against an already-disbursed payslip — the run
                    stays marked paid and totals recompute. If money needs to
                    be adjusted on the books, prefer "Unmark as paid" first,
                    edit, then re-mark.
                  </span>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                {editing.payType === 'hourly' ? (
                  <>
                    <div className="space-y-1.5">
                      <Label>Regular hours</Label>
                      <Input
                        type="number" min="0" step="0.25"
                        value={editForm.regularHours}
                        onChange={(e) => setEditForm((f) => ({ ...f, regularHours: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Overtime hours</Label>
                      <Input
                        type="number" min="0" step="0.25"
                        value={editForm.overtimeHours}
                        onChange={(e) => setEditForm((f) => ({ ...f, overtimeHours: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Hourly rate</Label>
                      <Input
                        type="number" min="0" step="0.01"
                        value={editForm.hourlyRate}
                        onChange={(e) => setEditForm((f) => ({ ...f, hourlyRate: e.target.value }))}
                      />
                    </div>
                  </>
                ) : (
                  <div className="space-y-1.5 col-span-2">
                    <Label>Salary for period</Label>
                    <Input
                      type="number" min="0" step="0.01"
                      value={editForm.salaryAmount}
                      onChange={(e) => setEditForm((f) => ({ ...f, salaryAmount: e.target.value }))}
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Bonus</Label>
                  <Input
                    type="number" min="0" step="0.01"
                    value={editForm.bonus}
                    onChange={(e) => setEditForm((f) => ({ ...f, bonus: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Reimbursements</Label>
                  <Input
                    type="number" min="0" step="0.01"
                    value={editForm.expenseReimbursementTotal}
                    onChange={(e) => setEditForm((f) => ({ ...f, expenseReimbursementTotal: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Deduction</Label>
                  <Input
                    type="number" min="0" step="0.01"
                    value={editForm.deduction}
                    onChange={(e) => setEditForm((f) => ({ ...f, deduction: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Tax withholding</Label>
                  <Input
                    type="number" min="0" step="0.01"
                    value={editForm.taxWithholding}
                    onChange={(e) => setEditForm((f) => ({ ...f, taxWithholding: e.target.value }))}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Notes</Label>
                <Textarea
                  rows={2}
                  value={editForm.notes}
                  onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={saveEdit} disabled={saving}>
              {saving && <Loader2 className="animate-spin" aria-hidden />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmFinalize} onOpenChange={setConfirmFinalize}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Finalize pay for {summary.people === 1 ? '1 person' : `${summary.people} people`}?</DialogTitle>
            <DialogDescription>
              {runMoney(totals.totalNet, (g) => g.net)} net pay
              {run.payDate ? `, to be paid on ${dayText(run.payDate)}` : ''}. The run costs the company {runMoney(summary.cost, (g) => g.cost)}.
              Payslips are locked for normal editing once the run is finalized.
              {checks.length > 0 && ` ${checks.length} ${checks.length === 1 ? 'warning was' : 'warnings were'} found: check them first.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmFinalize(false)}>Cancel</Button>
            <Button
              disabled={busy === 'finalized' || errors.length > 0}
              onClick={async () => {
                setConfirmFinalize(false);
                await setStatus('finalized');
              }}
            >
              Finalize pay
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete payroll run?</DialogTitle>
            <DialogDescription>
              This permanently removes the run and all payslips inside it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmPull} onOpenChange={(o) => !pulling && setConfirmPull(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Pull hours again?</AlertDialogTitle>
            <AlertDialogDescription>
              The hours on this draft are read again from Time tracking. Hours you typed in by hand on this run are
              replaced. Rates, bonuses and deductions stay the same.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pulling}>Cancel</AlertDialogCancel>
            <Button onClick={() => void pullAgain()} disabled={pulling}>
              {pulling && <Loader2 className="animate-spin" aria-hidden />}
              Pull hours again
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={confirmUnmark} onOpenChange={setConfirmUnmark}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unmark as paid?</DialogTitle>
            <DialogDescription>
              Reverts this run from <strong>paid</strong> back to{' '}
              <strong>finalized</strong> so payslips become editable again.
              Use this when payment was reversed, the wrong run was marked
              paid, or amounts need recalculating before payment ledgers
              close. Payslip values aren't changed by this action.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmUnmark(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                setConfirmUnmark(false);
                await setStatus('finalized');
              }}
              disabled={busy === 'finalized'}
            >
              {busy === 'finalized' && (
                <Loader2 className="animate-spin" aria-hidden />
              )}
              Unmark as paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export const Payroll: React.FC<{
  /** Rendered inside another page (the HR tabs): no page header bar of its own. */
  embedded?: boolean;
}> = ({ embedded = false }) => {
  const { organizationId, runs, loading, canView, canCreate } = usePayrollRuns();
  const fmt = useFormatMoney();
  const { profiles } = useEmployees();
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  // "Tax and filing": the employer's tax numbers, for the owner and people given that part.
  const taxAccess = usePayrollTaxAccess();
  const [section, setSection] = useState<'runs' | 'tax'>('runs');
  const { organization } = useOrganization();

  // With a workspace selected, a run's net pay in the list is the net pay of
  // that workspace's people. The saved total on a run is for the whole
  // company, so the payslips are read to work it out.
  const hrScope = useHrWorkspacePeople();
  const { inScope } = hrScope;
  const scoped = hrScope.scopedUserIds !== null;
  // People paid in more than one currency: a run's saved net pay would add
  // them together, so the payslips are read and each currency kept apart.
  const manyCurrencies = useMemo(
    () => new Set(profiles.map((p) => (p.currency || '').trim().toUpperCase()).filter(Boolean)).size > 1,
    [profiles],
  );
  const readPayslips = scoped || manyCurrencies;
  const [itemsByRun, setItemsByRun] = useState<Map<string, PayrollItem[]>>(() => new Map());
  useEffect(() => {
    if (!readPayslips || !canView || !organizationId) return;
    let cancelled = false;
    void Promise.all(
      runs.map(async (r) => [r.runId, (await getPayrollRun(organizationId, r.runId)).items] as const),
    ).then((pairs) => {
      if (!cancelled) setItemsByRun(new Map(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [readPayslips, canView, organizationId, runs]);

  /** Net pay to show for a run; `null` while it is being worked out from the payslips. */
  const netFor = (r: PayrollRun): string | null => {
    if (!readPayslips) return fmt(r.totalNet, r.currency);
    const items = itemsByRun.get(r.runId);
    if (!items) return null;
    const shown = scoped ? items.filter((i) => inScope(i.userId)) : items;
    const groups = runTotalsByCurrency(shown, undefined, r.currency || 'USD');
    return groups.length > 1
      ? formatMoneyGroupsWith(groups.map((g) => ({ amount: g.net, currency: g.currency })), r.currency || 'USD', fmt)
      : fmt(computeRunTotals(shown).totalNet, r.currency);
  };

  // Allow ?run= deep-link
  useEffect(() => {
    const url = new URL(window.location.href);
    const param = url.searchParams.get('run');
    if (param) setOpenRunId(param);
  }, []);

  const sortedRuns = useMemo(
    () =>
      [...runs].sort(
        (a, b) => b.periodEnd.getTime() - a.periodEnd.getTime(),
      ),
    [runs],
  );
  // The runs ten to a page, newest first, with a day to choose: the day a
  // run's period ends, as it is shown.
  const runPages = usePagedList(sortedRuns, {
    key: `${organizationId ?? ''}|${hrScope.label ?? ''}`,
    at: (r) => runDay(r.periodEnd),
  });

  const renderRunRow = (r: PayrollRun) => {
    const net = netFor(r);
    return (
    <li key={r.runId} className="border-b border-border/60 last:border-0">
      <button
        type="button"
        onClick={() => setOpenRunId(r.runId)}
        className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium tabular-nums">
              {format(runDay(r.periodStart), 'MMM d')} – {format(runDay(r.periodEnd), 'MMM d, yyyy')}
            </span>
            {statusBadge(r.status)}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Created by {r.createdByName ?? 'Unknown'} on{' '}
            {format(r.createdAt, 'MMM d')}
            {r.payDate && ` · Pay date ${format(runDay(r.payDate), 'MMM d')}`}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-xs font-medium text-muted-foreground">Net</div>
          <div className="font-semibold tabular-nums">
            {net === null ? <span className="text-muted-foreground">—</span> : net}
          </div>
        </div>
      </button>
    </li>
    );
  };

  /** Pay runs, or the tax set-up. Only for somebody who has "Payroll tax and filing". */
  const sectionSwitch = (
    <div role="group" aria-label="Payroll sections" className="inline-flex self-start rounded-md border border-border p-0.5">
      {(['runs', 'tax'] as const).map((value) => (
        <Button
          key={value} type="button" size="sm" variant={section === value ? 'secondary' : 'ghost'} aria-pressed={section === value}
          className="h-8" onClick={() => setSection(value)}
        >
          {value === 'runs' ? 'Pay runs' : 'Tax and filing'}
        </Button>
      ))}
    </div>
  );

  const body = (
    <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
      {!canView ? (
        <div className="flex flex-col items-center gap-1 rounded-lg border border-border px-4 py-12 text-center">
          <ShieldAlert className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">
            Payroll is visible to organization owners and admins only.
          </p>
        </div>
      ) : openRunId ? (
        <RunDetail runId={openRunId} onBack={() => setOpenRunId(null)} />
      ) : taxAccess && section === 'tax' ? (
        <>
          {sectionSwitch}
          <TaxFilingSection />
        </>
      ) : (
        <>
          {taxAccess && sectionSwitch}
          <PageHeader
            title="Payroll"
            description="Period-based payslips. Pulls hours from Time Tracking and approved Expenses automatically."
            actions={
              canCreate && (
                <Button onClick={() => setShowCreate(true)}>
                  <Plus aria-hidden /> New payroll
                </Button>
              )
            }
          />

          {(hrScope.label || hrScope.error) && (
            <div className="-mt-3 flex flex-col gap-0.5">
              <HrScopeLine scope={hrScope} />
              {scoped && (
                <p className="text-xs text-muted-foreground">
                  Each run covers the whole company. Net pay here is for the people showing.
                </p>
              )}
            </div>
          )}

          <EstimateNotice country={organization?.country} />

          <div className="overflow-hidden rounded-lg border border-border">
            {loading || hrScope.waiting ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading payroll runs" />
              </div>
            ) : sortedRuns.length === 0 ? (
              <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
                <Wallet className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
                <p className="text-sm font-medium">No payroll runs yet.</p>
                <p className="text-xs text-muted-foreground">
                  Click <strong className="font-medium text-foreground">New payroll</strong> to
                  build one for a date range.
                </p>
              </div>
            ) : (
              <ActivityPaged pages={runPages} what={RUN_WORDS} futureDays>
                <ul>{runPages.shown.map(renderRunRow)}</ul>
              </ActivityPaged>
            )}
          </div>
        </>
      )}
    </div>
  );

  return (
    <>
      {embedded ? (
        body
      ) : (
        <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
          <AppHeader left={<span className="text-sm font-semibold">Payroll</span>} />
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">{body}</div>
        </main>
      )}

      <NewRunDialog
        open={showCreate}
        onOpenChange={setShowCreate}
        onCreated={(runId) => setOpenRunId(runId)}
      />
    </>
  );
};

export default Payroll;
