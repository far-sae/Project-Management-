// The price list: what a plan, an extra seat and a pack of credits cost, in
// each currency they are sold in.
//
// One list for everything: the functions that open the payment page build the
// payment from it, and the page shows its prices from it. The browser names a
// plan, a pack and a currency; it never names an amount. Nothing has to be
// made in the payment provider's dashboard.
//
// Plain TypeScript with no imports, so the page can read it too.
//
// Amounts are in the smallest unit of the currency (pence, cents, paise).
// A year costs ten months.

export const CURRENCIES = ["gbp", "usd", "eur", "inr"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const PAID_PLANS = ["basic", "advanced", "premium"] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];
export type Plan = "starter" | PaidPlan;
export type Cycle = "monthly" | "yearly";

const year = (monthly: number) => ({ monthly, yearly: monthly * 10 });

export const PLAN_PRICES: Record<PaidPlan, Record<Currency, { monthly: number; yearly: number }>> = {
  basic: { gbp: year(900), usd: year(1200), eur: year(1100), inr: year(99900) },
  advanced: { gbp: year(4900), usd: year(6500), eur: year(5900), inr: year(549900) },
  premium: { gbp: year(12900), usd: year(16900), eur: year(15500), inr: year(1449900) },
};

/** One more person than the plan has seats for, a month. Sold on these two plans only. */
export const SEAT_PRICES: Record<"advanced" | "premium", Record<Currency, number>> = {
  advanced: { gbp: 499, usd: 649, eur: 599, inr: 54900 },
  premium: { gbp: 399, usd: 499, eur: 499, inr: 44900 },
};

export type PackId = "pack_1000" | "pack_5000" | "pack_20000";
/** Credits that are bought once and never run out. */
export const TOPUP_PACKS: Array<{ id: PackId; credits: number; price: Record<Currency, number> }> = [
  { id: "pack_1000", credits: 1000, price: { gbp: 1200, usd: 1600, eur: 1400, inr: 129900 } },
  { id: "pack_5000", credits: 5000, price: { gbp: 5000, usd: 6500, eur: 5900, inr: 549900 } },
  { id: "pack_20000", credits: 20000, price: { gbp: 18000, usd: 23500, eur: 21500, inr: 1999900 } },
];

/**
 * Credits in an amount the buyer chooses: a whole number of hundreds, between
 * these two. The slider stops at CREDIT_STOPS (below); the box takes any amount.
 */
export const CUSTOM_CREDITS = { min: 500, max: 100000, step: 100 } as const;

/**
 * Where the slider stops. Enough stops that the handle follows the hand, in
 * round numbers that grow with the amount: hundreds up to the middle pack,
 * five hundreds up to the biggest pack, two thousands after it. Every pack is
 * among them.
 */
const CREDIT_STEPS: ReadonlyArray<{ upTo: number; step: number }> = [
  { upTo: 5000, step: 100 },
  { upTo: 20000, step: 500 },
  { upTo: CUSTOM_CREDITS.max, step: 2000 },
];
export const CREDIT_STOPS: readonly number[] = (() => {
  const stops: number[] = [CUSTOM_CREDITS.min];
  for (const { upTo, step } of CREDIT_STEPS) {
    while (stops[stops.length - 1] < upTo) stops.push(Math.min(upTo, stops[stops.length - 1] + step));
  }
  return stops;
})();

/** An amount of credits that can be bought, or null. A number only: never text. */
export function creditsOf(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isInteger(v)) return null;
  if (v < CUSTOM_CREDITS.min || v > CUSTOM_CREDITS.max || v % CUSTOM_CREDITS.step !== 0) return null;
  return v;
}

/**
 * What any number of credits costs, in the smallest unit of the currency.
 *
 * The packs are the fixed points: the amount of a pack costs exactly the pack.
 * An amount between two packs lies on the straight line between them. Below
 * the smallest pack each credit costs what it costs in that pack, and above
 * the biggest pack what it costs in that one. So more credits never cost
 * less, and each credit never costs more as the amount grows.
 */
export function creditsPrice(credits: number, currency: Currency): number {
  const first = TOPUP_PACKS[0];
  const last = TOPUP_PACKS[TOPUP_PACKS.length - 1];
  if (credits <= first.credits) return Math.round((credits * first.price[currency]) / first.credits);
  if (credits >= last.credits) return Math.round((credits * last.price[currency]) / last.credits);
  for (let i = 1; i < TOPUP_PACKS.length; i += 1) {
    const low = TOPUP_PACKS[i - 1];
    const high = TOPUP_PACKS[i];
    if (credits <= high.credits) {
      const share = (credits - low.credits) / (high.credits - low.credits);
      return Math.round(low.price[currency] + share * (high.price[currency] - low.price[currency]));
    }
  }
  return Math.round((credits * last.price[currency]) / last.credits);
}

