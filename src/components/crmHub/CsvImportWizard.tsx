import { publicMessage } from '@/lib/publicError';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useCrmCompanies, useWorkspaceForCreate } from '@/hooks/useCrmHub';
import { supabase } from '@/services/supabase/config';
import { parseCSVTable, tableToRecords } from '@/lib/csv';
import { isXlsxFile, readXlsxTable } from '@/lib/xlsx';
import {
  CUSTOM, SKIP, autoMapColumns, buildCompanyImport, buildLeadImport, companyKey, importOwners,
  realignShiftedColumns, toCustomKey,
  type ImportField, type ImportOwnerMode,
} from '@/lib/crmImport';
import { splitDuplicateLeads } from '@/lib/crmDuplicates';
import { listLeadCategories, listLeadEmails } from '@/services/supabase/crmHub/contacts';
import { ensureCompaniesByName, insertCompanyRows } from '@/services/supabase/crmHub/companies';
import {
  ArrowLeft, ArrowRight, CheckCircle2, FileSpreadsheet, Upload, Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { checkSummary, paidChecksWanted } from '@/lib/crmChecks';
import { checkAll } from '@/services/prospects/recordChecks';
import { CheckChoice } from '@/components/crmHub/RecordChecks';

export type FieldDef = ImportField;
export type ImportResource = 'contacts' | 'companies';

const FIELDS: Record<ImportResource, FieldDef[]> = {
  contacts: [
    { key: 'full_name', label: 'Full name' },
    { key: 'first_name', label: 'First name' },
    { key: 'last_name', label: 'Last name' },
    { key: 'email', label: 'Email' },
    { key: 'phone', label: 'Phone' },
    { key: 'job_title', label: 'Job title' },
    { key: 'company', label: 'Company' },
    { key: 'company_website', label: 'Company website' },
    { key: 'company_industry', label: 'Company industry' },
    { key: 'company_address', label: 'Company address' },
    { key: 'company_city', label: 'Company city' },
    { key: 'company_state', label: 'Company county or state' },
    { key: 'company_postcode', label: 'Company postcode' },
    { key: 'company_country', label: 'Company country' },
    { key: 'company_size', label: 'Company size' },
    { key: 'company_revenue', label: 'Company revenue' },
    { key: 'source', label: 'Source' },
    { key: 'lifecycle_stage', label: 'Lifecycle stage' },
    { key: 'lead_status', label: 'Lead status' },
    { key: 'category', label: 'Category' },
  ],
  companies: [
    { key: 'name', label: 'Company name', required: true },
    { key: 'website', label: 'Website' },
    { key: 'industry', label: 'Industry' },
    { key: 'type', label: 'Type' },
    { key: 'phone', label: 'Phone' },
    { key: 'email', label: 'Email' },
    { key: 'linkedin_url', label: 'LinkedIn page' },
    { key: 'address', label: 'Street' },
    { key: 'city', label: 'City' },
    { key: 'state', label: 'County or state' },
    { key: 'postal_code', label: 'Postcode' },
    { key: 'country', label: 'Country' },
    { key: 'company_size', label: 'Company size' },
    { key: 'annual_revenue', label: 'Annual revenue' },
    { key: 'notes', label: 'Notes' },
  ],
};

/** A lead needs something to be called by: one of these has to be matched. */
const LEAD_NAME_SOURCES = ['full_name', 'first_name', 'last_name', 'email', 'company'];
/** Columns that name a person. Without any, a row is about its company. */
const LEAD_PERSON_SOURCES = ['full_name', 'first_name', 'last_name'];

const TABLE: Record<ImportResource, string> = {
  contacts: 'crm_contacts',
  companies: 'crm_companies',
};

// People are called leads everywhere in the CRM (the table is still crm_contacts).
const RESOURCE_LABEL: Record<ImportResource, { singular: string; plural: string }> = {
  contacts: { singular: 'lead', plural: 'leads' },
  companies: { singular: 'company', plural: 'companies' },
};

/** Rows sent to the database per request. */
const BATCH = 500;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  resource: ImportResource;
  onImported?: () => void | Promise<void>;
}

