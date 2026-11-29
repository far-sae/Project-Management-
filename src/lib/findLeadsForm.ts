// The filters of Find leads as the page holds them. A person types lists with
// commas between them; the search wants lists. A saved search, and what the
// AI filled in, come the other way. What is on is also shown as short labels
// that can be taken off one by one. Pure: nothing here asks the server.
import { SENIORITY_OPTIONS, SIZE_OPTIONS, splitList } from '@/lib/crmProspects';
import type { LeadSource, ProspectFilters } from '../../api/_prospect/shared/types';
import { PDL_ROLES } from '../../api/_prospect/shared/options';

/** Every filter as it is typed. Lists are text with commas; choices are arrays. */
export interface FilterForm {
  name: string;
  titles: string;
  exactTitles: boolean;
  notTitles: string;
  seniorities: string[];
  locations: string;
  notLocations: string;
  keywords: string;
  domains: string;
  notDomains: string;
  companyLocations: string;
  notCompanyLocations: string;
  industries: string[];
  sizes: string[];
  revenueMin: string;
  revenueMax: string;
  hiringTitles: string;
  hiringLocations: string;
  verifiedOnly: boolean;
  // People Data Labs only.
  roles: string[];
  yearsMin: string;
  yearsMax: string;
  skills: string;
  schools: string;
  companyNames: string;
  /** "" for any time, else a number of months. */
  startedWithinMonths: string;
  hasMobile: boolean;
  hasLinkedin: boolean;
}

export const EMPTY_FORM: FilterForm = {
  name: '', titles: '', exactTitles: false, notTitles: '', seniorities: [], locations: '', notLocations: '', keywords: '',
  domains: '', notDomains: '', companyLocations: '', notCompanyLocations: '', industries: [], sizes: [], revenueMin: '', revenueMax: '',
  hiringTitles: '', hiringLocations: '', verifiedOnly: true,
  roles: [], yearsMin: '', yearsMax: '', skills: '', schools: '', companyNames: '', startedWithinMonths: '', hasMobile: false, hasLinkedin: false,
};

/** "human_resources" → "Human resources". */
const words = (value: string): string => {
  const text = value.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** The areas of work People Data Labs knows, to choose from. */
export const ROLE_CHOICES: Array<{ value: string; label: string }> = PDL_ROLES.filter((r) => r !== 'unemployed').map((value) => ({ value, label: words(value) }));

/** How recently the person started the job they have now. */
export const STARTED_CHOICES: Array<{ value: string; label: string }> = [
  { value: '', label: 'Any time' }, { value: '3', label: 'The last 3 months' }, { value: '6', label: 'The last 6 months' },
  { value: '12', label: 'The last year' }, { value: '24', label: 'The last 2 years' },
];

/** A whole number of years from 0 to 60, or null. */
function years(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n <= 60 ? n : null;
}

/** The seniorities the page offers: Apollo's, with "Intern" which the first page left out. */
export const SENIORITY_CHOICES: Array<{ value: string; label: string }> = [...SENIORITY_OPTIONS, { value: 'intern', label: 'Intern' }];

/** "1,500,000", "£2m", "750k", "2bn" → the whole amount, or null. */
function money(text: string): number | null {
  const m = /^[^\d-]*(\d[\d,]*(?:\.\d+)?)\s*(k|m|bn|b)?\b/i.exec(text.trim());
  if (!m || text.trim().startsWith('-')) return null;
  const n = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = (m[2] ?? '').toLowerCase();
  const times = unit === 'k' ? 1_000 : unit === 'm' ? 1_000_000 : unit === 'bn' || unit === 'b' ? 1_000_000_000 : 1;
  return Math.round(n * times);
}

export const moneyText = (n: number): string => n.toLocaleString('en-GB');

/**
 * The search for what is typed. A filter that was added after the first
 * version of the page is left out when it is empty, so a search without any
 * of them is exactly the request it always was.
 */
export function formToFilters(f: FilterForm): ProspectFilters {
  const out: ProspectFilters = {
    titles: splitList(f.titles), locations: splitList(f.locations), keywords: f.keywords.trim(), domains: splitList(f.domains),
    sizes: [...f.sizes], seniorities: [...f.seniorities], verifiedOnly: f.verifiedOnly,
  };
  if (f.name.trim()) out.name = f.name.trim();
  if (f.exactTitles) out.exactTitles = true;
  const lists: Array<[keyof ProspectFilters, string]> = [
    ['notTitles', f.notTitles], ['notLocations', f.notLocations], ['notDomains', f.notDomains], ['companyLocations', f.companyLocations],
    ['notCompanyLocations', f.notCompanyLocations], ['hiringTitles', f.hiringTitles], ['hiringLocations', f.hiringLocations],
  ];
  for (const [key, text] of lists) {
    const values = splitList(text);
    if (values.length) (out as Record<string, unknown>)[key] = values;
  }
  if (f.industries.length) out.industries = [...f.industries];
  const low = money(f.revenueMin);
  const high = money(f.revenueMax);
  if (low !== null) out.revenueMin = low;
  if (high !== null) out.revenueMax = high;
  if (f.roles.length) out.roles = [...f.roles];
  const yLow = years(f.yearsMin);
  const yHigh = years(f.yearsMax);
  if (yLow !== null) out.yearsMin = yLow;
  if (yHigh !== null) out.yearsMax = yHigh;
  for (const [key, text] of [['skills', f.skills], ['schools', f.schools], ['companyNames', f.companyNames]] as const) {
    const values = splitList(text);
    if (values.length) out[key] = values;
  }
  if (f.startedWithinMonths) out.startedWithinMonths = Number(f.startedWithinMonths);
  if (f.hasMobile) out.hasMobile = true;
  if (f.hasLinkedin) out.hasLinkedin = true;
  return out;
}

/** True when there is nothing to search by. Leaving people out, and "verified only", are not a search. */
export function isEmptySearch(f: ProspectFilters): boolean {
  const lists = [f.titles, f.locations, f.domains, f.sizes, f.seniorities, f.companyLocations, f.industries, f.hiringTitles, f.hiringLocations, f.roles, f.skills, f.schools, f.companyNames];
  return lists.every((l) => !l || l.length === 0) && !f.keywords && !f.name && (f.revenueMin ?? null) === null && (f.revenueMax ?? null) === null
    && (f.yearsMin ?? null) === null && (f.yearsMax ?? null) === null && (f.startedWithinMonths ?? null) === null;
}

const texts = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : []);
const joined = (raw: unknown): string => texts(raw).join(', ');