/** What the page says of each plan. The numbers that are enforced are in the database (plan_limits, credit_plan_amounts). */
/** The people a plan includes. The free plan is for one person (it was two until 2026-12-12; the database says the same: 283). */
export const PLAN_SEATS: Record<Plan, number> = { starter: 1, basic: 3, advanced: 10, premium: 25 };
export const PLAN_CREDITS: Record<Plan, number> = { starter: 50, basic: 1000, advanced: 5000, premium: 15000 };
export const PLAN_NAME: Record<Plan, string> = { starter: "Starter", basic: "Basic", advanced: "Advanced", premium: "Premium" };

/** The most seats one purchase can add. */
export const SEATS_MAX = 50;

const word = (v: unknown): string => (typeof v === "string" ? v.trim().toLowerCase() : "");

export function currencyOf(v: unknown): Currency | null {
  const c = word(v);
  return (CURRENCIES as readonly string[]).includes(c) ? (c as Currency) : null;
}
export function planOf(v: unknown): PaidPlan | null {
  const p = word(v);
  return (PAID_PLANS as readonly string[]).includes(p) ? (p as PaidPlan) : null;
}
export function cycleOf(v: unknown): Cycle | null {
  const c = word(v);
  return c === "monthly" || c === "yearly" ? c : null;
}

/** What the payment page is asked for (the part of a Checkout Session that says what is bought). */
export type CheckoutParams = {
  mode: "subscription" | "payment";
  line_items: Array<{
    quantity: number;
    price_data: { currency: Currency; unit_amount: number; product_data: { name: string }; recurring?: { interval: "month" | "year" } };
  }>;
  /** On the payment itself: what the webhook reads when the payment is done. */
  metadata: Record<string, string>;
  /** The same on the subscription, so its own later events say what it is. */
  subscription_data?: { metadata: Record<string, string> };
};

type Asked = Record<string, unknown>;

/** A plan, by the month or the year. Null for a plan, a cycle or a currency that is not sold. */
export function planCheckout(userId: string, asked: Asked): CheckoutParams | null {
  const plan = planOf(asked.plan);
  const cycle = cycleOf(asked.cycle);
  const currency = currencyOf(asked.currency);
  if (!userId || !plan || !cycle || !currency) return null;
  // `tier` and `billingCycle`: the names the webhook read before; kept so both read the same thing.
  const metadata = { kind: "plan", userId, plan, cycle, tier: plan, billingCycle: cycle };
  return {
    mode: "subscription",
    line_items: [{
      quantity: 1,
      price_data: {
        currency, unit_amount: PLAN_PRICES[plan][currency][cycle],
        product_data: { name: `TaskCalendar ${PLAN_NAME[plan]}` },
        recurring: { interval: cycle === "yearly" ? "year" : "month" },
      },
    }],
    metadata,
    subscription_data: { metadata },
  };
}

/** Extra seats for a team on Advanced or Premium, by the month. `plan` is the plan the team is on (the server reads it). */
export function seatCheckout(userId: string, asked: Asked): CheckoutParams | null {
  const plan = planOf(asked.plan);
  const currency = currencyOf(asked.currency);
  const count = asked.count;
  if (!userId || !currency || (plan !== "advanced" && plan !== "premium")) return null;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > SEATS_MAX) return null;
  // `extraSeat`: the name the webhook read before.
  const metadata = { kind: "seat", userId, seats: String(count), extraSeat: "true" };
  return {
    mode: "subscription",
    line_items: [{
      quantity: count,
      price_data: { currency, unit_amount: SEAT_PRICES[plan][currency], product_data: { name: "TaskCalendar extra seat" }, recurring: { interval: "month" } },
    }],
    metadata,
    subscription_data: { metadata },
  };
}

/**
 * Credits, paid once: a pack, or (when no pack is named) an amount the buyer
 * chose. Either way the price is worked out here, from the price list.
 */
export function topupCheckout(userId: string, asked: Asked): CheckoutParams | null {
  const currency = currencyOf(asked.currency);
  if (!userId || !currency) return null;
  if (asked.pack === undefined || asked.pack === null || asked.pack === "") {
    const credits = creditsOf(asked.credits);
    if (credits === null) return null;
    return {
      mode: "payment",
      line_items: [{
        quantity: 1,
        price_data: { currency, unit_amount: creditsPrice(credits, currency), product_data: { name: `TaskCalendar ${credits.toLocaleString("en-GB")} credits` } },
      }],
      // "custom": the webhook reads the amount from `credits`, and checks it against what was paid.
      metadata: { kind: "topup", userId, pack: "custom", credits: String(credits) },
    };
  }
  const pack = TOPUP_PACKS.find((p) => p.id === asked.pack);
  if (!pack) return null;
  return {
    mode: "payment",
    line_items: [{
      quantity: 1,
      price_data: { currency, unit_amount: pack.price[currency], product_data: { name: `TaskCalendar ${pack.credits.toLocaleString("en-GB")} credits` } },
    }],
    metadata: { kind: "topup", userId, pack: pack.id, credits: String(pack.credits) },
  };
}
