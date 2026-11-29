import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, UserPlus, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useCrmContacts, useWorkspaceForCreate } from '@/hooks/useCrmHub';
import { CATEGORY_MAX } from '@/lib/crmCategories';
import { companyKey } from '@/lib/crmImport';
import {
  APOLLO_SOURCE, addedSentence, hiddenName, knownApolloIds, leadFromPerson, mergePendingPhones,
  phonePatch, phonesSentence, readPendingPhones, readPhonesChoice, savePendingPhones, savePhonesChoice, splitNewLeads,
  type PendingPhones,
} from '@/lib/crmProspects';
import { EMPTY_FORM, activeFilters, filtersToForm, formToFilters, isEmptySearch, withoutFilter, type FilterForm } from '@/lib/findLeadsForm';
import { publicMessage, publicText } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { errorSentence, prospectPhones, prospectSetup, revealProspects, searchProspects } from '@/services/prospects/client';
import { ensureCompaniesByName } from '@/services/supabase/crmHub/companies';
import { createContact, listLeadEmails, updateContact } from '@/services/supabase/crmHub/contacts';
import { PageHeader } from '@/components/common/PageHeader';
import { AiAssist } from '@/components/crmHub/findLeads/AiAssist';
import { FilterPanel } from '@/components/crmHub/findLeads/FilterPanel';
import { PdlLeads } from '@/components/crmHub/findLeads/PdlLeads';
import { SavedSearches } from '@/components/crmHub/findLeads/SavedSearches';
import { ExampleSearches, Initials, QuickSearch, SelectionBar, SourceBar } from '@/components/crmHub/findLeads/LeadsChrome';
import { StatStrip } from '@/components/common/StatStrip';
import { StatusPill } from '@/components/common/StatusPill';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ProspectFilters, ProspectSearch, ProspectSetup } from '../../../api/_prospect/shared/types';

/**
 * Find leads: search Apollo for people, tick the ones worth having, and add
 * them to the CRM as leads.
 *
 * Searching costs nothing. Adding a person costs one Apollo credit, because
 * that is when their email is fetched. Their own phone number costs eight
 * credits more, so it is fetched only while "Also get phone numbers" is on;
 * Apollo finds it a little later, and it is saved on the lead when it arrives.
 * A person who is a lead already cannot be bought again.
 * For the organisation's owner and admins.
 *
 * The page is laid out the way people-search tools are: the filters in a
 * column on the left, in parts that open and close; the people on the right;
 * above both, a box where the search can be said in plain words and the AI
 * fills the filters in. A search can be saved under a name and brought back.
 */

/** How many phone-number requests are asked about at once (the server's limit). */
const PHONE_BATCH = 10;
/** How long to wait before the first look for phone numbers, in seconds. Apollo then says how long to wait. */
const PHONE_FIRST_WAIT = 8;
/** After this many looks the page stops asking; what is left is collected the next time it is opened. */
const PHONE_TRIES_MAX = 40;

const BOX = 'rounded-lg border border-border bg-card';
const NO_FILTER = 'Add at least one thing to search by: a job title, a place, a company or a keyword.';

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** How many people a page of results can show. */
const PER_PAGE_CHOICES = [25, 50, 100];

