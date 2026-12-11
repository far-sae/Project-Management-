import { PdlError } from "./pdl.js";

/**
 * People Data Labs' company enrichment (docs.peopledatalabs.com, "Company
 * Enrichment API"): what is known about one company, by its website.
 *
 *  - GET /v5/company/enrich?website=<domain>; the key goes in the X-Api-Key
 *    header, never in the address.
 *  - One credit for a company that was found (200). No match is a 404, which
 *    is "not known" and costs nothing.
 *  - The company's fields are at the top of the answer, in small letters.
 *
 * There is no "companies like this one" at People Data Labs: the app reads
 * what the companies share and builds the search itself (lookalike.ts).
 */

export const PDL_COMPANY_URL = "https://api.peopledatalabs.com/v5/company/enrich";

export type CompanyFacts = {
  name: string;
  /** As People Data Labs writes it, in small letters: "hospital & health care". */
  industry: string;
  /** A range of people: "11-50". */
  size: string;
  country: string;
  city: string;
};

const str = (v: unknown, max = 200): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** What is known about the company of this website, or null when People Data Labs does not know it (nothing is paid then). */
export async function pdlCompany(fetchFn: typeof fetch, key: string, domain: string): Promise<CompanyFacts | null> {
  const q = new URLSearchParams();
  q.set("website", domain);
  let response: Response;
  try {
    response = await fetchFn(`${PDL_COMPANY_URL}?${q.toString()}`, { method: "GET", headers: { "X-Api-Key": key, Accept: "application/json" } });
  } catch {
    throw new PdlError(0);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new PdlError(response.status);
  let json: Record<string, unknown>;
  try {
    json = obj(await response.json()) ?? {};
  } catch {
    throw new PdlError(0);
  }
  const place = obj(json.location) ?? {};
  const facts: CompanyFacts = {
    name: str(json.display_name) || str(json.name),
    industry: str(json.industry, 120).toLowerCase(),
    size: str(json.size, 20),
    country: str(place.country, 120),
    city: str(place.locality, 120),
  };
  // An answer with nothing in it is as good as no answer, but it was paid for: it is still returned, so it is charged.
  return facts;
}
