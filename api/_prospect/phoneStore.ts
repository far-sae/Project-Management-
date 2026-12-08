import type { SupabaseClient } from "@supabase/supabase-js";
import { PHONE_CHECK_COLUMNS, isPhoneCheckColumnMissing, storedCheckOf, phoneCheckColumns, type CheckedPhone, type StoredPhoneCheck } from "./shared/phone.js";

export { PHONE_CHECK_COLUMNS, isPhoneCheckColumnMissing, storedCheckOf, phoneCheckColumns };

/**
 * Where checks of lead phone numbers are kept: on the lead itself
 * (crm_contacts.phone_status, phone_line_type, phone_carrier,
 * phone_checked_at and phone_checked_e164, migration 256). With the service
 * role: every read and write names the organisation and workspace the route
 * already checked the person may act for.
 *
 * Until 256 is run the columns are not there: nothing is found, and nothing
 * is kept (`save` says false), so the check still works, only it is not
 * remembered.
 */

export type PhoneLead = {
  id: string;
  organizationId: string;
  workspaceId: string | null;
  phone: string | null;
  /** The lead's last check, whatever number it was for. Null when there is none. */
  check: StoredPhoneCheck | null;
};

export type PhoneCheckStore = {
  /** One lead, or null when there is no such lead. */
  lead(contactId: string): Promise<PhoneLead | null>;
  /** Checks of these numbers (international form) made in the workspace since `since`: the newest of each. */
  recent(organizationId: string, workspaceId: string, e164s: string[], since: string): Promise<CheckedPhone[]>;
  /** Keeps a check on the lead. False when it could not be kept (the database is older). */
  save(contactId: string, check: CheckedPhone): Promise<boolean>;
};

type Row = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function supabasePhoneCheckStore(sb: SupabaseClient): PhoneCheckStore {
  return {
    async lead(contactId) {
      const base = "id, organization_id, workspace_id, phone";
      let read = await sb.from("crm_contacts").select(`${base}, ${PHONE_CHECK_COLUMNS.join(", ")}`).eq("id", contactId).maybeSingle();
      if (read.error && isPhoneCheckColumnMissing(read.error)) read = await sb.from("crm_contacts").select(base).eq("id", contactId).maybeSingle();
      if (read.error) throw new Error("the lead could not be read");
      const row = read.data as Row | null;
      if (!row) return null;
      return {
        id: String(row.id), organizationId: String(row.organization_id), workspaceId: row.workspace_id ? String(row.workspace_id) : null,
        phone: str(row.phone), check: storedCheckOf(row),
      };
    },

    async recent(organizationId, workspaceId, e164s, since) {
      if (e164s.length === 0) return [];
      const { data, error } = await sb
        .from("crm_contacts")
        .select(PHONE_CHECK_COLUMNS.join(", "))
        .eq("organization_id", organizationId)
        .eq("workspace_id", workspaceId)
        .in("phone_checked_e164", e164s)
        .gte("phone_checked_at", since)
        .order("phone_checked_at", { ascending: false })
        .limit(e164s.length * 5);
      // Not knowing only means the number is checked again.
      if (error) return [];
      const out = new Map<string, CheckedPhone>();
      for (const row of (data ?? []) as unknown as Row[]) {
        const stored = storedCheckOf(row);
        if (!stored?.e164 || out.has(stored.e164)) continue;
        out.set(stored.e164, {
          number: stored.e164, e164: stored.e164, status: stored.status ?? "unknown", lineType: stored.lineType ?? "unknown",
          carrier: stored.carrier, country: null, checkedAt: stored.checkedAt,
        });
      }
      return [...out.values()];
    },

    async save(contactId, check) {
      const { error } = await sb.from("crm_contacts").update(phoneCheckColumns(check)).eq("id", contactId);
      if (!error) return true;
      if (!isPhoneCheckColumnMissing(error)) console.error("[prospect] a phone check could not be kept", error.code ?? "unknown");
      return false;
    },
  };
}