/** What is typed, for a search that was saved or that the AI filled in. Anything that is not a search gives the empty form. */
export function filtersToForm(raw: unknown): FilterForm {
  const f = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const amount = (v: unknown): string => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? String(Math.round(v)) : '');
  return {
    name: typeof f.name === 'string' ? f.name : '',
    titles: joined(f.titles), exactTitles: f.exactTitles === true, notTitles: joined(f.notTitles),
    seniorities: texts(f.seniorities), locations: joined(f.locations), notLocations: joined(f.notLocations),
    keywords: typeof f.keywords === 'string' ? f.keywords : '',
    domains: joined(f.domains), notDomains: joined(f.notDomains), companyLocations: joined(f.companyLocations), notCompanyLocations: joined(f.notCompanyLocations),
    industries: texts(f.industries), sizes: texts(f.sizes), revenueMin: amount(f.revenueMin), revenueMax: amount(f.revenueMax),
    hiringTitles: joined(f.hiringTitles), hiringLocations: joined(f.hiringLocations),
    verifiedOnly: f.verifiedOnly !== false,
    roles: texts(f.roles),
    yearsMin: typeof f.yearsMin === 'number' && f.yearsMin >= 0 ? String(Math.round(f.yearsMin)) : '',
    yearsMax: typeof f.yearsMax === 'number' && f.yearsMax >= 0 ? String(Math.round(f.yearsMax)) : '',
    skills: joined(f.skills), schools: joined(f.schools), companyNames: joined(f.companyNames),
    startedWithinMonths: STARTED_CHOICES.some((c) => c.value && c.value === String(f.startedWithinMonths)) ? String(f.startedWithinMonths) : '',
    hasMobile: f.hasMobile === true, hasLinkedin: f.hasLinkedin === true,
  };
}

/** "information technology & services" → "Information Technology & Services". */
export const industryLabel = (name: string): string => name.replace(/(^|[\s/-])([a-z])/g, (_, lead: string, letter: string) => lead + letter.toUpperCase());

// ── the parts of the filters ────────────────────────────────────────────────

export type SectionKey = 'people' | 'experience' | 'company' | 'hiring' | 'contact';

export const FILTER_SECTIONS: Array<{ key: SectionKey; title: string; hint: string }> = [
  { key: 'people', title: 'People', hint: 'Who the person is.' },
  { key: 'experience', title: 'Experience and skills', hint: 'What the person does and knows.' },
  { key: 'company', title: 'Company', hint: 'Where the person works.' },
  { key: 'hiring', title: 'Hiring', hint: 'Companies that are looking for people now.' },
  { key: 'contact', title: 'Email and phone', hint: 'What you get when you add somebody.' },
];

/** The parts of the filters each source can search by: People Data Labs knows experience but not hiring. */
export const sectionsFor = (source: LeadSource): typeof FILTER_SECTIONS =>
  FILTER_SECTIONS.filter((s) => (source === 'pdl' ? s.key !== 'hiring' : s.key !== 'experience'));

