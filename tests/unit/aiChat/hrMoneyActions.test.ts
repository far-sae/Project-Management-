// HR and money through the AI page, and finishing a follow-up: the people
// who run the team decide leave, write down an expense or money that came in,
// and tick off a follow-up by asking for it. Each is offered only to somebody
// who may do it by hand.
import { describe, expect, it, vi } from 'vitest';
import { applyItems, type AiServices } from '@/lib/aiChat/apply';
import { dataFor } from '@/lib/aiChat/data';
import { resolvePlan } from '@/lib/aiChat/plan';
import { AGENTS } from '../../../api/_automation/shared/aiChat';
import { outputSchemaOf } from '../../../api/_automation/aiChat';
import { DANA, ORG, SAM, teamCtx, WS } from './fixtures';

const ACTOR = { userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', organizationId: ORG, hr: true };
const RIGHTS = { viewer: false, canDelete: true, owner: true, seesTeamTime: true, canAddIncome: true };
const ctx = (over: Parameters<typeof teamCtx>[0] = {}) => teamCtx({
  rights: RIGHTS,
  followUps: [
    { ref: 'F1', id: 'f-call', title: 'Call back', dueDay: '2026-12-08', contactId: 'c-priya', done: false },
    { ref: 'F2', id: 'f-quote', title: 'Send the quote', dueDay: null, contactId: null, done: true },
  ],
  leave: [
    { ref: 'V1', id: 'lv-dana', userId: DANA.userId, name: 'Dana', leaveType: 'annual', startDate: '2026-12-21', endDate: '2026-12-24', days: 4, status: 'pending' },
    { ref: 'V2', id: 'lv-sam', userId: SAM.userId, name: 'Sam', leaveType: 'sick', startDate: '2026-12-01', endDate: '2026-12-01', days: 1, status: 'approved' },
  ],
  ...over,
});
const section = (data: ReturnType<typeof dataFor>, name: string) => data.find((s) => s.name === name)?.lines ?? [];

describe('the kinds of change', () => {
  it('belong to the agent of their part of the app, in the shape the AI must answer in', () => {
    const kinds = (id: string) => AGENTS.find((a) => a.id === id)?.kinds ?? [];
    expect(kinds('sales')).toContain('complete_follow_up');
    expect(kinds('hr')).toEqual(expect.arrayContaining(['leave_request', 'decide_leave']));
    expect(kinds('money')).toEqual(expect.arrayContaining(['draft_invoice', 'add_expense', 'add_income']));
    expect(outputSchemaOf('hr').safeParse({ reply: 'x', question: null, actions: [{ type: 'decide_leave', leave: 'V1', decision: 'approved', note: null }] }).success).toBe(true);
    expect(outputSchemaOf('hr').safeParse({ reply: 'x', question: null, actions: [{ type: 'decide_leave', leave: 'V1', decision: 'maybe', note: null }] }).success).toBe(false);
    expect(outputSchemaOf('money').safeParse({ reply: 'x', question: null, actions: [
      { type: 'add_expense', title: 'Train to Leeds', amount: 48.5, currency: null, date: null, category: 'Travel', vendor: null },
      { type: 'add_income', title: 'Website deposit', payer: 'Kestrel Gym', amount: 2400, currency: 'GBP', date: '2026-12-04', method: null, reference: null },
    ] }).success).toBe(true);
    expect(outputSchemaOf('sales').safeParse({ reply: 'x', question: null, actions: [{ type: 'complete_follow_up', follow_up: 'F1' }] }).success).toBe(true);
  });
});

describe('what the AI is told', () => {
  it('names each open follow-up and each leave request, so it can point at one', () => {
    expect(section(dataFor('sales', ctx()), 'follow_ups')).toEqual(['F1 Call back | due 2026-12-08 | lead L1 | open', 'F2 Send the quote | due none | done']);
    expect(section(dataFor('hr', ctx()), 'leave')).toEqual(['V1 Dana | annual | 2026-12-21 to 2026-12-24 | 4 days | pending', 'V2 Sam | sick | 2026-12-01 | 1 day | approved']);
    expect(section(dataFor('hr', ctx()), 'you_may')).toEqual(['You may approve or decline the leave of the team.', 'You may not make a pay run.']);
    expect(section(dataFor('hr', ctx({ rights: { ...RIGHTS, owner: false, seesTeamTime: false } })), 'you_may')).toEqual(['You may not decide leave: you see only your own.', 'You may not make a pay run.']);
    expect(section(dataFor('money', ctx()), 'you_may')).toEqual(['You may write down money that came in.']);
  });
});

describe('sales: finish a follow-up', () => {
  it('ticks off one that is open', async () => {
    const plan = resolvePlan('sales', [{ type: 'complete_follow_up', follow_up: 'F1' }], ctx());
    expect(plan.items[0]).toMatchObject({ kind: 'complete_follow_up', followUpId: 'f-call', title: 'Call back' });
    expect(plan.items[0].head).toBe('Follow-up done: “Call back”');
    const completeFollowUp = vi.fn(async () => ({}));
    const [result] = await applyItems(plan.items, ACTOR, { completeFollowUp } as unknown as AiServices);
    expect(completeFollowUp).toHaveBeenCalledWith('f-call');
    expect(result).toMatchObject({ ok: true, message: 'Done.', link: { to: '/crm/tasks', label: 'Open follow-ups' } });
  });

  it('leaves out one that is done already, and one that is not there', () => {
    expect(resolvePlan('sales', [{ type: 'complete_follow_up', follow_up: 'F2' }], ctx()).items).toEqual([]);
    expect(resolvePlan('sales', [{ type: 'complete_follow_up', follow_up: 'F9' }], ctx()).notes).toEqual(['A change was left out: its follow-up could not be found.']);
  });
});

describe('HR: decide a leave request', () => {
  it('approves or declines one that waits, with a note', async () => {
    const plan = resolvePlan('hr', [{ type: 'decide_leave', leave: 'V1', decision: 'approved', note: ' Enjoy ' }], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'decide_leave', leaveId: 'lv-dana', personName: 'Dana', decision: 'approved', note: 'Enjoy' });
    expect(plan.items[0].head).toBe('Approve leave: Dana');
    expect(plan.items[0].details).toEqual(['Annual leave, Mon 21 Dec to Thu 24 Dec (4 days)', 'Note: Enjoy']);
    const decideLeave = vi.fn(async () => ({}));
    const [result] = await applyItems(plan.items, ACTOR, { decideLeave } as unknown as AiServices);
    expect(decideLeave).toHaveBeenCalledWith('lv-dana', 'approved', SAM.userId, 'Enjoy');
    expect(result).toMatchObject({ ok: true, message: 'Approved.', link: { to: '/hr?tab=leave', label: 'Open leave' } });

    const no = resolvePlan('hr', [{ type: 'decide_leave', leave: 'V1', decision: 'rejected', note: null }], ctx());
    expect(no.items[0].head).toBe('Decline leave: Dana');
    expect(no.items[0]).toMatchObject({ decision: 'rejected', note: '' });
  });

  it('is only for somebody who looks after the team’s leave, and never for one’s own request', () => {
    const member = resolvePlan('hr', [{ type: 'decide_leave', leave: 'V1', decision: 'approved', note: null }], ctx({ rights: { ...RIGHTS, owner: false, seesTeamTime: false } }));
    expect(member.items).toEqual([]);
    expect(member.notes).toEqual(['Only the people who look after leave can approve or decline it, so that was left out.']);
    const own = ctx({ me: DANA, rights: { ...RIGHTS, owner: false } });
    expect(resolvePlan('hr', [{ type: 'decide_leave', leave: 'V1', decision: 'approved', note: null }], own).notes).toEqual(['You cannot decide your own leave, so that was left out.']);
  });

  it('leaves out a request that was decided already', () => {
    expect(resolvePlan('hr', [{ type: 'decide_leave', leave: 'V2', decision: 'rejected', note: null }], ctx()).notes).toEqual(['The leave of Sam is approved already, so that was left out.']);
  });
});

