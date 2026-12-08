import type { SupabaseClient } from "@supabase/supabase-js";
import { StoreError } from "../_signroom/errors.js";

/** The organisation's row as the access check reads it (owner_id and the members list). */
export type AiOrg = { owner_id?: unknown; members?: unknown };

/**
 * What the AI page's server reads (with the service role) to decide whether a
 * person may use an agent: their organisation (owner and members) and what the
 * owner opened or closed for them on the Team page (org_member_access). It
 * reads nothing of the person's data: the page reads that with their own
 * sign-in and sends it as data.
 */
export interface AiChatStore {
  org(organizationId: string): Promise<AiOrg | null>;
  /** The person's rows of org_member_access: a page or part key, and 'off', 'use' or 'manage'. */
  access(organizationId: string, userId: string): Promise<Record<string, string>>;
}

type Row = Record<string, unknown>;

/** The table is not there yet: nothing was closed for anybody. */
const missing = (e: { code?: string; message?: string }): boolean =>
  e.code === "42P01" || e.code === "PGRST205" || /does not exist|could not find the table/i.test(e.message ?? "");

export function supabaseAiChatStore(sb: SupabaseClient): AiChatStore {
  return {
    async org(organizationId) {
      const r = await sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle();
      if (r.error) throw new StoreError(r.error.message);
      return (r.data as AiOrg | null) ?? null;
    },
    async access(organizationId, userId) {
      const r = await sb.from("org_member_access").select("area, level").eq("organization_id", organizationId).eq("user_id", userId);
      if (r.error) {
        if (missing(r.error)) return {};
        throw new StoreError(r.error.message);
      }
      const out: Record<string, string> = {};
      for (const row of (r.data ?? []) as Row[]) {
        if (typeof row.area === "string" && typeof row.level === "string") out[row.area] = row.level;
      }
      return out;
    },
  };
}