/** One thing that is on: what to show, and enough to take it off again. */
export interface ActiveFilter {
  section: SectionKey;
  field: keyof FilterForm | 'revenue' | 'years';
  /** The one value of a list or of a set of choices this stands for. */
  value?: string;
  text: string;
}

const optionLabel = (options: Array<{ value: string; label: string }>, value: string): string => options.find((o) => o.value === value)?.label ?? value;

/** Everything that is on, in the order of the filters. One for each value, so each can be taken off by itself. */
export function activeFilters(f: FilterForm): ActiveFilter[] {
  const out: ActiveFilter[] = [];
  const list = (section: SectionKey, field: keyof FilterForm, words: string) => {
    for (const value of splitList(f[field] as string)) out.push({ section, field, value, text: `${words}: ${value}` });
  };
  if (f.name.trim()) out.push({ section: 'people', field: 'name', text: `Name: ${f.name.trim()}` });
  list('people', 'titles', 'Title');
  if (f.exactTitles) out.push({ section: 'people', field: 'exactTitles', text: 'Exact titles only' });
  list('people', 'notTitles', 'Not title');
  for (const value of f.seniorities) out.push({ section: 'people', field: 'seniorities', value, text: `Seniority: ${optionLabel(SENIORITY_CHOICES, value)}` });
  list('people', 'locations', 'Lives in');
  list('people', 'notLocations', 'Not in');
  if (f.keywords.trim()) out.push({ section: 'people', field: 'keywords', text: `Keywords: ${f.keywords.trim()}` });

  for (const value of f.roles) out.push({ section: 'experience', field: 'roles', value, text: `Job area: ${optionLabel(ROLE_CHOICES, value)}` });
  const yLow = years(f.yearsMin);
  const yHigh = years(f.yearsMax);
  if (yLow !== null || yHigh !== null) {
    const text = yLow !== null && yHigh !== null ? `${yLow} to ${yHigh} years` : yLow !== null ? `${yLow}+ years` : `up to ${yHigh} years`;
    out.push({ section: 'experience', field: 'years', text: `Experience: ${text}` });
  }
  list('experience', 'skills', 'Skill');
  list('experience', 'schools', 'School');
  if (f.startedWithinMonths) out.push({ section: 'experience', field: 'startedWithinMonths', text: `New in the job: ${optionLabel(STARTED_CHOICES, f.startedWithinMonths).toLowerCase()}` });

  list('company', 'domains', 'Company');
  list('company', 'companyNames', 'Company name');
  list('company', 'notDomains', 'Not company');
  list('company', 'companyLocations', 'Head office in');
  list('company', 'notCompanyLocations', 'Head office not in');
  for (const value of f.industries) out.push({ section: 'company', field: 'industries', value, text: `Industry: ${industryLabel(value)}` });
  for (const value of f.sizes) out.push({ section: 'company', field: 'sizes', value, text: `Size: ${optionLabel(SIZE_OPTIONS, value)}` });
  const low = money(f.revenueMin);
  const high = money(f.revenueMax);
  if (low !== null || high !== null) {
    const text = low !== null && high !== null ? `${moneyText(low)} to ${moneyText(high)}` : low !== null ? `from ${moneyText(low)}` : `up to ${moneyText(high as number)}`;
    out.push({ section: 'company', field: 'revenue', text: `Revenue: ${text}` });
  }

  list('hiring', 'hiringTitles', 'Hiring for');
  list('hiring', 'hiringLocations', 'Hiring in');

  // The page starts with verified emails only: only the change from that is something that was switched.
  if (!f.verifiedOnly) out.push({ section: 'contact', field: 'verifiedOnly', text: 'Also people without a verified email' });
  if (f.hasMobile) out.push({ section: 'contact', field: 'hasMobile', text: 'With a mobile number' });
  if (f.hasLinkedin) out.push({ section: 'contact', field: 'hasLinkedin', text: 'With a LinkedIn page' });
  return out;
}

/** The form with one of the things that are on taken off. */
export function withoutFilter(f: FilterForm, off: ActiveFilter): FilterForm {
  if (off.field === 'revenue') return { ...f, revenueMin: '', revenueMax: '' };
  if (off.field === 'years') return { ...f, yearsMin: '', yearsMax: '' };
  if (off.field === 'verifiedOnly') return { ...f, verifiedOnly: true };
  const now = f[off.field];
  if (typeof now === 'boolean') return { ...f, [off.field]: false };
  if (Array.isArray(now)) return { ...f, [off.field]: now.filter((v) => v !== off.value) };
  if (off.value === undefined) return { ...f, [off.field]: '' };
  // One value of a typed list: the others stay, as they were written.
  return { ...f, [off.field]: splitList(now).filter((v) => v.toLowerCase() !== off.value?.toLowerCase()).join(', ') };
}

/** How many things are on in one part of the filters. */
export const sectionCount = (f: FilterForm, section: SectionKey): number => activeFilters(f).filter((a) => a.section === section).length;
