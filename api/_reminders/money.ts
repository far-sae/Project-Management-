import { usesPage, type ReminderBase } from "./core.js";
import type { DayPart, DaySection } from "./morning.js";
import { collectionRowOf, type CollectionAccount, type CollectionPayment } from "./shared/collections.js";
import { groupOf, type NoticeItem } from "./shared/types.js";
import { dayLabel } from "./times.js";

/**
 * Money not received from a client: told to the team, never to the client.
 *
 *   a fee      a service of a client (crm_client_accounts, the Accounts page)
 *              whose fee is not recorded as received: a monthly fee once its
 *              due day has passed, a one-time fee once its due date has
 *              passed, and anything still owed from earlier months. The sums
 *              are the Accounts page's own (shared/collections.ts).
 *              Who: the organisation's owner and the owner of the lead, each
 *              when they use that workspace's CRM. Once per service per month.
 *   a plan     a billing plan (sr_projects) whose money for this month is not
 *              all in from the 5th: paid on its invoices in the month, or
 *              written down by hand. Also when the invoice went out and is not
 *              paid (the owner's choice of 2026-12-12). Who: the organisation's
 *              owner only. Once a week per plan while it lasts (the 5th, 12th,
 *              19th, 26th), per
 *              month.
 *
 * Both are parts of the morning summary (morning.ts): one email, with the
 * fees listed. Somebody who switched the summary off gets one notice with
 * the list, under the switch "Money alerts".
 *
 * A reminder only. Nothing here makes or sends an invoice, records a
 * payment, or writes to the client.
 */

export type ClientAccount = CollectionAccount & {
  serviceName: string;
  organizationId: string;
  workspaceId: string;
  contactId: string;
  /** "Elena Rossi"; "" when the lead has no name. */
  leadName: string;
  leadOwnerId: string | null;
  /** "USD"; "" for the company's own currency. */
  currency: string;
};

export type BillingPlan = {
  id: string;
  name: string;
  clientName: string;
  workspaceId: string;
  /** "GBP". */
  currency: string;
  /** What the plan should bring in the month asked for, in pence or cents: the amount written for that month, else the monthly fee while the plan runs. */
  expectedMinor: number;
  /** What came in for that month: paid on the plan's invoices in the month, and written down by hand for it. */
  receivedMinor: number;
  /** An invoice of this plan was issued in that month (not a draft, not voided). */
  invoiced: boolean;
};

export interface MoneyReads {
  /** The services of clients in these workspaces. With `leadOwnerId`: only those whose lead that person owns. */
  clientAccounts(workspaceIds: string[], leadOwnerId: string | null): Promise<ClientAccount[]>;
  /** Every payment of these services. */
  accountPayments(accountIds: string[]): Promise<CollectionPayment[]>;
  /** The billing plans of these workspaces that are active, as they stand for one month ("2026-12"). */
  billingPlans(workspaceIds: string[], month: string): Promise<BillingPlan[]>;
}

export const FEE_NOT_RECEIVED = "fee_not_received";
export const PLAN_NOT_PAID = "plan_not_paid";
/** A plan whose money is not in is mentioned from this day of the month, and again each week after it. */
export const INVOICED_BY_DAY = 5;
/** The week of the month a plan's money is chased in: 0 from the 5th, 1 from the 12th, and so on. */
const planWeek = (day: number): number => Math.floor((day - INVOICED_BY_DAY) / 7);
export const ACCOUNTS_PAGE = "/crm/accounts";
export const PLANS_PAGE = "/crm/accounts-overview";

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;
const joined = (...parts: Array<string | null | undefined>): string | undefined => parts.filter((p): p is string => !!p).join(" · ") || undefined;

/** "450" or "450.50", with the currency when the service names one: "450 USD". */
export function amountWords(amount: number, currency: string): string {
  const n = (Math.round(amount * 100) / 100).toLocaleString("en-GB", { minimumFractionDigits: Number.isInteger(Math.round(amount * 100) / 100) ? 0 : 2, maximumFractionDigits: 2 });
  return currency ? `${n} ${currency}` : n;
}

export type FeeOwed = { account: ClientAccount; /** What is owed and past its day. */ owed: number; /** The day it was due ("2026-12-05"), when this month's fee is part of it. */ dueOn: string | null };

/**
 * What of a service is owed and past its day, on the person's own date
 * `today`: this month's fee once its due day has passed, and everything
 * still owed from earlier months. Null when nothing is.
 */
export function feeOwed(account: ClientAccount, payments: CollectionPayment[], today: string): FeeOwed | null {
  const row = collectionRowOf(account, payments, today.slice(0, 7));
  const thisMonth = row.dueOn !== null && row.dueOn < today ? row.monthUnpaid : 0;
  const owed = Math.round((thisMonth + row.earlierUnpaid) * 100) / 100;
  return owed > 0 ? { account, owed, dueOn: thisMonth > 0 ? row.dueOn : null } : null;
}

/** True when a plan should bring money this month and not all of it is in, whether or not the invoice went out. */
export const planUnpaid = (plan: BillingPlan): boolean => plan.expectedMinor > 0 && plan.receivedMinor < plan.expectedMinor;

type Store = ReminderBase & MoneyReads;

