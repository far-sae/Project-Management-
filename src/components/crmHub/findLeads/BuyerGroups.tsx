// Find leads → Buyer groups: the AI names who to sell to, as searches.
//
//   From your website          the AI reads the person's own website and names
//                              three to five kinds of customer to go after;
//   Like the clients you won   it looks at the companies of the Won deals of
//                              this workspace and names one to three kinds of
//                              company like them (the ones in the CRM already
//                              are left out).
//
// Each group is a name, one line on why it fits, and the filters of Find
// leads. The person ticks the groups they want and saves them: each becomes an
// ordinary saved search (the Search tab), which is searched by hand or
// switched on to run every day there, with its own limits.
//
// Money: every step that uses credits says so before it is pressed (the
// prices come from the team's price list). Reading the won companies and
// saving a group are free. Counting the people of a group is not: the data
// source has no free count, so it is off until the person ticks it.
//
// Motion (the shared kit, common/AiMotion): the steps while the AI works, the
// group cards coming in one after another, and the "why" line word by word.
// It is seen now and then, after a wait of a minute; the filters, the counts
// and the buttons do not move.
import React, { useEffect, useState } from 'react';
import { Building2, Globe, Loader2, Search, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { AiReveal, AiWords, AiWorking } from '@/components/common/AiMotion';
import { StatusPill } from '@/components/common/StatusPill';
import { OutOfCreditsHint } from '@/components/credits/OutOfCreditsHint';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCredits } from '@/hooks/useCredits';
import { activeFilters, filtersToForm, industryLabel } from '@/lib/findLeadsForm';
import { publicMessage, publicText } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { buyerGroupsStart, countBuyerGroups, draftBuyerGroups, draftLookalikes, errorSentence, lookalikeFacts, readOwnSite } from '@/services/prospects/client';
import { SEARCH_NAME_MAX, SEARCH_NAME_TAKEN_MESSAGE, createLeadSearch } from '@/services/supabase/crmHub/leadSearches';
import {
  COMPANY_ACTION, COUNT_ACTION, GROUPS_ACTION, GROUPS_MAX, SITE_ACTION,
  type BuyerGroup, type GroupCount, type LookalikeFacts, type Tally,
} from '../../../../api/_prospect/shared/groups';
import type { CreditAction } from '../../../../api/_credits/shared/actions';
import type { ProspectFilters } from '../../../../api/_prospect/shared/types';

const BOX = 'rounded-lg border border-border bg-card';

type Mode = 'site' | 'clients';
/** What one way of starting found: the groups, their counts once counted, and which were saved. */
type Found = { groups: BuyerGroup[]; counts: Array<GroupCount | null>; chosen: boolean[]; saved: boolean[]; note: string | null };

interface Props {
  workspaceId: string;
  organizationId: string;
  /** Groups were saved as saved searches: the Search tab reads its list again. */
  onSaved: () => void;
  /** Put a group's filters in the search form. Nothing is searched. */
  onUse: (filters: ProspectFilters) => void;
}

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
/** How many filter chips a card shows before "and more". */
const CHIPS = 8;

