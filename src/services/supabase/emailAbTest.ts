/**
 * The A/B test of a sequence step, beyond what emailSequences.ts keeps
 * (migration 280): the share of people who get version B, and how many of
 * each version's replies were labelled Interested.
 */
import { supabase } from './config';
import { logger } from '@/lib/logger';
import { listReplyLabels } from '@/services/replyLabels';

/**
 * How many people in a hundred get version B of this step. Null: half and
 * half, as before the share could be chosen.
 */
export async function saveShareB(stepId: string, shareB: number | null): Promise<void> {
  const { error } = await supabase.from('email_sequence_steps').update({ ab_share_b: shareB }).eq('id', stepId);
  if (error) {
    logger.error('Failed to save the share of version B:', error);
    throw error;
  }
}

/** How many ids one read asks about: a longer list does not fit in an address. */
const CHUNK = 80;
/** The most replies of one step that are looked at. */
const REPLIES_AT_MOST = 2000;

/**
 * The Interested replies of version A and of version B. Null when it cannot
 * be told: no reply of the test has a label yet (labels are an extra: the
 * workspace may not use them), or something could not be read. Never throws:
 * the test is then judged on replies and opens alone.
 */
export async function interestedByVersion(campaignAId: string, campaignBId: string): Promise<{ a: number; b: number } | null> {
  try {
    const answered = await supabase
      .from('email_messages')
      .select('id, campaign_id')
      .in('campaign_id', [campaignAId, campaignBId])
      .not('replied_at', 'is', null)
      .limit(REPLIES_AT_MOST);
    if (answered.error) return null;
    const versionOf = new Map<string, 'a' | 'b'>();
    for (const m of (answered.data ?? []) as Array<{ id: string; campaign_id: string }>) versionOf.set(m.id, m.campaign_id === campaignBId ? 'b' : 'a');
    if (versionOf.size === 0) return null;

    const messageIds = [...versionOf.keys()];
    const eventVersion = new Map<string, 'a' | 'b'>();
    for (let i = 0; i < messageIds.length; i += CHUNK) {
      const events = await supabase.from('email_inbox_events').select('id, message_id').eq('kind', 'reply').in('message_id', messageIds.slice(i, i + CHUNK));
      if (events.error) return null;
      for (const e of (events.data ?? []) as Array<{ id: string; message_id: string | null }>) {
        const version = e.message_id ? versionOf.get(e.message_id) : undefined;
        if (version) eventVersion.set(e.id, version);
      }
    }
    if (eventVersion.size === 0) return null;

    const labels = await listReplyLabels('campaign', [...eventVersion.keys()]);
    // No label at all: the replies were never sorted, so "none is interested" would be a guess.
    if (labels.size === 0) return null;
    const out = { a: 0, b: 0 };
    for (const [eventId, label] of labels) {
      const version = eventVersion.get(eventId);
      if (version && label.label === 'interested') out[version] += 1;
    }
    return out;
  } catch {
    return null;
  }
}