/** Fees not received and billing plans whose money is not in, as far as this person is the one to tell. */
export const moneyPart: DayPart<Store> = async ({ ctx, person, reach, today }) => {
  const month = today.slice(0, 7);
  const crm = reach.workspaces.filter((w) => usesPage(reach, w.organizationId, w.workspaceId, "crm"));
  if (crm.length === 0) return [];
  const mine = crm.filter((w) => w.role === "owner").map((w) => w.workspaceId);
  const others = crm.filter((w) => w.role !== "owner").map((w) => w.workspaceId);
  const nameOf = (workspaceId: string): string | undefined => crm.find((w) => w.workspaceId === workspaceId)?.name;
  const out: DaySection[] = [];

  // ── fees ──
  // The owner hears about every service of their organisation; anybody else about the leads they own.
  const accounts = [
    ...(mine.length > 0 ? await ctx.store.clientAccounts(mine, null) : []),
    ...(others.length > 0 ? await ctx.store.clientAccounts(others, person.userId) : []),
  ];
  if (accounts.length > 0) {
    const payments = await ctx.store.accountPayments(accounts.map((a) => a.id));
    const owed = accounts.map((a) => feeOwed(a, payments, today)).filter((f): f is FeeOwed => f !== null);
    // Once per service per month for each person: what was already said this month is left out.
    const said = new Set(owed.length > 0 ? await ctx.store.claimed(FEE_NOT_RECEIVED, owed.map((f) => f.account.id), month, person.userId) : []);
    const fresh = owed.filter((f) => !said.has(f.account.id));
    if (fresh.length > 0) {
      const items: NoticeItem[] = fresh.map((f) => ({
        text: `${f.account.serviceName || "Service"}: ${amountWords(f.owed, f.account.currency)}`, link: ACCOUNTS_PAGE,
        note: joined(f.account.leadName, f.dueOn ? `due ${dayLabel(f.dueOn)}` : "from earlier months", nameOf(f.account.workspaceId)),
      }));
      const workspaces = [...new Set(fresh.map((f) => f.account.workspaceId))];
      const first = fresh[0];
      const title = "Fees not received";
      out.push({
        key: "fees-not-received", word: ["fee not received", "fees not received"], title,
        summary: many(fresh.length, "fee not received", "fees not received"), items, link: ACCOUNTS_PAGE,
        covers: fresh.map((f) => ({ kind: FEE_NOT_RECEIVED, subjectId: f.account.id, slot: month })),
        alone: {
          userId: person.userId, type: "money_alert", prefKey: "moneyAlerts",
          title: fresh.length === 1 ? `Fee not received: ${first.account.serviceName || "Service"}` : title,
          message: fresh.length === 1
            ? `${amountWords(first.owed, first.account.currency)}${first.account.leadName ? ` from ${first.account.leadName}` : ""} is not recorded as received${first.dueOn ? `. It was due on ${dayLabel(first.dueOn)}` : ""}.`
            : `${fresh.length} fees are not recorded as received. Open Accounts to see them.`,
          link: ACCOUNTS_PAGE, workspaceId: workspaces.length === 1 ? workspaces[0] : null, details: { groups: [groupOf(title, items)] },
        },
      });
    }
  }

  // ── billing plans ──
  const day = Number(today.slice(8, 10));
  if (mine.length > 0 && day >= INVOICED_BY_DAY) {
    const slot = `${month}:${planWeek(day)}`;
    const unpaid = (await ctx.store.billingPlans(mine, month)).filter(planUnpaid);
    const said = new Set(unpaid.length > 0 ? await ctx.store.claimed(PLAN_NOT_PAID, unpaid.map((p) => p.id), slot, person.userId) : []);
    const fresh = unpaid.filter((p) => !said.has(p.id));
    if (fresh.length > 0) {
      const missing = (p: BillingPlan): number => (p.expectedMinor - p.receivedMinor) / 100;
      const state = (p: BillingPlan): string => (p.invoiced ? "invoice sent, not paid" : "no invoice sent yet");
      const items: NoticeItem[] = fresh.map((p) => ({
        text: `${p.name || "Billing plan"}: ${amountWords(missing(p), p.currency)}`, link: PLANS_PAGE,
        note: joined(p.clientName, nameOf(p.workspaceId), state(p)),
      }));
      const workspaces = [...new Set(fresh.map((p) => p.workspaceId))];
      const title = "Money not in yet this month";
      const first = fresh[0];
      out.push({
        key: "plans-not-paid", word: ["payment not in yet", "payments not in yet"], title,
        summary: many(fresh.length, "billing plan payment not in yet this month", "billing plan payments not in yet this month"), items, link: PLANS_PAGE,
        covers: fresh.map((p) => ({ kind: PLAN_NOT_PAID, subjectId: p.id, slot })),
        alone: {
          userId: person.userId, type: "money_alert", prefKey: "moneyAlerts",
          title: fresh.length === 1 ? `Money not in yet: ${first.name || "Billing plan"}` : title,
          message: fresh.length === 1
            ? `${amountWords(missing(first), first.currency)} of ${first.name || "this billing plan"}${first.clientName ? ` (${first.clientName})` : ""} is not in yet this month. ${first.invoiced ? "The invoice was sent; it is not paid." : "No invoice was sent yet."}`
            : `${fresh.length} billing plans have money not in yet this month.`,
          link: PLANS_PAGE, workspaceId: workspaces.length === 1 ? workspaces[0] : null, details: { groups: [groupOf(title, items)] },
        },
      });
    }
  }
  return out;
};
