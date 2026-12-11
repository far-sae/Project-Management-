import type { ResultRows } from "./groupsStore.js";
import { costPer, pauseSuggestion, stateOf, type GroupResult, type GroupResults } from "./shared/groups.js";

/**
 * The results board of Find leads: for each saved search, what became of the
 * people it found. It only counts what the CRM holds (groupsStore.ts reads
 * it); the rules for the one-word state and for suggesting a pause are in
 * shared/groups.ts, where the page reads them too.
 *
 * A count that is not known stays null, and the page shows a dash: a nought
 * would say "nobody answered" when the truth is "we cannot tell".
 */
export function boardOf(rows: ResultRows): GroupResults {
  const tracked = rows.leads !== null;
  const found = new Map<string, Set<string>>();
  for (const lead of rows.leads ?? []) {
    const set = found.get(lead.searchId) ?? new Set<string>();
    set.add(lead.id);
    found.set(lead.searchId, set);
  }
  /** How many of these ids are people this search found. Each id counts as often as it is listed. */
  const among = (ids: string[] | null, mine: Set<string>): number | null => (tracked && ids ? ids.filter((id) => mine.has(id)).length : null);

  const groups = rows.searches.map((s): GroupResult => {
    const mine = found.get(s.id) ?? new Set<string>();
    // The search's own count is right for what its daily runs added; people added from the page are only in the tracked count.
    const leads = tracked ? Math.max(mine.size, rows.partial ? s.totalAdded : 0) : s.totalAdded;
    const emailed = among(rows.emailed, mine);
    const replied = among(rows.replied, mine);
    const meetings = among(rows.meetings, mine);
    const won = among(rows.won, mine);
    const credits = rows.spent ? rows.spent[s.id] ?? 0 : null;
    const facts = { autoEnabled: s.autoEnabled, lastRunAt: s.lastRunAt, leads, emailed, replied, meetings, won };
    return {
      id: s.id, name: s.name, autoEnabled: s.autoEnabled, lastRunAt: s.lastRunAt,
      leads, emailed, replied, interested: among(rows.interested, mine), meetings, won, credits,
      perMeeting: costPer(credits, meetings), perWon: costPer(credits, won),
      state: stateOf(facts), suggestPause: pauseSuggestion(facts),
    };
  });
  return { groups, tracked, partial: rows.partial };
}
