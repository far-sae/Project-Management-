import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Plus, Receipt } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusPill, type StatusTone } from '@/components/common/StatusPill';
import { AddExpenseDialog } from '@/components/expenses/AddExpenseDialog';
import { ReceiptLink } from '@/components/expenses/ReceiptLink';
import { useExpenses } from '@/hooks/useExpenses';
import { useFormatMoney } from '@/hooks/useFormatMoney';
import { SELF_RECORDED_LABEL } from '@/lib/hrSelf';
import type { ExpenseStatus } from '@/services/supabase/expenses';
import { TABLE_BOX, TABLE_HEAD_ROW, TABLE_ROW } from '@/components/hr/leave/leaveView';
import { EmptyBox, LoadingBox } from './MyHrBits';

const STATUS: Record<ExpenseStatus, { label: string; tone: StatusTone }> = {
  pending: { label: 'Waiting', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Refused', tone: 'danger' },
};

/** The person's own expense claims and where each stands. Adding one sends it for approval. */
export const MyExpensesTab: React.FC<{ userId: string }> = ({ userId }) => {
  const { expenses, loading } = useExpenses();
  const fmt = useFormatMoney();
  const [adding, setAdding] = useState(false);
  // Only one's own, whatever else the list holds (the owner and admins load everybody's).
  const mine = useMemo(() => expenses.filter((e) => e.userId === userId), [expenses, userId]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Money you spent for work. Somebody else approves each one.</p>
        <Button onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          Add expense
        </Button>
      </div>

      {loading ? (
        <LoadingBox label="Loading your expenses" />
      ) : mine.length === 0 ? (
        <EmptyBox icon={Receipt} title="No expenses yet." note="Use Add expense to send one for approval." />
      ) : (
        <div className={TABLE_BOX}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className={TABLE_HEAD_ROW}>
                  <th scope="col" className="px-4 font-medium">Date</th>
                  <th scope="col" className="px-4 font-medium">Expense</th>
                  <th scope="col" className="px-4 text-right font-medium">Amount</th>
                  <th scope="col" className="px-4 font-medium">Status</th>
                  <th scope="col" className="px-4 font-medium">Receipt</th>
                </tr>
              </thead>
              <tbody>
                {mine.map((e) => {
                  const status = STATUS[e.status] ?? STATUS.pending;
                  return (
                    <tr key={e.expenseId} className={TABLE_ROW}>
                      <td className="whitespace-nowrap px-4 tabular-nums">{format(e.incurredOn, 'd MMM yyyy')}</td>
                      <td className="max-w-[18rem] px-4 py-2">
                        <p className="truncate font-medium" title={e.title}>{e.title}</p>
                        {e.statusReason && (
                          <p className="truncate text-xs text-muted-foreground" title={e.statusReason}>Note: {e.statusReason}</p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 text-right tabular-nums">{fmt(e.amount, e.currency)}</td>
                      <td className="whitespace-nowrap px-4">
                        <StatusPill tone={status.tone}>{status.label}</StatusPill>
                        {e.selfRecorded && <span className="ml-2 text-xs text-muted-foreground">{SELF_RECORDED_LABEL}</span>}
                      </td>
                      <td className="whitespace-nowrap px-4 text-sm">
                        <ReceiptLink expense={e} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <AddExpenseDialog open={adding} onOpenChange={setAdding} />
    </div>
  );
};

export default MyExpensesTab;
