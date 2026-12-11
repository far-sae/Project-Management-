// India figures of a pay run: each person's PF and ESI figures, and the two
// files the owner uploads on the government portals (the PF ECR text file
// and the ESI contribution sheet). No official upload API exists, so the app
// makes the files and says what to do with each.
//
// The app can suggest the amounts from the rules in lib/indiaPayroll.ts. They
// are a help for typing: "suggested — check before filing", and every figure
// stays editable. Nothing here is filed by the app.
//
// Only for the owner and people given "Payroll tax and filing", and only for
// a workspace whose employer is in India. No animation: these are tables of
// figures that are typed in.
import React, { useCallback, useEffect, useId, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { SetupHint } from '@/components/common/SetupHint';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useOrganization } from '@/context/OrganizationContext';
import { usePartOpen } from '@/hooks/usePartOpen';
import { usePayrollTaxAccess } from '@/hooks/usePayrollTaxAccess';
import { useTaxWorkspace } from '@/hooks/useTaxWorkspace';
import {
  EMPTY_INDIA_FIGURES, EMPTY_INDIA_STAFF, ESI_REASONS, XLS_TYPE, ecrProblems, ecrRowOf, esiContributionXls, esiProblems, esiRowOf, indiaRulesFor,
  indiaRulesInWords, indiaStaffProblems, pfEcrText, suggestEsi, suggestPf, wageMonthOf, type EcrRow, type EsiRow, type IndiaFigures, type IndiaStaff,
} from '@/lib/indiaPayroll';
import { publicMessage } from '@/lib/publicError';
import { saveFile, saveTextFile } from '@/lib/signroom/billingCsv';
import type { PayrollItem, PayrollRun } from '@/services/supabase/payroll';
import { listIndiaRun, saveIndiaFigures, saveIndiaStaff } from '@/services/supabase/payrollIndia';
import { listTaxEmployers } from '@/services/supabase/payrollTax';

interface Props {
  run: PayrollRun;
  /** The payslips showing (of the workspace chosen in the menu). */
  items: PayrollItem[];
}

type PfKey = 'grossWages' | 'epfWages' | 'epsWages' | 'edliWages' | 'epfEe' | 'epsEr' | 'epfErDiff' | 'ncpDays' | 'refundOfAdvances';
const PF_FIELDS: Array<{ key: PfKey; label: string }> = [
  { key: 'grossWages', label: 'Gross wages' }, { key: 'epfWages', label: 'EPF wages' }, { key: 'epsWages', label: 'EPS wages' },
  { key: 'edliWages', label: 'EDLI wages' }, { key: 'epfEe', label: 'Employee PF (EE)' }, { key: 'epsEr', label: 'Pension EPS (ER)' },
  { key: 'epfErDiff', label: 'EPF difference (ER)' }, { key: 'ncpDays', label: 'NCP days' }, { key: 'refundOfAdvances', label: 'Refund of advances' },
];
type EsiKey = 'esiDays' | 'esiWages' | 'esiIpContribution';
const ESI_FIELDS: Array<{ key: EsiKey; label: string }> = [
  { key: 'esiDays', label: 'Days worked' }, { key: 'esiWages', label: 'Total monthly wages' }, { key: 'esiIpContribution', label: 'IP contribution' },
];

type Form = Record<PfKey | EsiKey, string> & { esiReasonCode: string; esiLastWorkingDay: string };

const text = (n: number): string => (n ? String(n) : '');
const formOf = (f: IndiaFigures): Form => {
  const out = { esiReasonCode: String(f.esiReasonCode || 0), esiLastWorkingDay: f.esiLastWorkingDay ?? '' } as Form;
  for (const field of PF_FIELDS) out[field.key] = text(f[field.key]);
  for (const field of ESI_FIELDS) out[field.key] = text(f[field.key]);
  return out;
};
const num = (value: string): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const figuresOf = (form: Form): IndiaFigures => {
  const out = { ...EMPTY_INDIA_FIGURES };
  for (const field of PF_FIELDS) out[field.key] = Math.round(num(form[field.key]));
  out.esiDays = Math.ceil(num(form.esiDays) - 1e-9);
  out.esiWages = Math.round(num(form.esiWages) * 100) / 100;
  out.esiIpContribution = Math.round(num(form.esiIpContribution));
  out.esiReasonCode = Math.round(num(form.esiReasonCode));
  out.esiLastWorkingDay = /^\d{4}-\d{2}-\d{2}$/.test(form.esiLastWorkingDay) ? form.esiLastWorkingDay : null;
  return out;
};

