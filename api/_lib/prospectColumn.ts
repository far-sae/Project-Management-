/**
 * Prospects (the Email page) and leads (the CRM) are both rows of
 * crm_contacts, told apart by `is_prospect` (migration 235). Until that is run
 * the column is not there: a request that names it is then repeated without
 * it, so everything works as it did before.
 */

/** True when the database does not have the prospects column yet. */
export const isProspectColumnMissing = (error: { code?: string; message?: string } | null | undefined): boolean => {
  const msg = error?.message ?? "";
  return (error?.code === "PGRST204" || error?.code === "42703" || /column/i.test(msg)) && /is_prospect/.test(msg);
};

/**
 * Who the Email area writes to: its prospects, and anybody in one of its email
 * groups (a CRM lead put in a group before 235 stays reachable through it).
 */
export const EMAIL_AUDIENCE = "is_prospect.eq.true,group_id.not.is.null";

/** Runs a request that names the column, and again without it when the database does not have it yet. */
export async function withProspectColumn<R extends { error: { code?: string; message?: string } | null }>(
  run: (useColumn: boolean) => PromiseLike<R>,
): Promise<R> {
  const first = await run(true);
  if (first.error && isProspectColumnMissing(first.error)) return run(false);
  return first;
}
