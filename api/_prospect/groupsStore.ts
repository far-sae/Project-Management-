import type { SupabaseClient } from "@supabase/supabase-js";
import { bareDomain } from "./filters.js";
import { BOARD_LEADS_SHOWN, WON_MAX } from "./shared/groups.js";

/**
 * What buyer groups, lookalikes and the results board read from the CRM, with
 * the service role. The router has checked who is asking and for which
 * workspace before anything here runs, and every read and write names that
 * organisation and workspace: nothing of another workspace can come back.
 */

/** A company of the CRM, as lookalikes read it. A fact that is not known is "". */
export type CrmCompany = { id: string; name: string; website: string; industry: string; size: string; country: string; city: string };

export type SearchRow = { id: string; name: string; autoEnabled: boolean; lastRunAt: string | null; totalAdded: number };

/**
 * What the results board is made from. A part is null when it is not known:
 * the database is older, or a table could not be read. The board then shows
 * a dash, never a nought.
 */
export type ResultRows = {
  searches: SearchRow[];
  /** The people each search found. Null while the database does not say which search found a lead (migration 275). */
  leads: Array<{ id: string; searchId: string }> | null;
  /** There were more found people than are looked at. */
  partial: boolean;
  /** Ids of found people who were sent an email, who answered, and whose answer was marked "interested". */
  emailed: string[] | null;
  replied: string[] | null;
  interested: string[] | null;
  /** One id for each meeting that was not cancelled, and for each Won deal. */
  meetings: string[] | null;
  won: string[] | null;
  /** Credits each search's runs used, with what was given back taken off, by search id. */
  spent: Record<string, number> | null;
};

export type GroupsStore = {
  /** The website of the business, when the workspace has one written down (Social media, autopilot). "" otherwise. */
  knownWebsite(workspaceId: string): Promise<string>;
  /** The companies of the workspace's Won deals, the newest deal first, and the job titles of the people who bought. */
  wonCompanies(organizationId: string, workspaceId: string): Promise<{ companies: CrmCompany[]; titles: string[] }>;
  /** The websites of every company of the workspace, as bare domains. */
  crmDomains(organizationId: string, workspaceId: string): Promise<string[]>;
  /** Writes facts that were looked up on a company, only where the CRM had none. */
  fillCompany(organizationId: string, workspaceId: string, id: string, facts: Partial<Pick<CrmCompany, "industry" | "size" | "country" | "city">>): Promise<void>;
  resultRows(organizationId: string, workspaceId: string): Promise<ResultRows>;
};

type Row = Record<string, unknown>;
type DbError = { code?: string; message?: string } | null;

const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** The table, or the column, is not in the database yet. */
const missing = (e: DbError): boolean =>
  Boolean(e && (e.code === "42P01" || e.code === "42703" || e.code === "PGRST204" || e.code === "PGRST205" || /schema cache|does not exist|column/i.test(e.message ?? "")));

/** How many ids one request names: an address has room for about this many. */
const CHUNK = 100;
const PAGE = 1000;
/** The most found people the board looks at (the newest ones). */
export const BOARD_LEADS_MAX = BOARD_LEADS_SHOWN;
/** The most lines of the credit history read for each kind of run. */
const LEDGER_MAX = 5000;

/**
 * Where an answer's label may be kept. The labels are added by another piece
 * of work: each place is tried, and one that is not there is skipped. When
 * none is there, "interested" is not known and the board shows a dash.
 */
export const REPLY_LABEL_SOURCES = [
  // 276_email_reply_labels.sql: one row for each labelled reply, of a campaign or of the CRM.
  { table: "email_reply_labels", contact: "contact_id", column: "label" },
] as const;
export const INTERESTED_LABEL = "interested";

/** The beginnings of a credit line's reference that name a saved search: its daily runs, and a search made from it on the page. */
export const SEARCH_REF = /^(leads-auto|check-auto|phone-auto|leads-search):([0-9a-f-]{36}):/i;
const REF_KINDS = ["leads-auto", "check-auto", "phone-auto", "leads-search"] as const;

/** The part of a request that narrows it down further, as the board uses it. */
type Narrow = { eq(column: string, value: unknown): Narrow; is(column: string, value: null): Narrow };

const chunks = <T>(all: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < all.length; i += size) out.push(all.slice(i, i + size));
  return out;
};

