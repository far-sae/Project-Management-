import { formatNumber, UNPAID_DAYS } from "../_voice/shared/numbers.js";
import { claimReminder, notifyPerson, orgOf, type ReminderBase, type ReminderContext } from "./core.js";
import { areaPageOpen } from "./shared/pageAccess.js";
import { dayLabel, isMorningOrLater, localDate } from "./times.js";

/**
 * Phone numbers and the plan: a warning while there is still time to act.
 * (The two credit notices, 80% used and out of credits, are written by the
 * database the moment it happens: migration 287.)
 *
 *   a number, 3 days before   a number of the team that renews in 3 days or
 *   its month renews          less, is not free with the plan, and costs more
 *                             credits than the team will have then. Once for
 *                             that renewal date.
 *   a number, day 5 of 7      a number that is paused because its month could
 *                             not be paid, 2 days before it is given back.
 *                             Once for that pause.
 *                             Who: the organisation's owner and its admins
 *                             (an admin only while the Calls page is open for
 *                             them).
 *   the plan ends             a subscription set to end at the end of its
 *                             period, 3 days before. Once for that end date.
 *   the plan lapsed           a subscription that stopped being active (it
 *                             ended, or a payment failed). At once, once.
 *                             Who: the organisation's owner. What the app
 *                             stores is read (subscriptions); the payment
 *                             company is never asked.
 *
 * Switch: Money alerts. The day-before warnings go out from 8 in the morning
 * of the person's own day.
 *
 * A reminder only: nothing is topped up, no number is bought, paused or
 * given back, and no plan is changed here.
 */

export type NumberDue = {
  id: string;
  /** E.164: "+442079460000". */
  number: string;
  organizationId: string;
  status: "active" | "unpaid";
  /** When its paid month ends. */
  paidUntil: string;
  /** Since when it has been paused for not being paid, or null. */
  unpaidSince: string | null;
  /** Free with the team's plan: it renews without credits. */
  included: boolean;
  /** What a month of it costs, in credits. */
  cost: number;
  /** The wallet it is paid from, or null when that could not be read (then nothing is said). */
  wallet: { ownerId: string; unlimited: boolean; planCredits: number; topupCredits: number; planGrant: number; periodEnd: string | null } | null;
};

export type SubscriptionInfo = {
  /** The organisation's owner, who holds the plan. */
  userId: string;
  status: string;
  plan: string;
  cancelAtPeriodEnd: boolean;
  periodEnd: string | null;
  updatedAt: string | null;
};

export interface BillingReads {
  /** The team's own numbers that are in use and whose paid month ends before `until` (earliest first), with the paused ones. */
  numbersToWatch(until: string, limit: number): Promise<NumberDue[]>;
  /** The organisation's owner and its active admins. */
  orgAdmins(organizationId: string): Promise<string[]>;
  /** Plans set to end between now and `until`, and plans that stopped being active since `since`. */
  subscriptionsToWatch(since: string, until: string, limit: number): Promise<SubscriptionInfo[]>;
}

export const NUMBER_RENEWAL_SHORT = "number_renewal_short";
export const NUMBER_LAST_DAYS = "number_last_days";
export const PLAN_ENDING = "plan_ending";
export const PLAN_LAPSED = "plan_lapsed";
/** A number is warned about this many days before its month renews. */
export const RENEWAL_WARN_DAYS = 3;
/** A paused number is warned about once it has been unpaid this many days (of UNPAID_DAYS). */
export const UNPAID_WARN_DAY = 5;
/** A plan that ends is announced this many days before. */
export const PLAN_END_WARN_DAYS = 3;
/** A plan that stopped being active is announced when that is at most this old. */
const LAPSED_REACH_MS = 48 * 3_600_000;
const DAY = 86_400_000;
export const CALLS_PAGE = "/calls";
export const PLAN_PAGE = "/settings?tab=subscription";

const PLAN_NAMES: Record<string, string> = { basic: "Basic", advanced: "Advanced", premium: "Premium" };
const credits = (n: number): string => `${Math.max(0, Math.floor(n)).toLocaleString("en-GB")} ${Math.floor(n) === 1 ? "credit" : "credits"}`;

