import { COMPANY_SIZES } from "./shared/options.js";
import type { SharedFacts, Tally, WonCompany } from "./shared/groups.js";
import type { CrmCompany } from "./groupsStore.js";

/**
 * "Like the clients you won": what the companies of the Won deals share.
 *
 * People Data Labs has no "companies like this one", so the app does it in
 * the open: it counts the industry, the size and the country of the won
 * companies, and the job titles of the people who bought, and the AI turns
 * the most common ones into searches (groups.ts). Nothing here asks anybody
 * anything: it only counts what the CRM holds.
 */

/** How many values of each kind are shown and handed to the AI. */
const TOP = 5;

const tidy = (s: string): string => s.replace(/\s+/g, " ").trim();
/** "united kingdom" → "United Kingdom". */
export const titleCase = (s: string): string => tidy(s).toLowerCase().replace(/(^|[\s-])([a-z])/g, (_m, gap: string, letter: string) => gap + letter.toUpperCase());

/** Counted without regard to capitals; shown as `show` writes the first one seen. Most common first, then A to Z. */
function tally(values: string[], show: (value: string) => string): Tally[] {
  const seen = new Map<string, Tally>();
  for (const raw of values) {
    const value = tidy(raw);
    if (!value) continue;
    const key = value.toLowerCase();
    const at = seen.get(key);
    if (at) at.count += 1; else seen.set(key, { value: show(value), count: 1 });
  }
  return [...seen.values()].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)).slice(0, TOP);
}

export function sharedFacts(companies: Array<Pick<CrmCompany, "industry" | "size" | "country">>, titles: string[]): SharedFacts {
  return {
    industries: tally(companies.map((c) => c.industry), (v) => v.toLowerCase()),
    sizes: tally(companies.map((c) => c.size), (v) => v),
    countries: tally(companies.map((c) => c.country), titleCase),
    titles: tally(titles, (v) => v),
  };
}

/** Its industry, size and country are all known. */
export const isComplete = (c: Pick<CrmCompany, "industry" | "size" | "country">): boolean => Boolean(c.industry.trim() && c.size.trim() && c.country.trim());

export const wonCompanyOf = (c: CrmCompany): WonCompany => ({
  id: c.id, name: c.name, website: c.website, industry: c.industry, size: c.size, country: c.country, complete: isComplete(c),
});

/**
 * A company size as the CRM holds it ("11-50", "11,50", "10001+", "about 30
 * people") as the filter of Find leads writes it ("11,50"), or "" when it
 * cannot be told.
 */
export function sizeFilterOf(raw: string): string {
  const text = raw.replace(/[\s,](?=\d{3}\b)/g, "");
  const numbers = (text.match(/\d+/g) ?? []).map(Number).filter((n) => Number.isFinite(n));
  if (numbers.length === 0) return "";
  // "11,50" as the filter itself writes it.
  if ((COMPANY_SIZES as readonly string[]).includes(raw.trim())) return raw.trim();
  const people = numbers[0];
  for (const size of COMPANY_SIZES) {
    const [low, high] = size.split(",").map(Number);
    if (people >= low && people <= high) return size;
  }
  return "";
}
