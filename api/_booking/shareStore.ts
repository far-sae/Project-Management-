import type { SupabaseClient } from "@supabase/supabase-js";
import { suppressionReason, type SuppressionReason } from "../_automation/suppression.js";
import { doNotContactEmails } from "../_prospect/doNotContact.js";
import { StoreError } from "../_signroom/errors.js";
import type { ShareBooking } from "./shareEmail.js";
import type { BookingStore } from "./store.js";

/**
 * What "Email this link" reads and writes of the Booking page, over the real
 * database (shareEmail.ts says what each part is for). `store` is the Booking
 * page's own store: who has Booking, the lead of an address and the Activity
 * log are its own, so there is one rule for each.
 */
export function shareStore(sb: SupabaseClient, store: BookingStore, site: string): ShareBooking {
  /** Asked in parts: an address list in the address of a request must stay short. */
  const PART = 200;
  return {
    site,

    async page(workspaceId, userId) {
      const got = await sb.from("crm_booking_pages").select("id, slug, enabled").eq("workspace_id", workspaceId).eq("user_id", userId).limit(1).maybeSingle();
      // No table yet, or no page: there is no link to send.
      if (got.error || !got.data) return null;
      const row = got.data as { id?: unknown; slug?: unknown; enabled?: unknown };
      return typeof row.id === "string" && typeof row.slug === "string" ? { id: row.id, slug: row.slug, enabled: row.enabled === true } : null;
    },

    async access(organizationId, userId) {
      if (!store.hostAccess) throw new StoreError("who has Booking cannot be read");
      return store.hostAccess(organizationId, userId);
    },

    leadByEmail: (workspaceId, email) => store.leadByEmail(workspaceId, email),

    async suppressed(organizationId, emails) {
      const out = new Map<string, SuppressionReason>();
      for (let i = 0; i < emails.length; i += PART) {
        const got = await sb.from("email_suppressions").select("email, reason").eq("organization_id", organizationId).in("email", emails.slice(i, i + PART));
        // The list belongs to the Email area. Where its table does not exist, nobody can be on it.
        if (got.error) continue;
        for (const row of (got.data ?? []) as Array<{ email?: unknown; reason?: unknown }>) {
          if (typeof row.email === "string") out.set(row.email.trim().toLowerCase(), suppressionReason(row.reason));
        }
      }
      return out;
    },

    doNotContact: (organizationId, emails) => doNotContactEmails(sb, organizationId, emails),

    async logEvent(event) {
      // Before migration 286 the log does not know this kind of line: the database refuses it, and the caller writes that down and goes on.
      if (store.logEvent) await store.logEvent(event);
    },
  };
}
