// Find leads with People Data Labs. A search shows the people with their
// details, so it is paid for when it runs (one credit for each person shown):
// it says the most it can cost and asks first. People already in the workspace
// (CRM leads and Email prospects alike) are left out of the search, so they
// are not paid for again. Every email is checked (our own check, and
// MillionVerifier too when it is set up), and only the ones that pass are
// added (catch-all ones when asked), each saying where it came from and what
// the check found. They are added as prospects of the Email page, not as CRM
// leads (migration 235): "Move to CRM" there makes one a lead.
//
// Phone numbers can be checked too (1 credit each, when the switch is on):
// real or not, and mobile, landline or internet. A number that is not real is
// not saved with the person; the person is still added, with their email.
import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { checkProspectPhones, errorSentence, searchPdl, verifyProspectEmails } from '@/services/prospects/client';
import { isOutOfCredits } from '@/lib/outOfCredits';
import { OutOfCreditsHint } from '@/components/credits/OutOfCreditsHint';
import { SetupHint } from '@/components/common/SetupHint';
import { PhoneCheckBadge } from '@/components/crmHub/PhoneCheck';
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
import { PHONE_CHECK_COLUMN, PHONE_CHECK_MAX, phoneBadge, type CheckedPhone } from '../../../../api/_prospect/shared/phone';
import { usePartOpen } from '@/hooks/usePartOpen';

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
  domain_ok: { tone: 'success', text: 'Domain OK', hint: 'Written right, and the company takes mail. The mailbox itself was not checked.' },
  catch_all: { tone: 'warning', text: 'Catch-all', hint: 'The company takes mail for any address, so this one may not exist.' },
  unknown: { tone: 'neutral', text: 'Unknown', hint: 'The check could not tell. Try again later.' },
  invalid: { tone: 'danger', text: 'Invalid', hint: 'The mailbox does not exist. Writing to it would bounce.' },
  disposable: { tone: 'danger', text: 'Disposable', hint: 'A throw-away address.' },
};

interface Props {
  workspaceId: string;
  organizationId: string;
  /** MillionVerifier checks each mailbox too, after our own check. */
  deepVerify: boolean;
  /** Phone numbers can be checked from here (1 credit each). */
  phoneCheck?: boolean;
  /** Why they cannot, for the people who run the site only. */
  phoneProblem?: string | null;
  /** Filters to put in the form (a buyer group opened in the search). `at` tells one time from the next. Nothing is searched. */
  incoming?: { filters: ProspectFilters; at: number } | null;
  /** Goes up when saved searches were added elsewhere (buyer groups): the list is read again. */
  savedKey?: number;
}

