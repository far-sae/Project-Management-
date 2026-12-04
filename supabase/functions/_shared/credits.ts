// Credits, for the edge functions that spend money (the AI chat, the meeting
// notes). The wallet and its rules are in the database (migration 228); this is
// only the door to it, the same one the rest of the server uses.
//
// It never stands in the way: when the credits store cannot be reached, or the
// database does not have it yet, the action goes ahead and one line is logged.
// Only a clear "this team cannot pay" says no.

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }> };

/** The one sentence a person sees when their team cannot pay for an action. */
export const OUT_OF_CREDITS_MESSAGE = "Your team is out of credits. Top up to continue.";

export type Spend = {
  /** The signed-in person: the database finds whose team pays. */
  userId: string | null;
  action: string;
  /** How many: minutes, calls. One when left out. */
  units?: number;
  /** The event's own name, so that one event is charged once. Not needed for a check. */
  ref?: string | null;
  /** charge: before the action, may say no. settle: after use, never says no. check: takes nothing. */
  mode: "charge" | "settle" | "check";
};

const failed = (action: string, code: unknown): void => {
  console.error("[credits]", action, typeof code === "string" && code ? code : "unreachable");
};

/** True when the action may go ahead. `sb` is a client with the service key (null: nothing is charged). */
export async function spendCredits(sb: Rpc | null, s: Spend): Promise<boolean> {
  const units = s.units ?? 1;
  if (!sb || !s.userId || !Number.isFinite(units) || units <= 0) return true;
  try {
    const { data, error } = await sb.rpc("credits_spend", {
      p_org: null,
      p_workspace: null,
      p_user: s.userId,
      p_action: s.action,
      p_units: units,
      p_ref: s.ref ?? null,
      p_note: null,
      p_mode: s.mode,
    });
    if (error) {
      failed(s.action, error.code);
      return true;
    }
    const ok = (data as { ok?: unknown } | null)?.ok;
    if (typeof ok !== "boolean") {
      failed(s.action, "no_answer");
      return true;
    }
    return ok;
  } catch {
    failed(s.action, "unreachable");
    return true;
  }
}

/** Gives back what the charge with this reference took, once. Never throws. */
export async function refundCredits(sb: Rpc | null, ref: string): Promise<void> {
  if (!sb) return;
  try {
    const { error } = await sb.rpc("credits_refund", { p_ref: ref });
    if (error) failed("refund", error.code);
  } catch {
    failed("refund", "unreachable");
  }
}
