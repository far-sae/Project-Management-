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

// ── Where the credits went (my_credit_usage, 234) ──────────────────────────

export type UsageByAction = { action: string; credits: number; units: number; times: number };
/**
 * One of the last lines. `credits` is how many: used ('spend', at the full price, also when part
 * of it could not be paid: `owed`) or bought ('grant'). `times`: how many charges the line stands
 * for (the emails of a day are one line).
 */
export type UsageLine = { at: string; kind: 'spend' | 'grant'; action: string | null; credits: number; owed: number; times: number; userId: string | null; note: string | null };
export type CreditUsage = {
  allowed: true;
  /** The days the figures cover. */
  days: number;
  /** Everything that was charged and not given back, at its full price. */
  used: number;
  /** The part of `used` that could not be paid: the team was out of credits. */
  owed: number;
  /** Credits bought as top-ups. */
  bought: number;
  /** Set when the figures are of one workspace only (an Org admin reads the use of the workspace they run). */
  workspaceId?: string | null;
  /** Every workspace the figures are of, for an Org admin (272): one, several, or none when they were given nothing. Absent for the owner. */
  workspaceIds?: string[] | null;
  byAction: UsageByAction[];
  byPerson: Array<{ userId: string | null; credits: number }>;
  /** The last lines, newest first: what was used and what was bought. */
  recent: UsageLine[];
};

const list = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>) : []);
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/**
 * Where the team's credits went over the last days. Null when it cannot be
 * read, when credits do not exist yet, and for somebody who may not see it
 * (it is for the owner and admins): the page then shows nothing.
 */
export async function fetchCreditUsage(days: number): Promise<CreditUsage | null> {
  try {
    const { data, error } = await supabase.rpc('my_credit_usage', { p_days: days });
    if (error || !data || typeof data !== 'object') return null;
    const d = data as Record<string, unknown>;
    if (d.allowed !== true) return null;
    return {
      allowed: true,
      days: num(d.days) || days,
      used: num(d.used),
      owed: num(d.owed),
      bought: num(d.bought),
      workspaceId: text(d.workspaceId),
      workspaceIds: Array.isArray(d.workspaceIds) ? (d.workspaceIds as unknown[]).map((w) => String(w)) : null,
      byAction: list(d.byAction).map((a) => ({ action: text(a.action) ?? '', credits: num(a.credits), units: num(a.units), times: num(a.times) })).filter((a) => a.action),
      byPerson: list(d.byPerson).map((p) => ({ userId: text(p.userId), credits: num(p.credits) })),
      recent: list(d.recent).map((r) => ({
        at: text(r.at) ?? '',
        kind: (r.kind === 'grant' ? 'grant' : 'spend') as UsageLine['kind'],
        action: text(r.action), credits: Math.abs(num(r.credits)), owed: num(r.owed), times: Math.max(1, num(r.times)), userId: text(r.userId), note: text(r.note),
      })).filter((r) => r.at),
    };
  } catch {
    return null;
  }
}

/** The areas of the product credits are used in, and the kinds of use that belong to each. */
export const USAGE_AREAS: Array<{ key: string; label: string; actions: string[] }> = [
  { key: 'ai', label: 'AI', actions: ['ai_short', 'ai_big', 'ai_agent_step', 'ai_agent_web', 'ai_assistant', 'ai_chat', 'meeting_minute'] },
  { key: 'email', label: 'Email', actions: ['email_sent', 'email_check'] },
  { key: 'leads', label: 'Finding leads', actions: ['lead_found', 'phone_check'] },
  { key: 'calls', label: 'Calls', actions: ['call_minute_home', 'call_minute_abroad'] },
  { key: 'numbers', label: 'Phone numbers', actions: ['phone_number_month_us', 'phone_number_month_uk'] },
  { key: 'social', label: 'Social media', actions: ['social_post', 'social_ai', 'social_research', 'social_picture', 'social_video_second'] },
];

export type UsageArea = { key: string; label: string; credits: number; lines: UsageByAction[] };

/** The use by area, biggest first. A kind of use no area names is counted under "Other". Areas with no use are left out. */
export function usageByArea(byAction: UsageByAction[]): UsageArea[] {
  const areas = new Map<string, UsageArea>();
  for (const line of byAction) {
    const area = USAGE_AREAS.find((a) => a.actions.includes(line.action)) ?? { key: 'other', label: 'Other' };
    const into = areas.get(area.key) ?? { key: area.key, label: area.label, credits: 0, lines: [] };
    into.credits = Math.round((into.credits + line.credits) * 100) / 100;
    into.lines.push(line);
    areas.set(area.key, into);
  }
  return [...areas.values()]
    .filter((a) => a.credits > 0)
    .map((a) => ({ ...a, lines: [...a.lines].sort((x, y) => y.credits - x.credits) }))
    .sort((x, y) => y.credits - x.credits);
}
