// What the expenses come to: one total for each currency they are in. An
// expense keeps the currency it was entered in; two currencies are never added.
import { sumByCurrency, type MoneyGroup } from '@/lib/crmCurrency';

export function expenseTotals(
  expenses: { amount: number; currency?: string | null; status: string }[],
  companyCurrency: string,
): MoneyGroup[] {
  return sumByCurrency(
    expenses.filter((e) => e.status !== 'rejected').map((e) => ({ amount: e.amount, currency: e.currency })),
    companyCurrency,
  );
}
