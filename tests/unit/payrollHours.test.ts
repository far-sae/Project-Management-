// Payroll reads hours the same way Attendance and Time tracking do: every row
// (not only the first 1,000), days in the company time zone, overtime per
// week, and shifts with no clock-out left out with a warning instead of
// quietly.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { data?: unknown; error: unknown };
type Call = { table: string; op: string; args: unknown[]; filters: Array<[string, ...unknown[]]> };

const h = vi.hoisted(() => ({
  calls: [] as Call[],
  /** Results per table, handed out in order; an empty list answers no rows. */
  queues: {} as Record<string, Result[]>,
}));

vi.mock('@/services/supabase/config', () => {
  const from = (table: string) => {
    const call: Call = { table, op: '', args: [], filters: [] };
    const builder: Record<string, unknown> = {};
    for (const op of ['select', 'update', 'insert', 'delete']) {
      builder[op] = (...args: unknown[]) => {
        if (!call.op || op !== 'select') call.op = op;
        call.args = args;
        return builder;
      };
    }
    for (const f of ['eq', 'lt', 'lte', 'gt', 'gte', 'is', 'not', 'or', 'order', 'range', 'in']) {
      builder[f] = (...args: unknown[]) => {
        call.filters.push([f, ...args]);
        return builder;
      };
    }
    const settle = () => {
      h.calls.push(call);
      return Promise.resolve(h.queues[table]?.shift() ?? { data: [], error: null });
    };
    builder.single = settle;
    builder.maybeSingle = settle;
    builder.then = (resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) => settle().then(resolve, reject);
    return builder;
  };
  return { supabase: { from } };
});

import { buildDraftItemsForRun, getOpenShiftsForPeriod, pullHoursAgain } from '@/services/supabase/payroll';
import { getOrganizationTimeEntries } from '@/services/supabase/timeEntries';
import type { EmployeeProfile } from '@/services/supabase/employees';

