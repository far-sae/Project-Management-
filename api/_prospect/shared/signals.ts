/**
 * Buying signals and "delete this person everywhere": what the page and the
 * server both know. No key and no person's data is in here.
 */

export type SignalKind = "job_change" | "hiring";
export type SignalStatus = "new" | "task" | "dismissed";

/** The tag a signal puts on the lead (or on the leads of the company). */
export const SIGNAL_TAG: Record<SignalKind, string> = { job_change: "Changed job", hiring: "Hiring" };
export const SIGNAL_LABEL: Record<SignalKind, string> = { job_change: "Changed job", hiring: "Hiring" };

export const DAILY_CAP_MAX = 50;
export const MONTHLY_CAP_MAX = 1000;
export const DAILY_CAP_DEFAULT = 10;
export const MONTHLY_CAP_DEFAULT = 100;
/** How many words for job titles a workspace may list, and how long one may be. */
export const TITLES_MAX = 10;
export const TITLE_LENGTH_MAX = 40;

/** The switch and its limits, as a workspace set them. */
export type SignalSettings = {
  enabled: boolean;
  jobChanges: boolean;
  hiring: boolean;
  /** Words a job title must have for a hiring signal. None: every title. */
  hiringTitles: string[];
  /** Make the follow-up for the lead's owner without being asked. Nothing is ever sent. */
  autoTasks: boolean;
  dailyCap: number;
  monthlyCap: number;
};

export const SIGNAL_DEFAULTS: SignalSettings = {
  enabled: false, jobChanges: true, hiring: true, hiringTitles: [], autoTasks: false, dailyCap: DAILY_CAP_DEFAULT, monthlyCap: MONTHLY_CAP_DEFAULT,
};

/** GET signals/settings. */
export type SignalSetup = {
  /** The database part is there (the SQL was run). */
  setUp: boolean;
  /** Signals can be looked for from this workspace (the lead search is set up and this team may use it). */
  ready: boolean;
  /** This person may switch it on and off and set the limits. */
  mayChange: boolean;
  settings: SignalSettings;
  /** Signals found: each one cost the credits of one lead found. */
  spent: { today: number; month: number };
  lastRunAt: string | null;
  lastRunNote: string | null;
  /** False once the lead search account said it may not ask for job postings. Null while not known. */
  hiringAccess: boolean | null;
};

/** The titles as they are kept: trimmed, each once, the first TITLES_MAX. */
export function cleanTitles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const word = v.replace(/\s+/g, " ").trim().slice(0, TITLE_LENGTH_MAX);
    if (word && !out.some((o) => o.toLowerCase() === word.toLowerCase())) out.push(word);
    if (out.length === TITLES_MAX) break;
  }
  return out;
}

const cap = (v: unknown, fallback: number, max: number): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : fallback;
};

/** Settings from anything a page sent or the database kept: every field made safe. */
export function readSignalSettings(raw: unknown): SignalSettings {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    enabled: r.enabled === true,
    jobChanges: r.jobChanges !== false,
    hiring: r.hiring !== false,
    hiringTitles: cleanTitles(r.hiringTitles),
    autoTasks: r.autoTasks === true,
    dailyCap: cap(r.dailyCap, DAILY_CAP_DEFAULT, DAILY_CAP_MAX),
    monthlyCap: cap(r.monthlyCap, MONTHLY_CAP_DEFAULT, MONTHLY_CAP_MAX),
  };
}

// ── delete this person everywhere ───────────────────────────────────────────

/** The word that confirms an erase, for somebody who does not want to type the name. */
export const ERASE_WORD = "DELETE";

/** GET privacy/preview: what erasing this person removes and keeps, in numbers. */
export type ErasePreview = {
  name: string;
  /** Leads with this person's email in the organisation (the same person added twice counts twice). */
  leads: number;
  notes: number;
  files: number;
  followUps: number;
  emails: number;
  sequences: number;
  meetings: number;
  calls: number;
  recordings: number;
  signals: number;
  /** Client accounts (the services and payments written on the lead's Accounts tab). */
  accounts: number;
  /** Kept: deals, which only lose their link to the person. */
  deals: number;
  hasEmail: boolean;
  hasPhone: boolean;
};

/** POST privacy/erase. */
export type EraseDone = { ok: true; leads: number; doNotContact: boolean };

/** GET privacy/list: the do-not-contact list. No name and no address: only hashes are kept. */
export type DoNotContactList = {
  setUp: boolean;
  count: number;
  rows: Array<{ id: string; erasedAt: string; erasedBy: string | null; email: boolean; phone: boolean }>;
};

/** True when what was typed confirms the erase: the person's name, or the word. */
export function eraseConfirmed(typed: unknown, name: string): boolean {
  const t = typeof typed === "string" ? typed.replace(/\s+/g, " ").trim() : "";
  if (!t) return false;
  if (t === ERASE_WORD) return true;
  const n = name.replace(/\s+/g, " ").trim();
  return n !== "" && t.toLowerCase() === n.toLowerCase();
}
