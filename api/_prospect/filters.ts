import { COMPANY_SIZES, INDUSTRIES, PDL_INDUSTRIES, PDL_ROLES, PER_PAGE_OPTIONS, SENIORITIES } from "./shared/options.js";
import type { FullProspectFilters } from "./shared/types.js";

export { PER_PAGE_OPTIONS, SENIORITIES };

/**
 * The filters of Find leads, made safe: what a person typed, what a saved
 * search holds and what the AI filled in all go through readFilters() before
 * a search is built from them (pdl.ts).
 */

export const PER_PAGE = 25;
/** How many values one filter may carry. */
export const LIST_MAX = 25;

const str = (v: unknown, max = 300): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A list of short texts: trimmed, without repeats (whatever the capitals), at most LIST_MAX. */
function list(raw: unknown, clean: (text: string) => string = (t) => t): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const text = clean(str(item, 120));
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length === LIST_MAX) break;
  }
  return out;
}

/** "https://www.Northwind.example/about" → "northwind.example"; anything that is not a domain → "". */
export function bareDomain(raw: string): string {
  const host = raw.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#@]/)[0] ?? "";
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : "";
}

/** A whole amount of money above nothing and below the absurd, or null. */
function amount(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  const whole = Math.round(raw);
  return whole > 0 && whole <= 1_000_000_000_000 ? whole : null;
}

/** A whole number from `min` to `max`, or null. */
function whole(raw: unknown, min: number, max: number): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  const n = Math.round(raw);
  return n >= min && n <= max ? n : null;
}

/** How many people a page shows: one of the sizes offered, else the usual one. */
export function readPerPage(raw: unknown): number {
  const asked = Number(raw);
  return (PER_PAGE_OPTIONS as readonly number[]).includes(asked) ? asked : PER_PAGE;
}

/** What the page sent, made safe. The same for what a person typed, what a saved search holds and what the AI filled in. */
export function readFilters(raw: unknown): FullProspectFilters {
  const f = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const low = amount(f.revenueMin);
  const high = amount(f.revenueMax);
  const swapped = low !== null && high !== null && low > high;
  const yearsLow = whole(f.yearsMin, 0, 60);
  const yearsHigh = whole(f.yearsMax, 0, 60);
  const yearsSwapped = yearsLow !== null && yearsHigh !== null && yearsLow > yearsHigh;
  return {
    titles: list(f.titles),
    locations: list(f.locations),
    keywords: str(f.keywords, 200),
    domains: list(f.domains, bareDomain),
    sizes: list(f.sizes).filter((s) => (COMPANY_SIZES as readonly string[]).includes(s) || /^\d{1,7},\d{1,7}$/.test(s)),
    seniorities: list(f.seniorities).filter((s) => (SENIORITIES as readonly string[]).includes(s)),
    verifiedOnly: f.verifiedOnly !== false,
    name: str(f.name, 120),
    exactTitles: f.exactTitles === true,
    notTitles: list(f.notTitles),
    notLocations: list(f.notLocations),
    notDomains: list(f.notDomains, bareDomain),
    companyLocations: list(f.companyLocations),
    notCompanyLocations: list(f.notCompanyLocations),
    // Matched on the whole name only, so a name on neither list (Apollo's, People Data Labs') is dropped here and not sent to find nobody.
    industries: list(f.industries, (t) => t.toLowerCase()).filter((s) => (INDUSTRIES as readonly string[]).includes(s) || (PDL_INDUSTRIES as readonly string[]).includes(s)),
    revenueMin: swapped ? high : low,
    revenueMax: swapped ? low : high,
    hiringTitles: list(f.hiringTitles),
    hiringLocations: list(f.hiringLocations),
    roles: list(f.roles, (t) => t.toLowerCase()).filter((s) => (PDL_ROLES as readonly string[]).includes(s)),
    yearsMin: yearsSwapped ? yearsHigh : yearsLow,
    yearsMax: yearsSwapped ? yearsLow : yearsHigh,
    skills: list(f.skills),
    schools: list(f.schools),
    companyNames: list(f.companyNames),
    startedWithinMonths: whole(f.startedWithinMonths, 1, 60),
    hasMobile: f.hasMobile === true,
    hasLinkedin: f.hasLinkedin === true,
  };
}

/**
 * True when there is something to search by. "Work email only", and the
 * filters that only leave people out, are not that: everybody but a few is
 * still the whole database.
 */
export const hasFilters = (f: FullProspectFilters): boolean =>
  f.titles.length + f.locations.length + f.domains.length + f.sizes.length + f.seniorities.length
    + f.companyLocations.length + f.industries.length + f.hiringTitles.length + f.hiringLocations.length
    + f.roles.length + f.skills.length + f.schools.length + f.companyNames.length > 0
  || f.keywords !== "" || f.name !== "" || f.revenueMin !== null || f.revenueMax !== null
  || f.yearsMin !== null || f.yearsMax !== null || f.startedWithinMonths !== null;

