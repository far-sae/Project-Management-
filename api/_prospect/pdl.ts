import { PDL_INDUSTRIES } from "./shared/options.js";
import type { FullProspectFilters, RevealedCompany, RevealedPerson } from "./shared/types.js";

/**
 * People Data Labs' person search (docs.peopledatalabs.com), and nothing
 * else: its licence lets a product show the people it finds to its own
 * customers, which Apollo's standard licence does not.
 *
 *  - One credit for each person returned. There is no free look first, so the
 *    size asked for is the most a search can cost. (The "preview search" that
 *    only counts is for enterprise accounts with a key of its own.) A count,
 *    for buyer groups, is therefore the smallest search there is: one person,
 *    and the `total` that comes with every answer (groupRoutes.ts).
 *  - The search is a GET with the Elasticsearch query in the address; the key
 *    goes in the X-Api-Key header, never in the address.
 *  - Only the work email is used: the `emails` list holds old addresses, which
 *    People Data Labs says not to write to.
 *  - No match is a 404, which is "nobody", not a failure.
 */

export const PDL_URL = "https://api.peopledatalabs.com/v5/person/search";
/** The most people one search may return (People Data Labs allows 100). */
export const PDL_SIZE_MAX = 100;
/** How many emails can be left out of a search at once (People Data Labs takes 1000 values in a list). */
const EXCLUDE_MAX = 1000;

/** The fields asked for: what a lead is made of, so nothing else is paid for or held. */
const FIELDS = [
  "id", "first_name", "last_name", "full_name", "job_title", "work_email", "linkedin_url", "mobile_phone",
  "location_locality", "location_region", "location_country",
  "job_company_name", "job_company_website", "job_company_industry", "job_company_size",
  "job_company_location_locality", "job_company_location_region", "job_company_location_country",
].join(",");

/** A failed request: the HTTP status only (0 when it could not be reached). Never People Data Labs' own text. */
export class PdlError extends Error {
  constructor(readonly status: number) {
    super(`people data labs request failed (${status})`);
    this.name = "PdlError";
  }
}

const low = (s: string): string => s.trim().toLowerCase();

/** Short names people type for a few countries, as People Data Labs writes them. */
const PLACE_ALIASES: Record<string, string> = {
  uk: "united kingdom", "u.k.": "united kingdom", "great britain": "united kingdom", britain: "united kingdom",
  us: "united states", usa: "united states", "u.s.": "united states", "u.s.a.": "united states", america: "united states",
  uae: "united arab emirates", ksa: "saudi arabia",
};
const placeOf = (s: string): string => PLACE_ALIASES[low(s)] ?? low(s);

/** Apollo's seniority words (the ones the page offers) as People Data Labs' job_title_levels. */
const LEVELS: Record<string, string> = {
  owner: "owner", founder: "owner", c_suite: "cxo", partner: "partner", vp: "vp", head: "director",
  director: "director", manager: "manager", senior: "senior", entry: "entry", intern: "training",
};

/** Company sizes as the page writes them ("11,50") as People Data Labs' ranges. */
const SIZES: Record<string, string[]> = {
  "1,10": ["1-10"], "11,50": ["11-50"], "51,200": ["51-200"], "201,500": ["201-500"], "501,1000": ["501-1000"],
  "1001,5000": ["1001-5000"], "5001,1000000": ["5001-10000", "10001+"],
};

const industryKey = (s: string): string => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z]/g, "");
const INDUSTRY_BY_KEY = new Map(PDL_INDUSTRIES.map((name) => [industryKey(name), name as string]));

/** An industry name (Apollo's spelling or People Data Labs') as People Data Labs writes it, or null. */
export const pdlIndustry = (name: string): string | null => INDUSTRY_BY_KEY.get(industryKey(name)) ?? null;

const unique = (values: string[]): string[] => [...new Set(values)];

