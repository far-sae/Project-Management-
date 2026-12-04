import { supabase } from '@/services/supabase/config';

/**
 * What the team's plan allows and what is used of it: seats, projects,
 * mailboxes. The numbers come from the database (my_plan, 230), which is also
 * what holds the limits; the page reads them to say so before a person tries.
 */
export type PlanUsage = {
  tier: string;
  /** An account with no limits. */
  unlimited: boolean;
  seats: {
    /** The plan's seats and the bought ones together. Null: no limit. */
    limit: number | null;
    /** Seats that were bought on top of the plan's. */
    extra: number;
    used: number;
    /** Invitations that wait: each holds a seat. */
    pending: number;
    left: number | null;
  };
  projects: { limit: number | null; used: number };
  mailboxes: { limit: number | null; used: number };
};

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const limit = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The plan of the signed-in person's team. Null when it cannot be read (the database does not have plans yet, or cannot be reached). */
export async function fetchPlan(): Promise<PlanUsage | null> {
  try {
    const { data, error } = await supabase.rpc('my_plan');
    if (error || !data || typeof data !== 'object') return null;
    const d = data as Record<string, Record<string, unknown> | unknown>;
    const seats = (d.seats ?? {}) as Record<string, unknown>;
    const projects = (d.projects ?? {}) as Record<string, unknown>;
    const mailboxes = (d.mailboxes ?? {}) as Record<string, unknown>;
    return {
      tier: typeof d.tier === 'string' ? d.tier : '',
      unlimited: d.unlimited === true,
      seats: { limit: limit(seats.limit), extra: count(seats.extra), used: count(seats.used), pending: count(seats.pending), left: limit(seats.left) },
      projects: { limit: limit(projects.limit), used: count(projects.used) },
      mailboxes: { limit: limit(mailboxes.limit), used: count(mailboxes.used) },
    };
  } catch {
    return null;
  }
}

/**
 * Whether this many more people fit in the plan. When the plan is not known
 * the answer is yes: the database decides when the invitation is made.
 */
export function seatsFor(plan: PlanUsage | null, adding: number): boolean {
  if (!plan || plan.seats.left === null) return true;
  return plan.seats.left >= adding;
}

/**
 * How many of these addresses would be a new person on the plan: not somebody
 * of the team, not somebody who is waiting already. A person holds one seat
 * however many projects they are asked into. When it cannot be told, every
 * address is taken to be a new person, and the database decides.
 */
export async function newPeopleAmong(emails: string[]): Promise<number> {
  try {
    const { data, error } = await supabase.rpc('my_plan_new_people', { p_emails: emails });
    if (error || typeof data !== 'number' || !Number.isFinite(data)) return emails.length;
    return Math.max(0, Math.min(data, emails.length));
  } catch {
    return emails.length;
  }
}

/** Whether a team's plan is full, for somebody who was invited to it. False when it cannot be told. */
export async function teamIsFull(organizationId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('team_is_full', { p_organization: organizationId });
    return !error && data === true;
  } catch {
    return false;
  }
}
