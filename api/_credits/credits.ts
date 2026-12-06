import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "../_signroom/errors.js";
import { OUT_OF_CREDITS_MESSAGE, type CreditAction } from "./shared/actions.js";

/**
 * Charging credits from the server.
 *
 * Every paid action goes through one `Credits` object, handed to each area in
 * its deps. The wallet and its rules are in the database (228); this is only
 * the door to it.
 *
 * It never stands in the way of the product: when the credits store cannot be
 * reached, or the database does not have it yet, the action goes ahead and one
 * line is logged. Only a clear "this team cannot pay" refuses.
 */

export type Charge = {
  /** Whose team pays. One of the three is enough; the database finds the owner. */
  organizationId?: string | null;
  workspaceId?: string | null;
  userId?: string | null;
  action: CreditAction;
  /** How many: minutes, leads, emails. One when left out. */
  units?: number;
  /** The event's own name ("call:<id>"), so that one event is charged once. */
  ref: string;
  note?: string;
};

export interface Credits {
  /** Before an action: takes the credits. Throws AppError(OUT_OF_CREDITS_MESSAGE, 402) when the team cannot pay and refusing is on. */
  charge(c: Charge): Promise<void>;
  /** For use that already happened (the minutes of a call): takes what is there and writes down the rest. Never throws. */
  settle(c: Charge): Promise<void>;
  /** Takes nothing. Throws like `charge` when the units could not be paid. */
  check(c: Omit<Charge, "ref">): Promise<void>;
  /** Gives back what the charge with this reference took, once. Never throws. */
  refund(ref: string): Promise<void>;
}

/** Charges nothing. The default where no wallet was handed in (tests, tools that are free). */
export const FREE: Credits = {
  charge: async () => undefined,
  settle: async () => undefined,
  check: async () => undefined,
  refund: async () => undefined,
};

/** A reference for an event that has no id of its own. */
export const newRef = (what: string): string => `${what}:${randomUUID()}`;

type Mode = "charge" | "settle" | "check";
type Spent = { ok?: unknown; enforced?: unknown };
/** Whether the action may go ahead, or that it could not be told. */
type Verdict = "yes" | "no" | "unknown";

/** What a person reads when the strict wallet could not ask: nothing was taken and nothing was done. */
export const CREDITS_UNKNOWN_MESSAGE = "Your credits could not be checked just now. Please try again.";

const failed = (action: string, code: unknown): void => {
  console.error("[credits]", action, typeof code === "string" && code ? code : "unreachable");
};

/**
 * `strict`: for a team that may use one of the site's paid accounts only
 * because it pays (see `creditsEnforced`). Not knowing is then never "it is
 * paid": when the wallet cannot be asked, does not answer, or says credits are
 * not switched on after all, `charge` and `check` refuse with
 * CREDITS_UNKNOWN_MESSAGE (503). `settle` and `refund` are as always.
 */
export function creditsOf(sb: SupabaseClient, opts: { strict?: boolean } = {}): Credits {
  const strict = opts.strict === true;
  async function spend(c: Omit<Charge, "ref"> & { ref?: string }, mode: Mode): Promise<Verdict> {
    const units = c.units ?? 1;
    if (!Number.isFinite(units) || units <= 0) return "yes";
    if (!c.organizationId && !c.workspaceId && !c.userId) return "yes";
    try {
      const { data, error } = await sb.rpc("credits_spend", {
        p_org: c.organizationId ?? null,
        p_workspace: c.workspaceId ?? null,
        p_user: c.userId ?? null,
        p_action: c.action,
        p_units: units,
        p_ref: c.ref ?? null,
        p_note: c.note ?? null,
        p_mode: mode,
      });
      if (error) {
        failed(c.action, error.code);
        return "unknown";
      }
      const answer = data as Spent | null;
      if (!answer || typeof answer.ok !== "boolean") {
        failed(c.action, "no_answer");
        return "unknown";
      }
      if (!answer.ok) return "no";
      // The strict wallet is for a team let in because credits are on: an answer that says they are off is not a payment.
      return strict && answer.enforced !== true ? "unknown" : "yes";
    } catch {
      failed(c.action, "unreachable");
      return "unknown";
    }
  }
  /** Throws when the action may not go ahead. The usual wallet never stands in the way when it cannot be asked. */
  async function allow(c: Omit<Charge, "ref"> & { ref?: string }, mode: "charge" | "check"): Promise<void> {
    const verdict = await spend(c, mode);
    if (verdict === "no") throw new AppError(OUT_OF_CREDITS_MESSAGE, 402);
    if (verdict === "unknown" && strict) throw new AppError(CREDITS_UNKNOWN_MESSAGE, 503);
  }

  return {
    async charge(c) {
      await allow(c, "charge");
    },
    async settle(c) {
      await spend(c, "settle");
    },
    async check(c) {
      await allow(c, "check");
    },
    async refund(ref) {
      try {
        const { error } = await sb.rpc("credits_refund", { p_ref: ref });
        if (error) failed("refund", error.code);
      } catch {
        failed("refund", "unreachable");
      }
    },
  };
}

/**
 * Whether credits are switched on: a team that cannot pay is refused.
 *
 * From then on every team pays for what it uses, so the site's own accounts
 * (the phone company, the lead search) are open to every team, not only to the
 * ones the site names. Off when it cannot be told.
 */
export async function creditsEnforced(sb: SupabaseClient): Promise<boolean> {
  try {
    const { data, error } = await sb.from("credit_settings").select("enforce").eq("id", 1).maybeSingle();
    return !error && (data as { enforce?: unknown } | null)?.enforce === true;
  } catch {
    return false;
  }
}

/**
 * Every team may use one of the site's paid accounts (the phone company, the
 * lead search) because credits are switched on: `on` says so, and `credits` is
 * the wallet such a team pays from. It must be the strict one
 * (`creditsOf(sb, { strict: true })`): a team that is let in only because it
 * pays gets nothing while its wallet cannot be asked.
 */
export type EveryTeam = { on: () => Promise<boolean>; credits: Credits };

/** One charge that can be undone: for an action that checks first, charges, and then does work that can fail. */
export type Bill = {
  /** Takes the credits (refuses like `Credits.charge`). */
  take(c: Omit<Charge, "ref">): Promise<void>;
  /** Gives back what `take` took. Does nothing when nothing was taken, or when it was given back already. */
  undo(): Promise<void>;
};

export function billOf(credits: Credits | undefined, what: string): Bill {
  const wallet = credits ?? FREE;
  let ref: string | null = null;
  return {
    async take(c) {
      const mine = newRef(what);
      await wallet.charge({ ...c, ref: mine });
      ref = mine;
    },
    async undo() {
      if (!ref) return;
      const mine = ref;
      ref = null;
      await wallet.refund(mine);
    },
  };
}