/** What the wallet will hold when the number renews: a new month of the plan gives the plan's credits again. */
export function creditsAt(wallet: NonNullable<NumberDue["wallet"]>, at: string): number {
  const renewed = wallet.periodEnd !== null && Date.parse(wallet.periodEnd) <= Date.parse(at);
  return (renewed ? wallet.planGrant : wallet.planCredits) + wallet.topupCredits;
}

/**
 * Of the numbers that renew within the warning days, the ones the team will
 * not have the credits for. Numbers paid from one wallet are counted
 * together, the earliest first: two numbers need the credits of both.
 */
export function numbersShort(numbers: NumberDue[], now: Date): Array<{ number: NumberDue; have: number }> {
  const out: Array<{ number: NumberDue; have: number }> = [];
  const needed = new Map<string, number>();
  const due = numbers
    .filter((n) => n.status === "active" && !n.included && n.wallet && !n.wallet.unlimited && n.cost > 0)
    .filter((n) => Date.parse(n.paidUntil) > now.getTime() && Date.parse(n.paidUntil) - now.getTime() <= RENEWAL_WARN_DAYS * DAY)
    .sort((a, b) => Date.parse(a.paidUntil) - Date.parse(b.paidUntil));
  for (const n of due) {
    const wallet = n.wallet as NonNullable<NumberDue["wallet"]>;
    const have = creditsAt(wallet, n.paidUntil);
    const need = (needed.get(wallet.ownerId) ?? 0) + n.cost;
    needed.set(wallet.ownerId, need);
    if (have < need) out.push({ number: n, have: Math.max(0, have - (need - n.cost)) });
  }
  return out;
}

/** Of the paused numbers, the ones in their last days before they are given back, with the day that happens. */
export function numbersInLastDays(numbers: NumberDue[], now: Date): Array<{ number: NumberDue; givenBackOn: string }> {
  const out: Array<{ number: NumberDue; givenBackOn: string }> = [];
  for (const n of numbers) {
    if (n.status !== "unpaid" || !n.unpaidSince) continue;
    const unpaid = now.getTime() - Date.parse(n.unpaidSince);
    if (unpaid >= UNPAID_WARN_DAY * DAY && unpaid < UNPAID_DAYS * DAY) out.push({ number: n, givenBackOn: new Date(Date.parse(n.unpaidSince) + UNPAID_DAYS * DAY).toISOString() });
  }
  return out;
}

type Ctx = ReminderContext<ReminderBase & BillingReads>;

/** The owner and the admins of an organisation who are told about its numbers: an admin only while Calls is open for them. */
async function numberPeople(ctx: Ctx, organizationId: string): Promise<Array<{ userId: string; owner: boolean }>> {
  const out: Array<{ userId: string; owner: boolean }> = [];
  for (const userId of await ctx.store.orgAdmins(organizationId)) {
    const org = orgOf(await ctx.reach(userId), organizationId, null);
    if (!org || (org.role !== "owner" && org.role !== "admin") || !areaPageOpen(org.role, org.access, "calls")) continue;
    out.push({ userId, owner: org.role === "owner" });
  }
  return out;
}

