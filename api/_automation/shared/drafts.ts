/**
 * AI drafts: the check for unsupported claims, the lead's language and the
 * translation of replies. What the page and the server both know
 * (migration 280).
 *
 * Pure: no database, no network, nothing of Node.
 */
import { verifiedQuote, type ReplySource } from "./replyLabels.js";

// ── Languages ───────────────────────────────────────────────────────────

/** The languages a lead can have. A short list of common ones; stored on the lead by its code. */
export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "it", name: "Italian" },
  { code: "pt", name: "Portuguese" },
  { code: "nl", name: "Dutch" },
  { code: "pl", name: "Polish" },
  { code: "sv", name: "Swedish" },
  { code: "da", name: "Danish" },
  { code: "tr", name: "Turkish" },
  { code: "ar", name: "Arabic" },
  { code: "hi", name: "Hindi" },
  { code: "ur", name: "Urdu" },
  { code: "zh", name: "Chinese" },
  { code: "ja", name: "Japanese" },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]["code"];

/** The language the people who use the app read: translations are made into it. */
export const READER_LANGUAGE: LanguageCode = "en";

export const isLanguageCode = (value: unknown): value is LanguageCode => typeof value === "string" && LANGUAGES.some((l) => l.code === value);

/** "Italian" for "it". An empty string for anything that is not one of the languages. */
export const languageName = (code: unknown): string => LANGUAGES.find((l) => l.code === code)?.name ?? "";

/** "it" for "Italian" (as the AI names a language), or null when it is not one of the languages. */
export function languageCodeOf(name: unknown): LanguageCode | null {
  if (typeof name !== "string") return null;
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  const found = LANGUAGES.find((l) => l.name.toLowerCase() === wanted || l.code === wanted || wanted.startsWith(`${l.name.toLowerCase()} `));
  return found?.code ?? null;
}

/**
 * The language to write to a lead in, as the AI is told it: null for "Same as
 * mine" (nothing chosen) and for the reader's own language.
 */
export function writingLanguage(code: unknown): string | null {
  return isLanguageCode(code) && code !== READER_LANGUAGE ? languageName(code) : null;
}

// ── The check of an AI draft ────────────────────────────────────────────

/** One sentence of a draft that says something the business's facts do not support. */
export type FlaggedClaim = {
  /** The sentence, cut out of the draft itself. */
  quote: string;
  /** Why it was flagged, in one line. */
  reason: string;
};

/**
 * What the check found.
 *   checked   the draft was read against the facts; `claims` may be empty.
 *   no_facts  nothing is on record about what the business offers, so nothing was checked.
 *   off       the workspace switched the check off, or it is not set up yet: nothing is shown.
 */
export type DraftCheckView = { status: "checked"; claims: FlaggedClaim[] } | { status: "no_facts" } | { status: "off" };

/** The switch of one workspace and its own words about what it offers, as the page gets them. */
export type DraftCheckSettings = {
  /** False until migration 280 is run: the check then does not run. */
  ready: boolean;
  enabled: boolean;
  /** "What your business offers", written by the owner for this check. */
  offer: string;
  /** Where the facts come from now, in words ("Your notes here", "Social autopilot: your website"). Empty: there are none. */
  sources: string[];
};

export const OFFER_MAX = 4000;
export const CLAIMS_MAX = 8;
export const REASON_MAX = 200;

/** A draft as one text: what a ticket is made for and what the claims are looked up in. */
export const draftText = (subject: string, body: string): string => `${subject.trim()}\n${body.trim()}`.trim();

/**
 * The claims the AI flagged, kept only when the quoted sentence really is in
 * the draft. The quote that goes on is cut out of the draft itself, so a
 * sentence the AI made up is never shown as the draft's. No sentence twice.
 */
export function verifiedClaims(claims: unknown, draft: string): FlaggedClaim[] {
  if (!Array.isArray(claims)) return [];
  const out: FlaggedClaim[] = [];
  for (const claim of claims) {
    if (out.length >= CLAIMS_MAX) break;
    if (!claim || typeof claim !== "object") continue;
    const { quote, reason } = claim as { quote?: unknown; reason?: unknown };
    const found = verifiedQuote(quote, draft);
    if (!found || out.some((c) => c.quote === found)) continue;
    const why = typeof reason === "string" ? reason.replace(/\s+/g, " ").trim().slice(0, REASON_MAX) : "";
    out.push({ quote: found, reason: why || "Your facts do not show this." });
  }
  return out;
}

// ── A draft the AI wrote ────────────────────────────────────────────────

/** Version B of an A/B test, written by the AI from the person's own version A. Plain text. */
export type VersionBDraft = {
  subject: string;
  body: string;
  /** Lets this draft be checked once, as part of what writing it cost. Null when the check cannot run. */
  ticket: string | null;
};

// ── The translation of a reply ──────────────────────────────────────────

export type ReplyTranslationView = {
  source: ReplySource;
  replyId: string;
  /** The words of the reply that were translated (the person's own, without the email they answered). */
  original: string;
  /** The language the reply is written in, as a name ("Italian"). Empty when it could not be told. */
  language: string;
  /** The same language as one of the list, when it is one. */
  languageCode: LanguageCode | null;
  /** True when the reply is already in the reader's language: there is nothing to translate. */
  same: boolean;
  /** The reply in the reader's language. Null when `same`. */
  translation: string | null;
  /** The lead the reply is from, when it is one, and the language set on that lead (null: none; undefined: not known). */
  contactId: string | null;
  contactLanguage?: LanguageCode | null;
};