export const CsvImportWizard: React.FC<Props> = ({ open, onOpenChange, resource, onImported }) => {
  const fields = FIELDS[resource];
  const isLeads = resource === 'contacts';
  const totalSteps = isLeads ? 4 : 3;
  const label = RESOURCE_LABEL[resource];
  const { user } = useAuth();
  const { organization, isAdmin } = useOrganization();
  const orgId = organization?.organizationId ?? null;
  const workspaceId = useWorkspaceForCreate();
  const { items: companies } = useCrmCompanies();
  /** The owner's and admins' choice about the checks that use credits. */
  const [paidChecks, setPaidChecks] = useState(paidChecksWanted);
  /** After the import: how many of the new emails and phone numbers are checked so far. */
  const [checking, setChecking] = useState<{ done: number; total: number } | null>(null);
  const stopChecking = useRef(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  // For headers mapped to CUSTOM, the name the value is stored under.
  const [customNames, setCustomNames] = useState<Record<string, string>>({});
  /** What was put right in the file before matching, so the user can check it. */
  const [repair, setRepair] = useState<{ dropped: string | null; emptyColumns: number }>({ dropped: null, emptyColumns: 0 });
  const [busy, setBusy] = useState(false);

  // Choices for the whole file (leads only).
  const [existingCategories, setExistingCategories] = useState<string[]>([]);
  const [categoryAll, setCategoryAll] = useState('');
  const [companyAll, setCompanyAll] = useState('');
  const [ownerMode, setOwnerMode] = useState<ImportOwnerMode>('me');

  const reset = () => {
    setStep(1);
    setFileName('');
    setRows([]);
    setHeaders([]);
    setMapping({});
    setCustomNames({});
    setRepair({ dropped: null, emptyColumns: 0 });
    setCategoryAll('');
    setCompanyAll('');
    setOwnerMode('me');
  };

  useEffect(() => {
    if (!open || !isLeads || !orgId) return;
    listLeadCategories(orgId, workspaceId)
      .then((found) => setExistingCategories(found))
      .catch(() => setExistingCategories([]));
  }, [open, isLeads, orgId, workspaceId]);

  // The email addresses already in the CRM, so the same lead is not added twice.
  // Null while they are loading or could not be read: the review step then says so.
  const [existingEmails, setExistingEmails] = useState<string[] | null>(null);
  const [skipExisting, setSkipExisting] = useState(true);
  useEffect(() => {
    if (!open || !isLeads || !orgId) return;
    setExistingEmails(null);
    setSkipExisting(true);
    let live = true;
    listLeadEmails(orgId, workspaceId)
      .then((found) => { if (live) setExistingEmails(found); })
      .catch(() => { if (live) setExistingEmails(null); });
    return () => { live = false; };
  }, [open, isLeads, orgId, workspaceId]);

  /** People who can be given leads. */
  const team = useMemo(
    () => (organization?.members ?? []).filter((m) => m.status === 'active' && m.role !== 'viewer'),
    [organization],
  );

  const handleFile = async (file: File) => {
    // The old Excel format and other sheet programs are not read: only .xlsx and CSV.
    if (/\.(xls|numbers|ods)$/i.test(file.name)) {
      toast.error('Save the sheet as Excel workbook (.xlsx) or as CSV first, then choose that file.');
      return;
    }
    try {
      // An Excel workbook gives the same table a CSV does: the first sheet, first row as headings.
      const table = isXlsxFile(file.name)
        ? readXlsxTable(new Uint8Array(await file.arrayBuffer()))
        : parseCSVTable(await file.text());
      if (!table.rows.length) { toast.error('This file has no rows'); return; }
      // Some exports have a heading with no values under it, which pushes
      // every later value under the wrong heading. Line them up first.
      const aligned = realignShiftedColumns(table.headers, table.rows);
      const parsed = tableToRecords(aligned.headers, table.rows);
      const named = Object.keys(parsed[0]!);
      // Columns with nothing in them have nothing to import.
      const hs = named.filter((h) => parsed.some((r) => r[h]?.trim()));
      // Whatever is not recognised is kept as a custom field, so nothing in the file is lost.
      const matched = autoMapColumns(hs, fields);
      const custom: Record<string, string> = {};
      for (const h of hs) {
        if (matched[h] !== SKIP) continue;
        matched[h] = CUSTOM;
        custom[h] = toCustomKey(h);
      }
      setRows(parsed);
      setHeaders(hs);
      setFileName(file.name);
      setMapping(matched);
      setCustomNames(custom);
      setRepair({ dropped: aligned.dropped, emptyColumns: named.length - hs.length });
      setStep(2);
    } catch (err) {
      toast.error(publicMessage(err, 'Could not read the file'));
    }
  };

  const used = useMemo(() => new Set(Object.values(mapping)), [mapping]);
  const requiredOk = isLeads
    ? LEAD_NAME_SOURCES.some((key) => used.has(key))
    : fields.filter((f) => f.required).every((f) => used.has(f.key));

  const mappedCount = Object.values(mapping).filter((v) => v && v !== SKIP).length;
  const customCount = Object.values(mapping).filter((v) => v === CUSTOM).length;
  const categoryFromFile = isLeads && used.has('category');
  const companyFromFile = isLeads && used.has('company');

  /** A field belongs to one column: choosing it again moves it. */
  const mapColumn = (header: string, value: string) => {
    const next = { ...mapping };
    if (value !== SKIP && value !== CUSTOM) {
      for (const other of Object.keys(next)) if (next[other] === value) next[other] = SKIP;
    }
    next[header] = value;
    setMapping(next);
    if (value === CUSTOM && !customNames[header]) {
      setCustomNames({ ...customNames, [header]: toCustomKey(header) });
    }
  };

  const leadImport = useMemo(() => {
    if (!isLeads || !orgId) return null;
    return buildLeadImport(rows, mapping, customNames, {
      organizationId: orgId,
      workspaceId,
      category: categoryAll,
      company: companyAll,
      owners: importOwners(ownerMode, user?.userId ?? null, team.map((m) => m.userId)),
    });
  }, [isLeads, orgId, rows, mapping, customNames, workspaceId, categoryAll, companyAll, ownerMode, user, team]);

  const companyImport = useMemo(() => {
    if (isLeads || !orgId) return null;
    return buildCompanyImport(rows, mapping, customNames, {
      organizationId: orgId, workspaceId, ownerId: user?.userId ?? null,
    });
  }, [isLeads, orgId, rows, mapping, customNames, workspaceId, user]);

  /** The file's leads without the ones already in the CRM (same email), and without rows that repeat an earlier row. */
  const deduped = useMemo(
    () => (leadImport ? splitDuplicateLeads(leadImport.leads, existingEmails ?? []) : null),
    [leadImport, existingEmails],
  );
  const duplicateCount = deduped?.duplicates.length ?? 0;
  /** The leads that will actually be added. */
  const leadsToAdd = useMemo(
    () => (leadImport ? (skipExisting && deduped ? deduped.fresh : leadImport.leads) : []),
    [leadImport, deduped, skipExisting],
  );
  const readyCount = leadImport ? leadsToAdd.length : companyImport?.records.length ?? 0;
  /** How many email addresses and phone numbers are about to be added: what the paid checks can cost at most. */
  const importCounts = useMemo(() => {
    const records: Array<Record<string, unknown>> = leadImport ? leadsToAdd.map((l) => l.record) : companyImport?.records ?? [];
    return { emails: records.filter((r) => r.email).length, phones: records.filter((r) => r.phone).length };
  }, [leadImport, leadsToAdd, companyImport]);
  const skippedCount = leadImport?.skipped ?? companyImport?.skipped ?? 0;

  /** How many leads get a company, and how many of those companies are new. */
  const companyLinks = useMemo(() => {
    const known = new Set(companies.map((c) => companyKey(c.name)));
    const wanted = new Set<string>();
    let linked = 0;
    for (const lead of leadsToAdd) {
      if (!lead.companyName) continue;
      linked += 1;
      wanted.add(companyKey(lead.companyName));
    }
    return { linked, total: wanted.size, created: [...wanted].filter((k) => !known.has(k)).length };
  }, [leadsToAdd, companies]);

  const ownerSummary = (() => {
    if (ownerMode === 'me') return 'you';
    if (ownerMode === 'none') return 'nobody yet';
    if (ownerMode === 'team') return `shared in turn between ${plural(team.length, 'person', 'people')}`;
    return team.find((m) => m.userId === ownerMode)?.displayName ?? 'one person';
  })();

  /** Adds the rows and gives back the ids of the ones that have an email or a phone number to check. */
  const insertInBatches = async (records: Array<Record<string, unknown>>): Promise<string[]> => {
    const ids: string[] = [];
    for (let i = 0; i < records.length; i += BATCH) {
      const part = records.slice(i, i + BATCH) as never;
      const read = await supabase.from(TABLE[resource]).insert(part).select('id, email, phone');
      if (!read.error) {
        for (const row of (read.data ?? []) as Array<{ id: string; email: string | null; phone: string | null }>) {
          if (row.email || row.phone) ids.push(row.id);
        }
        continue;
      }
      // Somebody who may add leads but not read them back (leads given to other people): the rows go in without being read.
      const { error } = await supabase.from(TABLE[resource]).insert(part);
      if (error) throw error;
    }
    return ids;
  };

  /** The emails and phone numbers of what was just imported are checked, a few at a time; the list then shows what was found. */
  const checkImported = async (ids: string[]) => {
    if (!workspaceId || ids.length === 0) return;
    stopChecking.current = false;
    setChecking({ done: 0, total: ids.length });
    const run = await checkAll(workspaceId, isLeads ? { contactIds: ids } : { companyIds: ids }, {
      paid: Boolean(isAdmin) && paidChecks,
      onProgress: (done, total) => setChecking({ done, total }),
      stop: () => stopChecking.current,
    });
    setChecking(null);
    const words = checkSummary(run.results, isLeads ? 'lead' : 'company');
    if (words) toast.success(words);
    if (run.problem) toast.message(run.problem);
    await onImported?.();
  };

  const handleImport = async () => {
    if (!orgId) return;
    setBusy(true);
    try {
      let newIds: string[] = [];
      if (leadImport) {
        if (!leadImport.leads.length) throw new Error('No rows have a name, email or company to call the lead by');
        const leads = leadsToAdd;
        if (!leads.length) throw new Error('Every lead in this file is already in the CRM');
        const wanted = leads.flatMap((l) => (l.companyName ? [{ name: l.companyName, ...l.companyDetails }] : []));
        const ids = wanted.length
          ? await ensureCompaniesByName(orgId, workspaceId, wanted, user?.userId ?? null)
          : new Map<string, string>();
        newIds = await insertInBatches(leads.map((l) => ({
          ...l.record,
          company_id: l.companyName ? ids.get(companyKey(l.companyName)) ?? null : null,
        })));
        toast.success(
          companyLinks.linked
            ? `Imported ${plural(leads.length, 'lead', 'leads')}, linked to ${plural(companyLinks.total, 'company', 'companies')}`
            : `Imported ${plural(leads.length, 'lead', 'leads')}`,
        );
      } else if (companyImport) {
        if (!companyImport.records.length) throw new Error('No rows have a company name');
        for (let i = 0; i < companyImport.records.length; i += BATCH) {
          const added = await insertCompanyRows(companyImport.records.slice(i, i + BATCH));
          newIds.push(...added.map((c) => c.id));
        }
        toast.success(`Imported ${plural(companyImport.records.length, 'company', 'companies')}`);
      }
      await onImported?.();
      await checkImported(newIds);
      onOpenChange(false);
      reset();
    } catch (err) {
      toast.error(publicMessage(err, 'Import failed'));
    } finally {
      setBusy(false);
    }
  };

  const stepDescription = (() => {
    if (step === 1) return 'choose a file';
    if (step === 2) return 'check the columns';
    if (step === 3 && isLeads) return 'company, owner and category';
    return 'review and import';
  })();

  const isFinalStep = step === totalSteps;
  const goNext = () => { if (!isFinalStep) setStep((step + 1) as 1 | 2 | 3 | 4); };
  const goBack = () => {
    if (step === 1) onOpenChange(false);
    else setStep((step - 1) as 1 | 2 | 3 | 4);
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) reset(); }}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Import {label.plural}</DialogTitle>
          <DialogDescription>
            Step {step} of {totalSteps}: {stepDescription}
          </DialogDescription>
        </DialogHeader>

        {/* Progress */}
        <div className="flex items-center gap-2" aria-hidden>
          {Array.from({ length: totalSteps }, (_, i) => i + 1).map((n) => (
            <div key={n} className={cn('flex items-center gap-2', n < totalSteps && 'flex-1')}>
              <div className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular-nums',
                step === n ? 'border-foreground bg-foreground text-background'
                : step > n ? 'border-border bg-secondary text-foreground'
                : 'border-border text-muted-foreground',
              )}>
                {step > n ? <CheckCircle2 className="h-3.5 w-3.5" /> : n}
              </div>
              {n < totalSteps && (
                <div className={cn('h-1 flex-1 rounded-full', step > n ? 'bg-foreground/70' : 'bg-foreground/10')} />
              )}
            </div>
          ))}
        </div>

        {step === 1 && (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-input bg-surface-2 px-4 py-10 text-center transition-colors hover:bg-secondary"
            >
              <Upload className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium">Choose a CSV or Excel file</p>
              <p className="text-xs text-muted-foreground">
                The columns can be in any order and have any headings. They are matched to {label.singular} fields for you.
                From an Excel workbook the first sheet is read.
              </p>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f); e.currentTarget.value = ''; }}
            />
            <div className="rounded-lg border border-border p-4 text-sm">
              <p className="font-medium">What a file can hold</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {isLeads
                  ? 'Name (one column, or first and last apart), Email, Phone, Job title, Company and its details, Source, Category.'
                  : fields.map((f) => f.label + (f.required ? ' *' : '')).join(', ')}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {isLeads && 'Each lead is linked to the company in its row; a company that is not in the CRM yet is added. '}
                Any other column is kept as a custom field.
              </p>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm">
              <div className="flex min-w-0 items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate font-medium">{fileName}</span>
                <Badge variant="secondary" className="shrink-0 tabular-nums">{rows.length} rows</Badge>
              </div>
              <div className="flex items-center gap-2">
                {customCount > 0 && (
                  <Badge variant="outline" className="tabular-nums">
                    {customCount} custom
                  </Badge>
                )}
                <Badge variant={requiredOk ? 'secondary' : 'destructive'} className="tabular-nums">
                  {mappedCount} of {headers.length} matched
                </Badge>
              </div>
            </div>
            {repair.dropped && (
              <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-soft-foreground" role="status">
                This file&apos;s values were one column out of line with their headings: the heading
                “{repair.dropped}” had no values under it. It was removed and the rest lined up. Check the examples below.
              </p>
            )}
            <div className="max-h-[50vh] overflow-auto rounded-lg border border-border">
              <table className="w-full min-w-[36rem] text-left text-sm">
                <thead>
                  <tr className="h-10 border-b border-border bg-surface-2 text-xs text-muted-foreground">
                    <th scope="col" className="px-3 font-medium">Column in your file</th>
                    <th scope="col" className="px-3 font-medium">Example</th>
                    <th scope="col" className="px-3 font-medium">Goes into</th>
                  </tr>
                </thead>
                <tbody>
                  {headers.map((h) => (
                    <tr key={h} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                      <td className="px-3 py-2 font-medium">{h}</td>
                      <td className="max-w-[14rem] truncate px-3 py-2 text-muted-foreground">
                        {rows.find((r) => r[h]?.trim())?.[h] || '—'}
                      </td>
                      <td className="px-3 py-2">
                        <Select value={mapping[h] ?? SKIP} onValueChange={(v) => mapColumn(h, v)}>
                          <SelectTrigger className="w-64" aria-label={`Field for column ${h}`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value={SKIP}>Don't import</SelectItem>
                            {fields.map((f) => (
                              <SelectItem key={f.key} value={f.key}>{f.label}{f.required ? ' *' : ''}</SelectItem>
                            ))}
                            <SelectItem value={CUSTOM}>Keep as a custom field</SelectItem>
                          </SelectContent>
                        </Select>
                        {mapping[h] === CUSTOM && (
                          <div className="mt-1.5 flex items-center gap-2">
                            <span className="whitespace-nowrap text-xs text-muted-foreground">Save as</span>
                            <Input
                              value={customNames[h] ?? ''}
                              onChange={(e) => setCustomNames({ ...customNames, [h]: e.target.value })}
                              placeholder="team_size"
                              maxLength={40}
                              className="w-44"
                              aria-label={`Custom field name for column ${h}`}
                            />
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {repair.emptyColumns > 0 && (
              <p className="text-xs text-muted-foreground">
                {plural(repair.emptyColumns, 'column with nothing in it is', 'columns with nothing in them are')} not shown.
              </p>
            )}
            {isLeads && used.has('company') && !LEAD_PERSON_SOURCES.some((key) => used.has(key)) && (
              <p className="text-xs text-muted-foreground">
                This looks like a list of companies. Each row becomes a company and a lead named after it, linked together.
              </p>
            )}
            {isLeads && used.has('full_name') && (
              <p className="text-xs text-muted-foreground">
                A full name is split for you: “Elena Rossi” and “Rossi, Elena” both become first name Elena, last name Rossi.
              </p>
            )}
            {!requiredOk && (
              <p className="text-xs text-destructive">
                {isLeads
                  ? 'Match a column to Full name, First name, Email or Company to continue.'
                  : `Match a column to ${fields.filter((f) => f.required).map((f) => f.label).join(', ')} to continue.`}
              </p>
            )}
          </div>
        )}

        {step === 3 && isLeads && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="import-company">Company</Label>
              <Input
                id="import-company"
                list="import-companies"
                value={companyAll}
                onChange={(e) => setCompanyAll(e.target.value)}
                placeholder={companyFromFile ? 'Company for rows that have none (optional)' : 'One company for all these leads (optional)'}
                maxLength={120}
              />
              <datalist id="import-companies">
                {companies.map((c) => <option key={c.id} value={c.name} />)}
              </datalist>
              <p className="text-xs text-muted-foreground">
                {companyFromFile
                  ? 'Each lead is linked to the company in its row. A company that is not in the CRM yet is added.'
                  : 'Your file has no company column. Type a company to link every lead to it, or leave this empty.'}
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>Owner</Label>
              <Select value={ownerMode} onValueChange={(v) => setOwnerMode(v as ImportOwnerMode)}>
                <SelectTrigger aria-label="Owner of the imported leads"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="me">Me</SelectItem>
                  {team.length > 1 && <SelectItem value="team">Share between the team, in turn</SelectItem>}
                  <SelectItem value="none">Nobody yet</SelectItem>
                  {team.filter((m) => m.userId !== user?.userId).map((m) => (
                    <SelectItem key={m.userId} value={m.userId}>{m.displayName || m.email}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Every lead shows under All leads. A lead also shows under its owner&apos;s My leads.
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="import-category">Category</Label>
              <Input
                id="import-category"
                list="import-categories"
                value={categoryAll}
                onChange={(e) => setCategoryAll(e.target.value)}
                placeholder={categoryFromFile ? 'Category for rows that have none (optional)' : 'One category for all these leads (optional)'}
                maxLength={64}
              />
              <datalist id="import-categories">
                {existingCategories.map((c) => <option key={c} value={c} />)}
              </datalist>
              <p className="text-xs text-muted-foreground">
                A label to filter by later, such as Trade show or Warm intro.
              </p>
            </div>
          </div>
        )}

        {isFinalStep && (
          <div className="space-y-3">
            <div className="rounded-lg border border-border bg-surface-2 p-4">
              <p className="text-sm font-semibold">
                {plural(readyCount, label.singular, label.plural)} will be added
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                From <span className="font-medium text-foreground">{fileName}</span>.
                {skippedCount > 0 && (
                  <> {plural(skippedCount, 'row is', 'rows are')} left out: {isLeads ? 'no name, email or company' : 'no company name'}.</>
                )}
              </p>
              {isLeads && (
                <dl className="mt-3 grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
                  <dt className="text-muted-foreground">Company</dt>
                  <dd>
                    {companyLinks.linked === 0
                      ? 'Not linked to a company'
                      : `${plural(companyLinks.linked, 'lead', 'leads')} linked to ${plural(companyLinks.total, 'company', 'companies')}`}
                    {companyLinks.created > 0 && (
                      <span className="text-muted-foreground">
                        {' · '}{plural(companyLinks.created, 'new company', 'new companies')} will be created
                      </span>
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Owner</dt>
                  <dd className="first-letter:uppercase">{ownerSummary}</dd>
                  <dt className="text-muted-foreground">Category</dt>
                  <dd>
                    {categoryFromFile
                      ? `From your file${categoryAll.trim() ? `, otherwise ${categoryAll.trim()}` : ''}`
                      : categoryAll.trim() || 'None'}
                  </dd>
                </dl>
              )}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {Object.entries(mapping).filter(([, v]) => v && v !== SKIP).map(([h, v]) => {
                  const target = v === CUSTOM
                    ? `custom: ${toCustomKey(customNames[h] ?? h)}`
                    : fields.find((f) => f.key === v)?.label ?? v;
                  return (
                    <Badge key={h} variant={v === CUSTOM ? 'outline' : 'secondary'} className="font-normal">
                      {h} → {target}
                    </Badge>
                  );
                })}
              </div>
            </div>
            {isLeads ? (
              existingEmails === null ? (
                <p className="text-xs text-muted-foreground">
                  The leads already in the CRM could not be read, so duplicates are not checked this time.
                </p>
              ) : duplicateCount > 0 ? (
                <label className="flex items-start gap-2 rounded-lg border border-border px-3 py-2.5 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-primary"
                    checked={skipExisting}
                    onChange={(e) => setSkipExisting(e.target.checked)}
                    disabled={busy}
                  />
                  <span>
                    Leave out {plural(duplicateCount, 'lead that is', 'leads that are')} already in the CRM or repeated in this file
                    <span className="block text-xs text-muted-foreground">Matched by email address. Untick to add them again anyway.</span>
                  </span>
                </label>
              ) : (
                <p className="text-xs text-muted-foreground">No lead in this file is already in the CRM (checked by email address).</p>
              )
            ) : (
              <p className="text-xs text-muted-foreground">
                Duplicates are not checked: a {label.singular} that is already in the CRM is added again.
              </p>
            )}
            {checking ? (
              <div role="status" className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2.5 text-sm">
                <p className="font-medium">
                  Checking emails and phone numbers: <span className="tabular-nums">{checking.done} of {checking.total}</span>
                </p>
                <div className="h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none"
                    style={{ width: `${checking.total ? Math.round((checking.done / checking.total) * 100) : 0}%` }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Your {label.plural} are in the CRM already. You can stop here: the rest can be checked later from the list.
                </p>
                <Button variant="outline" size="sm" className="self-start" onClick={() => { stopChecking.current = true; }}>
                  Stop checking
                </Button>
              </div>
            ) : (
              <CheckChoice
                workspaceId={workspaceId} value={paidChecks} onChange={setPaidChecks} disabled={busy}
                emails={importCounts.emails} phones={importCounts.phones}
              />
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
          <Button variant="ghost" onClick={goBack} disabled={busy}>
            <ArrowLeft aria-hidden />
            {step === 1 ? 'Cancel' : 'Back'}
          </Button>
          {!isFinalStep ? (
            <Button disabled={step === 1 || (step === 2 && !requiredOk)} onClick={goNext}>
              Next
              <ArrowRight aria-hidden />
            </Button>
          ) : (
            <Button disabled={busy || readyCount === 0} onClick={handleImport}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Import {plural(readyCount, label.singular, label.plural)}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default CsvImportWizard;
