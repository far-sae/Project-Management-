import type { SupabaseClient } from "@supabase/supabase-js";
import type { AutoSearch, AutoStore, CompanySeed, NewLead } from "./auto.js";
import { APOLLO_ID_FIELD, PDL_ID_FIELD, companyKeyOf } from "./shared/lead.js";
import { withProspectColumn } from "../_lib/prospectColumn.js";
import { isPhoneCheckColumnMissing, phoneCheckColumns } from "./phoneStore.js";
import { doNotContactEmails } from "./doNotContact.js";

/**
 * The database behind finding leads by itself, with the service role: the run
 * has no signed-in person, so nothing here leans on row level security. Every
 * read and write names the organisation and the workspace of the search it is
 * for, taken from the search's own row and never from a request.
 */

type Row = Record<string, unknown>;

/** The table is not in the database yet: the SQL has not been run. Nothing is due then. */
const notSetUp = (error: { code?: string; message?: string }): boolean =>
  error.code === "42P01" || error.code === "PGRST205" || /schema cache|does not exist/i.test(error.message ?? "");

/** The database does not have the column that says which search found a person yet (migration 275). */
export const isSearchColumnMissing = (error: { code?: string; message?: string } | null | undefined): boolean => {
  const msg = error?.message ?? "";
  return (error?.code === "PGRST204" || error?.code === "42703" || /column/i.test(msg)) && /lead_search_id/.test(msg);
};

/** The columns of a company that Apollo fills. An older database may lack some: the company is then made by its name alone. */
const COMPANY_DETAILS = ["website", "industry", "phone", "city", "state", "country", "company_size"] as const;
const PAGE = 1000;
/** A workspace with more leads than this is not looked through in full: the run then adds nothing rather than pay twice. */
const LEADS_MAX = 50_000;

