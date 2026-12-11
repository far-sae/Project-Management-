import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "../_signroom/errors.js";
import { mayErase, crmOpen, type AccessRows } from "./crmAccess.js";
import { eraseConfirmed, ERASE_WORD, type DoNotContactList, type EraseDone, type ErasePreview } from "./shared/signals.js";
import type { RouteRequest, RouteResult } from "./router.js";

/**
 * "Delete this person everywhere", reached as /api/voice/privacy/<path>:
 *
 *   GET  privacy/preview?workspaceId=&contactId=   what would be deleted and kept, in numbers
 *   POST privacy/erase   { workspaceId, contactId, confirm }   deletes; `confirm` is the person's name or "DELETE"
 *   GET  privacy/list?workspaceId=                 the do-not-contact list: when, who erased; no names
 *
 * Who: a person of the organisation who has the CRM and whose Delete action
 * was not closed (see crmAccess.ts), in the workspace the lead is in. Where
 * each person sees only their own leads, a member erases only their own.
 *
 * How: what lives outside the database goes first (call recordings at the
 * phone company, the files of notes in storage); then one database function
 * (crm_erase_person_everywhere, migration 279) removes everything else in one
 * step, or nothing, and keeps the hashed do-not-contact record and the audit
 * line. Asking again changes nothing. Invoices and signed agreements, and
 * their evidence, are never touched.
 *
 * People Data Labs is not told: its Subject Request API only hands out the
 * list of people who opted out there; it has no documented call to ask for an
 * opt-out on somebody's behalf.
 */

export const ERASE_NOT_FOUND_MESSAGE = "This lead could not be found.";
export const ERASE_NOT_ALLOWED_MESSAGE = "You do not have permission to delete this person.";
export const ERASE_CONFIRM_MESSAGE = `Type the person's name, or ${ERASE_WORD}, to confirm.`;
/** Owner-only words: a customer reads a neutral sentence instead (publicMessage on the page). */
export const ERASE_NOT_SET_UP_MESSAGE = "Deleting a person everywhere is not set up yet: run supabase/crm_setup.sql in the Supabase SQL editor.";
export const RECORDING_KEPT_MESSAGE = "A call recording could not be deleted, so nothing was erased. Please try again.";
export const FILES_KEPT_MESSAGE = "A file of this person could not be deleted, so nothing was erased. Please try again.";
export const LIST_MAX = 200;

/** The lead as the database's preview gives it: who it is, the numbers, and what lives outside the database. */
export type EraseFacts = ErasePreview & {
  organizationId: string;
  workspaceId: string | null;
  ownerId: string | null;
  recordingSids: string[];
  filePaths: string[];
};

export type EraseStore = {
  workspaceOrg(workspaceId: string): Promise<string | null>;
  orgRole(organizationId: string, userId: string): Promise<string | null>;
  access(organizationId: string, userId: string): Promise<AccessRows>;
  /** "Each person sees only their own leads" is on in this workspace. */
  ownOnly(workspaceId: string): Promise<boolean>;
  /** The lead and what erasing it removes. Null when there is no such lead; "not_set_up" before the SQL is run. */
  facts(contactId: string): Promise<EraseFacts | null | "not_set_up">;
  /** Removes these files of notes from storage. Throws when it could not. */
  removeFiles(paths: string[]): Promise<void>;
  /** The database's own routine: everything, or nothing. */
  erase(contactId: string, by: string): Promise<{ leads: number; doNotContact: boolean }>;
  list(organizationId: string, limit: number): Promise<{ count: number; rows: Array<{ id: string; erasedAt: string; erasedBy: string | null; email: boolean; phone: boolean }> } | "not_set_up">;
  /** The names of people of the organisation, by user id. */
  memberNames(organizationId: string): Promise<Map<string, string>>;
};

export type EraseDeps = {
  store: EraseStore;
  /** Deletes one recording at the phone company. True when it is gone (also when it was gone already). */
  deleteRecording: (sid: string) => Promise<boolean>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): string => (typeof v === "string" && UUID.test(v) ? v : "");

/** The lead, once the asker may erase it. Anybody else learns nothing about it. */
async function leadFor(d: EraseDeps, r: RouteRequest, workspaceId: string, contactId: string): Promise<EraseFacts> {
  const organizationId = workspaceId ? await d.store.workspaceOrg(workspaceId) : null;
  const role = organizationId ? await d.store.orgRole(organizationId, r.user.id) : null;
  if (!organizationId || !role) throw new AppError(ERASE_NOT_ALLOWED_MESSAGE, 403);
  if (!mayErase(role, await d.store.access(organizationId, r.user.id))) throw new AppError(ERASE_NOT_ALLOWED_MESSAGE, 403);
  const facts = contactId ? await d.store.facts(contactId) : null;
  if (facts === "not_set_up") throw new AppError(ERASE_NOT_SET_UP_MESSAGE, 503);
  // A lead of another organisation or workspace is no different from no lead at all.
  if (!facts || facts.organizationId !== organizationId || facts.workspaceId !== workspaceId) throw new AppError(ERASE_NOT_FOUND_MESSAGE, 404);
  if (role === "member" && facts.ownerId !== r.user.id && (await d.store.ownOnly(workspaceId))) throw new AppError(ERASE_NOT_FOUND_MESSAGE, 404);
  return facts;
}