const person = (userId: string, displayName: string, over: Partial<EmployeeProfile> = {}): EmployeeProfile => ({
  userId,
  organizationId: 'org1',
  displayName,
  employmentType: 'employee',
  status: 'active',
  payType: 'hourly',
  payRate: 20,
  currency: 'GBP',
  payPeriod: 'biweekly',
  overtimeMultiplier: 1.5,
  defaultWeeklyHours: 40,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

let n = 0;
const row = (userId: string, userName: string, inIso: string, outIso: string | null) => ({
  entry_id: `e${++n}`,
  organization_id: 'org1',
  user_id: userId,
  user_name: userName,
  clocked_in_at: inIso,
  clocked_out_at: outIso,
  duration_seconds: outIso ? (Date.parse(outIso) - Date.parse(inIso)) / 1000 : null,
  created_at: inIso,
  updated_at: inIso,
});

/** Ten-hour shifts, 08:00–18:00 UTC, on the days given (all in Dec 2026). */
const tenHourDays = (userId: string, userName: string, days: number[]) =>
  days.map((d) => {
    const dd = String(d).padStart(2, '0');
    return row(userId, userName, `2026-12-${dd}T08:00:00Z`, `2026-12-${dd}T18:00:00Z`);
  });

const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

beforeEach(() => {
  h.calls = [];
  h.queues = {};
});

describe('buildDraftItemsForRun', () => {
  it('works out overtime per week, not over the whole period', async () => {
    // Mon 7 – Sun 20 Dec. Week one: 3 × 10 h = 30 h. Week two: 5 × 10 h = 50 h.
    // Over the period 80 h is not above 2 × 40 h, but week two has 10 h overtime.
    h.queues.time_entries = [{ data: tenHourDays('sam', 'Sam', [7, 8, 9, 14, 15, 16, 17, 18]), error: null }];
    const items = await buildDraftItemsForRun('org1', day('2026-12-07'), day('2026-12-20'), [person('sam', 'Sam')], 'UTC');
    expect(items[0].regularHours).toBe(70);
    expect(items[0].overtimeHours).toBe(10);
    expect(items[0].grossPay).toBe(70 * 20 + 10 * 20 * 1.5);
  });

  it('uses the weekly hours set for the person', async () => {
    h.queues.time_entries = [{ data: tenHourDays('dana', 'Dana', [7, 8, 9, 10]), error: null }];
    const items = await buildDraftItemsForRun(
      'org1', day('2026-12-07'), day('2026-12-13'), [person('dana', 'Dana', { defaultWeeklyHours: 35 })], 'UTC',
    );
    expect(items[0].regularHours).toBe(35);
    expect(items[0].overtimeHours).toBe(5);
  });

  it('reads every page of time entries, not only the first 1,000 rows', async () => {
    // 1,000 one-hour shifts on page one and 5 more on page two.
    const hour = (i: number) => {
      const start = Date.parse('2026-12-07T00:00:00Z') + i * 3600_000 * 0.25; // overlapping is fine for the sum
      return row('sam', 'Sam', new Date(start).toISOString(), new Date(start + 60_000).toISOString());
    };
    h.queues.time_entries = [
      { data: Array.from({ length: 1000 }, (_, i) => hour(i)), error: null },
      { data: Array.from({ length: 5 }, (_, i) => hour(1000 + i)), error: null },
    ];
    const items = await buildDraftItemsForRun(
      'org1', day('2026-12-07'), day('2026-12-31'), [person('sam', 'Sam', { defaultWeeklyHours: 1000 })], 'UTC',
    );
    // 1,005 minutes.
    expect(items[0].regularHours).toBeCloseTo(1005 / 60, 2);
    expect(h.calls.filter((c) => c.table === 'time_entries')).toHaveLength(2);
  });

  it('uses the company day for the edges of the period', async () => {
    // 20:00 UTC on Sun 6 Dec is already Mon 7 Dec in Kolkata: inside the period.
    h.queues.time_entries = [
      { data: [row('tom', 'Tom Okafor', '2026-12-06T20:00:00Z', '2026-12-06T22:00:00Z')], error: null },
    ];
    const items = await buildDraftItemsForRun(
      'org1', day('2026-12-07'), day('2026-12-13'), [person('tom', 'Tom Okafor')], 'Asia/Kolkata',
    );
    expect(items[0].regularHours).toBe(2);
  });

  it('does not pay a shift with no clock-out', async () => {
    h.queues.time_entries = [
      {
        data: [
          row('priya', 'Priya Nair', '2026-12-08T08:00:00Z', '2026-12-08T12:00:00Z'),
          row('priya', 'Priya Nair', '2026-12-09T08:00:00Z', null),
        ],
        error: null,
      },
    ];
    const items = await buildDraftItemsForRun('org1', day('2026-12-07'), day('2026-12-13'), [person('priya', 'Priya Nair')], 'UTC');
    expect(items[0].regularHours).toBe(4);
  });

  it('stops with an error when the hours cannot be read, instead of paying nothing', async () => {
    h.queues.time_entries = [{ data: null, error: { message: 'boom' } }];
    await expect(
      buildDraftItemsForRun('org1', day('2026-12-07'), day('2026-12-13'), [person('sam', 'Sam')], 'UTC'),
    ).rejects.toBeTruthy();
  });
});

describe('getOpenShiftsForPeriod', () => {
  it('lists the shifts with no clock-out that started before the period ended', async () => {
    h.queues.time_entries = [
      { data: [row('priya', 'Priya Nair', '2026-12-08T08:00:00Z', null)], error: null },
    ];
    const open = await getOpenShiftsForPeriod('org1', day('2026-12-13'), 'UTC');
    expect(open).toEqual([
      { entryId: expect.any(String), userId: 'priya', userName: 'Priya Nair', clockedInAt: new Date('2026-12-08T08:00:00Z') },
    ]);
    const call = h.calls.find((c) => c.table === 'time_entries')!;
    expect(call.filters).toContainEqual(['is', 'clocked_out_at', null]);
    // Before midnight at the end of the last day, in the company zone.
    expect(call.filters).toContainEqual(['lt', 'clocked_in_at', '2026-12-14T00:00:00.000Z']);
  });
});

describe('pullHoursAgain', () => {
  const runRow = (status: string) => ({
    run_id: 'r1',
    organization_id: 'org1',
    period_start: '2026-12-07',
    period_end: '2026-12-13',
    status,
    currency: 'GBP',
    created_at: '2026-12-14T00:00:00Z',
    updated_at: '2026-12-14T00:00:00Z',
  });
  const itemRow = {
    item_id: 'i1',
    run_id: 'r1',
    organization_id: 'org1',
    user_id: 'sam',
    user_name: 'Sam',
    pay_type: 'hourly',
    hourly_rate: 20,
    regular_hours: 1,
    overtime_hours: 0,
    overtime_multiplier: 1.5,
    bonus: 50,
    deduction: 10,
    tax_withholding: 0,
    expense_reimbursement_total: 0,
    currency: 'GBP',
    created_at: '2026-12-14T00:00:00Z',
    updated_at: '2026-12-14T00:00:00Z',
  };

  it('reads the hours again on a draft and keeps bonus and deductions', async () => {
    h.queues.payroll_runs = [{ data: runRow('draft'), error: null }];
    h.queues.payroll_items = [{ data: [itemRow], error: null }];
    h.queues.time_entries = [{ data: tenHourDays('sam', 'Sam', [7, 8, 9, 10, 11]), error: null }];
    await pullHoursAgain('org1', 'r1', [person('sam', 'Sam')], 'UTC');
    const update = h.calls.find((c) => c.table === 'payroll_items' && c.op === 'update')!;
    expect(update.args[0]).toMatchObject({
      regular_hours: 40,
      overtime_hours: 10,
      gross_pay: 40 * 20 + 10 * 30,
      net_pay: 40 * 20 + 10 * 30 + 50 - 10,
    });
    expect(update.filters).toContainEqual(['eq', 'item_id', 'i1']);
  });

  it('does not change a finalised or paid run', async () => {
    h.queues.payroll_runs = [{ data: runRow('finalized'), error: null }];
    h.queues.payroll_items = [{ data: [itemRow], error: null }];
    await expect(pullHoursAgain('org1', 'r1', [person('sam', 'Sam')], 'UTC')).rejects.toThrow(/draft/i);
    expect(h.calls.some((c) => c.op === 'update')).toBe(false);
  });
});

describe('getOrganizationTimeEntries', () => {
  it('reads every page, not only the first 1,000 rows', async () => {
    h.queues.time_entries = [
      { data: Array.from({ length: 1000 }, () => row('sam', 'Sam', '2026-12-07T08:00:00Z', '2026-12-07T09:00:00Z')), error: null },
      { data: [row('sam', 'Sam', '2026-12-08T08:00:00Z', null)], error: null },
    ];
    const all = await getOrganizationTimeEntries('org1');
    expect(all).toHaveLength(1001);
    const ranges = h.calls.map((c) => c.filters.find((f) => f[0] === 'range'));
    expect(ranges).toEqual([['range', 0, 999], ['range', 1000, 1999]]);
  });
});

// Forgot to clock out (265): the person gave the end of the shift themselves.
// Until the owner or HR approves it, its hours are not paid.
describe('a clock-out that waits for approval', () => {
  const MISSING = { code: 'PGRST205', message: "Could not find the table 'public.hr_clock_out_requests' in the schema cache" };

  it('is not paid while it waits, or after it was declined; an approved one is paid', async () => {
    const approved = row('sam', 'Sam', '2026-12-07T08:00:00Z', '2026-12-07T12:00:00Z');
    const waiting = row('sam', 'Sam', '2026-12-08T08:00:00Z', '2026-12-08T16:00:00Z');
    const declined = row('sam', 'Sam', '2026-12-09T08:00:00Z', '2026-12-09T14:00:00Z');
    h.queues.time_entries = [{ data: [approved, waiting, declined], error: null }];
    h.queues.hr_clock_out_requests = [{
      data: [{ entry_id: waiting.entry_id, status: 'pending' }, { entry_id: declined.entry_id, status: 'declined' }],
      error: null,
    }];
    const items = await buildDraftItemsForRun('org1', day('2026-12-07'), day('2026-12-13'), [person('sam', 'Sam')], 'UTC');
    expect(items[0].regularHours).toBe(4);
    const asked = h.calls.find((c) => c.table === 'hr_clock_out_requests')!;
    expect(asked.filters).toContainEqual(['eq', 'organization_id', 'org1']);
    expect(asked.filters).toContainEqual(['in', 'status', ['pending', 'declined']]);
  });

  it('pays as before while the database is older (265 not run)', async () => {
    h.queues.time_entries = [{ data: tenHourDays('sam', 'Sam', [7]), error: null }];
    h.queues.hr_clock_out_requests = [{ data: null, error: MISSING }];
    const items = await buildDraftItemsForRun('org1', day('2026-12-07'), day('2026-12-13'), [person('sam', 'Sam')], 'UTC');
    expect(items[0].regularHours).toBe(10);
  });

  it('stops with an error when the requests cannot be read, instead of paying hours nobody approved', async () => {
    h.queues.time_entries = [{ data: tenHourDays('sam', 'Sam', [7]), error: null }];
    h.queues.hr_clock_out_requests = [{ data: null, error: { code: '500', message: 'boom' } }];
    await expect(
      buildDraftItemsForRun('org1', day('2026-12-07'), day('2026-12-13'), [person('sam', 'Sam')], 'UTC'),
    ).rejects.toBeTruthy();
  });

  it('is named before a pay run, next to the shifts with no clock-out', async () => {
    const waiting = row('sam', 'Sam', '2026-12-08T08:00:00Z', '2026-12-08T16:00:00Z');
    const declined = row('dana', 'Dana', '2026-12-09T08:00:00Z', '2026-12-09T14:00:00Z');
    h.queues.hr_clock_out_requests = [{
      data: [{ entry_id: waiting.entry_id, status: 'pending' }, { entry_id: declined.entry_id, status: 'declined' }],
      error: null,
    }];
    h.queues.time_entries = [
      { data: [row('priya', 'Priya Nair', '2026-12-10T08:00:00Z', null)], error: null },
      { data: [waiting, declined], error: null },
    ];
    const open = await getOpenShiftsForPeriod('org1', day('2026-12-13'), 'UTC');
    expect(open.map((s) => [s.userName, s.waiting ?? null])).toEqual([
      ['Sam', 'pending'], ['Dana', 'declined'], ['Priya Nair', null],
    ]);
    // The held shifts are read by their ids, and only the ones that started before the period ended.
    const byId = h.calls.filter((c) => c.table === 'time_entries')[1];
    expect(byId.filters).toContainEqual(['in', 'entry_id', [waiting.entry_id, declined.entry_id]]);
    expect(byId.filters.some(([f, column]) => f === 'lt' && column === 'clocked_in_at')).toBe(true);
  });

  it('asks for no shifts by id when nothing waits', async () => {
    h.queues.time_entries = [{ data: [], error: null }];
    await getOpenShiftsForPeriod('org1', day('2026-12-13'), 'UTC');
    expect(h.calls.filter((c) => c.table === 'time_entries')).toHaveLength(1);
  });
});
