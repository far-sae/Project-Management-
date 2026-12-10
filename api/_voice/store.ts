import type { SupabaseClient } from "@supabase/supabase-js";
import { orgRoleOf, type OrgRole } from "../_signroom/context.js";
import { adminReach, type Fence } from "../_signroom/adminFence.js";
import { StoreError } from "../_signroom/errors.js";
import { startedMinutes } from "../_credits/shared/actions.js";
import type { CallCountry } from "./shared/numbers.js";
import type { CallActivityMeta, CallOutcome, CallStatus } from "./shared/types.js";
import { forwardingOf, type Forwarding, type InboundStore } from "./inbound.js";

/**
 * What the calling server keeps: one row per call (crm_calls, migration 188)
 * and the timeline entry each finished call leaves on its lead or company.
 * Read and written with the service role only.
 */

/** The lead or company a call is for. */
export type Target = {
  kind: "contact" | "company";
  id: string;
  organizationId: string;
  workspaceId: string | null;
};

export type Call = {
  id: string;
  organizationId: string;
  workspaceId: string | null;
  userId: string;
  contactId: string | null;
  companyId: string | null;
  toNumber: string;
  fromNumber: string;
  country: CallCountry;
  status: CallStatus;
  callSid: string | null;
  seconds: number;
  recordingSid: string | null;
  recordingSeconds: number;
  outcome: CallOutcome | null;
  note: string;
  createdAt: string;
  endedAt: string | null;
  updatedAt: string;
  /** 'out': a call we placed. 'in': somebody called one of our numbers back. */
  direction: "out" | "in";
  /** The name of the person who took a call back. */
  answeredBy: string | null;
};

export type NewCall = Pick<Call, "organizationId" | "workspaceId" | "userId" | "contactId" | "companyId" | "toNumber" | "fromNumber" | "country">;
/** Calls of one direction, placed by one person (`callerId`), or a call-back taken by one person (`answeredBy`). */
export type CallWho = { direction?: "in" | "out"; callerId?: string; answeredBy?: string };

export type CallPatch =Partial<Pick<Call, "status" | "callSid" | "seconds" | "recordingSid" | "recordingSeconds" | "outcome" | "note" | "endedAt" | "answeredBy">>;

/** A number a team bought for itself (232): in use, or paused until its month is paid. */
export type TeamLine = { number: string; country: CallCountry; status: "active" | "unpaid"; providerSid: string | null };

/** The names behind the ids on a list of calls. An id that is missing was deleted since. */
export type Names = { contacts: Record<string, string>; companies: Record<string, string>; users: Record<string, string> };

