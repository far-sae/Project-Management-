import type { CreditAction } from "../../_credits/shared/actions.js";
import type { FullProspectFilters } from "./types.js";

/**
 * Buyer groups, lookalikes and the results board of Find leads: what the
 * server and the page say to each other, and the rules both use.
 *
 * A buyer group is a kind of customer worth going after: a name, one line on
 * why it fits, and the filters of Find leads in the same shape the page uses
 * (shared/types.ts), so a group is searched and saved like any other search.
 *
 * What costs what (the prices are in the database, credit_costs):
 *   reading the person's own website     one "ai_agent_web"
 *   the AI making the groups             one "ai_big"
 *   looking one company up               one "ai_agent_web", only when it was found
 *   counting the people of one group     one "lead_found", only when somebody matches
 *                                        (the data source has no free count: the
 *                                        smallest search it takes returns one person
 *                                        and the count, and that person is paid for)
 * The results board and the "pause" suggestion are free: they only read.
 */

/** What reading the person's own website is charged as. */
export const SITE_ACTION: CreditAction = "ai_agent_web";
/** What the AI making the groups is charged as. */
export const GROUPS_ACTION: CreditAction = "ai_big";
/** What counting one group is charged as (one person is returned and paid for). */
export const COUNT_ACTION: CreditAction = "lead_found";
/** What looking one company up is charged as. */
export const COMPANY_ACTION: CreditAction = "ai_agent_web";

/** A website gives at most this many groups. */
export const GROUPS_MAX = 5;
/** The clients that were won give at most this many groups. */
export const LOOKALIKE_MAX = 3;
/** The longest name of a group: a saved search takes this much. */
export const GROUP_NAME_MAX = 80;
export const GROUP_WHY_MAX = 220;
/** The longest notes on a website that are read. */
export const NOTES_MAX = 4000;
/** How many companies one run looks up, at most. */
export const ENRICH_MAX = 10;
/** How many won companies are read, the newest first. */
export const WON_MAX = 50;
/** The most found people the results board looks at (the newest ones). */
export const BOARD_LEADS_SHOWN = 5000;

export type BuyerGroup = {
  name: string;
  /** One line on why this group fits. */
  why: string;
  filters: FullProspectFilters;
};

/** The person's own website, read: notes on what the business is, sells and who it is for. */
export type SiteNotes = { website: string; notes: string };

export type GroupsDraft = { groups: BuyerGroup[] };

/** How many people match a group. `total` is null when it could not be counted. */
export type GroupCount = { total: number | null; sample: { title: string; company: string } | null };
export type GroupCounts = { counts: GroupCount[] };

/** A value and how many of the won companies have it. */
export type Tally = { value: string; count: number };

/** What the won companies share, most common first. */
export type SharedFacts = { industries: Tally[]; sizes: Tally[]; countries: Tally[]; titles: Tally[] };

export type WonCompany = {
  id: string;
  name: string;
  website: string;
  industry: string;
  size: string;
  country: string;
  /** Its industry, size and country are all known. */
  complete: boolean;
};

/** The companies of the Won deals of a workspace, and what is known about them. Reading this is free. */
export type LookalikeFacts = {
  companies: WonCompany[];
  shared: SharedFacts;
  /** How many of them lack a fact and have a website, so they can be looked up (each one found is paid for). */
  canEnrich: number;
  /** The website of the business, when the workspace has one written down. */
  website: string;
};

export type LookalikeDraft = {
  groups: BuyerGroup[];
  shared: SharedFacts;
  /** Companies that were looked up and found (each was paid for). */
  enriched: number;
  /** Company websites left out of every group, because they are in the CRM already. */
  leftOut: number;
};

// ── the results board ────────────────────────────────────────────────────────

/**
 * How a saved search is doing, in one word. The rules, in this order:
 *
 *   new       "Not started": it does not run by itself, has never run, and has found nobody.
 *   stopped   "Stopped": it does not run by itself (it was switched off, or never switched on).
 *   working   "Working": it runs by itself, and people it found have answered:
 *             at least one reply, one meeting or one Won deal.
 *   growing   "Growing": it runs by itself and nobody it found has answered yet.
 *
 * Nothing here is a guess: each part is a count from the CRM.
 */
export type GroupState = "new" | "growing" | "working" | "stopped";

export const STATE_WORDS: Record<GroupState, string> = { new: "Not started", growing: "Growing", working: "Working", stopped: "Stopped" };
export const STATE_HINT: Record<GroupState, string> = {
  new: "It has not searched yet.",
  growing: "It finds new people every day. Nobody has answered yet.",
  working: "It finds new people every day, and some have answered.",
  stopped: "It does not run by itself.",
};

/** A group is weak, and pausing it is suggested, once this many of its people were emailed and none answered. */
export const WEAK_AFTER_EMAILED = 30;
export const weakWords = (emailed: number): string =>
  `${emailed} people of this group were emailed and nobody answered. You could pause it and try another group.`;

export type GroupResult = {
  id: string;
  name: string;
  autoEnabled: boolean;
  lastRunAt: string | null;
  /** People this search found. From the search's own count until the database says which lead came from which search. */
  leads: number;
  /** Null: not known (the database is older, or a table could not be read). The page shows a dash. */
  emailed: number | null;
  replied: number | null;
  interested: number | null;
  meetings: number | null;
  won: number | null;
  /** Credits its runs used, with what was given back taken off. */
  credits: number | null;
  perMeeting: number | null;
  perWon: number | null;
  state: GroupState;
  /** Why pausing is suggested, or null. Only the person pauses. */
  suggestPause: string | null;
};

export type GroupResults = {
  groups: GroupResult[];
  /** False while the database does not say which search found a lead (migration 275 not run). */
  tracked: boolean;
  /** True when there were more found people than are looked at: the counts are then of the newest ones. */
  partial: boolean;
};

export function stateOf(s: { autoEnabled: boolean; lastRunAt: string | null; leads: number; replied: number | null; meetings: number | null; won: number | null }): GroupState {
  if (!s.autoEnabled) return s.lastRunAt === null && s.leads === 0 ? "new" : "stopped";
  return (s.replied ?? 0) + (s.meetings ?? 0) + (s.won ?? 0) > 0 ? "working" : "growing";
}

/** The sentence that suggests a pause, or null. Only for a search that runs by itself: there is nothing to pause otherwise. */
export function pauseSuggestion(s: { autoEnabled: boolean; emailed: number | null; replied: number | null; meetings: number | null; won: number | null }): string | null {
  if (!s.autoEnabled || s.emailed === null || s.replied === null) return null;
  if (s.emailed < WEAK_AFTER_EMAILED || s.replied > 0 || (s.meetings ?? 0) > 0 || (s.won ?? 0) > 0) return null;
  return weakWords(s.emailed);
}

/** Credits for each one of `n`, to one decimal; null when either is not known or there is none to divide by. */
export function costPer(credits: number | null, n: number | null): number | null {
  if (credits === null || n === null || n <= 0 || credits <= 0) return null;
  return Math.round((credits / n) * 10) / 10;
}
