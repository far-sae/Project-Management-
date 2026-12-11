// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { readFilters } from "../../../api/_prospect/filters";
import { PDL_URL, PdlError, pdlIndustry, pdlQuery, pdlSearch } from "../../../api/_prospect/pdl";

/**
 * People Data Labs' person search (docs.peopledatalabs.com): the filters as
 * its Elasticsearch query, what comes back, and what it costs. Each person
 * returned costs one credit, so the size asked for is the most it can cost.
 */

const NOW = new Date("2026-11-29T12:00:00Z");
const q = (raw: Record<string, unknown>) => pdlQuery(readFilters(raw), NOW) as { bool: Record<string, unknown[]> };

describe("the filters as a People Data Labs query", () => {
  it("matches job titles as phrases, or exactly, and leaves titles out", () => {
    const loose = q({ titles: ["Head of Operations", "COO"], notTitles: ["Intern"] });
    expect(loose.bool.must).toContainEqual({ bool: { should: [
      { match_phrase: { "job_title.text": "head of operations" } },
      { match_phrase: { "job_title.text": "coo" } },
    ] } });
    expect(loose.bool.must_not).toContainEqual({ match_phrase: { "job_title.text": "intern" } });
    const exact = q({ titles: ["Head of Operations"], exactTitles: true });
    expect(exact.bool.must).toContainEqual({ bool: { should: [{ term: { job_title: "head of operations" } }] } });
  });

  it("finds a place as a city, a region or a country, with the usual short names", () => {
    const query = q({ locations: ["London", "UK"], notLocations: ["Leeds"] });
    expect(query.bool.must).toContainEqual({ bool: { should: [
      { term: { location_locality: "london" } }, { term: { location_region: "london" } }, { term: { location_country: "london" } },
      { term: { location_locality: "united kingdom" } }, { term: { location_region: "united kingdom" } }, { term: { location_country: "united kingdom" } },
    ] } });
    expect(query.bool.must_not).toContainEqual({ term: { location_locality: "leeds" } });
    const hq = q({ companyLocations: ["USA"] });
    expect(hq.bool.must).toContainEqual({ bool: { should: [
      { term: { job_company_location_locality: "united states" } }, { term: { job_company_location_region: "united states" } }, { term: { job_company_location_country: "united states" } },
    ] } });
  });

  it("turns seniorities, company sizes and industries into People Data Labs' own words", () => {
    const query = q({ seniorities: ["c_suite", "founder", "head", "intern"], sizes: ["11,50", "5001,1000000"], industries: ["information technology & services", "nonprofit organization management"] });
    expect(query.bool.filter).toContainEqual({ terms: { job_title_levels: ["cxo", "owner", "director", "training"] } });
    expect(query.bool.filter).toContainEqual({ terms: { job_company_size: ["11-50", "5001-10000", "10001+"] } });
    expect(query.bool.filter).toContainEqual({ terms: { job_company_industry: ["information technology and services", "non-profit organization management"] } });
    expect(pdlIndustry("health, wellness & fitness")).toBe("health, wellness and fitness");
    expect(pdlIndustry("not an industry")).toBeNull();
  });

  it("searches by job area, years of experience, skills, schools, companies and a recent job change", () => {
    const query = q({
      roles: ["sales", "nonsense"], yearsMin: 5, yearsMax: 15, skills: ["Salesforce"], schools: ["University of Leeds"],
      companyNames: ["Northwind Studio"], startedWithinMonths: 6, domains: ["northwind.example"], notDomains: ["harbour.example"],
    });
    expect(query.bool.filter).toContainEqual({ terms: { job_title_role: ["sales"] } });
    expect(query.bool.filter).toContainEqual({ range: { inferred_years_experience: { gte: 5, lte: 15 } } });
    expect(query.bool.filter).toContainEqual({ terms: { skills: ["salesforce"] } });
    expect(query.bool.filter).toContainEqual({ terms: { "education.school.name": ["university of leeds"] } });
    expect(query.bool.filter).toContainEqual({ terms: { job_company_name: ["northwind studio"] } });
    expect(query.bool.filter).toContainEqual({ range: { job_start_date: { gte: "2026-05" } } });
    expect(query.bool.filter).toContainEqual({ terms: { job_company_website: ["northwind.example"] } });
    expect(query.bool.must_not).toContainEqual({ terms: { job_company_website: ["harbour.example"] } });
  });

  it("asks for a work email, a mobile number or a LinkedIn page only when told", () => {
    const query = q({ titles: ["CEO"], verifiedOnly: true, hasMobile: true, hasLinkedin: true });
    expect(query.bool.filter).toEqual(expect.arrayContaining([
      { exists: { field: "work_email" } }, { exists: { field: "mobile_phone" } }, { exists: { field: "linkedin_url" } },
    ]));
    expect(q({ titles: ["CEO"], verifiedOnly: false }).bool.filter ?? []).not.toContainEqual({ exists: { field: "work_email" } });
  });

  it("leaves out people whose email is already a lead", () => {
    const query = pdlQuery(readFilters({ titles: ["CEO"] }), NOW, ["Sam@Northwind.example", "dana@harbour.example"]) as { bool: Record<string, unknown[]> };
    expect(query.bool.must_not).toContainEqual({ terms: { work_email: ["sam@northwind.example", "dana@harbour.example"] } });
  });
});

