import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Credits for the mail worker.
 *
 * A campaign email is charged to the team once the mail server has taken it:
 * a tenth of a credit (the price is in the database, credit_costs, with every
 * other price). An email that was refused, bounced at once or was never sent
 * costs nothing.
 *
 * It is settled, never refused, and never in the way of sending: when the
 * credits cannot be written down, the email is still sent and recorded, and
 * one line is logged. Holding emails back for a team out of credits is the
 * queue's job, not this function's.
 *
 * Named by the message, so a message is charged once however often this runs.
 */
export async function settleSentEmail(
  db: SupabaseClient,
  row: { organization_id: string; message_id: string },
): Promise<void> {
  try {
    const { error } = await db.rpc('credits_spend', {
      p_org: row.organization_id,
      p_workspace: null,
      p_user: null,
      p_action: 'email_sent',
      p_units: 1,
      p_ref: `email:${row.message_id}`,
      p_note: null,
      p_mode: 'settle',
    });
    if (error) console.error('[credits]', 'email_sent', error.code || 'unreachable');
  } catch {
    console.error('[credits]', 'email_sent', 'unreachable');
  }
}

/** How long an answer of the wallet about one team is kept. */
export const ASK_AGAIN_MS = 60_000;
/** The last answer for each team, kept with the connection it was asked on. */
const answers = new WeakMap<SupabaseClient, Map<string, { ok: boolean; at: number }>>();

/** What the worker says (in its own log) while a team's emails wait for credits. */
export const OUT_OF_CREDITS_NOTE = 'The team is out of credits: its emails wait until it has credits again.';

/**
 * Whether a team could pay for one email now. Asked once for an organisation
 * before its batch is taken from the queue, so the emails of a team with an
 * empty wallet simply wait where they are: nothing is claimed, nothing has to
 * be put back, and no try is used up.
 *
 * Only a clear "this team cannot pay" holds anything back (the database says
 * so only once refusing for credits is switched on). When the wallet cannot be
 * asked, or answers something else, sending goes on as always.
 */
export async function teamCanSend(db: SupabaseClient, organizationId: string, now: Date = new Date()): Promise<boolean> {
  // The queue is looked at every few seconds; the wallet is asked about a team once a minute.
  // A team that tops up waits no longer than that, and a wallet that cannot be reached is not
  // asked (and logged) on every pass.
  let known = answers.get(db);
  if (!known) answers.set(db, (known = new Map()));
  const last = known.get(organizationId);
  if (last && now.getTime() - last.at < ASK_AGAIN_MS && now.getTime() >= last.at) return last.ok;
  const ok = await askWallet(db, organizationId);
  known.set(organizationId, { ok, at: now.getTime() });
  return ok;
}

async function askWallet(db: SupabaseClient, organizationId: string): Promise<boolean> {
  try {
    const { data, error } = await db.rpc('credits_spend', {
      p_org: organizationId,
      p_workspace: null,
      p_user: null,
      p_action: 'email_sent',
      p_units: 1,
      p_ref: null,
      p_note: null,
      p_mode: 'check',
    });
    if (error) {
      console.error('[credits]', 'email_sent', error.code || 'unreachable');
      return true;
    }
    return !(data && typeof data === 'object' && (data as { ok?: unknown }).ok === false);
  } catch {
    console.error('[credits]', 'email_sent', 'unreachable');
    return true;
  }
}
