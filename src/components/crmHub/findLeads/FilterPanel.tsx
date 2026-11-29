// The filters of Find leads, in a column beside the results, in parts that
// open and close: who the person is, their experience and skills (People Data
// Labs), where they work, whether the company is hiring (Apollo), and what is
// fetched when somebody is added. Each part says how many of its filters are on.
import React, { useId, useMemo, useState } from 'react';
import { Building2, GraduationCap, Loader2, Mail, Megaphone, Search, SlidersHorizontal, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SIZE_OPTIONS } from '@/lib/crmProspects';
import { ROLE_CHOICES, SENIORITY_CHOICES, STARTED_CHOICES, activeFilters, industryLabel, sectionCount, sectionsFor, type FilterForm, type SectionKey } from '@/lib/findLeadsForm';
import { cn } from '@/lib/utils';
import { INDUSTRIES, PDL_INDUSTRIES } from '../../../../api/_prospect/shared/options';
import type { LeadSource } from '../../../../api/_prospect/shared/types';

interface Props {
  form: FilterForm;
  onChange: (patch: Partial<FilterForm>) => void;
  /** Whether the person's own phone number is fetched when somebody is added (8 credits more). */
  withPhones: boolean;
  onWithPhones: (on: boolean) => void;
  onSearch: () => void;
  onClear: () => void;
  searching: boolean;
  /** Why the search was not started, in words. */
  problem: string | null;
  /** Which service searches: the filters it understands are shown. Apollo when left out. */
  source?: LeadSource;
}

const SECTION_ICON: Record<SectionKey, React.ReactNode> = {
  people: <UserRound className="h-4 w-4" aria-hidden />,
  experience: <GraduationCap className="h-4 w-4" aria-hidden />,
  company: <Building2 className="h-4 w-4" aria-hidden />,
  hiring: <Megaphone className="h-4 w-4" aria-hidden />,
  contact: <Mail className="h-4 w-4" aria-hidden />,
};

