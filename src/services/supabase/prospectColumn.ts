/**
 * Prospects and leads are both rows of crm_contacts, told apart by
 * `is_prospect` (migration 235):
 *
 *   * a prospect (true) belongs to the Email page: its Prospects tab and the
 *     audiences of campaigns and sequences. Find leads adds people here.
 *   * a lead (false, the default) belongs to the CRM.
 *
 * Until 235 is run the column is not there. Every read and write that names it
 * is then repeated without it, so the app works exactly as it did before:
 * everybody shows in both places.
 */

/** Which people a read is for. */
export type PersonKind = 'leads' | 'prospects' | 'all';

/** True when the database does not have the prospects column yet (migration 235 not run). */
export const isProspectColumnMissing = (error: unknown): boolean => {
  const e = error as { code?: string; message?: string } | null;
  const msg = e?.message ?? '';
  return (e?.code === 'PGRST204' || e?.code === '42703' || /column/i.test(msg)) && /is_prospect/.test(msg);
};

/** Narrows a crm_contacts read to one kind of person. `useColumn` false leaves it as it was before 235. */
export function onlyKind<T>(q: T, kind: PersonKind, useColumn = true): T {
  if (!useColumn || kind === 'all') return q;
  return (q as unknown as { eq(col: string, v: boolean): T }).eq('is_prospect', kind === 'prospects');
}

/**
 * Who the Email page writes to: its prospects, and anybody in one of its email
 * groups. A CRM lead that was put in a group before prospects were kept apart
 * stays reachable through that group. ("Move to CRM" takes a prospect out of
 * its group, so it leaves the Email page.)
 */
export const EMAIL_AUDIENCE = 'is_prospect.eq.true,group_id.not.is.null';

/** Narrows a crm_contacts read to the Email page's people. `useColumn` false leaves it as it was before 235. */
export function emailAudience<T>(q: T, useColumn = true): T {
  if (!useColumn) return q;
  return (q as unknown as { or(filters: string): T }).or(EMAIL_AUDIENCE);
}

type Answer = { error: unknown };

/**
 * Runs a request that names the prospects column, and runs it again without
 * the column when the database does not have it yet.
 */
export async function withProspectColumn<R extends Answer>(run: (useColumn: boolean) => PromiseLike<R>): Promise<R> {
  const first = await run(true);
  if (first.error && isProspectColumnMissing(first.error)) return run(false);
  return first;
}
