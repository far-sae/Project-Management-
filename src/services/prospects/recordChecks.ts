// Checking the email and phone of leads and companies that were just added
// or imported, a few at a time, so a long list never waits on one request.
import type { RecordCheck } from '../../../api/_prospect/shared/types';
import { checkRecords } from './client';

/** How many leads and companies go to the server in one request. */
export const CHECK_BATCH = 20;

export type CheckRun = {
  /** What was found, for the records that were checked before it stopped. */
  results: RecordCheck[];
  /** Why the paid checks stopped (the team is out of credits), in the server's plain words. */
  problem: string | null;
  /** False when a result could not be kept on its lead or company (the database is older). */
  saved: boolean;
  /** True when a request failed and the rest was left unchecked. */
  failed: boolean;
};

type Ids = { contactIds?: string[]; companyIds?: string[] };
type Options = {
  /** The paid checks too (the mailbox itself, the phone line). Only the owner and admins get them, whatever is sent. */
  paid: boolean;
  /** How many are done, out of how many. */
  onProgress?: (done: number, total: number) => void;
  /** Asked before every request: true stops the run, and what is left stays unchecked. */
  stop?: () => boolean;
};

/**
 * Checks these leads and companies. It never throws: adding or importing has
 * already worked, and a check that fails only leaves "Not checked". Once the
 * team is out of credits the rest gets the free email check only.
 */
export async function checkAll(workspaceId: string, ids: Ids, opts: Options): Promise<CheckRun> {
  const all = [
    ...(ids.contactIds ?? []).map((id) => ({ kind: 'lead' as const, id })),
    ...(ids.companyIds ?? []).map((id) => ({ kind: 'company' as const, id })),
  ];
  const run: CheckRun = { results: [], problem: null, saved: true, failed: false };
  let paid = opts.paid;
  for (let i = 0; i < all.length; i += CHECK_BATCH) {
    if (opts.stop?.()) break;
    const part = all.slice(i, i + CHECK_BATCH);
    const contactIds = part.filter((p) => p.kind === 'lead').map((p) => p.id);
    const companyIds = part.filter((p) => p.kind === 'company').map((p) => p.id);
    try {
      const answer = await checkRecords(workspaceId, {
        ...(contactIds.length ? { contactIds } : {}),
        ...(companyIds.length ? { companyIds } : {}),
        paid,
      });
      run.results.push(...answer.results);
      if (answer.saved === false) run.saved = false;
      if (answer.problem) {
        run.problem = run.problem ?? answer.problem;
        paid = false;
      }
    } catch {
      run.failed = true;
      break;
    }
    opts.onProgress?.(Math.min(i + CHECK_BATCH, all.length), all.length);
  }
  return run;
}