/** A row of choices where any number can be on. */
const Chips: React.FC<{ label: string; options: Array<{ value: string; label: string }>; chosen: string[]; onChange: (next: string[]) => void }> = ({ label, options, chosen, onChange }) => (
  <div className="flex flex-col gap-1.5">
    <span className="text-sm font-medium text-foreground">{label}</span>
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {options.map((option) => {
        const on = chosen.includes(option.value);
        return (
          <button
            key={option.value} type="button" aria-pressed={on}
            onClick={() => onChange(on ? chosen.filter((v) => v !== option.value) : [...chosen, option.value])}
            className={cn(
              'inline-flex h-7 items-center rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              on ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  </div>
);

/** The industries: a box to narrow the list, and the list to tick. What is ticked stays in sight. */
const Industries: React.FC<{ chosen: string[]; onChange: (next: string[]) => void; names: readonly string[] }> = ({ chosen, onChange, names }) => {
  const [find, setFind] = useState('');
  const shown = useMemo(() => {
    const wanted = find.trim().toLowerCase();
    const rest = names.filter((name) => !chosen.includes(name) && (!wanted || name.includes(wanted)));
    // What is ticked first, so it can be unticked without looking for it.
    return [...chosen, ...rest];
  }, [find, chosen, names]);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-foreground">Industry</span>
      <Input aria-label="Search industries" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Type to narrow the list" />
      <div role="group" aria-label="Industry" className="max-h-40 overflow-y-auto rounded-md border border-border p-1">
        {shown.length === 0 ? (
          <p className="px-2 py-2 text-xs text-muted-foreground">No industry by that name.</p>
        ) : shown.map((name) => (
          <label key={name} className="flex min-h-[1.75rem] cursor-pointer items-center gap-2 rounded px-2 text-sm text-foreground hover:bg-foreground/[0.05]">
            <input
              type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={chosen.includes(name)}
              onChange={(e) => onChange(e.target.checked ? [...chosen, name] : chosen.filter((v) => v !== name))}
            />
            <span className="min-w-0 truncate">{industryLabel(name)}</span>
          </label>
        ))}
      </div>
    </div>
  );
};

export const FilterPanel: React.FC<Props> = ({ form, onChange, withPhones, onWithPhones, onSearch, onClear, searching, problem, source = 'apollo' }) => {
  const id = useId();
  const total = activeFilters(form).length;
  const pdl = source === 'pdl';
  const tickBox = (key: 'hasMobile' | 'hasLinkedin' | 'verifiedOnly', label: string, hint?: string) => (
    <label className="flex items-start gap-2 text-sm text-foreground">
      <input type="checkbox" aria-label={label} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={form[key]} onChange={(e) => onChange({ [key]: e.target.checked })} />
      <span>{label}{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span>
    </label>
  );

  const field = (key: keyof FilterForm, label: string, placeholder: string, hint?: string) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input id={`${id}-${key}`} value={form[key] as string} onChange={(e) => onChange({ [key]: e.target.value })} placeholder={placeholder} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );

  const body: Record<SectionKey, React.ReactNode> = {
    people: (
      <>
        {field('titles', 'Job titles', 'Head of Operations, COO', 'Any of these. Put a comma between them.')}
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={form.exactTitles} onChange={(e) => onChange({ exactTitles: e.target.checked })} />
          <span>Only these exact titles<span className="block text-xs text-muted-foreground">Without this, similar titles are found too.</span></span>
        </label>
        {field('notTitles', 'Job titles to leave out', 'Intern, Assistant')}
        <Chips label="Seniority" options={SENIORITY_CHOICES} chosen={form.seniorities} onChange={(seniorities) => onChange({ seniorities })} />
        {field('locations', 'Where they live', 'London, United Kingdom', 'A city, a region or a country.')}
        {field('notLocations', 'Places to leave out', 'Scotland')}
        {field('name', 'Name', 'Elena Rossi', 'To find one person you already know of.')}
        {field('keywords', 'Keywords', 'dental, clinic')}
      </>
    ),
    experience: (
      <>
        <Chips label="Job area" options={ROLE_CHOICES} chosen={form.roles} onChange={(roles) => onChange({ roles })} />
        <div className="grid grid-cols-2 gap-2">
          {field('yearsMin', 'Years of experience from', '3')}
          {field('yearsMax', 'Years of experience up to', '15')}
        </div>
        {field('skills', 'Skills', 'Bookkeeping, dentistry', 'Any of these. Put a comma between them.')}
        {field('schools', 'Schools or universities', 'University of Leeds')}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-started`}>Started their job within</Label>
          <select
            id={`${id}-started`} value={form.startedWithinMonths} onChange={(e) => onChange({ startedWithinMonths: e.target.value })}
            className="h-11 rounded-md border border-input bg-background px-2 text-sm text-foreground md:h-8"
          >
            {STARTED_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <p className="text-xs text-muted-foreground">People new in a job are often looking for new suppliers.</p>
        </div>
      </>
    ),
    company: (
      <>
        {field('domains', 'Company websites', 'northwind.example', 'Only people who work at these companies.')}
        {pdl && field('companyNames', 'Company names', 'Harbour Dental', 'When you do not know the website.')}
        {field('notDomains', 'Companies to leave out', 'harbour.example', 'Websites of companies you already work with.')}
        {field('companyLocations', 'Head office in', 'Leeds, Germany', 'Where the company is, not where the person lives.')}
        {field('notCompanyLocations', 'Head office not in', 'London')}
        <Industries chosen={form.industries} onChange={(industries) => onChange({ industries })} names={pdl ? PDL_INDUSTRIES : INDUSTRIES} />
        <Chips label="Company size (people)" options={SIZE_OPTIONS} chosen={form.sizes} onChange={(sizes) => onChange({ sizes })} />
        {!pdl && (
          <>
            <div className="grid grid-cols-2 gap-2">
              {field('revenueMin', 'Revenue from', '500,000')}
              {field('revenueMax', 'Revenue up to', '5m')}
            </div>
            <p className="-mt-1 text-xs text-muted-foreground">What the company turns over in a year. Write 500,000 or 5m, without a currency sign.</p>
          </>
        )}
      </>
    ),
    hiring: (
      <>
        {field('hiringTitles', 'Hiring for these jobs', 'Sales Manager, SDR', 'Companies that have these jobs open now.')}
        {field('hiringLocations', 'Hiring in these places', 'Manchester')}
      </>
    ),
    contact: pdl ? (
      <>
        {tickBox('verifiedOnly', 'Only people with a work email')}
        {tickBox('hasMobile', 'Only people with a mobile number')}
        {tickBox('hasLinkedin', 'Only people with a LinkedIn page')}
      </>
    ) : (
      <>
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={form.verifiedOnly} onChange={(e) => onChange({ verifiedOnly: e.target.checked })} />
          <span>Only people with a verified email</span>
        </label>
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={withPhones} onChange={(e) => onWithPhones(e.target.checked)} />
          <span className="min-w-0">
            Also get phone numbers
            <span className="block text-xs text-muted-foreground">
              8 more credits for each person a number is found for. Only numbers Apollo marks as valid are kept.
              Untick this to pay only for the email.
            </span>
          </span>
        </label>
      </>
    ),
  };

  return (
    <form
      aria-label="Filters" className="flex flex-col rounded-lg border border-border bg-card"
      onSubmit={(event) => { event.preventDefault(); onSearch(); }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <SlidersHorizontal className="h-4 w-4 text-muted-foreground" aria-hidden />
          Filters{total > 0 && <span className="ml-1.5 rounded-full bg-foreground px-1.5 py-0.5 text-xs font-medium text-background tabular-nums">{total}</span>}
        </h2>
        {total > 0 && <Button type="button" variant="ghost" size="sm" onClick={onClear}>Clear all</Button>}
      </div>

      {sectionsFor(source).map((section) => {
        const on = sectionCount(form, section.key);
        return (
          // People and Company are what most searches use: they start open.
          <details key={section.key} open={section.key !== 'hiring'} className="group border-b border-border">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-foreground hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              <span className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-muted text-muted-foreground">{SECTION_ICON[section.key]}</span>
                {section.title}
                {on > 0 && <span className="ml-1.5 rounded-full border border-border px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums" aria-label={`${on} on`}>{on}</span>}
              </span>
              <span aria-hidden className="text-xs text-muted-foreground group-open:hidden">Show</span>
              <span aria-hidden className="hidden text-xs text-muted-foreground group-open:inline">Hide</span>
            </summary>
            <div className="flex flex-col gap-3 px-4 pb-4">
              <p className="text-xs text-muted-foreground">{section.hint}</p>
              {body[section.key]}
            </div>
          </details>
        );
      })}

      <div className="sticky bottom-0 flex flex-col gap-2 rounded-b-lg bg-card px-4 py-3">
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        <Button type="submit" disabled={searching} className="w-full">
          {searching ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}
          Search
        </Button>
        <span className="text-center text-xs text-muted-foreground">
          {pdl ? 'Each person shown uses 1 People Data Labs credit. You are asked first.' : 'No credit is used until you add somebody.'}
        </span>
      </div>
    </form>
  );
};

export default FilterPanel;
