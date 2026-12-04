import { supabase } from '@/services/supabase/config';
import type { CreditsOverview } from '../../api/_credits/shared/actions';

export type { CreditsOverview };

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : 0;
};

/**
 * The balance of the signed-in person's team, and what things cost.
 *
 * Null when it cannot be read: the database does not have credits yet, the
 * person is signed out, or the network is down. The screens then show nothing
 * about credits at all, rather than a number that is not true.
 */
export async function fetchCredits(): Promise<CreditsOverview | null> {
  try {
    const { data, error } = await supabase.rpc('my_credits');
    if (error || !data || typeof data !== 'object') return null;
    const d = data as Record<string, unknown>;
    const costs: CreditsOverview['costs'] = {};
    if (d.costs && typeof d.costs === 'object') {
      for (const [action, credits] of Object.entries(d.costs as Record<string, unknown>)) {
        (costs as Record<string, number>)[action] = num(credits);
      }
    }
    return {
      plan: num(d.plan),
      topup: num(d.topup),
      balance: num(d.balance),
      planGrant: num(d.planGrant),
      periodEnd: typeof d.periodEnd === 'string' ? d.periodEnd : null,
      tier: typeof d.tier === 'string' ? d.tier : '',
      unlimited: d.unlimited === true,
      enforced: d.enforced === true,
      costs,
    };
  } catch {
    return null;
  }
}

/** Whole credits, the way they are shown: rounded down, with thousands apart. */
export const wholeCredits = (credits: number): string => Math.max(0, Math.floor(credits)).toLocaleString('en-GB');
