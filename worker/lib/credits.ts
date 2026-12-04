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
