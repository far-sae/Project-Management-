import type { SupabaseClient } from "@supabase/supabase-js";
import { EMAIL_CHECK_COLUMNS, emailCheckColumns, isEmailCheckColumnMissing, storedEmailCheckOf, type StoredEmailCheck } from "./shared/emailCheck.js";
import { PHONE_CHECK_COLUMNS, isPhoneCheckColumnMissing, phoneCheckColumns, storedCheckOf, type CheckedPhone, type StoredPhoneCheck } from "./shared/phone.js";
import type { CheckedEmail } from "./shared/types.js";

/**
 * The leads and companies whose email and phone are checked, and where the
 * result is kept: on the lead or the company itself (email_status,
 * email_checked_at, email_checked_address and the phone_* columns: migrations
 * 256 and 264). With the service role: the route names the organisation and
 * the workspace it already checked the person may act for, and leaves out
 * every record of another one.
 *
 * Until 264 is run the columns are not there: nothing stored is found, and
 * nothing is kept (`save` says false), so the check still works, only it is
 * not remembered.
 */

export type RecordKind = "lead" | "company";

export type CheckRecord = {
  kind: RecordKind;
  id: string;
  organizationId: string;
  workspaceId: string | null;
  email: string | null;
  phone: string | null;
  /** The last checks, whatever address or number they were for. Null when there is none. */
  emailCheck: StoredEmailCheck | null;
  phoneCheck: StoredPhoneCheck | null;
};

/** What a check found, to be kept. Only the parts that were checked are named. */
export type RecordPatch = { email?: CheckedEmail & { checkedAt: string }; phone?: CheckedPhone };

export type RecordCheckStore = {
  /** These leads or companies. One that does not exist is left out. */
  records(kind: RecordKind, ids: string[]): Promise<CheckRecord[]>;
  /** Keeps what was found. False when it could not be kept (the database is older). */
  save(kind: RecordKind, id: string, patch: RecordPatch): Promise<boolean>;
};

const TABLE: Record<RecordKind, string> = { lead: "crm_contacts", company: "crm_companies" };
const BASE: string = "id, organization_id, workspace_id, email, phone";

type Row = Record<string, unknown>;
type Problem = { code?: string; message?: string } | null;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const columnMissing = (error: Problem): boolean => isEmailCheckColumnMissing(error) || isPhoneCheckColumnMissing(error);

export function supabaseRecordCheckStore(sb: SupabaseClient): RecordCheckStore {
  return {
    async records(kind, ids) {
      if (ids.length === 0) return [];
      const table = TABLE[kind];
      const select = (columns: string) => sb.from(table).select(columns).in("id", ids);
      let read = await select(`${BASE}, ${EMAIL_CHECK_COLUMNS.join(", ")}, ${PHONE_CHECK_COLUMNS.join(", ")}`);
      if (read.error && columnMissing(read.error)) read = await select(BASE);
      if (read.error) throw new Error("the records could not be read");
      return ((read.data ?? []) as unknown as Row[]).map((row) => ({
        kind,
        id: String(row.id),
        organizationId: String(row.organization_id),
        workspaceId: row.workspace_id ? String(row.workspace_id) : null,
        email: str(row.email),
        phone: str(row.phone),
        emailCheck: storedEmailCheckOf(row),
        phoneCheck: storedCheckOf(row),
      }));
    },

    async save(kind, id, patch) {
      const columns: Row = {
        ...(patch.email ? emailCheckColumns(patch.email, patch.email.checkedAt) : {}),
        ...(patch.phone ? phoneCheckColumns(patch.phone) : {}),
      };
      if (Object.keys(columns).length === 0) return true;
      const { error } = await sb.from(TABLE[kind]).update(columns).eq("id", id);
      if (!error) return true;
      if (!columnMissing(error)) console.error("[prospect] a check could not be kept", error.code ?? "unknown");
      return false;
    },
  };
}
