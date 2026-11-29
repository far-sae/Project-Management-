// Find leads with People Data Labs. A search shows the people with their
// details, so it is paid for when it runs (one credit for each person shown):
// it says the most it can cost and asks first. Leads already in the workspace
// are left out of the search, so they are not paid for again. Emails are
// checked with MillionVerifier, and only real ones are added (catch-all ones
// when asked), each lead saying where it came from and what the check found.
import React, { useMemo, useState } from 'react';
import { Download, Loader2, MailCheck, UserPlus, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useCrmContacts } from '@/hooks/useCrmHub';
import { CATEGORY_MAX } from '@/lib/crmCategories';
import { companyKey } from '@/lib/crmImport';
import { downloadCSV, toCSV } from '@/lib/csv';
import { EMPTY_FORM, activeFilters, filtersToForm, formToFilters, isEmptySearch, withoutFilter, type FilterForm } from '@/lib/findLeadsForm';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { errorSentence, searchPdl, verifyProspectEmails } from '@/services/prospects/client';
import { ensureCompaniesByName } from '@/services/supabase/crmHub/companies';
import { createContact, listLeadEmails } from '@/services/supabase/crmHub/contacts';
import { AiAssist } from '@/components/crmHub/findLeads/AiAssist';
import { FilterPanel } from '@/components/crmHub/findLeads/FilterPanel';
import { SavedSearches } from '@/components/crmHub/findLeads/SavedSearches';
import { StatusPill } from '@/components/common/StatusPill';
import { StatStrip } from '@/components/common/StatStrip';
import { ExampleSearches, Initials, QuickSearch, SelectionBar, SourceBar } from '@/components/crmHub/findLeads/LeadsChrome';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PDL_ID_FIELD, PDL_SOURCE, pdlLeadOf } from '../../../../api/_prospect/shared/lead';
import type { EmailCheck, ProspectFilters, RevealedPerson } from '../../../../api/_prospect/shared/types';

const BOX = 'rounded-lg border border-border bg-card';
const NO_FILTER = 'Add at least one thing to search by: a job title, a place, a company or a keyword.';
/** How many people one search may show (each costs a credit). */
const SIZES = [10, 25, 50, 100];
/** How many lead emails a search may leave out. */
const EXCLUDE_MAX = 1000;
/** How many emails one check request may carry. */
const CHECK_BATCH = 100;

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const fullName = (p: RevealedPerson): string => [p.firstName, p.lastName].filter(Boolean).join(' ') || p.email || 'Unknown';
const placeOf = (p: RevealedPerson): string => [p.city, p.country].filter(Boolean).join(', ');

const CHECK_PILL: Record<EmailCheck, { tone: 'success' | 'warning' | 'neutral' | 'danger'; text: string; hint: string }> = {
  valid: { tone: 'success', text: 'Valid', hint: 'The mailbox exists.' },
  catch_all: { tone: 'warning', text: 'Catch-all', hint: 'The company takes mail for any address, so this one may not exist.' },
  unknown: { tone: 'neutral', text: 'Unknown', hint: 'The check could not tell. Try again later.' },
  invalid: { tone: 'danger', text: 'Invalid', hint: 'The mailbox does not exist. Writing to it would bounce.' },
  disposable: { tone: 'danger', text: 'Disposable', hint: 'A throw-away address.' },
};

interface Props {
  workspaceId: string;
  organizationId: string;
  /** Emails can be checked (MillionVerifier). */
  verify: boolean;
}