const rupees = (n: number): string => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n)}`;
const nameOf = (item: PayrollItem): string => item.userName?.trim() || 'Unknown';

export const IndiaPayrollPanel: React.FC<Props> = ({ run, items }) => {
  const id = useId();
  const allowed = usePayrollTaxAccess();
  const mayExport = usePartOpen()('action_export'); // the owner can close Export and download for one person
  const { organization } = useOrganization();
  const { workspace, known } = useTaxWorkspace();
  const workspaceId = workspace?.workspaceId ?? null;
  const inIndia = (organization?.country ?? '').toUpperCase() === 'IN';

  /** Whether this workspace's employer is in India: null while it is not known. */
  const [indiaEmployer, setIndiaEmployer] = useState<boolean | null>(null);
  const [staff, setStaff] = useState<Map<string, IndiaStaff>>(new Map());
  const [figures, setFigures] = useState<Map<string, IndiaFigures>>(new Map());
  const [ready, setReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<PayrollItem | null>(null);
  const [person, setPerson] = useState<IndiaStaff>(EMPTY_INDIA_STAFF);
  const [form, setForm] = useState<Form>(formOf(EMPTY_INDIA_FIGURES));
  const [saving, setSaving] = useState(false);
  const [problems, setProblems] = useState<{ file: string; list: string[] } | null>(null);
  /** The Excel file is being made (the part that writes it is fetched when it is first asked for). */
  const [makingEsi, setMakingEsi] = useState(false);

  const userIds = items.map((i) => i.userId).join(',');
  const load = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    try {
      let india = false;
      if (workspaceId) {
        const got = await listTaxEmployers(run.organizationId, workspaceId);
        india = got.employers.some((e) => e.country === 'IN');
        if (!got.ready) setReady(false);
      }
      setIndiaEmployer(india);
      if (india || inIndia) {
        const data = await listIndiaRun(run.organizationId, run.runId, userIds ? userIds.split(',') : []);
        setStaff(data.staff);
        setFigures(data.figures);
        setReady(data.ready);
      }
    } catch {
      toast.error('The India figures could not be loaded. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [allowed, workspaceId, run.organizationId, run.runId, userIds, inIndia]);

  useEffect(() => {
    setIndiaEmployer(null);
    setProblems(null);
    void load();
  }, [load]);

  // Not this person's to see, or an employer that is not in India: nothing shows.
  if (!allowed || !known) return null;
  if (!inIndia && indiaEmployer !== true) return null;
  // "All workspaces" with several of them: the files are for one employer, so nothing of any workspace is put together.
  if (!workspace) {
    return (
      <section aria-label="India figures" className="rounded-lg border border-border px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">India figures</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Choose a workspace in the menu. The PF and ESI files are made for one employer at a time.
        </p>
      </section>
    );
  }

  const wageMonth = wageMonthOf(run.periodEnd);
  const rules = indiaRulesFor(wageMonth);
  const rulesInWords = indiaRulesInWords(wageMonth);

  const open = (item: PayrollItem) => {
    const kept = figures.get(item.itemId);
    setPerson(staff.get(item.userId) ?? EMPTY_INDIA_STAFF);
    // A payslip with no figures yet starts from its own gross pay.
    setForm(formOf(kept ?? { ...EMPTY_INDIA_FIGURES, grossWages: Math.round(item.grossPay + item.bonus) }));
    setEditing(item);
  };

  const typed = figuresOf(form);
  const personProblems = indiaStaffProblems({ ...person, uan: person.uan.replace(/\s+/g, ''), esicIpNumber: person.esicIpNumber.replace(/\s+/g, '') });
  const esi = rules ? suggestEsi({ wages: typed.esiWages || typed.grossWages, esiApplicable: person.esiApplicable }, rules) : null;
  const reason = ESI_REASONS.find((r) => r.code === typed.esiReasonCode);

  const useSuggested = () => {
    if (!rules) return;
    const pf = suggestPf({ grossWages: typed.grossWages, epfWages: typed.epfWages || undefined, pfApplicable: person.pfApplicable, epsMember: person.epsMember }, rules);
    const wages = typed.esiWages || pf.grossWages;
    const insurance = suggestEsi({ wages, esiApplicable: person.esiApplicable }, rules);
    setForm((now) => ({
      ...now,
      grossWages: text(pf.grossWages), epfWages: text(pf.epfWages), epsWages: text(pf.epsWages), edliWages: text(pf.edliWages),
      epfEe: text(pf.epfEe), epsEr: text(pf.epsEr), epfErDiff: text(pf.epfErDiff),
      esiWages: person.esiApplicable ? text(wages) : now.esiWages, esiIpContribution: person.esiApplicable ? text(insurance.ipContribution) : '',
    }));
  };

  const save = async () => {
    if (!editing || Object.keys(personProblems).length > 0) return;
    setSaving(true);
    try {
      const details: IndiaStaff = { ...person, uan: person.uan.replace(/\s+/g, ''), pfMemberId: person.pfMemberId.trim(), esicIpNumber: person.esicIpNumber.replace(/\s+/g, '') };
      await saveIndiaStaff(editing.organizationId, editing.userId, details);
      await saveIndiaFigures(editing, typed);
      toast.success('India figures saved');
      setEditing(null);
      setProblems(null);
      await load();
    } catch (error) {
      toast.error(publicMessage(error, 'The figures could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const ecrRows = (): EcrRow[] => items.map((i) => ecrRowOf(nameOf(i), staff.get(i.userId), figures.get(i.itemId))).filter((r): r is EcrRow => r !== null);
  const esiRows = (): EsiRow[] => items.map((i) => esiRowOf(nameOf(i), staff.get(i.userId), figures.get(i.itemId))).filter((r): r is EsiRow => r !== null);

  const downloadEcr = () => {
    const rows = ecrRows();
    const found = ecrProblems(rows);
    if (found.length > 0) {
      setProblems({ file: 'PF ECR file', list: found });
      return;
    }
    setProblems(null);
    saveTextFile(`pf-ecr-${wageMonth}.txt`, pfEcrText(rows), 'text/plain;charset=us-ascii');
    toast.success(`PF ECR file made for ${rows.length} ${rows.length === 1 ? 'member' : 'members'}.`);
  };
  const downloadEsi = async () => {
    if (makingEsi) return;
    const rows = esiRows();
    const found = esiProblems(rows);
    if (found.length > 0) {
      setProblems({ file: 'ESI contribution file', list: found });
      return;
    }
    setProblems(null);
    setMakingEsi(true);
    try {
      // A real Excel 97-2003 workbook, every cell as text: the file the portal takes as it is.
      const bytes = await esiContributionXls(rows);
      saveFile(`esi-contribution-${wageMonth}.xls`, bytes, XLS_TYPE);
      toast.success(`ESI contribution file made for ${rows.length} ${rows.length === 1 ? 'person' : 'people'}.`);
    } catch (error) {
      toast.error(publicMessage(error, 'The ESI file could not be made. Please try again.'));
    } finally {
      setMakingEsi(false);
    }
  };

  return (
    <section aria-label="India figures" className="rounded-lg border border-border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">India figures</h2>
          <p className="text-xs text-muted-foreground">
            PF and ESI for each payslip of {wageMonth}, typed in or suggested. The app does not file them: you upload the two files yourself.
          </p>
        </div>
        {mayExport && ready && !loading && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={downloadEcr} disabled={items.length === 0}><Download aria-hidden />PF ECR file</Button>
            <Button variant="outline" onClick={() => void downloadEsi()} disabled={items.length === 0 || makingEsi}>
              <Download aria-hidden />{makingEsi ? 'Making the file…' : 'ESI contribution file'}
            </Button>
          </div>
        )}
      </div>

      {!ready ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">
          <SetupHint other="India figures are not switched on yet.">
            India figures need their tables: run supabase/crm_setup.sql in the Supabase SQL editor, then reload.
          </SetupHint>
        </p>
      ) : loading ? (
        <div className="py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading India figures" /></div>
      ) : (
        <>
          {problems && (
            <div role="alert" className="border-b border-border bg-destructive-soft px-4 py-3 text-sm text-destructive-soft-foreground">
              <p className="font-medium">The {problems.file} was not made. Fix this first:</p>
              <ul className="mt-1 list-disc pl-5">
                {problems.list.slice(0, 8).map((line) => <li key={line}>{line}</li>)}
                {problems.list.length > 8 && <li>And {problems.list.length - 8} more.</li>}
              </ul>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm" aria-label="India figures of this run">
              <thead>
                <tr className="h-10 border-b border-border bg-surface-2 text-xs text-muted-foreground">
                  <th scope="col" className="px-4 font-medium">Employee</th>
                  <th scope="col" className="px-3 font-medium">UAN</th>
                  <th scope="col" className="px-3 text-right font-medium">Gross wages</th>
                  <th scope="col" className="px-3 text-right font-medium">EPF wages</th>
                  <th scope="col" className="px-3 text-right font-medium">Employee PF</th>
                  <th scope="col" className="px-3 text-right font-medium">EPS / EPF diff. (employer)</th>
                  <th scope="col" className="px-3 text-right font-medium">NCP days</th>
                  <th scope="col" className="px-3 text-right font-medium">ESI wages</th>
                  <th scope="col" className="px-3 text-right font-medium">Employee ESI</th>
                  <th scope="col" className="px-4 text-right font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const f = figures.get(item.itemId);
                  const who = staff.get(item.userId);
                  return (
                    <tr key={item.itemId} aria-label={nameOf(item)} className="h-12 border-b border-border/60 last:border-0 hover:bg-surface-2">
                      <td className="px-4 font-medium">{nameOf(item)}</td>
                      {f ? (
                        <>
                          <td className="px-3 tabular-nums">{who?.uan || '—'}</td>
                          <td className="whitespace-nowrap px-3 text-right tabular-nums">{rupees(f.grossWages)}</td>
                          <td className="whitespace-nowrap px-3 text-right tabular-nums">{who?.pfApplicable === false ? '—' : rupees(f.epfWages)}</td>
                          <td className="whitespace-nowrap px-3 text-right tabular-nums">{who?.pfApplicable === false ? '—' : rupees(f.epfEe)}</td>
                          <td className="whitespace-nowrap px-3 text-right tabular-nums">{who?.pfApplicable === false ? '—' : `${rupees(f.epsEr)} / ${rupees(f.epfErDiff)}`}</td>
                          <td className="px-3 text-right tabular-nums">{f.ncpDays}</td>
                          <td className="whitespace-nowrap px-3 text-right tabular-nums">{who?.esiApplicable ? rupees(f.esiWages) : '—'}</td>
                          <td className="whitespace-nowrap px-3 text-right tabular-nums">{who?.esiApplicable ? rupees(f.esiIpContribution) : '—'}</td>
                        </>
                      ) : (
                        <td colSpan={8} className="px-3 text-muted-foreground">No India figures yet.</td>
                      )}
                      <td className="px-4 text-right">
                        <Button size="sm" variant="ghost" onClick={() => open(item)} aria-label={`${f ? 'Edit' : 'Add'} the India figures of ${nameOf(item)}`}>
                          {f ? 'Edit' : 'Add'}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-1.5 border-t border-border px-4 py-3 text-xs text-muted-foreground">
            <p>
              <strong className="font-medium text-foreground">PF ECR file:</strong> a text file for EPFO, one line for each member. Upload it on the EPFO employer
              portal (unifiedportal-emp.epfindia.gov.in), under Payments, in the ECR / return filing part, for this wage month. Then approve the return, prepare the challan and pay there.
            </p>
            <p>
              <strong className="font-medium text-foreground">ESI contribution file:</strong> an Excel 97-2003 (.xls) sheet with the six columns of ESIC’s monthly
              contribution template, every column as text. Upload this file on the ESIC employer portal, in the monthly contribution of this month. The portal
              works out the contributions itself. Then create the challan and pay there.
            </p>
          </div>
        </>
      )}

      <Dialog open={editing !== null} onOpenChange={(next) => { if (!next && !saving) setEditing(null); }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>India figures · {editing ? nameOf(editing) : ''}</DialogTitle>
            <DialogDescription>
              Type the PF and ESI figures of this payslip, or start from the suggested amounts. Check every figure before you file: the app does not file them.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <fieldset className="rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium text-foreground">Details of this employee</legend>
              <p className="mb-2 text-xs text-muted-foreground">Kept with the person and used on every pay run.</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-uan`}>UAN</Label>
                  <Input id={`${id}-uan`} inputMode="numeric" autoComplete="off" maxLength={14} placeholder="12 numbers" value={person.uan} aria-invalid={personProblems.uan ? true : undefined} onChange={(e) => setPerson({ ...person, uan: e.target.value })} />
                  {personProblems.uan && <p role="alert" className="text-xs font-medium text-destructive">{personProblems.uan}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-pf-member`}>PF member ID <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Input id={`${id}-pf-member`} autoComplete="off" maxLength={40} value={person.pfMemberId} aria-invalid={personProblems.pfMemberId ? true : undefined} onChange={(e) => setPerson({ ...person, pfMemberId: e.target.value })} />
                  {personProblems.pfMemberId && <p role="alert" className="text-xs font-medium text-destructive">{personProblems.pfMemberId}</p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-esic-ip`}>ESIC IP number</Label>
                  <Input id={`${id}-esic-ip`} inputMode="numeric" autoComplete="off" maxLength={12} placeholder="10 numbers" value={person.esicIpNumber} aria-invalid={personProblems.esicIpNumber ? true : undefined} onChange={(e) => setPerson({ ...person, esicIpNumber: e.target.value })} />
                  {personProblems.esicIpNumber && <p role="alert" className="text-xs font-medium text-destructive">{personProblems.esicIpNumber}</p>}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-foreground">
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={person.pfApplicable} onChange={(e) => setPerson({ ...person, pfApplicable: e.target.checked })} />PF applies
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={person.epsMember} disabled={!person.pfApplicable} onChange={(e) => setPerson({ ...person, epsMember: e.target.checked })} />In the pension scheme (EPS)
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={person.esiApplicable} onChange={(e) => setPerson({ ...person, esiApplicable: e.target.checked })} />ESI applies
                </label>
              </div>
            </fieldset>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-surface-2 px-3 py-2.5">
              {/* The rule in plain words, from the dated block in lib/indiaPayroll.ts: the limit, since when, and the day it was last checked. */}
              {rules && <Button type="button" size="sm" variant="outline" onClick={useSuggested}>Use suggested amounts</Button>}
              <p role="note" aria-label="The rules the suggestion uses" className={rules ? 'min-w-0 flex-1 basis-64 text-xs text-muted-foreground' : 'text-xs text-muted-foreground'}>
                {rules && <><strong className="font-medium text-foreground">Suggested — check before filing.</strong>{' '}</>}
                {rulesInWords.lines.join(' ')}
              </p>
            </div>

            <fieldset className="rounded-md border border-border p-3" disabled={!person.pfApplicable}>
              <legend className="px-1 text-sm font-medium text-foreground">PF (for the ECR file)</legend>
              <p className="mb-2 text-xs text-muted-foreground">{person.pfApplicable ? 'Whole rupees, as the ECR file takes them.' : 'PF does not apply to this person: they are left out of the ECR file.'}</p>
              <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3">
                {PF_FIELDS.map((field) => (
                  <div key={field.key} className="space-y-1.5">
                    <Label htmlFor={`${id}-${field.key}`}>{field.label}</Label>
                    <Input
                      id={`${id}-${field.key}`} type="number" min="0" step="1" inputMode="numeric" placeholder="0"
                      value={form[field.key]} onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}
                    />
                  </div>
                ))}
              </div>
            </fieldset>

            <fieldset className="rounded-md border border-border p-3" disabled={!person.esiApplicable}>
              <legend className="px-1 text-sm font-medium text-foreground">ESI (for the contribution file)</legend>
              <p className="mb-2 text-xs text-muted-foreground">
                {person.esiApplicable ? 'The portal works out the contribution itself; the amount here is for your payslip.' : 'ESI does not apply to this person: they are left out of the ESI file.'}
              </p>
              <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3">
                {ESI_FIELDS.map((field) => (
                  <div key={field.key} className="space-y-1.5">
                    <Label htmlFor={`${id}-${field.key}`}>{field.label}</Label>
                    <Input
                      id={`${id}-${field.key}`} type="number" min="0" step={field.key === 'esiWages' ? '0.01' : '1'} inputMode="decimal" placeholder="0"
                      value={form[field.key]} onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}
                    />
                  </div>
                ))}
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-esi-reason`}>Reason for zero days</Label>
                  <select
                    id={`${id}-esi-reason`} value={form.esiReasonCode} disabled={typed.esiDays > 0} onChange={(e) => setForm({ ...form, esiReasonCode: e.target.value })}
                    className="h-11 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50 md:h-9"
                  >
                    {ESI_REASONS.map((r) => <option key={r.code} value={r.code}>{r.code} · {r.label}</option>)}
                  </select>
                </div>
                {typed.esiDays === 0 && reason?.lastDay && (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-esi-last-day`}>Last working day</Label>
                    <Input id={`${id}-esi-last-day`} type="date" value={form.esiLastWorkingDay} onChange={(e) => setForm({ ...form, esiLastWorkingDay: e.target.value })} />
                  </div>
                )}
              </div>
              {person.esiApplicable && esi?.aboveLimit && rules && (
                <p className="mt-2 text-xs text-warning-soft-foreground">
                  These wages are above ESI’s limit of {rupees(rules.esi.wageLimit)} a month. Somebody already covered stays covered to the end of the contribution period: check whether ESI still applies.
                </p>
              )}
            </fieldset>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void save()} disabled={saving || Object.keys(personProblems).length > 0}>
              {saving && <Loader2 className="animate-spin" aria-hidden />}Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};

export default IndiaPayrollPanel;