const previewOf = (f: EraseFacts): ErasePreview => ({
  name: f.name, leads: f.leads, notes: f.notes, files: f.files, followUps: f.followUps, emails: f.emails, sequences: f.sequences, meetings: f.meetings,
  calls: f.calls, recordings: f.recordings, signals: f.signals, accounts: f.accounts, deals: f.deals, hasEmail: f.hasEmail, hasPhone: f.hasPhone,
});

async function preview(d: EraseDeps, r: RouteRequest): Promise<RouteResult> {
  const facts = await leadFor(d, r, uuid(r.query?.workspaceId), uuid(r.query?.contactId));
  return { status: 200, json: previewOf(facts) };
}

async function erase(d: EraseDeps, r: RouteRequest): Promise<RouteResult> {
  const facts = await leadFor(d, r, uuid(r.body.workspaceId), uuid(r.body.contactId));
  if (!eraseConfirmed(r.body.confirm, facts.name)) throw new AppError(ERASE_CONFIRM_MESSAGE, 400);
  // Outside the database first. Each can be asked again: what is gone already counts as deleted.
  for (const sid of facts.recordingSids) {
    if (!(await d.deleteRecording(sid))) throw new AppError(RECORDING_KEPT_MESSAGE, 502);
  }
  if (facts.filePaths.length > 0) {
    try {
      await d.store.removeFiles(facts.filePaths);
    } catch {
      throw new AppError(FILES_KEPT_MESSAGE, 502);
    }
  }
  const done = await d.store.erase(String(r.body.contactId), r.user.id);
  const out: EraseDone = { ok: true, leads: done.leads, doNotContact: done.doNotContact };
  return { status: 200, json: out };
}

async function list(d: EraseDeps, r: RouteRequest): Promise<RouteResult> {
  const workspaceId = uuid(r.query?.workspaceId);
  const organizationId = workspaceId ? await d.store.workspaceOrg(workspaceId) : null;
  const role = organizationId ? await d.store.orgRole(organizationId, r.user.id) : null;
  if (!organizationId || !role || !crmOpen(role, await d.store.access(organizationId, r.user.id))) throw new AppError(ERASE_NOT_ALLOWED_MESSAGE, 403);
  const found = await d.store.list(organizationId, LIST_MAX);
  if (found === "not_set_up") {
    const none: DoNotContactList = { setUp: false, count: 0, rows: [] };
    return { status: 200, json: none };
  }
  const names = found.rows.some((row) => row.erasedBy) ? await d.store.memberNames(organizationId) : new Map<string, string>();
  const out: DoNotContactList = {
    setUp: true,
    count: found.count,
    // The id of who erased is the server's; the page gets a name, or nothing for somebody who left.
    rows: found.rows.map((row) => ({ ...row, erasedBy: row.erasedBy ? names.get(row.erasedBy) ?? null : null })),
  };
  return { status: 200, json: out };
}

/** One request in, one result out. `path` starts with "privacy". */
export async function route(d: EraseDeps, r: RouteRequest): Promise<RouteResult> {
  try {
    const [, a] = r.path;
    if (r.path.length === 2 && a === "preview" && r.method === "GET") return await preview(d, r);
    if (r.path.length === 2 && a === "erase" && r.method === "POST") return await erase(d, r);
    if (r.path.length === 2 && a === "list" && r.method === "GET") return await list(d, r);
    return { status: 404, json: { error: "not found" } };
  } catch (e) {
    if (e instanceof AppError) return { status: e.status, json: { error: e.message } };
    throw e;
  }
}

// ── the phone company ───────────────────────────────────────────────────────

/**
 * Deletes one call recording at the phone company (Twilio), on the site's
 * account. Gone already (404) counts as deleted. False when calling is not
 * set up or the phone company would not delete it: the erase then stops.
 */