/** "Somewhere" as a city, a region or a country. */
const placeTerms = (prefix: string, places: string[]) =>
  places.flatMap((p) => {
    const v = placeOf(p);
    return [{ term: { [`${prefix}_locality`]: v } }, { term: { [`${prefix}_region`]: v } }, { term: { [`${prefix}_country`]: v } }];
  });

/** "YYYY-MM" for `months` before `now`. */
function monthsBefore(now: Date, months: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  return d.toISOString().slice(0, 7);
}

/**
 * The filters as People Data Labs' Elasticsearch query. Every list is "any of
 * these". `excludeEmails`: people whose work email is already a lead, so they
 * are not paid for again.
 */
export function pdlQuery(f: FullProspectFilters, now: Date, excludeEmails: string[] = []): Record<string, unknown> {
  const must: unknown[] = [];
  const filter: unknown[] = [];
  const mustNot: unknown[] = [];
  const anyOf = (should: unknown[]) => { if (should.length) must.push({ bool: { should } }); };

  anyOf(f.exactTitles ? f.titles.map((t) => ({ term: { job_title: low(t) } })) : f.titles.map((t) => ({ match_phrase: { "job_title.text": low(t) } })));
  for (const t of f.notTitles) mustNot.push({ match_phrase: { "job_title.text": low(t) } });
  if (f.name) anyOf([{ term: { full_name: low(f.name) } }, { term: { first_name: low(f.name) } }, { term: { last_name: low(f.name) } }]);
  if (f.keywords) {
    const k = low(f.keywords);
    anyOf([{ match_phrase: { "job_title.text": k } }, { term: { skills: k } }, { term: { job_company_industry: k } }, { term: { job_company_name: k } }]);
  }
  anyOf(placeTerms("location", f.locations));
  mustNot.push(...placeTerms("location", f.notLocations));
  anyOf(placeTerms("job_company_location", f.companyLocations));
  mustNot.push(...placeTerms("job_company_location", f.notCompanyLocations));

  const levels = unique(f.seniorities.map((s) => LEVELS[s]).filter((v): v is string => Boolean(v)));
  if (levels.length) filter.push({ terms: { job_title_levels: levels } });
  if (f.roles.length) filter.push({ terms: { job_title_role: f.roles } });
  const sizes = unique(f.sizes.flatMap((s) => SIZES[s] ?? []));
  if (sizes.length) filter.push({ terms: { job_company_size: sizes } });
  const industries = unique(f.industries.map(pdlIndustry).filter((v): v is string => v !== null));
  if (industries.length) filter.push({ terms: { job_company_industry: industries } });
  if (f.domains.length) filter.push({ terms: { job_company_website: f.domains } });
  if (f.notDomains.length) mustNot.push({ terms: { job_company_website: f.notDomains } });
  if (f.companyNames.length) filter.push({ terms: { job_company_name: f.companyNames.map(low) } });
  if (f.skills.length) filter.push({ terms: { skills: f.skills.map(low) } });
  if (f.schools.length) filter.push({ terms: { "education.school.name": f.schools.map(low) } });
  if (f.yearsMin !== null || f.yearsMax !== null) {
    filter.push({ range: { inferred_years_experience: { ...(f.yearsMin !== null ? { gte: f.yearsMin } : {}), ...(f.yearsMax !== null ? { lte: f.yearsMax } : {}) } } });
  }
  if (f.startedWithinMonths !== null) filter.push({ range: { job_start_date: { gte: monthsBefore(now, f.startedWithinMonths) } } });
  if (f.verifiedOnly) filter.push({ exists: { field: "work_email" } });
  if (f.hasMobile) filter.push({ exists: { field: "mobile_phone" } });
  if (f.hasLinkedin) filter.push({ exists: { field: "linkedin_url" } });
  const skip = unique(excludeEmails.map(low).filter((e) => e.includes("@"))).slice(0, EXCLUDE_MAX);
  if (skip.length) mustNot.push({ terms: { work_email: skip } });

  const bool: Record<string, unknown[]> = {};
  if (must.length) bool.must = must;
  if (filter.length) bool.filter = filter;
  if (mustNot.length) bool.must_not = mustNot;
  return { bool };
}