const record = (over: Record<string, unknown> = {}) => ({
  id: "pdl-1", first_name: "Elena", last_name: "Rossi", full_name: "Elena Rossi", job_title: "Head of Operations",
  work_email: "elena@northwind.example", linkedin_url: "linkedin.com/in/elena-rossi", mobile_phone: "+447700900123",
  location_locality: "Leeds", location_region: "England", location_country: "United Kingdom",
  job_company_name: "Northwind Studio", job_company_website: "northwind.example", job_company_industry: "Design", job_company_size: "11-50",
  job_company_location_locality: "Leeds", job_company_location_region: "England", job_company_location_country: "United Kingdom",
  ...over,
});

function fakeFetch(status: number, json: unknown, headers: Record<string, string> = {}) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json", ...headers } });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

describe("a People Data Labs search", () => {
  it("asks with the key in a header, a size, a token for more, title case and only the fields used", async () => {
    const { fn, calls } = fakeFetch(200, { status: 200, total: 1234, data: [record()], scroll_token: "next-1" }, { "x-call-credits-spent": "1" });
    const out = await pdlSearch(fn, "pdl-key", readFilters({ titles: ["Head of Operations"] }), 25, "token-0", NOW);
    const url = new URL(calls[0]!.url);
    expect(`${url.origin}${url.pathname}`).toBe(PDL_URL);
    expect(calls[0]!.init?.method).toBe("GET");
    expect((calls[0]!.init?.headers as Record<string, string>)["X-Api-Key"]).toBe("pdl-key");
    expect(url.searchParams.get("size")).toBe("25");
    expect(url.searchParams.get("scroll_token")).toBe("token-0");
    expect(url.searchParams.get("titlecase")).toBe("true");
    expect(url.searchParams.get("data_include")).toContain("work_email");
    expect(url.searchParams.get("data_include")).not.toContain("emails");
    expect(JSON.parse(url.searchParams.get("query")!)).toHaveProperty("bool");
    expect(url.toString()).not.toContain("pdl-key");
    expect(out).toEqual({
      total: 1234, nextToken: "next-1", credits: 1, contactHidden: false,
      people: [{
        id: "pdl-1", firstName: "Elena", lastName: "Rossi", title: "Head of Operations", email: "elena@northwind.example", emailStatus: "",
        linkedinUrl: "https://linkedin.com/in/elena-rossi", city: "Leeds", state: "England", country: "United Kingdom", phone: "+447700900123",
        company: { name: "Northwind Studio", website: "northwind.example", industry: "Design", size: null, sizeRange: "11-50", city: "Leeds", state: "England", country: "United Kingdom", phone: "" },
      }],
    });
  });

  it("counts a credit for each person when People Data Labs does not say", async () => {
    const { fn } = fakeFetch(200, { status: 200, total: 2, data: [record(), record({ id: "pdl-2", work_email: null, mobile_phone: null, linkedin_url: null })] });
    const out = await pdlSearch(fn, "k", readFilters({ titles: ["CEO"] }), 10, null, NOW);
    expect(out.credits).toBe(2);
    expect(out.nextToken).toBeNull();
    expect(out.people[1]).toMatchObject({ email: "", phone: "", linkedinUrl: "" });
  });

  it("finds nobody, without failing, when there is no match", async () => {
    const { fn } = fakeFetch(404, { status: 404, error: { type: "not_found", message: "No records were found matching your request" } });
    expect(await pdlSearch(fn, "k", readFilters({ titles: ["CEO"] }), 10, null, NOW)).toEqual({ total: 0, people: [], nextToken: null, credits: 0, contactHidden: false });
  });

  it("fails with the status only, never People Data Labs' own words", async () => {
    for (const status of [401, 402, 429, 400, 500]) {
      const { fn } = fakeFetch(status, { status, error: { type: "x", message: "secret detail" } });
      await expect(pdlSearch(fn, "k", readFilters({ titles: ["CEO"] }), 10, null, NOW)).rejects.toEqual(new PdlError(status));
    }
    const down = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    await expect(pdlSearch(down, "k", readFilters({ titles: ["CEO"] }), 10, null, NOW)).rejects.toEqual(new PdlError(0));
  });
});