export const PdlLeads: React.FC<Props> = ({ workspaceId, organizationId, verify }) => {
  const { user } = useAuth();
  const { items: leads, refresh: refreshLeads } = useCrmContacts();

  const [form, setForm] = useState<FilterForm>(EMPTY_FORM);
  const [problem, setProblem] = useState<string | null>(null);
  const [perPage, setPerPage] = useState(25);
  const [asking, setAsking] = useState(false);
  const [searching, setSearching] = useState(false);
  /** The filters of the people on screen, so "load more" goes on with the same search. */
  const [asked, setAsked] = useState<ProspectFilters | null>(null);
  const [people, setPeople] = useState<RevealedPerson[] | null>(null);
  const [total, setTotal] = useState(0);
  const [nextToken, setNextToken] = useState<string | null>(null);
  const [credits, setCredits] = useState(0);
  const [chosen, setChosen] = useState<string[]>([]);
  const [checks, setChecks] = useState<Map<string, EmailCheck>>(() => new Map());
  const [checking, setChecking] = useState(false);
  const [confirmAdd, setConfirmAdd] = useState(false);
  const [adding, setAdding] = useState(false);
  const [category, setCategory] = useState('');
  const [alsoCatchAll, setAlsoCatchAll] = useState(false);
  const [added, setAdded] = useState<Set<string>>(() => new Set());

  const filtersNow = useMemo(() => formToFilters(form), [form]);
  const on = useMemo(() => activeFilters(form), [form]);
  const nothingToSearch = isEmptySearch(filtersNow);

  // Who is a lead already: by email, and by the People Data Labs person they were found as.
  const known = useMemo(() => {
    const emails = new Set<string>();
    const ids = new Set<string>();
    for (const lead of leads as Array<{ email?: string | null; customFields?: Record<string, string> | null }>) {
      const email = lead.email?.trim().toLowerCase();
      if (email) emails.add(email);
      const id = lead.customFields?.[PDL_ID_FIELD]?.trim();
      if (id) ids.add(id);
    }
    return { emails, ids };
  }, [leads]);
  const isLead = (p: RevealedPerson): boolean => known.ids.has(p.id) || (p.email !== '' && known.emails.has(p.email.toLowerCase()));
  const shown = people ?? [];
  const choosable = shown.filter((p) => !isLead(p) && !added.has(p.id) && p.email !== '');
  const allChosen = choosable.length > 0 && choosable.every((p) => chosen.includes(p.id));
  const knownCategories = useMemo(
    () => [...new Set(leads.map((lead) => ((lead as { category?: string | null }).category ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [leads],
  );

  const run = async (filters: ProspectFilters, token: string | null) => {
    setSearching(true);
    try {
      const answer = await searchPdl(workspaceId, filters, { perPage, nextToken: token, excludeEmails: [...known.emails].slice(0, EXCLUDE_MAX) });
      const found = answer.found ?? [];
      setPeople((old) => (token && old ? [...old, ...found.filter((p) => !old.some((o) => o.id === p.id))] : found));
      if (!token) setChosen([]);
      setTotal(answer.total);
      setNextToken(answer.nextToken ?? null);
      setCredits((n) => n + (answer.credits ?? found.length));
      setAsked(filters);
    } catch (err) {
      toast.error(errorSentence(err));
    } finally {
      setSearching(false);
    }
  };

  const askToSearch = () => {
    if (nothingToSearch) { setProblem(NO_FILTER); return; }
    setProblem(null);
    setAsking(true);
  };

  /** Checks emails that have not been checked yet; returns every check known after it. */
  const check = async (list: RevealedPerson[]): Promise<Map<string, EmailCheck>> => {
    const next = new Map(checks);
    const todo = [...new Set(list.map((p) => p.email.toLowerCase()).filter((e) => e && !next.has(e)))];
    for (let i = 0; i < todo.length; i += CHECK_BATCH) {
      const answer = await verifyProspectEmails(workspaceId, todo.slice(i, i + CHECK_BATCH));
      for (const r of answer.results) next.set(r.email.toLowerCase(), r.status);
    }
    setChecks(next);
    return next;
  };

  const checkChosen = async () => {
    const list = shown.filter((p) => (chosen.length ? chosen.includes(p.id) : true) && p.email !== '');
    setChecking(true);
    try {
      const after = await check(list);
      const good = list.filter((p) => after.get(p.email.toLowerCase()) === 'valid').length;
      toast.success(`${plural(list.length, 'email', 'emails')} checked: ${good} valid.`);
    } catch (err) {
      toast.error(errorSentence(err));
    } finally {
      setChecking(false);
    }
  };

  const add = async () => {
    setConfirmAdd(false);
    setAdding(true);
    try {
      const picked = shown.filter((p) => chosen.includes(p.id) && p.email !== '');
      const results = verify ? await check(picked) : new Map<string, EmailCheck>();
      const statusOf = (p: RevealedPerson): string => (verify ? results.get(p.email.toLowerCase()) ?? 'unknown' : 'not checked');
      const safe = (p: RevealedPerson): boolean => {
        if (!verify) return true;
        const s = statusOf(p);
        return s === 'valid' || (alsoCatchAll && s === 'catch_all');
      };
      const existing = new Set((await listLeadEmails(organizationId, workspaceId)).map((e) => e.trim().toLowerCase()));
      const fresh = picked.filter((p) => safe(p) && !existing.has(p.email.toLowerCase()));
      const today = new Date().toISOString().slice(0, 10);
      const made = fresh.map((p) => pdlLeadOf(p, statusOf(p), today));
      const companies = made.flatMap((lead) => (lead.company ? [lead.company] : []));
      const companyIds = companies.length ? await ensureCompaniesByName(organizationId, workspaceId, companies, user?.userId ?? null) : new Map<string, string>();
      let count = 0;
      for (const lead of made) {
        await createContact({
          organizationId, workspaceId, firstName: lead.firstName, lastName: lead.lastName, email: lead.email, phone: lead.phone, jobTitle: lead.jobTitle,
          companyId: lead.company ? companyIds.get(companyKey(lead.company.name)) ?? null : null,
          source: PDL_SOURCE, customFields: lead.customFields,
          ...(category.trim() ? { category: category.trim().slice(0, CATEGORY_MAX) } : {}),
        }, user?.userId ?? null);
        count += 1;
      }
      const left = chosen.length - count;
      setAdded((old) => new Set([...old, ...fresh.map((p) => p.id)]));
      setChosen([]);
      toast.success(`Added ${plural(count, 'lead', 'leads')}.${left > 0 ? ` ${left} ${left === 1 ? 'was' : 'were'} left out: ${left === 1 ? 'its' : 'their'} email is not safe to write to.` : ''}`);
      void refreshLeads();
    } catch (err) {
      toast.error(err instanceof Error && err.name === 'ProspectError' ? errorSentence(err) : publicMessage(err, 'The leads could not be added. Please try again.'));
    } finally {
      setAdding(false);
    }
  };

  const downloadFound = () => {
    const rows = shown.map((p) => ({
      'First name': p.firstName, 'Last name': p.lastName, 'Job title': p.title, Company: p.company?.name ?? '', 'Company website': p.company?.website ?? '',
      'Company size': p.company?.sizeRange ?? '', Email: p.email, 'Email check': checks.get(p.email.toLowerCase()) ?? '', Phone: p.phone ?? '',
      LinkedIn: p.linkedinUrl, City: p.city, Region: p.state, Country: p.country,
    }));
    downloadCSV(`leads-found-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(rows));
  };

  const notice = (text: React.ReactNode) => (
    <div className={cn(BOX, 'flex flex-col items-center gap-2 border-dashed px-4 py-12 text-center')}>
      <Users className="h-5 w-5 text-muted-foreground" aria-hidden />
      <p className="max-w-xl text-sm text-muted-foreground">{text}</p>
    </div>
  );

  return (
    <>
      <SourceBar source="pdl" verify={verify} credits={credits} />
      <QuickSearch
        form={form} onChange={(patch) => setForm((old) => ({ ...old, ...patch }))} onSearch={askToSearch} searching={searching} source="pdl"
        ai={<AiAssist bare workspaceId={workspaceId} onFilled={(filters) => { setForm(filtersToForm(filters)); setProblem(null); }} />}
      />
      {!verify && (
        <p role="status" className={cn(BOX, 'px-4 py-3 text-sm text-muted-foreground')}>
          Emails are not checked yet. Set up MillionVerifier so only real emails are added and your mailboxes do not bounce.
        </p>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-4 lg:sticky lg:top-0 lg:max-h-[calc(100vh-1.5rem)] lg:overflow-y-auto lg:pr-1">
          <SavedSearches organizationId={organizationId} workspaceId={workspaceId} current={nothingToSearch ? null : filtersNow} onLoad={(filters) => { setForm(filtersToForm(filters)); setProblem(null); }} />
          <FilterPanel
            source="pdl" form={form} onChange={(patch) => setForm((old) => ({ ...old, ...patch }))}
            withPhones={false} onWithPhones={() => undefined}
            onSearch={askToSearch} onClear={() => { setForm(EMPTY_FORM); setProblem(null); }} searching={searching} problem={problem}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {on.length > 0 && (
            <ul aria-label="Filters that are on" className="flex flex-wrap gap-1.5">
              {on.map((filter) => (
                <li key={`${filter.field}:${filter.value ?? ''}`}>
                  <button
                    type="button" onClick={() => setForm((old) => withoutFilter(old, filter))} aria-label={`Remove ${filter.text}`}
                    className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card pl-2.5 pr-1.5 text-xs text-foreground transition-colors hover:bg-foreground/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {filter.text}<X className="h-3 w-3 text-muted-foreground" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {problem && !people && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          {!people && <ExampleSearches onPick={(patch) => { setForm({ ...EMPTY_FORM, ...patch }); setProblem(null); }} />}
          {people && shown.length === 0 && notice('Nobody new matches. Try fewer or wider filters.')}
          {people && shown.length > 0 && (
            <section className="flex flex-col gap-3" aria-label="People found">
              <StatStrip
                items={[
                  { label: 'People found', value: total.toLocaleString('en-GB') },
                  { label: 'Shown', value: String(shown.length) },
                  { label: 'With a mobile', value: String(shown.filter((p) => p.phone).length) },
                  {
                    label: 'Emails checked',
                    value: String(shown.filter((p) => checks.has(p.email.toLowerCase())).length),
                    note: `${shown.filter((p) => checks.get(p.email.toLowerCase()) === 'valid').length} valid`,
                  },
                ]}
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">{plural(total, 'person', 'people')} found</span>
                  {' · '}{shown.length.toLocaleString('en-GB')} shown
                </p>
                <Button variant="outline" size="sm" onClick={downloadFound}><Download aria-hidden /> Download CSV</Button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-border bg-card">
                <table className="w-full min-w-[60rem] text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                      <th scope="col" className="w-10 px-3 py-2">
                        <input
                          type="checkbox" className="h-4 w-4 accent-primary" aria-label="Choose everyone shown"
                          checked={allChosen} disabled={choosable.length === 0}
                          onChange={(e) => setChosen(e.target.checked ? choosable.map((p) => p.id) : [])}
                        />
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">Name</th>
                      <th scope="col" className="px-3 py-2 font-medium">Job title</th>
                      <th scope="col" className="px-3 py-2 font-medium">Company</th>
                      <th scope="col" className="px-3 py-2 font-medium">Place</th>
                      <th scope="col" className="px-3 py-2 font-medium">Email</th>
                      <th scope="col" className="px-3 py-2 font-medium">Phone</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => {
                      const name = fullName(p);
                      const lead = isLead(p);
                      const done = added.has(p.id);
                      const status = checks.get(p.email.toLowerCase());
                      return (
                        <tr key={p.id} className={cn('border-b border-border align-top last:border-b-0 hover:bg-muted/40', chosen.includes(p.id) && 'bg-primary/[0.04]')}>
                          <td className="px-3 py-2">
                            {!lead && !done && p.email !== '' && (
                              <input
                                type="checkbox" className="h-4 w-4 accent-primary" aria-label={`Choose ${name}`} checked={chosen.includes(p.id)}
                                onChange={(e) => setChosen((old) => (e.target.checked ? [...old, p.id] : old.filter((v) => v !== p.id)))}
                              />
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <span className="flex items-center gap-2.5">
                              <Initials name={name} />
                              <span className="font-medium text-foreground">{name}</span>
                              {p.linkedinUrl && (
                                <a
                                  href={p.linkedinUrl} target="_blank" rel="noopener noreferrer" aria-label={`LinkedIn of ${name}`}
                                  className="inline-flex h-5 w-5 items-center justify-center rounded bg-[#0a66c2] text-[10px] font-bold text-white hover:opacity-90"
                                >
                                  in
                                </a>
                              )}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">{p.title || '—'}</td>
                          <td className="px-3 py-2 text-muted-foreground">
                            <span className="block text-foreground">{p.company?.name || '—'}</span>
                            {(p.company?.website || p.company?.sizeRange) && (
                              <span className="block text-xs">{[p.company?.website, p.company?.sizeRange && `${p.company.sizeRange} people`].filter(Boolean).join(' · ')}</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">{placeOf(p) || '—'}</td>
                          <td className="px-3 py-2">
                            {done ? <StatusPill tone="success">Added</StatusPill>
                              : lead ? <StatusPill tone="neutral">Already a lead</StatusPill>
                                : p.email ? (
                                  <span className="flex flex-col items-start gap-1">
                                    <span className="break-all text-foreground">{p.email}</span>
                                    {status && <span title={CHECK_PILL[status].hint}><StatusPill tone={CHECK_PILL[status].tone}>{CHECK_PILL[status].text}</StatusPill></span>}
                                  </span>
                                ) : <span className="text-muted-foreground">No email</span>}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{p.phone || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <SelectionBar count={chosen.length} onClear={() => setChosen([])}>
                {verify && (
                  <Button variant="outline" size="sm" disabled={checking || choosable.length === 0} onClick={() => void checkChosen()}>
                    {checking ? <Loader2 className="animate-spin" aria-hidden /> : <MailCheck aria-hidden />} Check emails
                  </Button>
                )}
                <Button size="sm" disabled={adding || chosen.length === 0} onClick={() => setConfirmAdd(true)}>
                  {adding ? <Loader2 className="animate-spin" aria-hidden /> : <UserPlus aria-hidden />}
                  {chosen.length ? `Add ${chosen.length} to leads` : 'Add to leads'}
                </Button>
              </SelectionBar>
              {nextToken && asked && (
                <div className="flex justify-center">
                  <Button variant="outline" disabled={searching} onClick={() => void run(asked, nextToken)}>
                    {searching && <Loader2 className="animate-spin" aria-hidden />}
                    Load {perPage} more (up to {plural(perPage, 'credit', 'credits')})
                  </Button>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Search People Data Labs?</AlertDialogTitle>
            <AlertDialogDescription>
              This search uses up to {plural(perPage, 'People Data Labs credit', 'People Data Labs credits')}: one for each person shown,
              with their email, phone and LinkedIn. Leads already in this workspace are left out, so they are not paid for again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="pdl-per-page">People to show</Label>
            <select
              id="pdl-per-page" value={perPage} onChange={(e) => setPerPage(Number(e.target.value))}
              className="h-11 w-full rounded-md border border-input bg-background px-2 text-sm md:h-9"
            >
              {SIZES.map((n) => <option key={n} value={n}>{n} (up to {n} credits)</option>)}
            </select>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setAsking(false); void run(filtersNow, null); }}>Search</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmAdd} onOpenChange={setConfirmAdd}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Add {plural(chosen.length, 'person', 'people')} as leads?</AlertDialogTitle>
            <AlertDialogDescription>
              {verify
                ? 'Each email is checked first (1 MillionVerifier credit each, unless it was checked already). Only real emails are added, so your mailboxes do not bounce.'
                : 'Emails are not checked: MillionVerifier is not set up.'}
              {' '}Anybody who is a lead already is not added again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {verify && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={alsoCatchAll} onChange={(e) => setAlsoCatchAll(e.target.checked)} />
              <span>
                Also add catch-all emails
                <span className="block text-xs text-muted-foreground">The company takes mail for any address, so these may not exist. They are marked, so you can send to them apart and slowly.</span>
              </span>
            </label>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="pdl-category">Category for these leads (optional)</Label>
            <Input
              id="pdl-category" list="pdl-categories" autoComplete="off" maxLength={CATEGORY_MAX}
              placeholder="For example Dentists, London" value={category} onChange={(e) => setCategory(e.target.value)}
            />
            <datalist id="pdl-categories">{knownCategories.map((name) => <option key={name} value={name} />)}</datalist>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void add()}>Add leads</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default PdlLeads;
