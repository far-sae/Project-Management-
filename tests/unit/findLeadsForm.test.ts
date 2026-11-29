// @vitest-environment node
// The filters of Find leads as the page holds them: what is typed becomes the
// search, a saved or AI-filled search becomes what is typed, and what is on
// is shown as short labels that can be taken off one by one.
import { describe, expect, it } from 'vitest';
import {
  EMPTY_FORM, FILTER_SECTIONS, activeFilters, formToFilters, filtersToForm, industryLabel, isEmptySearch, moneyText, sectionCount, sectionsFor, withoutFilter,
  type FilterForm,
} from '@/lib/findLeadsForm';

const form = (over: Partial<FilterForm> = {}): FilterForm => ({ ...EMPTY_FORM, ...over });

describe('what is typed becomes the search', () => {
  it('is only the old seven things when nothing new was filled in, so an old search is asked as before', () => {
    expect(formToFilters(form({ titles: 'Head of Operations, COO', locations: 'United Kingdom', keywords: ' dental ', domains: 'northwind.example', seniorities: ['director'], sizes: ['11,50'] }))).toEqual({
      titles: ['Head of Operations', 'COO'], locations: ['United Kingdom'], keywords: 'dental', domains: ['northwind.example'], sizes: ['11,50'], seniorities: ['director'], verifiedOnly: true,
    });
  });

  it('carries every new filter that was filled in', () => {
    expect(formToFilters(form({
      name: ' Elena ', titles: 'CEO', exactTitles: true, notTitles: 'Intern; Assistant', notLocations: 'London', notDomains: 'harbour.example',
      companyLocations: 'Leeds', notCompanyLocations: 'Scotland', industries: ['retail'], revenueMin: '500,000', revenueMax: '5m', hiringTitles: 'Sales Manager', hiringLocations: 'Manchester',
      verifiedOnly: false,
    }))).toEqual({
      titles: ['CEO'], locations: [], keywords: '', domains: [], sizes: [], seniorities: [], verifiedOnly: false,
      name: 'Elena', exactTitles: true, notTitles: ['Intern', 'Assistant'], notLocations: ['London'], notDomains: ['harbour.example'],
      companyLocations: ['Leeds'], notCompanyLocations: ['Scotland'], industries: ['retail'], revenueMin: 500000, revenueMax: 5000000,
      hiringTitles: ['Sales Manager'], hiringLocations: ['Manchester'],
    });
  });

  it('reads money as people write it', () => {
    const money = (text: string) => formToFilters(form({ titles: 'CEO', revenueMin: text })).revenueMin ?? null;
    expect(money('1,500,000')).toBe(1500000);
    expect(money('£2m')).toBe(2000000);
    expect(money('750k')).toBe(750000);
    expect(money('1.5 M')).toBe(1500000);
    expect(money('2bn')).toBe(2000000000);
    expect(money('lots')).toBeNull();
    expect(money('')).toBeNull();
    expect(money('-5')).toBeNull();
  });

  it('is empty when there is nothing to search by: leaving people out is not a search', () => {
    expect(isEmptySearch(formToFilters(EMPTY_FORM))).toBe(true);
    expect(isEmptySearch(formToFilters(form({ notTitles: 'Intern', notLocations: 'London', exactTitles: true })))).toBe(true);
    for (const one of [{ name: 'Elena' }, { industries: ['retail'] }, { companyLocations: 'Leeds' }, { revenueMax: '1m' }, { hiringTitles: 'Sales Manager' }, { hiringLocations: 'Leeds' }, { titles: 'CEO' }]) {
      expect(isEmptySearch(formToFilters(form(one))), JSON.stringify(one)).toBe(false);
    }
  });
});

describe('a saved or AI-filled search becomes what is typed', () => {
  it('and comes back as the same search', () => {
    const filters = {
      titles: ['Practice Manager', 'Clinic Manager'], locations: ['United Kingdom'], keywords: 'dental', domains: [], sizes: ['11,50'], seniorities: ['manager'], verifiedOnly: true,
      name: '', exactTitles: false, notTitles: ['Intern'], notLocations: [], notDomains: [], companyLocations: [], notCompanyLocations: [],
      industries: ['hospital & health care'], revenueMin: 500000, revenueMax: null, hiringTitles: [], hiringLocations: [],
    };
    const typed = filtersToForm(filters);
    expect(typed.titles).toBe('Practice Manager, Clinic Manager');
    expect(typed.revenueMin).toBe('500000');
    expect(typed.revenueMax).toBe('');
    expect(formToFilters(typed)).toEqual({
      titles: ['Practice Manager', 'Clinic Manager'], locations: ['United Kingdom'], keywords: 'dental', domains: [], sizes: ['11,50'], seniorities: ['manager'], verifiedOnly: true,
      notTitles: ['Intern'], industries: ['hospital & health care'], revenueMin: 500000,
    });
  });

  it('reads a search that was saved before the new filters existed, and one that is not a search at all', () => {
    expect(filtersToForm({ titles: ['CEO'], locations: [], keywords: '', domains: [], sizes: [], seniorities: [], verifiedOnly: false })).toMatchObject({ titles: 'CEO', verifiedOnly: false, industries: [], name: '' });
    expect(filtersToForm(null)).toEqual(EMPTY_FORM);
    expect(filtersToForm({ titles: 'CEO', sizes: 'big', revenueMin: 'x' } as never)).toEqual(EMPTY_FORM);
  });
});

