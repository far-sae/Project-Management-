// "Why this lead is hot": the words of a lead's own reply that show they are
// interested (kept with the reply's label, migration 276), and the note a deal
// gets when a person opens it from that reply. Pure.
import { format } from 'date-fns';

export interface HotLeadReason {
  /** Cut out of the reply itself: a stranger's text, always shown as plain words. */
  quote: string;
  /** When the reply came. */
  at: Date;
}

export const hotDay = (at: Date): string => format(at, 'd MMM yyyy');

/** What is written in the deal's notes, so the reason travels with the deal. */
export function hotDealNote(reason: HotLeadReason): string {
  return `Why this lead is hot (their reply of ${hotDay(reason.at)}): “${reason.quote}”`;
}