export interface VoiceStore extends InboundStore {
  /** False until migration 188 has been run. */
  tablesReady(): Promise<boolean>;
  /** False until the call-backs table (migration 211) is there. */
  forwardingReady(): Promise<boolean>;
  saveForwarding(organizationId: string, value: Forwarding, userId: string): Promise<void>;
  /** The organisation a workspace belongs to, or null when there is no such workspace. */
  workspaceOrg(workspaceId: string): Promise<string | null>;
  /**
   * The calls of a workspace that reached the provider, newest first: older than `before` and
   * from `after` on, when given. `userId`: only the calls of that person (their own, and
   * call-backs filed under them).
   */
  listCalls(workspaceId: string, opts: CallWho & { before?: string; after?: string; limit: number; userId?: string }): Promise<Call[]>;
  /** How the calls of a workspace from `since` (and before `until`, when given) went: status and length of each. */
  callResults(workspaceId: string, since: string, userId?: string, until?: string, who?: CallWho): Promise<Array<Pick<Call, "status" | "seconds">>>;
  /** How many calls fit, on every page: the same filters as `listCalls`, without a page size. */
  countCalls(workspaceId: string, opts: CallWho & { before?: string; after?: string; userId?: string }): Promise<number>;
  /** Who placed calls (user ids) and who took call-backs (names) in a workspace; `userId`: only that person's calls. */
  callPeople(workspaceId: string, userId?: string): Promise<{ callers: string[]; answerers: string[] }>;
  names(ids: { contacts: string[]; companies: string[]; users: string[] }): Promise<Names>;
  /** The person's role in an organisation, or null when they are not an active member. */
  orgRole(organizationId: string, userId: string): Promise<OrgRole | null>;
  /** The one workspace an Org admin runs (the Team page), or null when they are not placed. Asked for an Org admin only. */
  adminHome?(organizationId: string, userId: string): Promise<Fence>;
  /**
   * What the owner gave this person for calling on the Team page: "use" (their
   * own calls) or "manage" (all calls), or null for nothing. Null as well
   * before that table exists.
   */
  callsGiven(organizationId: string, userId: string): Promise<"use" | "manage" | null>;
  contact(id: string): Promise<Target | null>;
  company(id: string): Promise<Target | null>;
  /** How many calls this person has started since `since`. */
  callsSince(userId: string, since: string): Promise<number>;
  /** An organisation's calls since a time: how many it placed, and the started minutes on the phone both ways. */
  orgCallsSince(organizationId: string, since: string): Promise<{ calls: number; minutes: number }>;
  insertCall(call: NewCall): Promise<Call>;
  getCall(id: string): Promise<Call | null>;
  patchCall(id: string, patch: CallPatch): Promise<Call | null>;
  /** Writes (or rewrites) the call's one timeline entry. */
  saveActivity(call: Call, description: string, metadata: CallActivityMeta): Promise<void>;
  /** Removes the call and the timeline entry it left. */
  deleteCall(id: string): Promise<void>;
  /** Every call made to one lead, newest first. */
  callsOfContact(contactId: string): Promise<Call[]>;
  /** The phone numbers on a workspace's leads, as they were typed, to match a dialled number to its lead. */
  leadPhones(workspaceId: string): Promise<Array<{ id: string; phone: string }>>;
  /**
   * The number a team bought for itself to call a country from (232): the oldest that is paid for.
   * Null when it has none. Absent on an older store.
   */
  orgNumber?(organizationId: string, country: CallCountry): Promise<string | null>;
  /** Every number a team bought for itself that is in use or paused, oldest first. None when they cannot be read. Absent on an older store. */
  orgNumbers?(organizationId: string): Promise<TeamLine[]>;
}

type Row = Record<string, any>;

/** The most calls of one organisation's day that are read to count them: well above the daily limits. */
export const ORG_DAY_ROWS = 2000;
/** Calls of one lead read at once. */
export const PERSON_CALLS_LIMIT = 1000;
/** Leads looked at when a dialled number is matched to its lead. */
export const LEAD_PHONES_LIMIT = 5000;

const callFrom = (r: Row): Call => ({
  id: r.id,
  organizationId: r.organization_id,
  workspaceId: r.workspace_id ?? null,
  userId: r.user_id,
  contactId: r.contact_id ?? null,
  companyId: r.company_id ?? null,
  toNumber: r.to_number,
  fromNumber: r.from_number,
  country: r.country,
  status: r.status,
  callSid: r.twilio_call_sid ?? null,
  seconds: Number(r.duration_seconds) || 0,
  recordingSid: r.recording_sid ?? null,
  recordingSeconds: Number(r.recording_seconds) || 0,
  outcome: r.outcome ?? null,
  note: r.note ?? "",
  createdAt: r.created_at,
  endedAt: r.ended_at ?? null,
  updatedAt: r.updated_at,
  // Columns migration 211 adds: absent before it is run, and every call is then one we placed.
  direction: r.direction === "in" ? "in" : "out",
  answeredBy: r.answered_by ?? null,
});

const COLUMN: Record<keyof CallPatch, string> = {
  status: "status",
  callSid: "twilio_call_sid",
  seconds: "duration_seconds",
  recordingSid: "recording_sid",
  recordingSeconds: "recording_seconds",
  outcome: "outcome",
  note: "note",
  endedAt: "ended_at",
  answeredBy: "answered_by",
};

