import type { SupabaseClient } from "@supabase/supabase-js";
import { PDL_ID_FIELD } from "./shared/lead.js";
import { readSignalSettings, type SignalSettings } from "./shared/signals.js";
import { LEADS_MAX, type NewSignal, type WatchCompany, type WatchLead, type WatchSettings, type WatchStore } from "./signalWatch.js";

/**
 * The database behind buying signals, with the service role: the daily look
 * has no signed-in person, so nothing here leans on row level security. Every
 * read and write names the organisation and the workspace of the settings row
 * it is for, never anything from a request.
 */

type Row = Record<string, unknown>;

/** The tables are not in the database yet: the SQL has not been run. */
export const signalsNotSetUp = (error: { code?: string; message?: string } | null): boolean =>
  Boolean(error) && (error?.code === "42P01" || error?.code === "PGRST205" || error?.code === "PGRST202" || /schema cache|does not exist|could not find/i.test(error?.message ?? ""));

const PAGE = 1000;
/** How many leads of a company get the "Hiring" tag. */
const TAGGED_MAX = 200;
const TAG_COLOR = "#2563eb";

/** What the settings page reads and keeps. */
export type SettingsRow = {
  settings: SignalSettings;
  lastRunAt: string | null;
  lastRunNote: string | null;
  hiringAccess: "unknown" | "yes" | "no";
};

export type SignalSettingsStore = {
  /** The workspace's settings; the defaults (off) when it never chose. Null when the SQL was not run. */
  read(workspaceId: string): Promise<SettingsRow | null>;
  save(organizationId: string, workspaceId: string, settings: SignalSettings, by: string): Promise<void>;
  foundSince(workspaceId: string, day: string): Promise<number>;
};

const settingsOf = (row: Row): SignalSettings => readSignalSettings({
  enabled: row.enabled, jobChanges: row.job_changes, hiring: row.hiring, hiringTitles: row.hiring_titles, autoTasks: row.auto_tasks,
  dailyCap: row.daily_cap, monthlyCap: row.monthly_cap,
});

const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);

async function foundSince(sb: SupabaseClient, workspaceId: string, day: string): Promise<number> {
  const { data, error } = await sb.from("crm_signal_usage").select("found").eq("workspace_id", workspaceId).gte("day", day);
  // Not knowing what was found counts as the limit being reached.
  if (error) throw new Error("the signal count could not be read");
  return ((data ?? []) as Row[]).reduce((sum, row) => sum + (Number(row.found) || 0), 0);
}

export function supabaseSignalSettingsStore(sb: SupabaseClient): SignalSettingsStore {
  return {
    async read(workspaceId) {
      const { data, error } = await sb.from("crm_signal_settings").select("*").eq("workspace_id", workspaceId).maybeSingle();
      if (error) {
        if (signalsNotSetUp(error)) return null;
        throw new Error("the signal settings could not be read");
      }
      const row = (data ?? {}) as Row;
      const access = row.hiring_access === "yes" || row.hiring_access === "no" ? row.hiring_access : "unknown";
      return {
        settings: settingsOf(row),
        lastRunAt: typeof row.last_run_at === "string" ? row.last_run_at : null,
        lastRunNote: typeof row.last_run_note === "string" ? row.last_run_note : null,
        hiringAccess: access,
      };
    },
    async save(organizationId, workspaceId, s, by) {
      const { error } = await sb.from("crm_signal_settings").upsert({
        workspace_id: workspaceId, organization_id: organizationId, enabled: s.enabled, job_changes: s.jobChanges, hiring: s.hiring,
        hiring_titles: s.hiringTitles, auto_tasks: s.autoTasks, daily_cap: s.dailyCap, monthly_cap: s.monthlyCap,
        updated_by: by, updated_at: new Date().toISOString(),
      }, { onConflict: "workspace_id" });
      if (error) throw new Error("the signal settings could not be saved");
    },
    foundSince: (workspaceId, day) => foundSince(sb, workspaceId, day),
  };
}

