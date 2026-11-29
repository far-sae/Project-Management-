// The parts of the Find leads page around the filters and the people: the bar
// saying where people come from and whether emails are checked, the quick
// search at the top, the example searches to start from, a person's initials,
// and the bar that stays in sight while people are chosen.
import React, { useId } from 'react';
import { Coins, Database, MailCheck, MailX, Search, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { FilterForm } from '@/lib/findLeadsForm';
import type { LeadSource } from '../../../../api/_prospect/shared/types';

const SOURCE_NAME: Record<LeadSource, string> = { pdl: 'People Data Labs', apollo: 'Apollo' };

const Chip: React.FC<{ icon: React.ReactNode; children: React.ReactNode; tone?: 'default' | 'good' | 'muted' }> = ({ icon, children, tone = 'default' }) => (
  <span
    className={cn(
      'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium',
      tone === 'good' ? 'border-success/30 bg-success/10 text-success' : tone === 'muted' ? 'border-border text-muted-foreground' : 'border-border bg-card text-foreground',
    )}
  >
    {icon}{children}
  </span>
);

/** Where the people come from, whether emails are checked, and the credits used on this visit. */
export const SourceBar: React.FC<{ source: LeadSource; verify: boolean; deepVerify?: boolean; credits: number }> = ({ source, verify, deepVerify = false, credits }) => (
  <div role="region" aria-label="Lead source" className="flex flex-wrap items-center gap-2">
    <Chip icon={<Database className="h-3.5 w-3.5" aria-hidden />}>Source: {SOURCE_NAME[source]}</Chip>
    {verify
      ? <Chip tone="good" icon={<MailCheck className="h-3.5 w-3.5" aria-hidden />}>{deepVerify ? 'Emails checked: our check + MillionVerifier' : 'Emails checked before adding'}</Chip>
      : <Chip tone="muted" icon={<MailX className="h-3.5 w-3.5" aria-hidden />}>Emails not checked</Chip>}
    <Chip tone="muted" icon={<Coins className="h-3.5 w-3.5" aria-hidden />}>
      {credits.toLocaleString('en-GB')} {credits === 1 ? 'credit' : 'credits'} used this visit
    </Chip>
  </div>
);

/** "london, uk" style words for the company box: a website goes to websites, a name to names (or keywords). */
const looksLikeWebsite = (text: string): boolean => /\.[a-z]{2,}/i.test(text);

/**
 * The quick search at the top: who, where and which company, in three boxes,
 * written into the same filters as the column on the left. Below it, the AI
 * box for saying it in plain words.
 */
export const QuickSearch: React.FC<{
  form: FilterForm;
  onChange: (patch: Partial<FilterForm>) => void;
  onSearch: () => void;
  searching: boolean;
  source: LeadSource;
  /** The AI box, shown under the quick search. */
  ai: React.ReactNode;
}> = ({ form, onChange, onSearch, searching, source, ai }) => {
  const id = useId();
  // Apollo finds a company by its website only; People Data Labs also by its name.
  const company = source === 'pdl' ? form.domains || form.companyNames : form.domains;
  const setCompany = (text: string) => {
    if (source !== 'pdl') onChange({ domains: text });
    else if (looksLikeWebsite(text) || text === '') onChange({ domains: text, companyNames: '' });
    else onChange({ companyNames: text, domains: '' });
  };
  return (
    <section aria-label="Quick search" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
      <form
        className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_1fr_1fr_auto]"
        onSubmit={(e) => { e.preventDefault(); onSearch(); }}
      >
        <label className="flex flex-col gap-1" htmlFor={`${id}-who`}>
          <span className="text-xs font-medium text-muted-foreground">Job title</span>
          <Input id={`${id}-who`} aria-label="Quick search: job title" value={form.titles} onChange={(e) => onChange({ titles: e.target.value })} placeholder="Practice Manager, Owner" />
        </label>
        <label className="flex flex-col gap-1" htmlFor={`${id}-where`}>
          <span className="text-xs font-medium text-muted-foreground">Place</span>
          <Input id={`${id}-where`} aria-label="Quick search: place" value={form.locations} onChange={(e) => onChange({ locations: e.target.value })} placeholder="London, United Kingdom" />
        </label>
        <label className="flex flex-col gap-1" htmlFor={`${id}-company`}>
          <span className="text-xs font-medium text-muted-foreground">{source === 'pdl' ? 'Company or website' : 'Company website'}</span>
          <Input id={`${id}-company`} aria-label="Quick search: company" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="harbour.example" />
        </label>
        <Button type="submit" disabled={searching} className="self-end">
          <Search aria-hidden /> Find people
        </Button>
      </form>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />or describe them in plain words<span className="h-px flex-1 bg-border" />
      </div>
      {ai}
    </section>
  );
};