const str = (v: unknown, max = 300): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function companyOf(r: Record<string, unknown>): RevealedCompany | null {
  const name = str(r.job_company_name, 200);
  if (!name) return null;
  return {
    name,
    website: str(r.job_company_website, 300),
    industry: str(r.job_company_industry, 120),
    size: null,
    sizeRange: str(r.job_company_size, 20),
    city: str(r.job_company_location_locality, 120),
    state: str(r.job_company_location_region, 120),
    country: str(r.job_company_location_country, 120),
    phone: "",
  };
}

function personOf(raw: unknown): RevealedPerson | null {
  const r = obj(raw);
  const id = r ? str(r.id, 64) : "";
  if (!r || !id) return null;
  const email = str(r.work_email, 254);
  const linkedin = str(r.linkedin_url, 300);
  const phone = str(r.mobile_phone, 20);
  return {
    id,
    firstName: str(r.first_name, 100),
    lastName: str(r.last_name, 100),
    title: str(r.job_title, 200),
    email: email.includes("@") ? email.toLowerCase() : "",
    // Checked by us before the person is added (MillionVerifier): People Data Labs does not say.
    emailStatus: "",
    linkedinUrl: linkedin ? (/^https?:\/\//i.test(linkedin) ? linkedin : `https://${linkedin}`) : "",
    city: str(r.location_locality, 120),
    state: str(r.location_region, 120),
    country: str(r.location_country, 120),
    phone: /^\+?\d{6,16}$/.test(phone) ? phone : "",
    company: companyOf(r),
  };
}

export type PdlResult = {
  total: number; people: RevealedPerson[]; nextToken: string | null; credits: number;
  /**
   * The account's plan hides addresses: People Data Labs answered `true` where an email or a phone number
   * would be (its free plan does), and no real email came back. Nobody of this answer can be written to.
   */
  contactHidden: boolean;
};

/** One search: up to `size` people (each costs a credit), and the token that brings the next ones. */
export async function pdlSearch(
  fetchFn: typeof fetch,
  key: string,
  f: FullProspectFilters,
  size: number,
  scrollToken: string | null,
  now: Date,
  excludeEmails: string[] = [],
): Promise<PdlResult> {
  const q = new URLSearchParams();
  q.set("query", JSON.stringify(pdlQuery(f, now, excludeEmails)));
  q.set("size", String(Math.max(1, Math.min(PDL_SIZE_MAX, Math.floor(size)))));
  if (scrollToken) q.set("scroll_token", scrollToken);
  q.set("titlecase", "true");
  q.set("data_include", FIELDS);
  let response: Response;
  try {
    response = await fetchFn(`${PDL_URL}?${q.toString()}`, { method: "GET", headers: { "X-Api-Key": key, Accept: "application/json" } });
  } catch {
    throw new PdlError(0);
  }
  if (response.status === 404) return { total: 0, people: [], nextToken: null, credits: 0, contactHidden: false };
  if (!response.ok) throw new PdlError(response.status);
  let json: Record<string, unknown>;
  try {
    json = obj(await response.json()) ?? {};
  } catch {
    throw new PdlError(0);
  }
  const rows = Array.isArray(json.data) ? json.data : [];
  const people = rows.map(personOf).filter((p): p is RevealedPerson => p !== null);
  // "true" in the place of an address, and not one real email in the whole answer: the plan hides them.
  const contactHidden = rows.some((r) => obj(r)?.work_email === true || obj(r)?.mobile_phone === true) && people.every((p) => p.email === "");
  const total = typeof json.total === "number" && json.total >= 0 ? Math.floor(json.total) : people.length;
  const spent = Number(response.headers.get("x-call-credits-spent"));
  const token = str(json.scroll_token, 2000);
  return {
    total,
    people,
    nextToken: token && people.length > 0 ? token : null,
    credits: Number.isFinite(spent) && spent >= 0 && response.headers.has("x-call-credits-spent") ? spent : people.length,
    contactHidden,
  };
}