describe('money: an expense and money that came in', () => {
  it('writes down an expense of the person, today unless another day is said, in the team’s currency unless one is named', async () => {
    const plan = resolvePlan('money', [{ type: 'add_expense', title: ' Train to Leeds ', amount: 48.5, currency: null, date: null, category: 'Travel', vendor: 'Northern Rail' }], ctx());
    expect(plan.items[0]).toMatchObject({ kind: 'add_expense', title: 'Train to Leeds', amount: 48.5, currency: 'GBP', day: '2026-12-07', category: 'Travel', vendor: 'Northern Rail' });
    expect(plan.items[0].head).toBe('New expense: “Train to Leeds”');
    expect(plan.items[0].details).toEqual(['48.50 GBP', 'Mon 7 Dec', 'Travel', 'Northern Rail']);
    const createExpense = vi.fn(async () => ({}));
    const [result] = await applyItems(plan.items, ACTOR, { createExpense } as unknown as AiServices);
    expect(createExpense).toHaveBeenCalledWith(ORG, SAM.userId, 'Sam', { title: 'Train to Leeds', amount: 48.5, currency: 'GBP', category: 'Travel', vendor: 'Northern Rail', incurredOn: new Date(2026, 11, 7, 12, 0, 0) });
    expect(result).toMatchObject({ ok: true, message: 'Made.', link: { to: '/expenses', label: 'Open expenses' } });
  });

  it('leaves out an expense without a name or with an amount that is not one', () => {
    expect(resolvePlan('money', [{ type: 'add_expense', title: ' ', amount: 10, currency: null, date: null, category: null, vendor: null }], ctx()).items).toEqual([]);
    expect(resolvePlan('money', [{ type: 'add_expense', title: 'Taxi', amount: 0, currency: null, date: null, category: null, vendor: null }], ctx()).notes).toEqual(['“Taxi” was left out: it needs an amount above nothing.']);
  });

  it('writes down money that came in, for somebody who looks after the team’s income', async () => {
    const raw = { type: 'add_income' as const, title: 'Website deposit', payer: 'Kestrel Gym', amount: 2400, currency: 'usd', date: '2026-12-04', method: 'Bank transfer', reference: null };
    const plan = resolvePlan('money', [raw], ctx());
    expect(plan.items[0]).toMatchObject({ kind: 'add_income', workspaceId: WS, title: 'Website deposit', payer: 'Kestrel Gym', amount: 2400, currency: 'USD', day: '2026-12-04', method: 'Bank transfer', reference: '' });
    expect(plan.items[0].head).toBe('Money in: “Website deposit”');
    const createIncome = vi.fn(async () => ({}));
    await applyItems(plan.items, ACTOR, { createIncome } as unknown as AiServices);
    expect(createIncome).toHaveBeenCalledWith({ organizationId: ORG, workspaceId: WS, title: 'Website deposit', payer: 'Kestrel Gym', amount: 2400, currency: 'USD', receivedOn: '2026-12-04', method: 'Bank transfer', reference: null, notes: null });

    const member = resolvePlan('money', [raw], ctx({ rights: { ...RIGHTS, owner: false, canAddIncome: false } }));
    expect(member.items).toEqual([]);
    expect(member.notes).toEqual(['Income is not open for you, so “Website deposit” was left out.']);
  });
});