/** Warns about numbers that will not renew, and numbers about to be given back. Returns how many notices went out. */
export async function remindNumbers(ctx: Ctx): Promise<number> {
  const { store, now } = ctx;
  const numbers = await store.numbersToWatch(new Date(now.getTime() + RENEWAL_WARN_DAYS * DAY).toISOString(), 300);
  if (numbers.length === 0) return 0;
  let sent = 0;

  const tell = async (n: NumberDue, kind: string, slot: string, words: (zone: string, owner: boolean) => { title: string; message: string }): Promise<void> => {
    for (const who of await numberPeople(ctx, n.organizationId)) {
      if (ctx.outOfTime()) return;
      const { timeZone } = await ctx.person(who.userId);
      if (!isMorningOrLater(now, timeZone)) continue;
      if (!(await claimReminder(store, kind, n.id, who.userId, slot))) continue;
      // Only the owner can top up; an admin is sent to the page of the numbers.
      const told = await notifyPerson(store, { userId: who.userId, type: "money_alert", prefKey: "moneyAlerts", ...words(timeZone, who.owner), link: who.owner ? PLAN_PAGE : CALLS_PAGE, workspaceId: null });
      if (told) sent += 1;
    }
  };

  for (const { number: n, have } of numbersShort(numbers, now)) {
    if (ctx.outOfTime()) return sent;
    await tell(n, NUMBER_RENEWAL_SHORT, `renews:${n.paidUntil.slice(0, 10)}`, (zone, owner) => ({
      title: "Not enough credits to keep a phone number",
      message: `${formatNumber(n.number)} renews on ${dayLabel(localDate(new Date(n.paidUntil), zone))} and costs ${credits(n.cost)}. Your team will have ${credits(have)} for it. ${owner ? "Top up before then" : "The owner can top up before then"}, or the number is paused.`,
    }));
  }

  for (const { number: n, givenBackOn } of numbersInLastDays(numbers, now)) {
    if (ctx.outOfTime()) return sent;
    await tell(n, NUMBER_LAST_DAYS, `unpaid:${(n.unpaidSince as string).slice(0, 10)}`, (zone, owner) => ({
      title: "A phone number is given back soon",
      message: `${formatNumber(n.number)} is paused because it is not paid for. It is given back on ${dayLabel(localDate(new Date(givenBackOn), zone))} and cannot be got back after that. ${owner ? "Top up to keep it." : "The owner can top up to keep it."}`,
    }));
  }
  return sent;
}

/** True for a plan somebody pays for that is set to stop at the end of its period. */
const ending = (s: SubscriptionInfo): boolean => s.status === "active" && s.cancelAtPeriodEnd && !!s.periodEnd;
/** True for a plan that stopped being active: it ended, or the payment company could not take the payment. */
const lapsed = (s: SubscriptionInfo): boolean => s.status === "expired" || s.status === "cancelled";

/** Tells the owner that their plan ends soon, or that it stopped. Returns how many notices went out. */
export async function remindPlans(ctx: Ctx): Promise<number> {
  const { store, now } = ctx;
  const found = await store.subscriptionsToWatch(new Date(now.getTime() - LAPSED_REACH_MS).toISOString(), new Date(now.getTime() + PLAN_END_WARN_DAYS * DAY).toISOString(), 200);
  let sent = 0;
  for (const s of found) {
    if (ctx.outOfTime()) break;
    const { timeZone } = await ctx.person(s.userId);
    if (ending(s)) {
      const end = Date.parse(s.periodEnd as string);
      if (!(end > now.getTime() && end - now.getTime() <= PLAN_END_WARN_DAYS * DAY) || !isMorningOrLater(now, timeZone)) continue;
      if (!(await claimReminder(store, PLAN_ENDING, s.userId, s.userId, `ends:${(s.periodEnd as string).slice(0, 10)}`))) continue;
      const name = PLAN_NAMES[s.plan] ? `${PLAN_NAMES[s.plan]} plan` : "plan";
      const told = await notifyPerson(store, {
        userId: s.userId, type: "money_alert", prefKey: "moneyAlerts", title: `Your ${name} ends on ${dayLabel(localDate(new Date(end), timeZone))}`,
        message: "It was set to stop at the end of this period. After that your team is on the free plan. You can keep the plan in Settings.",
        link: PLAN_PAGE, workspaceId: null,
      });
      if (told) sent += 1;
    } else if (lapsed(s)) {
      if (!s.updatedAt || now.getTime() - Date.parse(s.updatedAt) > LAPSED_REACH_MS || Date.parse(s.updatedAt) > now.getTime()) continue;
      // Once for the period it stopped in, however often the row is touched afterwards.
      if (!(await claimReminder(store, PLAN_LAPSED, s.userId, s.userId, `lapsed:${(s.periodEnd ?? s.updatedAt).slice(0, 10)}`))) continue;
      const told = await notifyPerson(store, {
        userId: s.userId, type: "money_alert", prefKey: "moneyAlerts", title: "Your plan is no longer active",
        message: "Your team's plan has stopped, so what the plan gave you may stop working. Open Settings to choose a plan or to check the payment.",
        link: PLAN_PAGE, workspaceId: null,
      });
      if (told) sent += 1;
    }
  }
  return sent;
}