export function recordingDeleter(fetchFn: typeof fetch, account: () => { accountSid: string; authToken: string } | null): (sid: string) => Promise<boolean> {
  return async (sid) => {
    // Not a recording's id: there is nothing at the phone company under it.
    if (!/^RE[0-9a-fA-F]{32}$/.test(sid)) return true;
    const a = account();
    if (!a) return false;
    try {
      const reply = await fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${a.accountSid}/Recordings/${sid}.json`, {
        method: "DELETE", headers: { Authorization: "Basic " + Buffer.from(`${a.accountSid}:${a.authToken}`).toString("base64") },
      });
      return (reply.status >= 200 && reply.status < 300) || reply.status === 404;
    } catch {
      return false;
    }
  };
}

// ── the database and storage ────────────────────────────────────────────────

type Row = Record<string, unknown>;
const NOTE_FILES_BUCKET = "crm-files";
const notThere = (error: { code?: string; message?: string }): boolean =>
  error.code === "PGRST202" || error.code === "42883" || error.code === "42P01" || error.code === "PGRST205" || /schema cache|does not exist|could not find/i.test(error.message ?? "");
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);

/** What the store needs from the rest of the server: who is in which organisation, and what the owner gave them. */
export type EraseStoreBase = Pick<EraseStore, "workspaceOrg" | "orgRole" | "access">;

export function supabaseEraseStore(sb: SupabaseClient, base: EraseStoreBase): EraseStore {
  return {
    ...base,

    async ownOnly(workspaceId) {
      const { data, error } = await sb.from("crm_visibility").select("own_only").eq("workspace_id", workspaceId).maybeSingle();
      // Before that table is there nobody is held to their own leads.
      if (error) {
        if (notThere(error)) return false;
        throw new Error("the visibility setting could not be read");
      }
      return (data as Row | null)?.own_only === true;
    },

    async facts(contactId) {
      const { data, error } = await sb.rpc("crm_erase_preview", { p_contact: contactId });
      if (error) {
        if (notThere(error)) return "not_set_up";
        throw new Error("the lead could not be read");
      }
      const f = data as Row | null;
      if (!f || typeof f.organizationId !== "string") return null;
      const recordingSids = strings(f.recordings);
      const filePaths = strings(f.files);
      return {
        organizationId: f.organizationId, workspaceId: typeof f.workspaceId === "string" ? f.workspaceId : null, ownerId: typeof f.ownerId === "string" ? f.ownerId : null,
        name: `${typeof f.firstName === "string" ? f.firstName : ""} ${typeof f.lastName === "string" ? f.lastName : ""}`.replace(/\s+/g, " ").trim(),
        leads: num(f.leads), notes: num(f.notes), files: filePaths.length, followUps: num(f.followUps), emails: num(f.emails), sequences: num(f.sequences),
        meetings: num(f.meetings), calls: num(f.calls), recordings: recordingSids.length, signals: num(f.signals), accounts: num(f.accounts), deals: num(f.deals),
        hasEmail: f.hasEmail === true, hasPhone: f.hasPhone === true, recordingSids, filePaths,
      };
    },

    async removeFiles(paths) {
      for (let from = 0; from < paths.length; from += 100) {
        const { error } = await sb.storage.from(NOTE_FILES_BUCKET).remove(paths.slice(from, from + 100));
        if (error) throw new Error("files could not be removed");
      }
    },

    async erase(contactId, by) {
      const { data, error } = await sb.rpc("crm_erase_person_everywhere", { p_contact: contactId, p_by: by });
      if (error) {
        if (error.code === "42501") throw new AppError(ERASE_NOT_ALLOWED_MESSAGE, 403);
        if (notThere(error)) throw new AppError(ERASE_NOT_SET_UP_MESSAGE, 503);
        throw new Error("the person could not be erased");
      }
      const done = (data ?? {}) as Row;
      return { leads: num(done.leads), doNotContact: done.doNotContact === true };
    },

    async list(organizationId, limit) {
      const { data, error, count } = await sb.from("crm_do_not_contact").select("id, email_hash, phone_hash, erased_by, erased_at", { count: "exact" })
        .eq("organization_id", organizationId).order("erased_at", { ascending: false }).limit(limit);
      if (error) {
        if (notThere(error)) return "not_set_up";
        throw new Error("the do-not-contact list could not be read");
      }
      const rows = ((data ?? []) as Row[]).map((row) => ({
        id: String(row.id), erasedAt: String(row.erased_at ?? ""), erasedBy: row.erased_by ? String(row.erased_by) : null,
        // Whether there is a hash; never the hash itself.
        email: Boolean(row.email_hash), phone: Boolean(row.phone_hash),
      }));
      return { count: typeof count === "number" ? count : rows.length, rows };
    },

    async memberNames(organizationId) {
      const out = new Map<string, string>();
      const { data, error } = await sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle();
      if (error) return out;
      const members = (data as Row | null)?.members;
      const ownerId = (data as Row | null)?.owner_id;
      // The owner is not always in the list of members.
      if (typeof ownerId === "string" && ownerId) out.set(ownerId, "The owner");
      for (const m of Array.isArray(members) ? members : []) {
        const e = m && typeof m === "object" ? (m as Row) : {};
        const name = typeof e.displayName === "string" && e.displayName.trim() ? e.displayName.trim() : "";
        if (typeof e.userId === "string" && name) out.set(e.userId, name);
      }
      return out;
    },
  };
}