export function supabaseWatchStore(sb: SupabaseClient): WatchStore {
  /** The tag by its name in the workspace; made when it is not there. Null when it cannot be had: the signal is kept without it. */
  async function tagId(organizationId: string, workspaceId: string, name: string): Promise<string | null> {
    const find = () => sb.from("crm_tags").select("id").eq("organization_id", organizationId).eq("workspace_id", workspaceId).ilike("name", name).limit(1);
    const had = await find();
    const first = ((had.data ?? []) as Row[])[0];
    if (first?.id) return String(first.id);
    const made = await sb.from("crm_tags").insert({ organization_id: organizationId, workspace_id: workspaceId, name, color: TAG_COLOR }).select("id").maybeSingle();
    if (made.data && (made.data as Row).id) return String((made.data as Row).id);
    // Somebody made it at the same moment.
    const again = await find();
    const row = ((again.data ?? []) as Row[])[0];
    return row?.id ? String(row.id) : null;
  }

  async function tag(signal: NewSignal): Promise<void> {
    let contactIds: string[] = signal.contactId ? [signal.contactId] : [];
    if (!signal.contactId && signal.companyId) {
      const { data } = await sb.from("crm_contacts").select("id").eq("organization_id", signal.organizationId).eq("workspace_id", signal.workspaceId)
        .eq("company_id", signal.companyId).limit(TAGGED_MAX);
      contactIds = ((data ?? []) as Row[]).map((r) => String(r.id));
    }
    if (contactIds.length === 0) return;
    const id = await tagId(signal.organizationId, signal.workspaceId, signal.tag);
    if (!id) return;
    await sb.from("crm_contact_tags").upsert(contactIds.map((contactId) => ({ contact_id: contactId, tag_id: id })), { onConflict: "contact_id,tag_id", ignoreDuplicates: true });
  }

  return {
    async due(before, limit) {
      const { data, error } = await sb.from("crm_signal_settings").select("*").eq("enabled", true)
        .or(`last_run_at.is.null,last_run_at.lt.${before}`)
        .order("last_run_at", { ascending: true, nullsFirst: true })
        .limit(limit);
      if (error) {
        if (signalsNotSetUp(error)) return [];
        throw new Error("the signal settings could not be read");
      }
      return ((data ?? []) as Row[]).map((row): WatchSettings => ({
        ...settingsOf(row),
        workspaceId: String(row.workspace_id), organizationId: String(row.organization_id),
        jobVersion: typeof row.job_version === "string" && row.job_version ? row.job_version : null,
        jobPending: texts(row.job_pending),
        hiringSince: typeof row.hiring_since === "string" && row.hiring_since ? row.hiring_since.slice(0, 10) : null,
        updatedBy: row.updated_by ? String(row.updated_by) : null,
      }));
    },

    foundSince: (workspaceId, day) => foundSince(sb, workspaceId, day),

    async leads(organizationId, workspaceId) {
      const out: WatchLead[] = [];
      const companyIds = new Set<string>();
      for (let from = 0; from < LEADS_MAX; from += PAGE) {
        const { data, error } = await sb.from("crm_contacts")
          .select("id, first_name, last_name, email, job_title, company_id, owner_id, custom_fields")
          .eq("organization_id", organizationId).eq("workspace_id", workspaceId)
          .order("id", { ascending: true }).range(from, from + PAGE - 1);
        if (error) throw new Error("leads could not be read");
        const rows = (data ?? []) as Row[];
        for (const row of rows) {
          const fields = row.custom_fields && typeof row.custom_fields === "object" ? (row.custom_fields as Record<string, unknown>) : {};
          const pdlId = typeof fields[PDL_ID_FIELD] === "string" ? (fields[PDL_ID_FIELD] as string).trim() : "";
          if (!pdlId) continue;
          if (row.company_id) companyIds.add(String(row.company_id));
          out.push({
            id: String(row.id), pdlId, name: `${row.first_name ?? ""} ${row.last_name ?? ""}`.replace(/\s+/g, " ").trim() || "This lead",
            email: typeof row.email === "string" && row.email.trim() ? row.email.trim() : null,
            jobTitle: typeof row.job_title === "string" ? row.job_title : null,
            companyId: row.company_id ? String(row.company_id) : null, companyName: null, ownerId: row.owner_id ? String(row.owner_id) : null,
          });
        }
        if (rows.length < PAGE) break;
      }
      const names = new Map<string, string>();
      const ids = [...companyIds];
      for (let from = 0; from < ids.length; from += 200) {
        const { data, error } = await sb.from("crm_companies").select("id, name").in("id", ids.slice(from, from + 200));
        if (error) throw new Error("companies could not be read");
        for (const row of (data ?? []) as Row[]) names.set(String(row.id), String(row.name ?? ""));
      }
      return out.map((lead) => ({ ...lead, companyName: lead.companyId ? names.get(lead.companyId) ?? null : null }));
    },

    async companies(organizationId, workspaceId) {
      const { data, error } = await sb.from("crm_companies").select("id, name, website, owner_id")
        .eq("organization_id", organizationId).eq("workspace_id", workspaceId).not("website", "is", null)
        .order("id", { ascending: true }).limit(PAGE);
      if (error) throw new Error("companies could not be read");
      return ((data ?? []) as Row[]).flatMap((row): WatchCompany[] => (typeof row.website === "string" && row.website.trim()
        ? [{ id: String(row.id), name: String(row.name ?? ""), domain: row.website, ownerId: row.owner_id ? String(row.owner_id) : null }]
        : []));
    },

    async blocked(organizationId, emails) {
      if (emails.length === 0) return new Set();
      const { data, error } = await sb.rpc("crm_do_not_contact_check", { p_org: organizationId, p_emails: emails, p_phones: [] });
      // Not knowing who asked to be deleted means looking nobody up.
      if (error) throw new Error("the do-not-contact list could not be read");
      return new Set(texts((data as { emails?: unknown } | null)?.emails).map((e) => e.trim().toLowerCase()));
    },

    async addSignal(signal) {
      const { data, error } = await sb.from("crm_signals").insert({
        organization_id: signal.organizationId, workspace_id: signal.workspaceId, kind: signal.kind, contact_id: signal.contactId, company_id: signal.companyId,
        summary: signal.summary, detail: signal.detail, dedupe_key: signal.dedupeKey,
      }).select("id").maybeSingle();
      if (error) {
        // Found before: one signal, and nothing more to pay.
        if (error.code === "23505") return false;
        throw new Error("a signal could not be kept");
      }
      const id = String((data as Row | null)?.id ?? "");
      await sb.rpc("crm_signal_count", { p_workspace: signal.workspaceId, p_day: new Date().toISOString().slice(0, 10), p_found: 1 });
      // The tag and the follow-up are extras: a signal is kept also when one of them could not be written.
      try {
        await tag(signal);
        if (signal.taskFor && id) {
          const task = await sb.from("crm_tasks").insert({
            organization_id: signal.organizationId, workspace_id: signal.workspaceId, owner_id: signal.taskFor, assigned_to: signal.taskFor,
            contact_id: signal.contactId, company_id: signal.companyId, title: signal.summary.slice(0, 200),
            description: "From buying signals. Nothing was sent to this person.", due_date: signal.taskDue, priority: "medium", status: "pending",
          }).select("id").maybeSingle();
          const taskId = (task.data as Row | null)?.id;
          if (!task.error && taskId) await sb.from("crm_signals").update({ status: "task", task_id: taskId, acted_at: new Date().toISOString() }).eq("id", id);
        }
      } catch (e) {
        console.error("[signals] a tag or a follow-up could not be written", e instanceof Error ? e.name : "unknown");
      }
      return true;
    },

    async finish(workspaceId, run) {
      const patch: Row = { last_run_at: run.at, last_run_found: run.found, last_run_note: run.note };
      if (run.patch.jobVersion !== undefined) patch.job_version = run.patch.jobVersion;
      if (run.patch.jobPending !== undefined) patch.job_pending = run.patch.jobPending;
      if (run.patch.hiringSince !== undefined) patch.hiring_since = run.patch.hiringSince;
      if (run.patch.hiringAccess !== undefined) patch.hiring_access = run.patch.hiringAccess;
      const { error } = await sb.from("crm_signal_settings").update(patch).eq("workspace_id", workspaceId);
      if (error) throw new Error("the run could not be written down");
    },
  };
}