describe('what is on', () => {
  const on = form({ titles: 'CEO, Founder', exactTitles: true, notTitles: 'Intern', locations: 'Leeds', seniorities: ['c_suite'], sizes: ['11,50'], industries: ['marketing & advertising'], revenueMin: '1m', revenueMax: '5m', hiringTitles: 'Sales Manager' });

  it('is said in short labels, one for each value', () => {
    expect(activeFilters(on).map((f) => f.text)).toEqual([
      'Title: CEO', 'Title: Founder', 'Exact titles only', 'Not title: Intern', 'Seniority: C-level', 'Lives in: Leeds',
      'Industry: Marketing & Advertising', 'Size: 11–50', 'Revenue: 1,000,000 to 5,000,000', 'Hiring for: Sales Manager',
    ]);
    // "Verified email only" is how the page starts: it is not said as something that was added.
    expect(activeFilters(EMPTY_FORM)).toEqual([]);
    expect(activeFilters(form({ verifiedOnly: false })).map((f) => f.text)).toEqual(['Also people without a verified email']);
  });

  it('can be taken off one at a time', () => {
    const [ceo, founder, exact] = activeFilters(on);
    expect(withoutFilter(on, ceo).titles).toBe('Founder');
    expect(withoutFilter(withoutFilter(on, ceo), founder).titles).toBe('');
    expect(withoutFilter(on, exact).exactTitles).toBe(false);
    const revenue = activeFilters(on).find((f) => f.text.startsWith('Revenue'))!;
    expect(withoutFilter(on, revenue)).toMatchObject({ revenueMin: '', revenueMax: '' });
    const size = activeFilters(on).find((f) => f.text.startsWith('Size'))!;
    expect(withoutFilter(on, size).sizes).toEqual([]);
  });

  it('is counted for each part of the filters', () => {
    expect(FILTER_SECTIONS.map((s) => s.title)).toEqual(['People', 'Experience and skills', 'Company', 'Hiring', 'Email and phone']);
    expect(sectionsFor('pdl').map((s) => s.key)).toEqual(['people', 'experience', 'company', 'contact']);
    expect(sectionsFor('apollo').map((s) => s.key)).toEqual(['people', 'company', 'hiring', 'contact']);
    expect(sectionCount(on, 'people')).toBe(6);
    expect(sectionCount(on, 'company')).toBe(3);
    expect(sectionCount(on, 'hiring')).toBe(1);
    expect(sectionCount(EMPTY_FORM, 'people')).toBe(0);
  });
});

describe('words for what is shown', () => {
  it('writes an industry with capitals, and money with commas', () => {
    expect(industryLabel('information technology & services')).toBe('Information Technology & Services');
    expect(industryLabel('e-learning')).toBe('E-Learning');
    expect(industryLabel('airlines/aviation')).toBe('Airlines/Aviation');
    expect(moneyText(1500000)).toBe('1,500,000');
  });
});

describe('the People Data Labs filters', () => {
  const form = {
    ...EMPTY_FORM, roles: ['sales', 'human_resources'], yearsMin: '5', yearsMax: '15', skills: 'Salesforce, HubSpot', schools: 'University of Leeds',
    companyNames: 'Harbour Dental', startedWithinMonths: '6', hasMobile: true, hasLinkedin: true,
  };

  it('go to the search, and come back from a saved one', () => {
    const filters = formToFilters(form);
    expect(filters).toMatchObject({
      roles: ['sales', 'human_resources'], yearsMin: 5, yearsMax: 15, skills: ['Salesforce', 'HubSpot'], schools: ['University of Leeds'],
      companyNames: ['Harbour Dental'], startedWithinMonths: 6, hasMobile: true, hasLinkedin: true,
    });
    expect(isEmptySearch(filters)).toBe(false);
    expect(filtersToForm(filters)).toEqual({ ...form, titles: '', locations: '', domains: '' });
    expect(formToFilters(EMPTY_FORM)).not.toHaveProperty('roles');
  });

  it('are shown as labels that can be taken off', () => {
    const texts = activeFilters(form).map((a) => a.text);
    expect(texts).toEqual(expect.arrayContaining([
      'Job area: Sales', 'Job area: Human resources', 'Experience: 5 to 15 years', 'Skill: Salesforce', 'School: University of Leeds',
      'New in the job: the last 6 months', 'Company name: Harbour Dental', 'With a mobile number', 'With a LinkedIn page',
    ]));
    const years = activeFilters(form).find((a) => a.field === 'years')!;
    expect(withoutFilter(form, years)).toMatchObject({ yearsMin: '', yearsMax: '' });
    expect(sectionCount(form, 'experience')).toBe(7);
  });
});
