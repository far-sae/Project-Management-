/**
 * The store of the draft check and the reply translations in memory, for
 * tests. It keeps the rules of the database (migration 280): the check is on
 * until an owner turns it off, and one translation is kept for a reply.
 */
import type { BusinessFact, DraftStore, StoredTranslation } from "../../../../api/_automation/drafts";
import type { LanguageCode } from "../../../../api/_automation/shared/drafts";

export type FakeDraftStore = DraftStore & {
  /** False: as a database where migration 280 has not been run. */
  setReady(value: boolean): void;
  /** What the rest of the app knows about the business of a workspace. */
  setKnownFacts(workspaceId: string, facts: BusinessFact[]): void;
  /** The language on a lead. `undefined`: as a database without the column. */
  setContactLanguage(contactId: string, language: LanguageCode | null | undefined): void;
  translations(): StoredTranslation[];
};

export function fakeDraftStore(): FakeDraftStore {
  let ready = true;
  const settings = new Map<string, { enabled: boolean; offer: string }>();
  const facts = new Map<string, BusinessFact[]>();
  const kept = new Map<string, StoredTranslation>();
  const languages = new Map<string, LanguageCode | null | undefined>();
  const key = (source: string, id: string, to: string): string => `${source}:${id}:${to}`;

  return {
    setReady(value) { ready = value; },
    setKnownFacts(workspaceId, list) { facts.set(workspaceId, list); },
    setContactLanguage(contactId, language) { languages.set(contactId, language); },
    translations: () => [...kept.values()],

    async ready() { return ready; },
    async settings(workspaceId) { return settings.get(workspaceId) ?? { enabled: true, offer: "" }; },
    async saveSettings(s) { settings.set(s.workspaceId, { enabled: s.enabled, offer: s.offer }); },
    async knownFacts(workspaceId) { return facts.get(workspaceId) ?? []; },
    async translation(source, replyId, to) { return kept.get(key(source, replyId, to)) ?? null; },
    async saveTranslation(t) {
      const k = key(t.source, t.replyId, t.to);
      if (!kept.has(k)) kept.set(k, { source: t.source, replyId: t.replyId, to: t.to, language: t.language, same: t.same, translation: t.translation });
    },
    async contactLanguage(contactId) { return languages.has(contactId) ? languages.get(contactId) : null; },
  };
}
