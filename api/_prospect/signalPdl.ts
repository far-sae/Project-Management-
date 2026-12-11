import { PDL_URL, PdlError } from "./pdl.js";

/**
 * What People Data Labs is asked for buying signals (docs.peopledatalabs.com),
 * official endpoints only:
 *
 *  - Person Changelog (POST /v5/person/changelog): which of OUR people changed
 *    between two of its monthly data versions, and which fields. Free: it counts
 *    against the rate limit only. It says THAT the job changed, not to what.
 *  - Person Search (GET /v5/person/search) by id: the job those people have now.
 *    One credit for each person returned.
 *  - Job Posting Search (GET /v5/job_posting/search, beta): open job postings of
 *    OUR companies, by website. One credit for each posting returned. An account
 *    that was not given this API is refused (401/403).
 *
 * The key goes in the X-Api-Key header, never in the address. Nothing People
 * Data Labs wrote is passed on: a failure is its HTTP status only.
 */

export const CHANGELOG_URL = "https://api.peopledatalabs.com/v5/person/changelog";
export const JOB_POSTING_URL = "https://api.peopledatalabs.com/v5/job_posting/search";

/** The fields of a person that mean "their job changed". Top-level fields, as the changelog names them. */
export const JOB_FIELDS = ["job_title", "job_company_id", "job_company_name"] as const;
/** People asked about in one changelog request (an answer holds at most 1000). */
export const CHANGELOG_BATCH = 1000;
/** Websites in one job posting search: the query travels in the address. */
export const DOMAINS_A_SEARCH = 200;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown, max = 300): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const headers = (key: string) => ({ "X-Api-Key": key, Accept: "application/json" });

async function send(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch {
    throw new PdlError(0);
  }
}

async function jsonOf(response: Response): Promise<Record<string, unknown>> {
  try {
    return obj(await response.json()) ?? {};
  } catch {
    throw new PdlError(0);
  }
}

const versionParts = (v: string): [number, number] => {
  const [a, b] = v.split(".").map(Number);
  return [a, b];
};

/**
 * The two newest data versions that follow each other ("36.1" and "36.2").
 * The changelog has no "which versions are there" call; it lists them
 * (`error.valid_versions`) when it is asked for one that does not exist, so
 * that is what is asked. Null when it does not say.
 */
export async function pdlVersions(fetchFn: typeof fetch, key: string): Promise<{ origin: string; current: string } | null> {
  const response = await send(fetchFn, CHANGELOG_URL, {
    method: "POST",
    headers: { ...headers(key), "Content-Type": "application/json" },
    body: JSON.stringify({ origin_version: "0.0", current_version: "0.1", type: "updated" }),
  });
  if (response.status !== 400) {
    if (response.ok) return null;
    throw new PdlError(response.status);
  }
  const error = obj((await jsonOf(response)).error);
  const listed = Array.isArray(error?.valid_versions) ? error.valid_versions : [];
  const versions = [...new Set(listed.map((v) => (typeof v === "number" ? v.toFixed(1) : String(v))).filter((v) => /^\d{1,3}\.\d$/.test(v)))]
    .sort((a, b) => {
      const [a1, a2] = versionParts(a);
      const [b1, b2] = versionParts(b);
      return b1 - a1 || b2 - a2;
    });
  return versions.length >= 2 ? { current: versions[0], origin: versions[1] } : null;
}

/** Which of these people (by their People Data Labs id) had their job changed between the two versions. Free. */
export async function pdlJobChanges(fetchFn: typeof fetch, key: string, versions: { origin: string; current: string }, ids: string[]): Promise<string[]> {
  const changed: string[] = [];
  for (let from = 0; from < ids.length; from += CHANGELOG_BATCH) {
    const response = await send(fetchFn, CHANGELOG_URL, {
      method: "POST",
      headers: { ...headers(key), "Content-Type": "application/json" },
      body: JSON.stringify({ origin_version: versions.origin, current_version: versions.current, ids: ids.slice(from, from + CHANGELOG_BATCH) }),
    });
    // Nobody of these changed.
    if (response.status === 404) continue;
    if (!response.ok) throw new PdlError(response.status);
    const data = obj((await jsonOf(response)).data);
    for (const raw of Array.isArray(data?.updated) ? data.updated : []) {
      const entry = obj(raw);
      const id = entry ? str(entry.id, 64) : "";
      const fields = obj(entry?.additional_metadata)?.fields_updated;
      if (id && Array.isArray(fields) && fields.some((f) => (JOB_FIELDS as readonly string[]).includes(String(f)))) changed.push(id);
    }
  }
  return [...new Set(changed)];
}