export function supabaseGroupsStore(sb: SupabaseClient): GroupsStore {
  /** One column of the rows that name one of these people, or null when the table (or a column) is not there. */
  async function about(table: string, columns: string, contact: string, ids: string[], narrow: (q: Narrow) => unknown): Promise<Row[] | null> {
    const out: Row[] = [];
    for (const part of chunks(ids, CHUNK)) {
      const { data, error } = (await narrow(sb.from(table).select(columns).in(contact, part) as unknown as Narrow)) as { data: Row[] | null; error: DbError };
      if (error) {
        if (!missing(error)) console.error("[prospect] the results board could not read", table);
        return null;
      }
      out.push(...(data ?? []));
    }
    return out;
  }

  return {
    async knownWebsite(workspaceId) {
      const { data, error } = await sb.from("social_autopilot").select("website").eq("workspace_id", workspaceId).maybeSingle();
      return error ? "" : text((data as Row | null)?.website).slice(0, 300);
    },

    async wonCompanies(organizationId, workspaceId) {
      const deals = await sb.from("crm_deals").select("company_id, contact_id")
        .eq("organization_id", organizationId).eq("workspace_id", workspaceId).eq("status", "won")
        .order("updated_at", { ascending: false }).limit(WON_MAX * 4);
      if (deals.error) throw new Error("won deals could not be read");
      const rows = (deals.data ?? []) as Row[];
      const contactIds = [...new Set(rows.map((d) => text(d.contact_id)).filter(Boolean))];
      const people = new Map<string, Row>();
      for (const part of chunks(contactIds, CHUNK)) {
        const got = await sb.from("crm_contacts").select("id, company_id, job_title").eq("organization_id", organizationId).eq("workspace_id", workspaceId).in("id", part);
        if (got.error) throw new Error("the people of won deals could not be read");
        for (const p of (got.data ?? []) as Row[]) people.set(String(p.id), p);
      }
      // The deal's own company, else the company of the person the deal is with.
      const ids: string[] = [];
      for (const d of rows) {
        const id = text(d.company_id) || text(people.get(text(d.contact_id))?.company_id);
        if (id && !ids.includes(id)) ids.push(id);
        if (ids.length === WON_MAX) break;
      }
      const titles = rows.map((d) => text(people.get(text(d.contact_id))?.job_title)).filter(Boolean);
      if (ids.length === 0) return { companies: [], titles };

      const byId = new Map<string, CrmCompany>();
      for (const part of chunks(ids, CHUNK)) {
        const read = (columns: string) => sb.from("crm_companies").select(columns).eq("organization_id", organizationId).eq("workspace_id", workspaceId).in("id", part);
        let got = await read("id, name, website, industry, company_size, country, city");
        // A database without one of the detail columns: the companies are read by name, and their facts are "not known".
        if (got.error && missing(got.error)) got = await read("id, name");
        if (got.error) throw new Error("won companies could not be read");
        for (const c of (got.data ?? []) as unknown as Row[]) {
          byId.set(String(c.id), {
            id: String(c.id), name: text(c.name), website: bareDomain(text(c.website)), industry: text(c.industry).toLowerCase(),
            size: text(c.company_size), country: text(c.country), city: text(c.city),
          });
        }
      }
      return { companies: ids.map((id) => byId.get(id)).filter((c): c is CrmCompany => Boolean(c && c.name)), titles };
    },

    async crmDomains(organizationId, workspaceId) {
      const { data, error } = await sb.from("crm_companies").select("website")
        .eq("organization_id", organizationId).eq("workspace_id", workspaceId).not("website", "is", null).limit(2000);
      if (error) throw new Error("companies could not be read");
      return [...new Set(((data ?? []) as Row[]).map((c) => bareDomain(text(c.website))).filter(Boolean))];
    },

    async fillCompany(organizationId, workspaceId, id, facts) {
      const columns: Array<[string, string | undefined]> = [["industry", facts.industry], ["company_size", facts.size], ["country", facts.country], ["city", facts.city]];
      for (const [column, value] of columns) {
        if (!value) continue;
        // Only where the CRM has nothing: what a person typed is never written over.
        const { error } = await sb.from("crm_companies").update({ [column]: value })
          .eq("id", id).eq("organization_id", organizationId).eq("workspace_id", workspaceId).or(`${column}.is.null,${column}.eq.`);
        if (error) throw new Error("a company could not be updated");
      }
    },

    async resultRows(organizationId, workspaceId) {
      const read = await sb.from("crm_lead_searches").select("id, name, auto_enabled, last_run_at, total_added")
        .eq("organization_id", organizationId).eq("workspace_id", workspaceId).order("name", { ascending: true });
      const none: ResultRows = { searches: [], leads: null, partial: false, emailed: null, replied: null, interested: null, meetings: null, won: null, spent: null };
      if (read.error) {
        if (missing(read.error)) return none;
        throw new Error("saved searches could not be read");
      }
      const searches = ((read.data ?? []) as Row[]).map((s): SearchRow => ({
        id: String(s.id), name: text(s.name), autoEnabled: s.auto_enabled === true, lastRunAt: s.last_run_at ? String(s.last_run_at) : null, totalAdded: Number(s.total_added) || 0,
      }));
      if (searches.length === 0) return { ...none, leads: [] };
      const searchIds = searches.map((s) => s.id);
      const mine = new Set(searchIds);

      // ── who each search found ──
      let leads: Array<{ id: string; searchId: string }> | null = [];
      let partial = false;
      for (let from = 0; leads && from < BOARD_LEADS_MAX; from += PAGE) {
        const got = await sb.from("crm_contacts").select("id, lead_search_id")
          .eq("organization_id", organizationId).eq("workspace_id", workspaceId).in("lead_search_id", searchIds)
          .order("created_at", { ascending: false }).range(from, from + PAGE - 1);
        if (got.error) {
          if (!missing(got.error)) console.error("[prospect] the results board could not read the found people");
          leads = null;
          break;
        }
        const rows = (got.data ?? []) as Row[];
        for (const r of rows) leads.push({ id: String(r.id), searchId: String(r.lead_search_id) });
        if (rows.length < PAGE) break;
        if (from + PAGE >= BOARD_LEADS_MAX) partial = true;
      }

      // ── what happened with them ──
      const ids = (leads ?? []).map((l) => l.id);
      const idOf = (rows: Row[] | null, column = "contact_id"): string[] | null => (rows ? rows.map((r) => text(r[column])).filter(Boolean) : null);
      let emailed: string[] | null = null, replied: string[] | null = null, interested: string[] | null = null, meetings: string[] | null = null, won: string[] | null = null;
      if (leads) {
        const [campaign, direct, met, deals] = await Promise.all([
          about("email_messages", "contact_id, replied_at", "contact_id", ids, (q) => q.eq("organization_id", organizationId).eq("status", "sent")),
          about("crm_lead_emails", "contact_id, replied_at", "contact_id", ids, (q) => q.eq("organization_id", organizationId)),
          about("crm_meetings", "contact_id", "contact_id", ids, (q) => q.eq("workspace_id", workspaceId).is("cancelled_at", null)),
          about("crm_deals", "contact_id", "contact_id", ids, (q) => q.eq("organization_id", organizationId).eq("status", "won")),
        ]);
        // Either way of writing to somebody counts; one that could not be read is left out, both is "not known".
        if (campaign || direct) {
          const sent = [...(campaign ?? []), ...(direct ?? [])];
          emailed = [...new Set(idOf(sent) ?? [])];
          replied = [...new Set(idOf(sent.filter((r) => r.replied_at)) ?? [])];
        }
        meetings = idOf(met);
        won = idOf(deals);
        for (const source of REPLY_LABEL_SOURCES) {
          const rows = await about(source.table, source.contact, source.contact, ids, (q) => q.eq("organization_id", organizationId).eq(source.column, INTERESTED_LABEL));
          if (rows) interested = [...new Set([...(interested ?? []), ...(idOf(rows, source.contact) ?? [])])];
        }
      }

      // ── what the runs cost ──
      let spent: Record<string, number> | null = {};
      for (const kind of REF_KINDS) {
        const got = await sb.from("credit_ledger").select("kind, credits, ref")
          .eq("organization_id", organizationId).in("kind", ["spend", "refund"]).like("ref", `${kind}:%`)
          .order("created_at", { ascending: false }).limit(LEDGER_MAX);
        if (got.error) {
          spent = null;
          break;
        }
        for (const line of (got.data ?? []) as Row[]) {
          const id = SEARCH_REF.exec(text(line.ref))?.[2]?.toLowerCase();
          if (!id || !mine.has(id)) continue;
          // A spend line is below nought and a line that gives back is above: what was used is the other way round.
          spent[id] = (spent[id] ?? 0) - (Number(line.credits) || 0);
        }
      }
      if (spent) for (const id of Object.keys(spent)) spent[id] = Math.max(0, Math.round(spent[id] * 100) / 100);

      return { searches, leads, partial, emailed, replied, interested, meetings, won, spent };
    },
  };
}
