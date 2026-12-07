// Pay runs where people are paid in different currencies. Each person's pay is
// in their own currency, so the run's totals are worked out one currency at a
// time and never added together.
import { computeRunTotals, type PayrollItem } from '@/services/supabase/payroll';
import type { PayLine } from '@/lib/payLines';
import { runSummary } from '@/lib/payRun';

export interface RunCurrencyTotals {
  currency: string;
  people: number;
  /** Pay before bonuses, as the run's saved gross. */
  gross: number;
  reimbursements: number;
  /** Tax and other deductions. */
  deductions: number;
  net: number;
  /** What the employer pays on top, from the pay lines. */
  employer: number;
  /** What the run costs the company in this currency. */
  cost: number;
}

const tidy = (code: string | null | undefined): string => (code ?? '').trim().toUpperCase();

/** The currencies the payslips are in, each once, the run's own currency first. */
export function runCurrencies(items: Pick<PayrollItem, 'currency'>[], runCurrency: string): string[] {
  const run = tidy(runCurrency);
  const seen = new Set(items.map((i) => tidy(i.currency) || run));
  return [...seen].sort((a, b) => (a === run ? -1 : b === run ? 1 : a.localeCompare(b)));
}

/** The run's totals for each currency its payslips are in. */
export function runTotalsByCurrency(
  items: PayrollItem[],
  linesByItem: Map<string, PayLine[]> | undefined,
  runCurrency: string,
): RunCurrencyTotals[] {
  const run = tidy(runCurrency);
  return runCurrencies(items, runCurrency).map((currency) => {
    const mine = items.filter((i) => (tidy(i.currency) || run) === currency);
    const totals = computeRunTotals(mine);
    const summary = runSummary(mine, linesByItem);
    return {
      currency,
      people: mine.length,
      gross: totals.totalGross,
      reimbursements: totals.totalReimbursement,
      deductions: totals.totalDeduction,
      net: totals.totalNet,
      employer: summary.employer,
      cost: summary.cost,
    };
  });
}
