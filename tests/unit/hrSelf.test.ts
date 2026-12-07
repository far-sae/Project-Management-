// My HR: the rules behind the page. Who may decide a request (nobody their own;
// the owner theirs, marked), the hours of a person by week, and where a new
// expense receipt is kept (a private place, opened through a link that runs out).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const storage = {
    upload: vi.fn(),
    createSignedUrl: vi.fn(),
    getPublicUrl: vi.fn(),
  };
  return {
    storage,
    from: vi.fn(() => storage),
    rpc: vi.fn(),
  };
});
vi.mock('@/services/supabase/config', () => ({
  supabase: { storage: { from: h.from }, rpc: h.rpc },
}));

import { canDecideFor, hoursByWeek, SELF_RECORDED_LABEL } from '@/lib/hrSelf';
import {
  EXPENSE_RECEIPTS_BUCKET,
  getExpenseReceiptUrl,
  hasReceipt,
  receiptPath,
  uploadExpenseInvoice,
} from '@/services/supabase/expenses';
import { listMyPayslips } from '@/services/supabase/myHr';

describe('who may decide a request', () => {
  it('never the person who asked, unless they are the owner', () => {
    expect(canDecideFor('sam', false)('dana')).toBe(true);
    expect(canDecideFor('sam', false)('sam')).toBe(false);
    expect(canDecideFor('owner', true)('owner')).toBe(true);
    expect(canDecideFor(null, false)('sam')).toBe(false);
    expect(SELF_RECORDED_LABEL).toBe('Self-recorded by owner');
  });
});

describe('hours by week', () => {
  const entry = (id: string, start: string, end: string | null) => ({
    entryId: id,
    clockedInAt: new Date(start),
    clockedOutAt: end ? new Date(end) : null,
    durationSeconds: end ? (new Date(end).getTime() - new Date(start).getTime()) / 1000 : null,
  });

  it('puts each shift in the week (Monday to Sunday) it started, newest week first, with totals', () => {
    const now = new Date(2026, 11, 9, 12, 0); // Wednesday 9 December 2026
    const weeks = hoursByWeek([
      entry('a', '2026-11-30T09:00:00', '2026-11-30T17:00:00'), // Monday, 8h
      entry('b', '2026-12-06T10:00:00', '2026-12-06T12:30:00'), // Sunday, same week, 2.5h
      entry('c', '2026-12-07T09:00:00', '2026-12-07T13:00:00'), // next Monday, 4h
      entry('d', '2026-12-09T11:00:00', null), // on the clock now, 1h so far
    ], now);
    expect(weeks.map((w) => w.weekStart)).toEqual(['2026-12-07', '2026-11-30']);
    expect(weeks[0].totalSeconds).toBe(5 * 3600);
    expect(weeks[0].entries.map((e) => e.entryId)).toEqual(['d', 'c']);
    expect(weeks[1].totalSeconds).toBe(10.5 * 3600);
    expect(weeks[1].label).toBe('30 Nov – 6 Dec 2026');
  });

  it('is empty without shifts', () => {
    expect(hoursByWeek([], new Date())).toEqual([]);
  });
});