export interface ExampleSearch {
  label: string;
  form: Partial<FilterForm>;
}

/** Searches to start from: each fills the filters in; nothing is searched until Search is pressed. */
export const EXAMPLE_SEARCHES: ExampleSearch[] = [
  { label: 'Practice managers at dental clinics in the UK', form: { titles: 'Practice Manager', locations: 'United Kingdom', keywords: 'dental' } },
  { label: 'Marketing managers at software companies, 51 to 200 people', form: { titles: 'Marketing Manager', industries: ['computer software'], sizes: ['51,200'] } },
  { label: 'Owners and founders of accounting firms', form: { seniorities: ['owner', 'founder'], industries: ['accounting'] } },
  { label: 'Heads of operations at logistics companies in the US', form: { titles: 'Head of Operations', locations: 'United States', keywords: 'logistics' } },
];

export const ExampleSearches: React.FC<{ onPick: (form: Partial<FilterForm>) => void }> = ({ onPick }) => (
  <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-border bg-card px-4 py-10 text-center">
    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary"><Sparkles className="h-5 w-5" aria-hidden /></span>
    <div className="flex flex-col gap-1">
      <h2 className="text-base font-semibold text-foreground">Who do you want to reach?</h2>
      <p className="max-w-lg text-sm text-muted-foreground">
        Type a job title and a place above, use the filters on the left, or describe them in plain words. Or start from one of these:
      </p>
    </div>
    <ul aria-label="Example searches" className="flex max-w-2xl flex-wrap justify-center gap-2">
      {EXAMPLE_SEARCHES.map((example) => (
        <li key={example.label}>
          <button
            type="button" onClick={() => onPick(example.form)}
            className="rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {example.label}
          </button>
        </li>
      ))}
    </ul>
  </div>
);

/** A person's initials in a circle, as people-search tools show them. */
export const Initials: React.FC<{ name: string }> = ({ name }) => {
  const letters = name.split(/\s+/).map((w) => w.replace(/[^A-Za-zÀ-ÿ]/g, '').charAt(0)).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';
  return (
    <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
      {letters}
    </span>
  );
};

/** Stays at the bottom of the screen while people are chosen, with what can be done with them. */
export const SelectionBar: React.FC<{ count: number; onClear: () => void; children: React.ReactNode }> = ({ count, onClear, children }) => (
  <div
    role="region" aria-label="Chosen people"
    className={cn(
      'sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card/95 px-4 py-2.5 shadow-lg backdrop-blur',
      count === 0 && 'shadow-none',
    )}
  >
    <span className="flex items-center gap-2 text-sm">
      <span className="font-medium text-foreground">{count === 0 ? 'Tick people to add them' : `${count} chosen`}</span>
      {count > 0 && (
        <Button type="button" variant="ghost" size="sm" onClick={onClear}><X aria-hidden /> Clear</Button>
      )}
    </span>
    <span className="flex flex-wrap items-center gap-2">{children}</span>
  </div>
);
