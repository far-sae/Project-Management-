// What the results of one campaign need beside its own counters and messages.
import { supabase } from '@/services/supabase/config';

/**
 * How many people pressed "unsubscribe" in an email of this campaign. Null
 * when it could not be counted: the results are shown without it, never with
 * a zero that is not known.
 */
export async function countCampaignUnsubscribes(campaignId: string): Promise<number | null> {
  try {
    const { count, error } = await supabase
      .from('email_suppressions')
      .select('id', { count: 'exact', head: true })
      .eq('campaign_id', campaignId)
      .eq('reason', 'unsubscribed');
    if (error) return null;
    return count ?? 0;
  } catch {
    return null;
  }
}