export function supabaseStore(sb: SupabaseClient): VoiceStore {
  const must = <T>(reply: { data: T; error: { message?: string; code?: string } | null }): T => {
    if (reply.error) throw new StoreError(`${reply.error.code ?? ""} ${reply.error.message ?? "database error"}`.trim());
    return reply.data;
  };

  /** Narrows a calls query to a direction, the person who placed the call, or who took a call-back. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function whoOf<Q extends { eq: (column: string, value: string) => any }>(q: Q, who: CallWho): Q {
    let out = q;
    if (who.direction) out = out.eq("direction", who.direction);
    if (who.callerId) out = out.eq("user_id", who.callerId);
    if (who.answeredBy) out = out.eq("answered_by", who.answeredBy);
    return out;
  }

  async function target(table: "crm_contacts" | "crm_companies", kind: Target["kind"], id: string): Promise<Target | null> {
    const r = must(await sb.from(table).select("id, organization_id, workspace_id").eq("id", id).maybeSingle()) as Row | null;
    return r ? { kind, id: r.id, organizationId: r.organization_id, workspaceId: r.workspace_id ?? null } : null;
  }

  return {
    async tablesReady() {
      const { error } = await sb.from("crm_calls").select("id").limit(1);
      return !error;
    },

    async workspaceOrg(workspaceId) {
      const w = must(await sb.from("workspaces").select("organization_id").eq("workspace_id", workspaceId).maybeSingle()) as Row | null;
      return w && typeof w.organization_id === "string" ? w.organization_id : null;
    },

    async listCalls(workspaceId, opts) {
      // A call still "starting" never reached the provider (the line failed first): it is not a call anyone made.
      let q = sb.from("crm_calls").select("*").eq("workspace_id", workspaceId).neq("status", "starting").order("created_at", { ascending: false }).limit(opts.limit);
      if (opts.before) q = q.lt("created_at", opts.before);
      if (opts.after) q = q.gte("created_at", opts.after);
      if (opts.userId) q = q.eq("user_id", opts.userId);
      return ((must(await whoOf(q, opts)) as Row[] | null) ?? []).map(callFrom);
    },

    async callResults(workspaceId, since, userId, until, who = {}) {
      let q = sb.from("crm_calls").select("status, duration_seconds").eq("workspace_id", workspaceId).neq("status", "starting").gte("created_at", since).limit(5000);
      if (until) q = q.lt("created_at", until);
      if (userId) q = q.eq("user_id", userId);
      const data = must(await whoOf(q, who)) as Row[] | null;
      return (data ?? []).map((r) => ({ status: r.status, seconds: Number(r.duration_seconds) || 0 }));
    },

    async countCalls(workspaceId, opts) {
      let q = sb.from("crm_calls").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).neq("status", "starting");
      if (opts.before) q = q.lt("created_at", opts.before);
      if (opts.after) q = q.gte("created_at", opts.after);
      if (opts.userId) q = q.eq("user_id", opts.userId);
      const reply = await whoOf(q, opts);
      if (reply.error) throw new StoreError(`${reply.error.code ?? ""} ${reply.error.message ?? "database error"}`.trim());
      return reply.count ?? 0;
    },

    async callPeople(workspaceId, userId) {
      const ask = (columns: string) => {
        let q = sb.from("crm_calls").select(columns).eq("workspace_id", workspaceId).neq("status", "starting").order("created_at", { ascending: false }).limit(5000);
        if (userId) q = q.eq("user_id", userId);
        return q;
      };
      let reply = await ask("user_id, direction, answered_by");
      // Before migration 211 there are no call-backs: every call is one we placed.
      if (reply.error) reply = await ask("user_id");
      const rows = (must(reply) as unknown as Row[] | null) ?? [];
      const callers = new Set<string>();
      const answerers = new Set<string>();
      for (const r of rows) {
        if (r.direction === "in") { if (r.answered_by) answerers.add(String(r.answered_by)); }
        else if (r.user_id) callers.add(String(r.user_id));
      }
      return { callers: [...callers], answerers: [...answerers] };
    },

    async names(ids) {
      const out: Names = { contacts: {}, companies: {}, users: {} };
      if (ids.contacts.length) {
        const rows = must(await sb.from("crm_contacts").select("id, first_name, last_name").in("id", ids.contacts)) as Row[] | null;
        for (const r of rows ?? []) out.contacts[r.id] = `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim();
      }
      if (ids.companies.length) {
        const rows = must(await sb.from("crm_companies").select("id, name").in("id", ids.companies)) as Row[] | null;
        for (const r of rows ?? []) out.companies[r.id] = String(r.name ?? "");
      }
      if (ids.users.length) {
        // Names as people keep them themselves; a missing profile is simply left out.
        const got = await sb.from("user_profiles").select("id, display_name, email").in("id", ids.users);
        if (!got.error) for (const r of (got.data ?? []) as Row[]) out.users[r.id] = String(r.display_name || r.email || "");
      }
      return out;
    },

    async orgRole(organizationId, userId) {
      const o = must(await sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle()) as Row | null;
      return o ? orgRoleOf(o, userId) : null;
    },

    adminHome: (organizationId, userId) => adminReach(sb, organizationId, userId, "admin"),

    async callsGiven(organizationId, userId) {
      const got = await sb.from("org_member_access").select("level").eq("organization_id", organizationId).eq("user_id", userId).eq("area", "calls").maybeSingle();
      // No table yet, or any failure: nothing was given.
      const level = got.error || !got.data ? null : (got.data as Row).level;
      return level === "use" || level === "manage" ? level : null;
    },

    contact: (id) => target("crm_contacts", "contact", id),
    company: (id) => target("crm_companies", "company", id),

    async callsSince(userId, since) {
      const { count, error } = await sb.from("crm_calls").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", since);
      if (error) throw new StoreError(error.message ?? "database error");
      return count ?? 0;
    },

    async orgCallsSince(organizationId, since) {
      const { data, error } = await sb.from("crm_calls").select("direction, duration_seconds").eq("organization_id", organizationId).gte("created_at", since).limit(ORG_DAY_ROWS);
      if (error) throw new StoreError(error.message ?? "database error");
      const rows = (data as Row[] | null) ?? [];
      return {
        calls: rows.filter((row) => row.direction !== "in").length,
        minutes: rows.reduce((sum, row) => sum + startedMinutes(Number(row.duration_seconds) || 0), 0),
      };
    },

    async insertCall(c) {
      const data = must(
        await sb
          .from("crm_calls")
          .insert({
            organization_id: c.organizationId,
            workspace_id: c.workspaceId,
            user_id: c.userId,
            contact_id: c.contactId,
            company_id: c.companyId,
            to_number: c.toNumber,
            from_number: c.fromNumber,
            country: c.country,
            status: "starting",
          })
          .select()
          .single(),
      ) as Row;
      return callFrom(data);
    },

    async getCall(id) {
      const data = must(await sb.from("crm_calls").select("*").eq("id", id).maybeSingle()) as Row | null;
      return data ? callFrom(data) : null;
    },

    async patchCall(id, patch) {
      const row: Row = { updated_at: new Date().toISOString() };
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) row[COLUMN[k as keyof CallPatch]] = v;
      const data = must(await sb.from("crm_calls").update(row).eq("id", id).select().maybeSingle()) as Row | null;
      return data ? callFrom(data) : null;
    },

    async callsOfContact(contactId) {
      return ((must(await sb.from("crm_calls").select("*").eq("contact_id", contactId).order("created_at", { ascending: false }).limit(PERSON_CALLS_LIMIT)) as Row[] | null) ?? []).map(callFrom);
    },

    async leadPhones(workspaceId) {
      const data = must(
        await sb.from("crm_contacts").select("id, phone").eq("workspace_id", workspaceId).not("phone", "is", null).order("created_at", { ascending: true }).limit(LEAD_PHONES_LIMIT),
      ) as Row[] | null;
      return (data ?? []).filter((r) => typeof r.phone === "string" && r.phone.trim() !== "").map((r) => ({ id: r.id as string, phone: r.phone as string }));
    },

    // ── Call-backs (migration 211) ──────────────────────────────────────

    async forwardingReady() {
      const { error } = await sb.from("crm_call_forwarding").select("organization_id").limit(1);
      return !error;
    },

    async forwarding(organizationId) {
      // A database without the table simply has no call-backs: nobody is rung.
      const { data, error } = await sb.from("crm_call_forwarding").select("enabled, people, ring_seconds, screen").eq("organization_id", organizationId).maybeSingle();
      return forwardingOf(error ? null : (data as Row | null));
    },

    async saveForwarding(organizationId, value, userId) {
      must(await sb.from("crm_call_forwarding").upsert({
        organization_id: organizationId, enabled: value.enabled, people: value.people, ring_seconds: value.ringSeconds, screen: value.screen,
        updated_by: userId, updated_at: new Date().toISOString(),
      }, { onConflict: "organization_id" }));
    },

    async forwardingOrgs() {
      const { data, error } = await sb.from("crm_call_forwarding").select("organization_id, people").eq("enabled", true).limit(50);
      if (error) return [];
      // Only a team with a phone on its list: one that rings only its app does not make "the one team" several.
      return ((data ?? []) as Row[]).filter((r) => Array.isArray(r.people) && r.people.length > 0).map((r) => String(r.organization_id));
    },

    async orgNumber(organizationId, country) {
      // A number that is not paid for is not called from. No table yet, or any failure: the team has none.
      const got = await sb.from("org_phone_numbers").select("number").eq("organization_id", organizationId).eq("country", country).eq("status", "active")
        .order("bought_at", { ascending: true }).limit(1);
      const row = got.error ? null : ((got.data as Row[] | null) ?? [])[0];
      return row && typeof row.number === "string" ? row.number : null;
    },

    async orgNumbers(organizationId) {
      // No table yet, or any failure: the team has none.
      const got = await sb.from("org_phone_numbers").select("number, country, status, provider_sid").eq("organization_id", organizationId).in("status", ["active", "unpaid"])
        .order("bought_at", { ascending: true }).limit(50);
      if (got.error) return [];
      return ((got.data as Row[] | null) ?? []).filter((r) => typeof r.number === "string").map((r) => ({
        number: r.number as string,
        country: r.country === "GB" ? "GB" : "US",
        status: r.status === "unpaid" ? "unpaid" : "active",
        providerSid: typeof r.provider_sid === "string" && /^PN[0-9a-fA-F]{32}$/.test(r.provider_sid) ? r.provider_sid : null,
      }));
    },

    async numberTeam(number) {
      // Also one that is not paid for: a lead who calls back is not turned away.
      const got = await sb.from("org_phone_numbers").select("organization_id, country").eq("number", number).neq("status", "released").limit(1);
      const row = got.error ? null : ((got.data as Row[] | null) ?? [])[0];
      return row && typeof row.organization_id === "string" ? { organizationId: row.organization_id, country: row.country === "GB" ? "GB" : "US" } : null;
    },

    async lastCallTo(number, organizationId) {
      // Only calls we placed: a call back is never the reason the next one finds its organisation.
      let q = sb.from("crm_calls").select("organization_id, workspace_id, user_id, contact_id, company_id, direction").eq("to_number", number);
      if (organizationId) q = q.eq("organization_id", organizationId);
      const { data, error } = await q.order("created_at", { ascending: false }).limit(5);
      if (error) return null;
      const r = ((data ?? []) as Row[]).find((row) => row.direction !== "in");
      return r ? { organizationId: r.organization_id, workspaceId: r.workspace_id ?? null, userId: r.user_id, contactId: r.contact_id ?? null, companyId: r.company_id ?? null } : null;
    },

    async orgOwner(organizationId) {
      const o = must(await sb.from("organizations").select("owner_id").eq("organization_id", organizationId).maybeSingle()) as Row | null;
      return o && typeof o.owner_id === "string" ? o.owner_id : null;
    },

    async orgAdmins(organizationId) {
      const o = must(await sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle()) as Row | null;
      if (!o) return [];
      const members = Array.isArray(o.members) ? (o.members as Row[]) : [];
      const admins = members.filter((m) => ["owner", "admin"].includes(String(m.role))).map((m) => String(m.userId ?? m.user_id ?? "")).filter(Boolean);
      return [...new Set([...(typeof o.owner_id === "string" ? [o.owner_id] : []), ...admins])];
    },

    async appPeople(organizationId) {
      const o = must(await sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle()) as Row | null;
      if (!o) return [];
      // The same rule as placing a call (callReach): the owner and admins take every call; a member what the Team page gave them.
      const reach = new Map<string, "all" | "own">();
      const members: string[] = [];
      if (typeof o.owner_id === "string") reach.set(o.owner_id, "all");
      for (const m of Array.isArray(o.members) ? (o.members as Row[]) : []) {
        const id = typeof m?.userId === "string" ? m.userId : "";
        if (!id || reach.has(id)) continue;
        const role = orgRoleOf(o, id);
        if (role === "owner" || role === "admin") reach.set(id, "all");
        else if (role === "member") members.push(id);
      }
      if (members.length) {
        // No table yet, or any failure: nothing was given to anybody.
        const got = await sb.from("org_member_access").select("user_id, level").eq("organization_id", organizationId).eq("area", "calls").in("user_id", members);
        for (const r of (got.error ? [] : (got.data ?? [])) as Row[]) {
          if (r.level === "manage") reach.set(String(r.user_id), "all");
          else if (r.level === "use") reach.set(String(r.user_id), "own");
        }
      }
      const ids = [...reach.keys()];
      const names: Record<string, string> = {};
      if (ids.length) {
        const got = await sb.from("user_profiles").select("id, display_name, email").in("id", ids);
        if (!got.error) for (const r of (got.data ?? []) as Row[]) names[r.id] = String(r.display_name || r.email || "");
      }
      return ids.map((userId) => ({ userId, name: names[userId] ?? "", reach: reach.get(userId) as "all" | "own" }));
    },

    async insertIncoming(c) {
      const data = must(
        await sb.from("crm_calls").insert({
          organization_id: c.organizationId, workspace_id: c.workspaceId, user_id: c.userId, contact_id: c.contactId, company_id: c.companyId,
          to_number: c.toNumber, from_number: c.fromNumber, country: c.country, status: "ringing", twilio_call_sid: c.callSid, direction: "in",
        }).select().single(),
      ) as Row;
      return callFrom(data);
    },

    async nameOf(call) {
      if (call.contactId) {
        const r = must(await sb.from("crm_contacts").select("first_name, last_name").eq("id", call.contactId).maybeSingle()) as Row | null;
        const name = r ? `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim() : "";
        if (name) return name;
      }
      if (call.companyId) {
        const r = must(await sb.from("crm_companies").select("name").eq("id", call.companyId).maybeSingle()) as Row | null;
        if (r?.name) return String(r.name);
      }
      return "";
    },

    async notify(userIds, title, message, link) {
      if (userIds.length === 0) return;
      must(await sb.from("notifications").insert(userIds.map((userId) => ({ user_id: userId, type: "crm_call", title, message: message.slice(0, 300), read: false, link }))));
    },

    async deleteCall(id) {
      // The timeline entry has the call's own id; only a "call" entry is ever removed this way.
      must(await sb.from("crm_activities").delete().eq("id", id).eq("type", "call"));
      must(await sb.from("crm_calls").delete().eq("id", id));
    },

    async saveActivity(call, description, metadata) {
      // The entry's id is the call's id, so writing it twice (the provider's report and the person's own note) keeps one entry.
      must(
        await sb.from("crm_activities").upsert(
          {
            id: call.id,
            organization_id: call.organizationId,
            workspace_id: call.workspaceId,
            user_id: call.userId,
            type: "call",
            description,
            contact_id: call.contactId,
            company_id: call.companyId,
            metadata,
            created_at: call.createdAt,
          },
          { onConflict: "id" },
        ),
      );
    },
  };
}