export const PdlLeads: React.FC<Props> = ({ workspaceId, organizationId, deepVerify, phoneCheck = false, phoneProblem = null, incoming = null, savedKey = 0 }) => {
  const { user } = useAuth();
  // Leads and prospects alike: "already added" means either.
  const { items: leads, refresh: refreshLeads } = useCrmContacts('all');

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
  /** Check the phone numbers of the people shown (1 credit each). Off until switched on. */
  const [phonesOn, setPhonesOn] = useState(false);
  /** What the check found, by the number as it is written. */
  const [phoneChecks, setPhoneChecks] = useState<Map<string, CheckedPhone>>(() => new Map());
  const [checkingPhones, setCheckingPhones] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  /** Numbers already sent once while the switch is on, so a failure is not tried again and again. */
  const triedPhones = useRef<Set<string>>(new Set());
  /** The saved search whose filters are in the form, and the one the people on screen were found with (for the Results view). */
  const [openSearch, setOpenSearch] = useState<string | null>(null);
  const [foundWith, setFoundWith] = useState<string | null>(null);
  /** The last answer came without email addresses: the data provider's plan hides them. Nobody can be added, and nothing was charged. */
  const [contactHidden, setContactHidden] = useState(false);

  // A buyer group opened in the search: its filters go in the form. The person presses Search.
  const incomingAt = incoming?.at ?? 0;
  useEffect(() => {
    if (!incoming) return;
    setForm(filtersToForm(incoming.filters));
    setProblem(null);
    // These filters are of no saved search yet: what they find is not counted for the one that was open.
    setOpenSearch(null);
    // Only when another group arrives, not each time the page draws again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingAt]);

  const filtersNow = useMemo(() => formToFilters(form), [form]);
  const on = useMemo(() => activeFilters(form), [form]);
  const nothingToSearch = isEmptySearch(filtersNow);

  // Who is added already (a lead or a prospect): by email, and by the People Data Labs person they were found as.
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
    // More of the same people belong to the search the first ones were found with.
    const from = token ? foundWith : openSearch;
    try {
      const answer = await searchPdl(workspaceId, filters, { perPage, nextToken: token, excludeEmails: [...known.emails].slice(0, EXCLUDE_MAX), ...(from ? { searchId: from } : {}) });
      setFoundWith(from);
      const found = answer.found ?? [];
      setPeople((old) => (token && old ? [...old, ...found.filter((p) => !old.some((o) => o.id === p.id))] : found));
      if (!token) setChosen([]);
      setTotal(answer.total);
      setContactHidden(answer.contactHidden === true);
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

  /** Checks these phone numbers (each different one once); returns what was found. Throws with the server's sentence. */
  const checkPhoneNumbers = async (numbers: string[]): Promise<Map<string, CheckedPhone>> => {
    const got = new Map<string, CheckedPhone>();
    const todo = [...new Set(numbers.filter(Boolean))];
    for (let i = 0; i < todo.length; i += PHONE_CHECK_MAX) {
      const answer = await checkProspectPhones(workspaceId, todo.slice(i, i + PHONE_CHECK_MAX));
      for (const r of answer.results) if (r.checkedAt || r.e164 === null) got.set(r.number, r);
    }
    setPhoneChecks((old) => new Map([...old, ...got]));
    return got;
  };

  // While the switch is on, the numbers of the people shown are checked as they come.
  useEffect(() => {
    if (!phonesOn || !phoneCheck || !people) return;
    const todo = [...new Set(people.map((p) => p.phone ?? '').filter((n) => n && !phoneChecks.has(n) && !triedPhones.current.has(n)))];
    if (todo.length === 0) return;
    for (const n of todo) triedPhones.current.add(n);
    let alive = true;
    setCheckingPhones(true);
    setPhoneError(null);
    checkPhoneNumbers(todo)
      .catch((err) => {
        if (!alive) return;
        const sentence = errorSentence(err);
        setPhoneError(sentence);
        // Out of credits: the switch goes off, so nothing more is tried.
        if (isOutOfCredits(sentence)) setPhonesOn(false);
      })
      .finally(() => { if (alive) setCheckingPhones(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phonesOn, phoneCheck, people]);

  const switchPhones = (on: boolean) => {
    triedPhones.current = new Set();
    setPhoneError(null);
    setPhonesOn(on);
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
      const results = await check(picked);
      const statusOf = (p: RevealedPerson): string => results.get(p.email.toLowerCase()) ?? 'unknown';
      const safe = (p: RevealedPerson): boolean => {
        const s = statusOf(p);
        return s === 'valid' || s === 'domain_ok' || (alsoCatchAll && s === 'catch_all');
      };
      const existing = new Set((await listLeadEmails(organizationId, workspaceId)).map((e) => e.trim().toLowerCase()));
      const fresh = picked.filter((p) => safe(p) && !existing.has(p.email.toLowerCase()));
      // With the switch on, the numbers not checked yet are checked first. If that fails, the people are added unchecked.
      const phonesNow = new Map(phoneChecks);
      let phonesSkipped: string | null = null;
      if (phonesOn && phoneCheck) {
        const todo = fresh.map((p) => p.phone ?? '').filter((n) => n && !phonesNow.has(n));
        if (todo.length) {
          try {
            for (const [n, r] of await checkPhoneNumbers(todo)) phonesNow.set(n, r);
          } catch (err) {
            phonesSkipped = errorSentence(err);
          }
        }
      }
      const phoneOf = (p: RevealedPerson): CheckedPhone | null => (p.phone ? phonesNow.get(p.phone) ?? null : null);
      // A number that is not real is not saved: the person is, with their email.
      const notReal = (p: RevealedPerson): boolean => phoneOf(p)?.status === 'invalid';
      const today = new Date().toISOString().slice(0, 10);
      const made = fresh.map((p) => pdlLeadOf(notReal(p) ? { ...p, phone: '' } : p, statusOf(p), today));
      const companies = made.flatMap((lead) => (lead.company ? [lead.company] : []));
      const companyIds = companies.length ? await ensureCompaniesByName(organizationId, workspaceId, companies, user?.userId ?? null) : new Map<string, string>();
      let count = 0;
      for (const [i, lead] of made.entries()) {
        const phoneResult = notReal(fresh[i]) ? null : phoneOf(fresh[i]);
        await createContact({
          organizationId, workspaceId, firstName: lead.firstName, lastName: lead.lastName, email: lead.email, phone: lead.phone, jobTitle: lead.jobTitle,
          companyId: lead.company ? companyIds.get(companyKey(lead.company.name)) ?? null : null,
          source: PDL_SOURCE, customFields: lead.customFields, isProspect: true,
          ...(phoneResult?.checkedAt ? { phoneCheck: phoneResult } : {}),
          ...(category.trim() ? { category: category.trim().slice(0, CATEGORY_MAX) } : {}),
          ...(foundWith ? { leadSearchId: foundWith } : {}),
        }, user?.userId ?? null);
        count += 1;
      }
      const left = chosen.length - count;
      setAdded((old) => new Set([...old, ...fresh.map((p) => p.id)]));
      setChosen([]);
      const dropped = fresh.filter(notReal).length;
      toast.success(`Added ${plural(count, 'person', 'people')} to Email prospects.${left > 0 ? ` ${left} ${left === 1 ? 'was' : 'were'} left out: ${left === 1 ? 'its' : 'their'} email is not safe to write to.` : ''}${dropped > 0 ? ` ${plural(dropped, 'phone number was', 'phone numbers were')} not real and ${dropped === 1 ? 'was' : 'were'} not saved.` : ''}`);
      if (phonesSkipped) toast.error(`The phone numbers were not checked. ${phonesSkipped}`);
      void refreshLeads();
    } catch (err) {
      toast.error(err instanceof Error && err.name === 'ProspectError' ? errorSentence(err) : publicMessage(err, 'The people could not be added. Please try again.'));
    } finally {
      setAdding(false);
    }
  };

  const mayExport = usePartOpen()('action_export'); // the owner can close Export and download for one person
  const downloadFound = () => {
    const rows = shown.map((p) => ({
      'First name': p.firstName, 'Last name': p.lastName, 'Job title': p.title, Company: p.company?.name ?? '', 'Company website': p.company?.website ?? '',
      'Company size': p.company?.sizeRange ?? '', Email: p.email, 'Email check': checks.get(p.email.toLowerCase()) ?? '', Phone: p.phone ?? '',
      [PHONE_CHECK_COLUMN]: p.phone && phoneChecks.has(p.phone) ? phoneBadge(phoneChecks.get(p.phone)).text : '',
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
      <SourceBar source="pdl" verify deepVerify={deepVerify} credits={credits} />
      <QuickSearch
        form={form} onChange={(patch) => setForm((old) => ({ ...old, ...patch }))} onSearch={askToSearch} searching={searching} source="pdl"
        ai={<AiAssist bare workspaceId={workspaceId} onFilled={(filters) => { setForm(filtersToForm(filters)); setProblem(null); setOpenSearch(null); }} />}
      />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-4 lg:sticky lg:top-[var(--crm-bar,0px)] lg:max-h-[calc(100vh_-_1.5rem_-_var(--crm-bar,0px))] lg:overflow-y-auto lg:pr-1">
          <SavedSearches
            organizationId={organizationId} workspaceId={workspaceId} phoneCheck={phoneCheck} current={nothingToSearch ? null : filtersNow}
            onLoad={(filters) => { setForm(filtersToForm(filters)); setProblem(null); }} onOpen={setOpenSearch} refreshKey={savedKey}
          />
          <FilterPanel
            source="pdl" form={form} onChange={(patch) => setForm((old) => ({ ...old, ...patch }))}
            onSearch={askToSearch} onClear={() => { setForm(EMPTY_FORM); setProblem(null); setOpenSearch(null); }} searching={searching} problem={problem}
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

          {phoneCheck ? (
            <div className={cn(BOX, 'flex flex-col gap-1 px-4 py-3')}>
              <label className="flex items-start gap-2 text-sm text-foreground">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={phonesOn} onChange={(e) => switchPhones(e.target.checked)} />
                <span className="min-w-0">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    Check phone numbers (1 credit each)
                    {checkingPhones && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-label="Checking phone numbers" />}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    Shows if each number is real, and if it is a mobile, a landline or an internet number. A number that is not real is not saved. A number checked in the last 30 days is free.
                  </span>
                </span>
              </label>
              {phoneError && (
                <div className="flex flex-col gap-0.5 pl-6">
                  <p role="alert" className="text-xs text-destructive">{phoneError}</p>
                  <OutOfCreditsHint message={phoneError} className="text-xs" />
                </div>
              )}
            </div>
          ) : phoneProblem ? (
            <p className="text-xs text-muted-foreground"><SetupHint other={null}>{phoneProblem}</SetupHint></p>
          ) : null}

          {!people && <ExampleSearches onPick={(patch) => { setForm({ ...EMPTY_FORM, ...patch }); setProblem(null); setOpenSearch(null); }} />}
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
                {mayExport && <Button variant="outline" size="sm" onClick={downloadFound}><Download aria-hidden /> Download CSV</Button>}
              </div>

              {contactHidden && (
                <p role="status" aria-label="Email addresses are hidden" className="rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning-soft-foreground">
                  <span className="font-medium">Email addresses are not available right now, so these people cannot be added.</span>{' '}
                  You were not charged for this search.{' '}
                  <SetupHint other={null}>
                    The account that finds the leads is on a free plan, which answers only yes or no where an email or a phone number would be.
                    Move that account to a plan with contact data, then search again.
                  </SetupHint>
                </p>
              )}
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
                        <tr key={p.id} className={cn('border-b border-border align-middle last:border-b-0 hover:bg-muted/40', chosen.includes(p.id) && 'bg-primary/[0.04]')}>
                          <td className="px-3 py-2">
                            {!lead && !done && (p.email !== '' ? (
                              <input
                                type="checkbox" className="h-4 w-4 accent-primary" aria-label={`Choose ${name}`} checked={chosen.includes(p.id)}
                                onChange={(e) => setChosen((old) => (e.target.checked ? [...old, p.id] : old.filter((v) => v !== p.id)))}
                              />
                            ) : (
                              // Nobody can be added without an email: the box is there, greyed out, and says why.
                              <input type="checkbox" className="h-4 w-4 cursor-not-allowed opacity-40" disabled aria-label={`${name} has no email and cannot be added`} title="No email, so this person cannot be added" />
                            ))}
                          </td>
                          <td className="px-3 py-2">
                            <span className="flex items-center gap-2.5">
                              <Initials name={name} />
                              <span className="min-w-0 font-medium text-foreground">{name}</span>
                              {p.linkedinUrl && (
                                <a
                                  href={p.linkedinUrl} target="_blank" rel="noopener noreferrer" aria-label={`LinkedIn of ${name}`}
                                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#0a66c2] text-[10px] font-bold text-white hover:opacity-90"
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
                          <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{placeOf(p) || '—'}</td>
                          <td className="px-3 py-2">
                            {done ? <StatusPill tone="success">Added</StatusPill>
                              : lead ? <StatusPill tone="neutral">Already added</StatusPill>
                                : p.email ? (
                                  <span className="flex flex-col items-start gap-1">
                                    <span className="break-all text-foreground">{p.email}</span>
                                    {status && <span title={CHECK_PILL[status].hint}><StatusPill tone={CHECK_PILL[status].tone}>{CHECK_PILL[status].text}</StatusPill></span>}
                                  </span>
                                ) : <span className="whitespace-nowrap text-muted-foreground">No email</span>}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                            {p.phone ? (
                              <span className="flex flex-col items-start gap-1">
                                <span>{p.phone}</span>
                                {phoneChecks.has(p.phone) && <PhoneCheckBadge check={phoneChecks.get(p.phone)} />}
                              </span>
                            ) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <SelectionBar count={chosen.length} onClear={() => setChosen([])}>
                <Button variant="outline" size="sm" disabled={checking || choosable.length === 0} onClick={() => void checkChosen()}>
                  {checking ? <Loader2 className="animate-spin" aria-hidden /> : <MailCheck aria-hidden />} Check emails
                </Button>
                <Button size="sm" disabled={adding || chosen.length === 0} onClick={() => setConfirmAdd(true)}>
                  {adding ? <Loader2 className="animate-spin" aria-hidden /> : <UserPlus aria-hidden />}
                  {chosen.length ? `Add ${chosen.length} to Email prospects` : 'Add to Email prospects'}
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
            <AlertDialogTitle>Search for these people?</AlertDialogTitle>
            <AlertDialogDescription>
              This search shows up to {plural(perPage, 'person', 'people')}. Each person shown is paid for with your credits,
              with their email, phone and LinkedIn. People already added to this workspace are left out, so they are not paid for again.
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
            <AlertDialogTitle>Add {plural(chosen.length, 'person', 'people')} to Email prospects?</AlertDialogTitle>
            <AlertDialogDescription>
              {deepVerify
                ? 'Each email is checked first, twice: by our own check, then by a deeper check of the mailbox (1 credit each, unless it was checked already). Only real emails are added, so your mailboxes do not bounce.'
                : 'Each email is checked first by our own check: written right, the company takes mail, and not a throw-away address. Only emails that pass are added.'}
              {' '}Anybody added already is not added again. They go to Prospects on the Email page, not to CRM leads.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deepVerify && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={alsoCatchAll} onChange={(e) => setAlsoCatchAll(e.target.checked)} />
              <span>
                Also add catch-all emails
                <span className="block text-xs text-muted-foreground">The company takes mail for any address, so these may not exist. They are marked, so you can send to them apart and slowly.</span>
              </span>
            </label>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="pdl-category">Category for these people (optional)</Label>
            <Input
              id="pdl-category" list="pdl-categories" autoComplete="off" maxLength={CATEGORY_MAX}
              placeholder="For example Dentists, London" value={category} onChange={(e) => setCategory(e.target.value)}
            />
            <datalist id="pdl-categories">{knownCategories.map((name) => <option key={name} value={name} />)}</datalist>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void add()}>Add to prospects</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default PdlLeads;
