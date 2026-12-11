import type { SupabaseClient } from "@supabase/supabase-js";
import type { BusinessFact, DraftStore, StoredTranslation } from "./drafts.js";
import { isLanguageCode } from "./shared/drafts.js";
import type { ReplySource } from "./shared/replyLabels.js";

/**
 * The switch of the draft check, the business's facts and the kept
 * translations in the database (migration 280), read and written with the
 * server's own key. Who may ask is decided before anything here is called
 * (drafts.ts).
 */

type Row = Record<string, unknown>;
type Failure = { code?: string; message?: string } | null;

const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** Where a fact of the social autopilot comes from, as the settings card names it. */
export const AUTOPILOT_BRIEF = "Social autopilot: what your business is";
export const AUTOPILOT_WEBSITE = "Social autopilot: your website";

/** True when a read failed only because migration 280 has not been run. */
export function tablesMissing(error: Failure): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /email_draft_check_settings|email_reply_translations/.test(error.message ?? "") && /does not exist|could not find|schema cache/i.test(error.message ?? "");
}

function must<T>(res: { data: T; error: Failure }): T {
  if (res.error) throw new Error(`ai drafts: ${res.error.code ?? "database error"}`);
  return res.data;
}

const keyColumn = (source: ReplySource): "event_id" | "crm_reply_id" => (source === "campaign" ? "event_id" : "crm_reply_id");

export function draftStore(sb: SupabaseClient): DraftStore {
  let known = false;

  return {
    async ready() {
      if (known) return true;
      const probe = await sb.from("email_draft_check_settings").select("workspace_id").limit(1);
      if (probe.error) {
        if (tablesMissing(probe.error)) return false;
        must(probe);
      }
      known = true;
      return true;
    },

    async settings(workspaceId) {
      const found = must(await sb.from("email_draft_check_settings").select("enabled, offer").eq("workspace_id", workspaceId).maybeSingle()) as Row | null;
      // A workspace that never chose: the check is on.
      return { enabled: found ? found.enabled !== false : true, offer: text(found?.offer) };
    },

    async saveSettings(s) {
      must(
        await sb.from("email_draft_check_settings").upsert(
          { workspace_id: s.workspaceId, organization_id: s.organizationId, enabled: s.enabled, offer: s.offer, updated_by: s.userId, updated_at: s.at },
          { onConflict: "workspace_id" },
        ),
      );
    },

    async knownFacts(workspaceId) {
      const facts: BusinessFact[] = [];
      // The social autopilot's own notes of the business (207, 212). A workspace that never set it up has none.
      const found = await sb.from("social_autopilot").select("brief, audience, website, site_notes").eq("workspace_id", workspaceId).maybeSingle();
      if (found.error || !found.data) return facts;
      const row = found.data as Row;
      const brief = text(row.brief).trim();
      const audience = text(row.audience).trim();
      if (brief) facts.push({ from: AUTOPILOT_BRIEF, text: audience ? `${brief}\nWho it is for: ${audience}` : brief });
      const notes = text(row.site_notes).trim();
      const website = text(row.website).trim();
      if (notes) facts.push({ from: AUTOPILOT_WEBSITE, text: website ? `${website}\n${notes}` : notes });
      return facts;
    },

    async translation(source, replyId, to) {
      const found = must(
        await sb.from("email_reply_translations").select("source, event_id, crm_reply_id, to_language, language, same, translation").eq(keyColumn(source), replyId).eq("to_language", to).maybeSingle(),
      ) as Row | null;
      if (!found) return null;
      const kept: StoredTranslation = { source, replyId, to, language: text(found.language), same: found.same === true, translation: text(found.translation) || null };
      return kept;
    },

    async saveTranslation(t) {
      must(
        await sb.from("email_reply_translations").upsert(
          {
            organization_id: t.organizationId, workspace_id: t.workspaceId, source: t.source, [keyColumn(t.source)]: t.replyId,
            to_language: t.to, language: t.language.slice(0, 60), same: t.same, translation: t.translation ? t.translation.slice(0, 20_000) : null, created_at: t.at,
          },
          // One translation of a reply for a language: the one that is there stays.
          { onConflict: `${keyColumn(t.source)},to_language`, ignoreDuplicates: true },
        ),
      );
    },

    async contactLanguage(contactId) {
      const found = await sb.from("crm_contacts").select("language").eq("id", contactId).maybeSingle();
      // A database without the column (280 not run): not known.
      if (found.error) return undefined;
      const code = (found.data as Row | null)?.language;
      return isLanguageCode(code) ? code : null;
    },
  };
}
