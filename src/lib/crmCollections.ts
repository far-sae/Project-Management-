// Collections: what each client service is charged in a month, what was paid
// for that month, and what is still to collect. The same sums a collections
// sheet does by hand:
//
//   charges        what the service bills in the review month
//   paid           the payments that pay FOR that month (a payment can arrive
//                  in another month than the one it pays for)
//   month unpaid   charges minus paid, never below zero
//   earlier unpaid what is still owed from the months before
//   to collect     everything owed up to and including the review month
//   credit         what was paid beyond that
//
// Nothing here talks to the database. The sums themselves are one rule, read
// by the server that reminds about fees not received too:
// api/_reminders/shared/collections.ts.
import type { CrmAccountPayment, CrmClientAccount } from '@/types/crmHub';
import {
  collectionRowOf, MONTH_KEY, monthsBetween, nextMonth, paysFor, previousMonth, roundMoney,
  type CollectionRowOf, type CollectionStatus, type MonthKey,
} from '../../api/_reminders/shared/collections';

export { MONTH_KEY, monthsBetween, nextMonth, paysFor, previousMonth };
export type { CollectionStatus, MonthKey };

export const monthKey = (date: Date): MonthKey => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-09" → "September 2026" (or "Sep 2026"). An odd value comes back as it is. */
export const monthLabel = (key: MonthKey, short = false): string =>
  (MONTH_KEY.test(key) ? `${(short ? SHORT_MONTHS : LONG_MONTHS)[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` : key);

export const COLLECTION_STATUS_LABEL: Record<CollectionStatus, string> = {
  paid: 'Paid', part: 'Part paid', due: 'Due', overdue: 'Overdue', none: 'Nothing due', setup: 'Needs a date',
};

/** One service in one review month: what it bills, what was paid for it, and what is still to collect. */
export type CollectionRow = CollectionRowOf<CrmClientAccount>;

const round = roundMoney;

/** One service in one review month. `payments` may hold the payments of other services too. */
export const collectionRow = (account: CrmClientAccount, payments: CrmAccountPayment[], month: MonthKey): CollectionRow =>
  collectionRowOf(account, payments, month);

export interface CollectionsTotals {
  /** The monthly fees of the services that run in the review month. */
  monthlyFees: number;
  charges: number;
  paid: number;
  monthUnpaid: number;
  earlierUnpaid: number;
  collect: number;
}

export function collectionsTotals(rows: CollectionRow[]): CollectionsTotals {
  const sum = (pick: (row: CollectionRow) => number): number => round(rows.reduce((acc, row) => acc + pick(row), 0));
  return {
    monthlyFees: sum((row) => (row.account.billingType === 'monthly' ? row.charges : 0)),
    charges: sum((row) => row.charges), paid: sum((row) => row.paid), monthUnpaid: sum((row) => row.monthUnpaid),
    earlierUnpaid: sum((row) => row.earlierUnpaid), collect: sum((row) => row.collect),
  };
}

/**
 * What a whole service costs. A one-time fee is the cost. A monthly fee is
 * charged for every month from its start to its end, both counted. Null while
 * that cannot be said: a monthly service with no end is still running, and one
 * with no start has no first month.
 */
export function totalCost(account: CrmClientAccount): number | null {
  if (account.billingType === 'one_time') return round(account.agreedAmount);
  if (!account.serviceStart || !account.serviceEnd) return null;
  return round(account.agreedAmount * monthsBetween(account.serviceStart.slice(0, 7), account.serviceEnd.slice(0, 7)));
}

export interface YearRow {
  account: CrmClientAccount;
  /** What the whole service costs, or null while it is still running (see `totalCost`). */
  totalCost: number | null;
  /** What was paid for each month of the year, January first. */
  months: number[];
  /** Everything paid for this year, with what was paid before the records began when the service started this year. */
  totalPaid: number;
  /** What is owed up to and including `through`. */
  amountDue: number;
}

/** One service across a year: the grid of a payments sheet (one column for each month). */
export function yearRow(account: CrmClientAccount, payments: CrmAccountPayment[], year: number, through: MonthKey): YearRow {
  const months = Array.from({ length: 12 }, () => 0);
  for (const payment of payments) {
    if (payment.accountId !== account.id) continue;
    const key = paysFor(payment);
    if (Number(key.slice(0, 4)) === year) months[Number(key.slice(5, 7)) - 1] += payment.amount;
  }
  const startedThisYear = account.serviceStart ? Number(account.serviceStart.slice(0, 4)) === year : false;
  const opening = account.billingType === 'one_time' || startedThisYear || !account.serviceStart ? account.openingPaid : 0;
  return {
    account, totalCost: totalCost(account), months: months.map(round), totalPaid: round(months.reduce((a, b) => a + b, 0) + opening),
    amountDue: collectionRow(account, payments, through).collect,
  };
}

/** A cell of the sheet file. Words a person typed can never start a formula in a spreadsheet. */
const sheetCell = (value: string | number | null): string => {
  if (value === null) return '""';
  if (typeof value === 'number') return `"${value}"`;
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${text.replace(/"/g, '""')}"`;
};

/**
 * The year sheet as a file for a spreadsheet: one row for each service, with
 * the columns of a payments sheet. Amounts are plain numbers (no currency
 * sign), so they can be added up; the currency has its own column.
 */
export function sheetCsv(
  rows: YearRow[],
  year: number,
  clientOf: (account: CrmClientAccount) => { name: string; company: string },
  currencyOf: (account: CrmClientAccount) => string,
): string {
  const header = [
    'Project', 'Client', 'Company', 'Type', 'Currency', 'Fee', 'Total cost', 'Opening paid', 'Start', 'End',
    ...SHORT_MONTHS.map((name) => `${name} ${year}`), 'Total paid', 'Amount due', 'Notes',
  ];
  const lines = rows.map((row) => {
    const { account } = row;
    const client = clientOf(account);
    return [
      account.serviceName, client.name, client.company, account.billingType === 'monthly' ? 'Monthly' : 'One-time', currencyOf(account),
      account.agreedAmount, row.totalCost, account.openingPaid,
      account.serviceStart ? account.serviceStart.slice(0, 7) : '', account.serviceEnd ? account.serviceEnd.slice(0, 7) : '',
      ...row.months, row.totalPaid, row.amountDue, account.notes ?? '',
    ].map(sheetCell).join(',');
  });
  return [header.map(sheetCell).join(','), ...lines].join('\n');
}