export const CrmFindLeadsPage: React.FC<{
  /** Seconds to wait → milliseconds. Tests pass their own so they do not wait. */
  pollDelay?: (seconds: number) => number;
}> = ({ pollDelay = (seconds) => seconds * 1000 }) => {
  const { user } = useAuth();
  const { isAdmin, organization } = useOrganization();
  const organizationId = organization?.organizationId ?? null;
  const workspaceId = useWorkspaceForCreate();
  const { items: leads, refresh: refreshLeads } = useCrmContacts();

  const [setup, setSetup] = useState<ProspectSetup | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);

  /** Every filter as it is typed. */
  const [form, setForm] = useState<FilterForm>(EMPTY_FORM);
  const [perPage, setPerPage] = useState(25);
  const [withPhones, setWithPhones] = useState(readPhonesChoice);
  /** Phone numbers Apollo is still looking up, and the leads they belong to. */
  const [pendingPhones, setPendingPhones] = useState<PendingPhones | null>(null);
  const phoneWait = useRef(PHONE_FIRST_WAIT);
  const phoneTries = useRef(0);

  /** The filters of the search on screen, so "next page" asks for the same people. */
  const [asked, setAsked] = useState<ProspectFilters | null>(null);
  const [found, setFound] = useState<ProspectSearch | null>(null);
  const [searching, setSearching] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [adding, setAdding] = useState(false);
  /** The category the people being added are put in. Empty: none. */
  const [category, setCategory] = useState('');
  /** People added in this visit, before the lead list has been read again. */
  const [added, setAdded] = useState<Set<string>>(() => new Set());
  /** Apollo credits used on this visit. */
  const [creditsUsed, setCreditsUsed] = useState(0);

  useEffect(() => {
    if (!isAdmin || !workspaceId) return;
    let alive = true;
    setSetup(null);
    setSetupError(null);
    prospectSetup(workspaceId)
      .then((answer) => { if (alive) setSetup(answer); })
      .catch((err) => { if (alive) setSetupError(errorSentence(err)); });
    return () => { alive = false; };
  }, [isAdmin, workspaceId]);

  // Numbers that were asked for on an earlier visit are still collected.
  const ready = setup?.ready === true;
  useEffect(() => {
    if (ready && workspaceId) setPendingPhones(readPendingPhones(workspaceId));
  }, [ready, workspaceId]);

  // Ask Apollo for the numbers until it has them all, then say what came of it.
  useEffect(() => {
    if (!ready || !workspaceId || !pendingPhones || phoneTries.current >= PHONE_TRIES_MAX) return;
    const timer = window.setTimeout(async () => {
      phoneTries.current += 1;
      let next: PendingPhones | null = { ...pendingPhones };
      try {
        const answer = await prospectPhones(workspaceId, pendingPhones.requestIds.slice(0, PHONE_BATCH));
        let added = 0;
        for (const phone of answer.phones) {
          const lead = pendingPhones.leads[phone.id];
          if (!lead) continue;
          try {
            await updateContact(lead.id, phonePatch(lead.customFields, phone));
            added += 1;
          } catch {
            /* The lead was deleted in the meantime: nothing to put the number on. */
          }
        }
        const requestIds = [...answer.pending, ...pendingPhones.requestIds.slice(PHONE_BATCH)];
        const totals = { added: pendingPhones.added + added, credits: pendingPhones.credits + answer.credits };
        phoneWait.current = answer.retryAfter > 0 ? answer.retryAfter : PHONE_FIRST_WAIT;
        if (requestIds.length === 0) {
          next = null;
          toast.success(phonesSentence(totals));
          void refreshLeads();
        } else {
          next = { ...pendingPhones, requestIds, ...totals };
        }
      } catch {
        /* The request failed: the numbers are kept waiting and asked for again. */
      }
      // Saved first: the numbers were paid for, whether or not this page is still open.
      savePendingPhones(workspaceId, next);
      setPendingPhones(next);
    }, pollDelay(phoneWait.current));
    return () => window.clearTimeout(timer);
  }, [pendingPhones, ready, workspaceId]);

  const known = useMemo(() => knownApolloIds(leads), [leads]);
  const isLead = (personId: string) => known.has(personId);
  const people = found?.people ?? [];
  const choosable = people.filter((p) => !isLead(p.id) && !added.has(p.id));
  const allChosen = choosable.length > 0 && choosable.every((p) => chosen.includes(p.id));

  const run = async (filters: ProspectFilters, page: number, size: number = perPage) => {
    if (!workspaceId) return;
    setSearching(true);
    setChosen([]);
    try {
      // 25 is what the server gives unless told: it is only said when it is another number.
      setFound(size === 25 ? await searchProspects(workspaceId, filters, page) : await searchProspects(workspaceId, filters, page, size));
      setAsked(filters);
    } catch (err) {
      toast.error(errorSentence(err));
    } finally {
      setSearching(false);
    }
  };

  const filtersNow = useMemo(() => formToFilters(form), [form]);
  const nothingToSearch = isEmptySearch(filtersNow);
  const on = useMemo(() => activeFilters(form), [form]);

  const search = () => {
    if (nothingToSearch) { setProblem(NO_FILTER); return; }
    setProblem(null);
    void run(filtersNow, 1);
  };

  /** Filters that came from a saved search or from the AI: they take the place of what was typed. Nothing is searched yet. */
  const takeFilters = (filters: ProspectFilters) => {
    setForm(filtersToForm(filters));
    setProblem(null);
  };

  /** The categories the workspace's leads already carry, A to Z. */
  const knownCategories = useMemo(
    () => [...new Set(leads.map((lead) => ((lead as { category?: string | null }).category ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [leads],
  );

  const add = async () => {
    if (!workspaceId || !organizationId || chosen.length === 0) return;
    setConfirming(false);
    setAdding(true);
    try {
      const bought = await revealProspects(workspaceId, chosen, asked?.verifiedOnly ?? true, withPhones);
      const existing = await listLeadEmails(organizationId, workspaceId);
      const { fresh, already } = splitNewLeads(bought.people.map(leadFromPerson), existing);
      const companies = fresh.flatMap((lead) => (lead.company ? [lead.company] : []));
      const companyIds = companies.length
        ? await ensureCompaniesByName(organizationId, workspaceId, companies, user?.userId ?? null)
        : new Map<string, string>();
      let count = 0;
      /** Each person → the lead made from them, so a phone number that arrives later finds its lead. */
      const made: PendingPhones['leads'] = {};
      for (const lead of fresh) {
        const created = await createContact({
          organizationId, workspaceId, firstName: lead.firstName, lastName: lead.lastName, email: lead.email, phone: lead.phone,
          jobTitle: lead.jobTitle,
          companyId: lead.company ? companyIds.get(companyKey(lead.company.name)) ?? null : null,
          source: APOLLO_SOURCE, customFields: lead.customFields,
          // Named only when one was typed, so a lead with no category is saved as before.
          ...(category.trim() ? { category: category.trim().slice(0, CATEGORY_MAX) } : {}),
        }, user?.userId ?? null);
        made[lead.apolloId] = { id: created.id, customFields: lead.customFields };
        count += 1;
      }
      if (bought.phoneRequests.length && count > 0) {
        const waiting = mergePendingPhones(pendingPhones, { requestIds: bought.phoneRequests, leads: made, added: 0, credits: 0 });
        phoneTries.current = 0;
        phoneWait.current = PHONE_FIRST_WAIT;
        savePendingPhones(workspaceId, waiting);
        setPendingPhones(waiting);
      }
      // Everybody who was paid for is marked, added or not: none of them should be bought again.
      setAdded((old) => new Set([...old, ...bought.people.map((p) => p.id)]));
      setChosen((old) => old.filter((personId) => !bought.people.some((p) => p.id === personId)));
      setCreditsUsed((n) => n + bought.credits);
      toast.success(addedSentence({ added: count, credits: bought.credits, already: already.length, unverified: bought.unverified, notFound: bought.notFound }));
      if (bought.stopped) toast.warning(publicText(bought.stopped));
      void refreshLeads();
    } catch (err) {
      toast.error(err instanceof Error && err.name === 'ProspectError' ? errorSentence(err) : publicMessage(err, 'The leads could not be added. Please try again.'));
    } finally {
      setAdding(false);
    }
  };

  const shell = (children: React.ReactNode) => (
    <main className="min-w-0 flex-1 overflow-y-auto bg-background">
      <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
        <PageHeader
          title="Find leads"
          description={setup?.source === 'pdl'
            ? 'Search People Data Labs for the people you want to reach, check their emails are real, then add them as leads. Use the filters, or say who you want in plain words and let the AI fill them in. Each person shown uses 1 People Data Labs credit.'
            : 'Search Apollo for the people you want to reach, then add them as leads. Use the filters, or say who you want in plain words and let the AI fill them in. Searching is free. Adding a person uses 1 Apollo credit.'}
        />
        {children}
      </div>
    </main>
  );
  const notice = (text: React.ReactNode) => (
    <div className={cn(BOX, 'flex flex-col items-center gap-2 border-dashed px-4 py-12 text-center')}>
      <Users className="h-5 w-5 text-muted-foreground" aria-hidden />
      <p className="max-w-xl text-sm text-muted-foreground">{text}</p>
    </div>
  );

  if (!isAdmin) return shell(notice('Only the owner and admins can find leads.'));
  if (!workspaceId) return shell(notice('Pick a workspace in the sidebar first. The leads you add go into that workspace.'));
  if (setupError) return shell(notice(<span role="alert">{setupError}</span>));
  if (!setup) {
    return shell(
      <div className="py-12 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label="Checking" /></div>,
    );
  }
  if (!setup.ready) return shell(notice(publicText(setup.problem ?? 'Finding leads is not set up yet.')));
  if (setup.source === 'pdl' && organizationId) {
    return shell(<PdlLeads workspaceId={workspaceId} organizationId={organizationId} verify={setup.verify === true} />);
  }

  const pages = found ? Math.max(1, Math.ceil(Math.min(found.total, found.perPage * 200) / found.perPage)) : 1;

  return shell(
    <>
      <SourceBar source="apollo" verify={setup.verify === true} credits={creditsUsed} />
      <QuickSearch
        form={form} onChange={(patch) => setForm((old) => ({ ...old, ...patch }))} onSearch={search} searching={searching} source="apollo"
        ai={<AiAssist bare workspaceId={workspaceId} onFilled={takeFilters} />}
      />

      {pendingPhones && (
        <p role="status" className={cn(BOX, 'flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground')}>
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
          Looking up phone numbers for {plural(Object.keys(pendingPhones.leads).length, 'lead', 'leads')}.
          They are saved on the leads when Apollo has found them. You can keep working.
        </p>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
        {/* Its own scroll on a wide screen: with a long list of people beside it, the Search button is still in reach. */}
        <div className="flex flex-col gap-4 lg:sticky lg:top-0 lg:max-h-[calc(100vh-1.5rem)] lg:overflow-y-auto lg:pr-1">
          {organizationId && (
            <SavedSearches organizationId={organizationId} workspaceId={workspaceId} current={nothingToSearch ? null : filtersNow} onLoad={takeFilters} />
          )}
          <FilterPanel
            form={form} onChange={(patch) => setForm((old) => ({ ...old, ...patch }))}
            withPhones={withPhones} onWithPhones={(next) => { setWithPhones(next); savePhonesChoice(next); }}
            onSearch={search} onClear={() => { setForm(EMPTY_FORM); setProblem(null); }} searching={searching} problem={problem}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {/* What is on, each with a way to take it off without looking for it in the column. */}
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

          {!found && <ExampleSearches onPick={(patch) => { setForm({ ...EMPTY_FORM, ...patch }); setProblem(null); }} />}

      {found && (
        found.people.length === 0 ? notice('Nobody matches. Try fewer or wider filters.') : (
          <section className="flex flex-col gap-3" aria-label="People found">
            <StatStrip
              items={[
                { label: 'People found', value: found.total.toLocaleString('en-GB') },
                { label: 'On this page', value: String(people.length), note: found.total > found.perPage ? `Page ${found.page} of ${pages.toLocaleString('en-GB')}` : undefined },
                { label: 'With an email', value: String(people.filter((p) => p.hasEmail).length) },
                { label: 'Leads already', value: String(people.filter((p) => isLead(p.id) || added.has(p.id)).length) },
              ]}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{plural(found.total, 'person', 'people')} found</span>
                {found.total > found.perPage && <> · page {found.page} of {pages.toLocaleString('en-GB')}</>}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  Show
                  <select
                    aria-label="People on a page" value={perPage} disabled={searching}
                    onChange={(e) => { const size = Number(e.target.value); setPerPage(size); if (asked) void run(asked, 1, size); }}
                    className="h-9 rounded-md border border-input bg-background px-1.5 text-sm text-foreground md:h-8"
                  >
                    {PER_PAGE_CHOICES.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <Button variant="outline" size="sm" disabled={searching || found.page <= 1} onClick={() => asked && void run(asked, found.page - 1)}>
                  Previous page
                </Button>
                <Button variant="outline" size="sm" disabled={searching || found.page >= pages} onClick={() => asked && void run(asked, found.page + 1)}>
                  Next page
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-border bg-card">
              <table className="w-full min-w-[52rem] text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                    <th scope="col" className="w-10 px-3 py-2">
                      <input
                        type="checkbox" className="h-4 w-4 accent-primary" aria-label="Choose everyone on this page"
                        checked={allChosen} disabled={choosable.length === 0}
                        onChange={(e) => setChosen(e.target.checked ? choosable.map((p) => p.id) : [])}
                      />
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">Name</th>
                    <th scope="col" className="px-3 py-2 font-medium">Job title</th>
                    <th scope="col" className="px-3 py-2 font-medium">Company</th>
                    <th scope="col" className="px-3 py-2 font-medium">Email</th>
                    <th scope="col" className="px-3 py-2 font-medium">Phone</th>
                    <th scope="col" className="px-3 py-2 font-medium" title="The day Apollo last checked this person">Checked</th>
                  </tr>
                </thead>
                <tbody>
                  {people.map((person) => {
                    const name = hiddenName(person);
                    const lead = isLead(person.id);
                    const done = added.has(person.id);
                    return (
                      <tr key={person.id} className={cn('border-b border-border last:border-b-0 hover:bg-muted/40', chosen.includes(person.id) && 'bg-primary/[0.04]')}>
                        <td className="px-3 py-2">
                          {!lead && !done && (
                            <input
                              type="checkbox" className="h-4 w-4 accent-primary" aria-label={`Choose ${name}`}
                              checked={chosen.includes(person.id)}
                              onChange={(e) => setChosen((old) => (e.target.checked ? [...old, person.id] : old.filter((v) => v !== person.id)))}
                            />
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <span className="flex items-center gap-2.5">
                            <Initials name={name} />
                            <span className="font-medium text-foreground">{name}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">{person.title || '—'}</td>
                        <td className="px-3 py-2 text-muted-foreground">{person.company || '—'}</td>
                        <td className="px-3 py-2">
                          {done ? <StatusPill tone="success">Added</StatusPill>
                            : lead ? <StatusPill tone="neutral">Already a lead</StatusPill>
                              : person.hasEmail ? <span className="text-muted-foreground">{asked?.verifiedOnly ? 'Verified' : 'Has an email'}</span>
                                : <span className="text-muted-foreground">No email</span>}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {person.hasPhone === 'yes' ? 'Has a number' : person.hasPhone === 'maybe' ? 'May have one' : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">{person.refreshedAt ?? '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              The full name and the email are shown once a person is added. That is the moment the credit is used.
            </p>
            <SelectionBar count={chosen.length} onClear={() => setChosen([])}>
              <Button disabled={adding || chosen.length === 0} onClick={() => setConfirming(true)}>
                {adding ? <Loader2 className="animate-spin" aria-hidden /> : <UserPlus aria-hidden />}
                {chosen.length ? `Add ${chosen.length} to leads` : 'Add to leads'}
              </Button>
            </SelectionBar>
          </section>
        )
      )}
        </div>
      </div>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Add {plural(chosen.length, 'person', 'people')} as leads?</AlertDialogTitle>
            <AlertDialogDescription>
              {withPhones ? (
                <>
                  This uses up to {plural(chosen.length * 9, 'Apollo credit', 'Apollo credits')}: 1 for each person whose details are
                  found, and 8 more for each person a phone number is found for. The numbers are saved on the leads a little later,
                  when Apollo has found them.
                </>
              ) : (
                <>
                  This uses up to {plural(chosen.length, 'Apollo credit', 'Apollo credits')}: 1 for each person whose details are found.
                  Phone numbers are not fetched, because they cost 8 credits each.
                </>
              )}
              {' '}Anybody who is a lead already is not added again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="find-leads-category">Category for these leads (optional)</Label>
            <Input
              id="find-leads-category" list="find-leads-categories" autoComplete="off" maxLength={CATEGORY_MAX}
              placeholder="For example Dentists, London" value={category} onChange={(e) => setCategory(e.target.value)}
            />
            <datalist id="find-leads-categories">
              {knownCategories.map((name) => <option key={name} value={name} />)}
            </datalist>
            <p className="text-xs text-muted-foreground">
              A category keeps this batch together: filter the Leads list by it, or put the whole category in an email Group.
            </p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void add()}>Add {plural(chosen.length, 'lead', 'leads')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>,
  );
};

export default CrmFindLeadsPage;