export function supabaseAutoStore(sb: SupabaseClient): AutoStore {
  return {
    async dueSearches(before, limit) {
      const read = (columns: string) => sb
        .from("crm_lead_searches")
        .select(columns)
        .eq("auto_enabled", true)
        .or(`last_run_at.is.null,last_run_at.lt.${before}`)
        .order("last_run_at", { ascending: true, nullsFirst: true })
        .limit(limit);
      const base = "id, organization_id, workspace_id, name, filters, auto_daily_limit, auto_category, created_by, total_added";
      let { data, error } = await read(`${base}, auto_check_phones`);
      // Before 256 there is no phone setting: every search is read without it, and checks no phones.
      if (error && /auto_check_phones/.test(error.message ?? "")) ({ data, error } = await read(base));
      if (error) {
        if (notSetUp(error)) return [];
        throw new Error("auto searches could not be read");
      }
      return ((data ?? []) as unknown as Row[]).map((row): AutoSearch => ({
        id: String(row.id), organizationId: String(row.organization_id), workspaceId: String(row.workspace_id), name: String(row.name ?? ""),
        filters: row.filters, dailyLimit: Number(row.auto_daily_limit) || 1, category: String(row.auto_category ?? ""),
        createdBy: row.created_by ? String(row.created_by) : null, totalAdded: Number(row.total_added) || 0,
        checkPhones: row.auto_check_phones === true,
      }));
    },

    // Everybody of the workspace, CRM leads and Email prospects alike, so nobody is paid for twice.
    async knownLeads(organizationId, workspaceId) {
      const apolloIds = new Set<string>();
      const emails = new Set<string>();
      for (let from = 0; from < LEADS_MAX; from += PAGE) {
        const { data, error } = await sb
          .from("crm_contacts")
          .select("id, email, custom_fields")
          .eq("organization_id", organizationId)
          .eq("workspace_id", workspaceId)
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        // Not knowing who is a lead already means not buying anybody.
        if (error) throw new Error("leads could not be read");
        const rows = (data ?? []) as Row[];
        for (const row of rows) {
          if (typeof row.email === "string" && row.email.trim()) emails.add(row.email.trim().toLowerCase());
          const fields = row.custom_fields && typeof row.custom_fields === "object" ? (row.custom_fields as Record<string, unknown>) : {};
          // The person's id at whichever source found them (Apollo or People Data Labs), so nobody is paid for twice.
          for (const field of [APOLLO_ID_FIELD, PDL_ID_FIELD]) {
            const id = fields[field];
            if (typeof id === "string" && id.trim()) apolloIds.add(id.trim());
          }
        }
        if (rows.length < PAGE) return { apolloIds, emails };
      }
      throw new Error("too many leads to look through");
    },

    async addedSince(organizationId, since) {
      const { data, error } = await sb.from("crm_lead_searches").select("last_run_added").eq("organization_id", organizationId).gte("last_run_at", since);
      // Not knowing what was added today counts as the cap being reached.
      if (error) throw new Error("the day's count could not be read");
      return ((data ?? []) as Row[]).reduce((sum, row) => sum + (Number(row.last_run_added) || 0), 0);
    },

    async companyIds(organizationId, workspaceId, companies: CompanySeed[], ownerId) {
      const wanted = new Map<string, CompanySeed>();
      for (const seed of companies) {
        const name = seed.name.replace(/\s+/g, " ").trim();
        if (name && !wanted.has(companyKeyOf(name))) wanted.set(companyKeyOf(name), { ...seed, name });
      }
      const ids = new Map<string, string>();
      if (wanted.size === 0) return ids;

      const { data, error } = await sb.from("crm_companies").select("id, name").eq("organization_id", organizationId).eq("workspace_id", workspaceId);
      if (error) throw new Error("companies could not be read");
      for (const row of (data ?? []) as Array<{ id: string; name: string }>) {
        const key = companyKeyOf(row.name);
        if (wanted.has(key) && !ids.has(key)) ids.set(key, row.id);
      }

      const missing = [...wanted].filter(([key]) => !ids.has(key)).map(([, seed]) => seed);
      if (missing.length === 0) return ids;
      const base = (seed: CompanySeed): Row => ({ organization_id: organizationId, workspace_id: workspaceId, owner_id: ownerId, name: seed.name });
      const full = missing.map((seed) => {
        const row = base(seed);
        for (const column of COMPANY_DETAILS) row[column] = seed[column] ?? null;
        return row;
      });
      let made = await sb.from("crm_companies").insert(full).select("id, name");
      // A database without one of the detail columns: the companies are made by name, so the leads still get one.
      if (made.error) made = await sb.from("crm_companies").insert(missing.map(base)).select("id, name");
      if (made.error) throw new Error("companies could not be made");
      for (const row of (made.data ?? []) as Array<{ id: string; name: string }>) ids.set(companyKeyOf(row.name), row.id);
      return ids;
    },

    async insertLead(lead: NewLead) {
      const row = {
        organization_id: lead.organizationId, workspace_id: lead.workspaceId, owner_id: lead.ownerId, company_id: lead.companyId,
        first_name: lead.firstName, last_name: lead.lastName, email: lead.email, phone: lead.phone, job_title: lead.jobTitle,
        lifecycle_stage: "lead", lead_status: "new", source: lead.source, category: lead.category || null, custom_fields: lead.customFields,
      };
      // A prospect of the Email page, not a CRM lead (migration 235; as before until it is run).
      const insert = (values: Row) => withProspectColumn((useColumn) => sb.from("crm_contacts").insert(useColumn ? { ...values, is_prospect: true } : values));
      const checked = lead.phoneCheck?.checkedAt ? { ...row, ...phoneCheckColumns(lead.phoneCheck) } : null;
      // Which search found the person is kept from 275 on; before that the person is added without it.
      const found = lead.searchId ? { lead_search_id: lead.searchId } : null;
      let { error } = await insert({ ...(checked ?? row), ...found });
      if (error && found && isSearchColumnMissing(error)) ({ error } = await insert(checked ?? row));
      // The phone check is kept from 256 on; before that the person is added without it.
      if (error && checked && isPhoneCheckColumnMissing(error)) ({ error } = await insert(row));
      if (error) throw new Error("a lead could not be added");
    },

    doNotContact: (organizationId, emails) => doNotContactEmails(sb, organizationId, emails),

    async finishRun(id, run) {
      const { error } = await sb
        .from("crm_lead_searches")
        .update({ last_run_at: run.at, last_run_added: run.added, last_run_note: run.note, total_added: run.totalAdded })
        .eq("id", id);
      if (error) throw new Error("the run could not be written down");
    },
  };
}