export const BuyerGroups: React.FC<Props> = ({ workspaceId, organizationId, onSaved, onUse }) => {
  const { credits } = useCredits();
  /** "15 credits", or plain "credits" while the price list is not known. */
  const price = (action: CreditAction): string => {
    const cost = credits?.costs?.[action];
    return typeof cost === 'number' ? plural(cost, 'credit', 'credits') : 'credits';
  };

  const [mode, setMode] = useState<Mode>('site');
  const [website, setWebsite] = useState('');
  const [alsoCount, setAlsoCount] = useState(false);
  const [alsoLookUp, setAlsoLookUp] = useState(false);
  /** The steps of the work under way, and the one being done. Null: nothing is running. */
  const [work, setWork] = useState<{ label: string; steps: string[]; at: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<Record<Mode, Found | null>>({ site: null, clients: null });
  const [facts, setFacts] = useState<LookalikeFacts | null>(null);
  const [factsProblem, setFactsProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [counting, setCounting] = useState(false);

  // The website that is written down for the workspace, to start from. Free.
  useEffect(() => {
    let alive = true;
    setWebsite('');
    setFound({ site: null, clients: null });
    setFacts(null);
    setProblem(null);
    buyerGroupsStart(workspaceId).then((start) => { if (alive && start.website) setWebsite((typed) => typed || start.website); }).catch(() => undefined);
    return () => { alive = false; };
  }, [workspaceId]);

  // The won companies are read when that way is opened (free): the person sees them before anything is paid for.
  useEffect(() => {
    if (mode !== 'clients' || facts) return;
    let alive = true;
    setFactsProblem(null);
    lookalikeFacts(workspaceId)
      .then((got) => { if (alive) setFacts(got); })
      .catch((err) => { if (alive) setFactsProblem(publicText(errorSentence(err))); });
    return () => { alive = false; };
  }, [mode, facts, workspaceId]);

  const busy = work !== null;
  const shown = found[mode];
  const fresh = (groups: BuyerGroup[], note: string | null = null): Found =>
    ({ groups, counts: groups.map(() => null), chosen: groups.map(() => true), saved: groups.map(() => false), note });
  const failed = (err: unknown) => setProblem(publicText(errorSentence(err)));

  /** Counts the groups shown that have no count yet. A failure leaves the groups as they are. */
  const countGroups = async (into: Mode, groups: BuyerGroup[]): Promise<void> => {
    const answer = await countBuyerGroups(workspaceId, groups.map((g) => g.filters));
    setFound((old) => (old[into] ? { ...old, [into]: { ...old[into], counts: groups.map((_, i) => answer.counts[i] ?? { total: null, sample: null }) } } : old));
  };

  const fromSite = async () => {
    const address = website.trim();
    if (!address || busy) return;
    setProblem(null);
    const steps = ['Reading your website', 'Looking at your market', ...(alsoCount ? ['Counting the people'] : [])];
    setWork({ label: 'Finding your buyer groups', steps, at: 0 });
    try {
      const site = await readOwnSite(workspaceId, address);
      setWork({ label: 'Finding your buyer groups', steps, at: 1 });
      const { groups } = await draftBuyerGroups(workspaceId, site.notes);
      setFound((old) => ({ ...old, site: fresh(groups) }));
      if (alsoCount) {
        setWork({ label: 'Finding your buyer groups', steps, at: 2 });
        await countGroups('site', groups);
      }
    } catch (err) {
      failed(err);
    } finally {
      setWork(null);
    }
  };

  const fromClients = async () => {
    if (busy || !facts || facts.companies.length === 0) return;
    setProblem(null);
    const steps = ['Looking at the clients you won', ...(alsoCount ? ['Counting the people'] : [])];
    setWork({ label: 'Finding companies like your clients', steps, at: 0 });
    try {
      const draft = await draftLookalikes(workspaceId, alsoLookUp && facts.canEnrich > 0);
      const note = draft.leftOut > 0 ? `${plural(draft.leftOut, 'company that is', 'companies that are')} in your CRM already ${draft.leftOut === 1 ? 'is' : 'are'} left out of these groups.` : null;
      setFound((old) => ({ ...old, clients: fresh(draft.groups, note) }));
      // What was looked up is kept on the companies: the list is read again, and it is not paid for twice.
      if (draft.enriched > 0) { setFacts(null); setAlsoLookUp(false); }
      if (alsoCount) {
        setWork({ label: 'Finding companies like your clients', steps, at: 1 });
        await countGroups('clients', draft.groups);
      }
    } catch (err) {
      failed(err);
    } finally {
      setWork(null);
    }
  };

  const countNow = async () => {
    if (!shown || counting) return;
    setCounting(true);
    setProblem(null);
    try {
      await countGroups(mode, shown.groups);
    } catch (err) {
      failed(err);
    } finally {
      setCounting(false);
    }
  };

  /** Saves one group under its name, or under "name (2)" when the name is taken. */
  const saveOne = async (group: BuyerGroup): Promise<void> => {
    for (let n = 1; ; n += 1) {
      const tail = n === 1 ? '' : ` (${n})`;
      try {
        await createLeadSearch(organizationId, workspaceId, `${group.name.slice(0, SEARCH_NAME_MAX - tail.length)}${tail}`, group.filters);
        return;
      } catch (err) {
        if (!(err instanceof Error && err.message === SEARCH_NAME_TAKEN_MESSAGE) || n >= 5) throw err;
      }
    }
  };

  const save = async () => {
    if (!shown || saving) return;
    const todo = shown.groups.map((_, i) => i).filter((i) => shown.chosen[i] && !shown.saved[i]);
    if (todo.length === 0) return;
    setSaving(true);
    const done: number[] = [];
    try {
      for (const i of todo) {
        await saveOne(shown.groups[i]);
        done.push(i);
      }
      toast.success(`Saved ${plural(done.length, 'group', 'groups')}. You find ${done.length === 1 ? 'it' : 'them'} under Saved searches on the Search tab.`);
    } catch (err) {
      toast.error(publicMessage(err, 'A group could not be saved. Please try again.'));
    } finally {
      setSaving(false);
      if (done.length > 0) {
        setFound((old) => {
          const at = old[mode];
          return at ? { ...old, [mode]: { ...at, saved: at.saved.map((s, i) => s || done.includes(i)), chosen: at.chosen.map((c, i) => c && !done.includes(i)) } } : old;
        });
        onSaved();
      }
    }
  };

  const toSave = shown ? shown.groups.filter((_, i) => shown.chosen[i] && !shown.saved[i]).length : 0;
  const allSaved = shown ? shown.saved.every(Boolean) : false;
  const uncounted = shown ? shown.counts.some((c) => c === null) : false;
  const tally = (rows: Tally[], of: number, show: (v: string) => string = (v) => v): string => rows.map((r) => `${show(r.value)} (${r.count} of ${of})`).join(', ');

  const countBox = (
    <label className="flex items-start gap-2 text-sm text-foreground">
      <input type="checkbox" aria-label="Count the people in each group" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={alsoCount} disabled={busy} onChange={(e) => setAlsoCount(e.target.checked)} />
      <span className="min-w-0">
        <span className="font-medium">Count the people in each group</span>
        <span className="block text-xs text-muted-foreground">Shows how many people match before you save a group. It uses credits, so it is off until you tick it.</span>
      </span>
    </label>
  );
  const countCost = <li>Counting the people: {price(COUNT_ACTION)} for each group that somebody matches (up to {GROUPS_MAX} groups). Only when you tick it.</li>;

  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="Where to start" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {([
          { id: 'site' as Mode, label: 'From your website', hint: 'The AI reads your website and names who to sell to.', Icon: Globe },
          { id: 'clients' as Mode, label: 'Like the clients you won', hint: 'More companies like the ones of your Won deals.', Icon: Building2 },
        ]).map(({ id, label, hint, Icon }) => (
          <button
            key={id} type="button" role="radio" aria-checked={mode === id} aria-label={label} disabled={busy} onClick={() => { setMode(id); setProblem(null); }}
            className={cn(BOX, 'flex items-start gap-3 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60', mode === id ? 'border-primary/50 bg-primary/[0.04]' : 'hover:bg-muted/40')}
          >
            <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', mode === id ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-foreground">{label}</span>
              <span className="block text-xs text-muted-foreground">{hint}</span>
            </span>
          </button>
        ))}
      </div>

      <section className={cn(BOX, 'flex flex-col gap-4 p-4')} aria-label={mode === 'site' ? 'From your website' : 'Like the clients you won'}>
        {mode === 'site' ? (
          <>
            <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); void fromSite(); }}>
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-medium text-foreground">
                Your website
                <Input aria-label="Your website" inputMode="url" autoComplete="url" maxLength={300} placeholder="yourbusiness.com" value={website} disabled={busy} onChange={(e) => setWebsite(e.target.value)} />
              </label>
              <Button type="submit" disabled={busy || website.trim().length < 4} className="shrink-0">
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
                Find my buyer groups
              </Button>
            </form>
            {countBox}
            <ul aria-label="What this costs" className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              <li>Reading your website: {price(SITE_ACTION)}. Nothing when it cannot be read.</li>
              <li>Making the groups: {price(GROUPS_ACTION)}. Nothing when the AI finds none.</li>
              {countCost}
              <li>Saving a group is free. Nobody is searched for until you search a group yourself.</li>
            </ul>
          </>
        ) : (
          <>
            {factsProblem && <p role="alert" className="text-sm text-destructive">{factsProblem}</p>}
            {!facts && !factsProblem && <p className="text-sm text-muted-foreground"><Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" aria-hidden />Reading your Won deals</p>}
            {facts && facts.companies.length === 0 && (
              <p className="text-sm text-muted-foreground">There is no Won deal with a company in this workspace yet. Win a deal first, or start from your website.</p>
            )}
            {facts && facts.companies.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-foreground"><span className="font-semibold">{plural(facts.companies.length, 'client', 'clients')} won</span> in this workspace. This is what they share:</p>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_minmax(0,1fr)]">
                  {([
                    ['Industry', tally(facts.shared.industries, facts.companies.length, industryLabel)],
                    ['Size (people)', tally(facts.shared.sizes, facts.companies.length)],
                    ['Country', tally(facts.shared.countries, facts.companies.length)],
                    ['Who bought', tally(facts.shared.titles, facts.companies.length)],
                  ] as const).map(([name, words]) => (
                    <React.Fragment key={name}>
                      <dt className="text-muted-foreground">{name}</dt>
                      <dd className="min-w-0 text-foreground">{words || 'Not known'}</dd>
                    </React.Fragment>
                  ))}
                </dl>
                <ul aria-label="Clients won" className="flex flex-wrap gap-1.5">
                  {facts.companies.slice(0, 12).map((c) => (
                    <li key={c.id} className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 text-xs text-foreground">
                      {c.name}{!c.complete && <span className="text-muted-foreground">· facts missing</span>}
                    </li>
                  ))}
                  {facts.companies.length > 12 && <li className="px-1 py-0.5 text-xs text-muted-foreground">and {facts.companies.length - 12} more</li>}
                </ul>
              </div>
            )}
            {facts && facts.canEnrich > 0 && (
              <label className="flex items-start gap-2 text-sm text-foreground">
                <input type="checkbox" aria-label="Look up the missing facts" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={alsoLookUp} disabled={busy} onChange={(e) => setAlsoLookUp(e.target.checked)} />
                <span className="min-w-0">
                  <span className="font-medium">Look up the missing facts of {plural(facts.canEnrich, 'company', 'companies')}</span>
                  <span className="block text-xs text-muted-foreground">Their industry, size or country is not in the CRM. What is found is kept on the company, so it is paid for once.</span>
                </span>
              </label>
            )}
            {countBox}
            <div>
              <Button type="button" disabled={busy || !facts || facts.companies.length === 0} onClick={() => void fromClients()}>
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
                Find companies like these
              </Button>
            </div>
            <ul aria-label="What this costs" className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              <li>Reading your Won deals is free.</li>
              {facts && facts.canEnrich > 0 && <li>Looking up missing facts: {price(COMPANY_ACTION)} for each company that is found (up to {facts.canEnrich}). Only when you tick it.</li>}
              <li>Making the groups: {price(GROUPS_ACTION)}. Nothing when the AI finds none.</li>
              {countCost}
              <li>Saving a group is free. Companies that are in your CRM already are left out of the groups.</li>
            </ul>
          </>
        )}

        {work && <AiWorking label={work.label} steps={work.steps} at={work.at} />}
        {problem && (
          <div className="flex flex-col gap-0.5">
            <p role="alert" className="text-sm text-destructive">{problem}</p>
            <OutOfCreditsHint message={problem} className="text-xs" />
          </div>
        )}
      </section>

      {shown && shown.groups.length > 0 && (
        <section aria-label="Buyer groups found" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">{plural(shown.groups.length, 'group', 'groups')} to choose from</h2>
            {uncounted && (
              <Button type="button" variant="outline" size="sm" disabled={counting || busy} onClick={() => void countNow()}>
                {counting && <Loader2 className="animate-spin" aria-hidden />}
                Count the people ({price(COUNT_ACTION)} for each group that somebody matches)
              </Button>
            )}
          </div>
          {shown.note && <p className="text-xs text-muted-foreground">{shown.note}</p>}
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <AiReveal step={70}>
              {shown.groups.map((g, i) => {
                const chips = activeFilters(filtersToForm(g.filters));
                const counted = shown.counts[i];
                return (
                  <article key={g.name} aria-label={g.name} className={cn(BOX, 'flex flex-col gap-2 p-4', shown.chosen[i] && !shown.saved[i] && 'border-primary/40')}>
                    <div className="flex items-start gap-3">
                      {shown.saved[i] ? <StatusPill tone="success">Saved</StatusPill> : (
                        <input
                          type="checkbox" aria-label={`Choose ${g.name}`} className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={shown.chosen[i]} disabled={saving}
                          onChange={(e) => setFound((old) => {
                            const at = old[mode];
                            return at ? { ...old, [mode]: { ...at, chosen: at.chosen.map((c, n) => (n === i ? e.target.checked : c)) } } : old;
                          })}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-semibold text-foreground">{g.name}</h3>
                        {g.why && <p className="text-sm text-muted-foreground"><AiWords text={g.why} /></p>}
                      </div>
                    </div>
                    <ul aria-label={`What ${g.name} searches by`} className="flex flex-wrap gap-1.5">
                      {chips.slice(0, CHIPS).map((chip) => (
                        <li key={`${chip.field}:${chip.value ?? ''}`} className="rounded-full border border-border bg-background px-2.5 py-0.5 text-xs text-foreground">{chip.text}</li>
                      ))}
                      {chips.length > CHIPS && <li className="px-1 py-0.5 text-xs text-muted-foreground">and {chips.length - CHIPS} more</li>}
                    </ul>
                    <div className="mt-auto flex flex-wrap items-end justify-between gap-2 pt-1">
                      <p className="text-sm">
                        {counted === null ? <span className="text-muted-foreground">Not counted yet</span>
                          : counted.total === null ? <span className="text-muted-foreground">Could not be counted</span>
                            : counted.total === 0 ? <span className="text-muted-foreground">Nobody matches</span>
                              : <span className="font-semibold tabular-nums text-foreground">{plural(counted.total, 'person matches', 'people match')}</span>}
                        {counted?.sample && (counted.sample.title || counted.sample.company) && (
                          <span className="block text-xs text-muted-foreground">For example: {[counted.sample.title, counted.sample.company].filter(Boolean).join(' at ')}</span>
                        )}
                      </p>
                      <Button type="button" variant="ghost" size="sm" aria-label={`Open ${g.name} in the search`} onClick={() => onUse(g.filters)}>
                        <Search aria-hidden />Open in the search
                      </Button>
                    </div>
                  </article>
                );
              })}
            </AiReveal>
          </div>
          {!allSaved && (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" disabled={saving || toSave === 0} onClick={() => void save()}>
                {saving && <Loader2 className="animate-spin" aria-hidden />}
                {toSave === 0 ? 'Save groups' : `Save ${plural(toSave, 'group', 'groups')}`}
              </Button>
              <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                Each group you tick becomes a saved search. Saving is free. On the Search tab you can search it now, or switch on finding new people every day; both say what they cost first.
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default BuyerGroups;