describe('expense receipts', () => {
  beforeEach(() => {
    h.from.mockClear();
    h.storage.upload.mockReset().mockResolvedValue({ error: null });
    h.storage.createSignedUrl.mockReset().mockResolvedValue({ data: { signedUrl: 'https://files.example.test/signed?token=1' }, error: null });
    h.storage.getPublicUrl.mockReset();
  });

  it('keeps a new receipt in the person\'s own folder of the private place, with no public link', async () => {
    const file = new File(['x'], 'Receipt May #2.pdf', { type: 'application/pdf' });
    const out = await uploadExpenseInvoice('org-1', file, 'sam');
    expect(h.from).toHaveBeenCalledWith(EXPENSE_RECEIPTS_BUCKET);
    const [path] = h.storage.upload.mock.calls[0];
    expect(path).toMatch(/^org-1\/sam\/[\w-]+-Receipt_May_2\.pdf$/);
    expect(h.storage.getPublicUrl).not.toHaveBeenCalled();
    expect(out).toMatchObject({ invoiceUrl: null, invoicePath: path, invoiceName: 'Receipt May #2.pdf' });
  });

  it('builds the path of a receipt', () => {
    expect(receiptPath('org-1', 'sam', 'a b.png', 'r1')).toBe('org-1/sam/r1-a_b.png');
  });

  it('opens an old receipt by its public link, and a new one by a link that runs out', async () => {
    expect(await getExpenseReceiptUrl({ invoiceUrl: 'https://old.example.test/r.pdf', invoicePath: 'org-1/expenses/1-r.pdf' })).toBe('https://old.example.test/r.pdf');
    expect(h.storage.createSignedUrl).not.toHaveBeenCalled();
    expect(await getExpenseReceiptUrl({ invoiceUrl: null, invoicePath: 'org-1/sam/r1-a.pdf' })).toBe('https://files.example.test/signed?token=1');
    expect(h.from).toHaveBeenCalledWith(EXPENSE_RECEIPTS_BUCKET);
    expect(h.storage.createSignedUrl).toHaveBeenCalledWith('org-1/sam/r1-a.pdf', expect.any(Number));
  });

  it('knows when there is a receipt to open', () => {
    expect(hasReceipt({ invoiceUrl: null, invoicePath: null })).toBe(false);
    expect(hasReceipt({ invoiceUrl: 'https://old.example.test/r.pdf', invoicePath: null })).toBe(true);
    expect(hasReceipt({ invoiceUrl: null, invoicePath: 'org-1/sam/r1-a.pdf' })).toBe(true);
  });
});

describe('my payslips', () => {
  it('reads them through the database\'s own function and turns them into payslips', async () => {
    h.rpc.mockResolvedValue({
      data: {
        slips: [{
          item: { item_id: 'i1', run_id: 'r1', organization_id: 'org-1', user_id: 'sam', user_name: 'Sam', pay_type: 'salary', salary_amount: 3000, gross_pay: 3000, net_pay: 2400, currency: 'gbp', created_at: '2026-11-30T00:00:00Z', updated_at: '2026-11-30T00:00:00Z' },
          run: { run_id: 'r1', organization_id: 'org-1', period_start: '2026-11-01', period_end: '2026-11-30', pay_date: '2026-11-30', status: 'paid', currency: 'GBP', created_at: '2026-11-30T00:00:00Z', updated_at: '2026-11-30T00:00:00Z' },
          lines: [{ line_id: 'l1', label: 'Pension', kind: 'deduction', amount: 120, position: 0 }],
        }],
        profile: { department: 'Field', bank_last4: '4321', tax_id_last4: null },
      },
      error: null,
    });
    const out = await listMyPayslips('org-1');
    expect(h.rpc).toHaveBeenCalledWith('my_payslips', { p_org: 'org-1' });
    expect(out.slips).toHaveLength(1);
    expect(out.slips[0].item).toMatchObject({ itemId: 'i1', userId: 'sam', payType: 'salary', netPay: 2400, currency: 'GBP' });
    expect(out.slips[0].run).toMatchObject({ runId: 'r1', status: 'paid' });
    expect(out.slips[0].run.periodEnd.toISOString().slice(0, 10)).toBe('2026-11-30');
    expect(out.slips[0].lines).toEqual([{ lineId: 'l1', label: 'Pension', kind: 'deduction', amount: 120, position: 0 }]);
    expect(out.profile).toEqual({ department: 'Field', bankLast4: '4321', taxIdLast4: null });
  });

  it('never lists a draft, even if one came back', async () => {
    h.rpc.mockResolvedValue({
      data: { slips: [{ item: { item_id: 'i2', run_id: 'r2', user_id: 'sam' }, run: { run_id: 'r2', status: 'draft', period_start: '2026-12-01', period_end: '2026-12-31' }, lines: [] }], profile: null },
      error: null,
    });
    expect((await listMyPayslips('org-1')).slips).toEqual([]);
  });
});