export type PersonNow = { id: string; title: string; company: string; website: string };

/** The job these people have now. One credit for each person that comes back; at most 100 ids. */
export async function pdlPeopleNow(fetchFn: typeof fetch, key: string, ids: string[]): Promise<PersonNow[]> {
  if (ids.length === 0) return [];
  const q = new URLSearchParams();
  q.set("query", JSON.stringify({ bool: { filter: [{ terms: { id: ids.slice(0, 100) } }] } }));
  q.set("size", String(Math.min(100, ids.length)));
  q.set("titlecase", "true");
  q.set("data_include", "id,job_title,job_company_name,job_company_website");
  const response = await send(fetchFn, `${PDL_URL}?${q.toString()}`, { method: "GET", headers: headers(key) });
  if (response.status === 404) return [];
  if (!response.ok) throw new PdlError(response.status);
  const json = await jsonOf(response);
  return (Array.isArray(json.data) ? json.data : []).flatMap((raw): PersonNow[] => {
    const r = obj(raw);
    const id = r ? str(r.id, 64) : "";
    return r && id ? [{ id, title: str(r.job_title, 200), company: str(r.job_company_name, 200), website: str(r.job_company_website, 300) }] : [];
  });
}

export type JobPosting = { id: string; title: string; domain: string; firstSeen: string; url: string };

/** A website as People Data Labs writes one: the bare domain, small letters ("kestrelgym.example"). Empty when it is none. */
export function domainOf(website: string | null | undefined): string {
  const host = String(website ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0];
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : "";
}

/**
 * The open job postings of these companies (by website) first seen since
 * `since` (YYYY-MM-DD), newest first: at most `size`, and each one costs a
 * credit. `titles`: words one of which the job title must have; none means
 * every title.
 */
export async function pdlJobPostings(
  fetchFn: typeof fetch, key: string, ask: { domains: string[]; titles: string[]; since: string; size: number },
): Promise<JobPosting[]> {
  const domains = [...new Set(ask.domains.map(domainOf).filter(Boolean))].slice(0, DOMAINS_A_SEARCH);
  if (domains.length === 0) return [];
  const bool: Record<string, unknown[]> = {
    filter: [{ terms: { company_website: domains } }, { range: { first_seen: { gte: ask.since } } }],
    // A posting that was taken down is no signal.
    must_not: [{ exists: { field: "deactivated_date" } }],
  };
  const titles = ask.titles.map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (titles.length) bool.must = [{ bool: { should: titles.map((t) => ({ match_phrase: { title: t } })) } }];
  const q = new URLSearchParams();
  q.set("query", JSON.stringify({ bool }));
  q.set("size", String(Math.max(1, Math.min(100, Math.floor(ask.size)))));
  const response = await send(fetchFn, `${JOB_POSTING_URL}?${q.toString()}`, { method: "GET", headers: headers(key) });
  if (response.status === 404) return [];
  if (!response.ok) throw new PdlError(response.status);
  const json = await jsonOf(response);
  return (Array.isArray(json.data) ? json.data : []).flatMap((raw): JobPosting[] => {
    const r = obj(raw);
    const id = r ? str(r.id, 64) : "";
    const title = r ? str(r.title, 120) || str(r.title_raw, 120) : "";
    const domain = r ? domainOf(str(r.company_website, 300)) : "";
    const url = r ? str(r.posting_url, 500) : "";
    if (!r || !id || !title || !domain) return [];
    return [{ id, title, domain, firstSeen: /^\d{4}-\d{2}-\d{2}/.test(str(r.first_seen, 30)) ? str(r.first_seen, 30).slice(0, 10) : "", url: /^https:\/\//i.test(url) ? url : "" }];
  });
}
