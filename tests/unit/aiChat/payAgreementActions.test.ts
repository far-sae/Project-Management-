// Pay, agreements and invoices through the AI page: a pay run for a period
// (the payslips are made from it), an agreement draft, and an invoice draft
// for somebody who is not a lead yet. Each is a plan the person confirms, and
// each is offered only to somebody who may do it by hand.
import { describe, expect, it, vi } from 'vitest';
import { applyItems, type AiServices } from '@/lib/aiChat/apply';
import { dataFor } from '@/lib/aiChat/data';
import { resolvePlan } from '@/lib/aiChat/plan';
import { AGENTS } from '../../../api/_automation/shared/aiChat';
import { outputSchemaOf } from '../../../api/_automation/aiChat';
import { DANA, ORG, SAM, teamCtx, WS } from './fixtures';

const ACTOR = { userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', organizationId: ORG, hr: true };
const RIGHTS = { viewer: false, canDelete: true, owner: true, seesTeamTime: true, canAddIncome: true, canRunPayroll: true };
const ctx = (over: Parameters<typeof teamCtx>[0] = {}) => teamCtx({ rights: RIGHTS, ...over });
const section = (data: ReturnType<typeof dataFor>, name: string) => data.find((s) => s.name === name)?.lines ?? [];

const payRun = { type: 'create_pay_run' as const, period_start: '2026-11-01', period_end: '2026-11-30', pay_date: '2026-12-05', notes: ' November ', person: null as string | null };
const agreement = { type: 'draft_agreement' as const, customer: 'L1', customer_name: null, customer_email: null, agreement_type: 'NDA', title: ' NDA with Acme ', brief: null as string | null };
const BRIEF = 'A mutual NDA for two years. Both sides keep the website plans secret. English law.';
const invoiceLines = [{ description: 'Website design', quantity: 1, price: 1200 }];

describe('the kinds of change', () => {
  it('belong to the agent of their part of the app, in the shape the AI must answer in', () => {
    const kinds = (id: string) => AGENTS.find((a) => a.id === id)?.kinds ?? [];
    expect(kinds('hr')).toContain('create_pay_run');
    expect(kinds('money')).toEqual(expect.arrayContaining(['draft_invoice', 'draft_agreement']));
    // The Social agent's line is the owner's own words (99 characters); every other line stays short.
    for (const agent of AGENTS) expect(agent.line.length).toBeLessThanOrEqual(agent.id === 'social' ? 100 : 70);
    expect(outputSchemaOf('hr').safeParse({ reply: 'x', question: null, actions: [payRun] }).success).toBe(true);
    expect(outputSchemaOf('hr').safeParse({ reply: 'x', question: null, actions: [{ ...payRun, period_end: undefined }] }).success).toBe(false);
    expect(outputSchemaOf('money').safeParse({ reply: 'x', question: null, actions: [
      agreement,
      { type: 'draft_invoice', customer: null, customer_name: 'Elena Rossi', customer_email: 'elena@northwind.example', currency: null, notes: null, lines: invoiceLines },
    ] }).success).toBe(true);
  });
});

describe('what the AI is told', () => {
  it('whether the person may make a pay run', () => {
    expect(section(dataFor('hr', ctx()), 'you_may')).toContain('You may make a pay run (the payslips are made from it).');
    expect(section(dataFor('hr', ctx({ rights: { ...RIGHTS, owner: false, canRunPayroll: false } })), 'you_may')).toContain('You may not make a pay run.');
  });
});

describe('HR: a pay run', () => {
  it('is made as a draft for a period, with the pay day and a note', async () => {
    const plan = resolvePlan('hr', [payRun], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'create_pay_run', periodStart: '2026-11-01', periodEnd: '2026-11-30', payDay: '2026-12-05', notes: 'November', timeZone: 'Europe/London', currency: 'GBP' });
    expect(plan.items[0].head).toBe('New pay run (draft): Sun 1 Nov to Mon 30 Nov');
    expect(plan.items[0].details).toEqual(['Pay day: Sat 5 Dec', 'The hours of everybody on the payroll are added up. Nobody is paid until you check it and finish it on the Payroll page.', 'Note: November']);
    const createPayRun = vi.fn(async () => ({ runId: 'run-1', people: 4 }));
    const [result] = await applyItems(plan.items, ACTOR, { createPayRun } as unknown as AiServices);
    expect(createPayRun).toHaveBeenCalledWith(ORG, SAM.userId, 'Sam', {
      periodStart: new Date('2026-11-01'), periodEnd: new Date('2026-11-30'), payDate: new Date('2026-12-05'), notes: 'November', timeZone: 'Europe/London', currency: 'GBP',
      onlyUserId: null,
    });
    expect(result).toMatchObject({ ok: true, message: 'Pay run saved as a draft for 4 people. Check it on the Payroll page, then finish it to make the payslips.', link: { to: '/payroll', label: 'Open payroll' } });
  });

  it('is made for one person when a payslip for that person is asked for', async () => {
    // U2 is Dana in the team the tests use.
    const plan = resolvePlan('hr', [{ ...payRun, person: 'U2', notes: null }], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'create_pay_run', personId: DANA.userId, personName: 'Dana' });
    expect(plan.items[0].head).toBe('New pay run (draft) for Dana: Sun 1 Nov to Mon 30 Nov');
    expect(plan.items[0].details).toEqual([
      'Pay day: Sat 5 Dec',
      'Only Dana is in it. Their hours are added up. Nobody is paid until you check it and finish it on the Payroll page: the payslip is made then.',
    ]);
    const createPayRun = vi.fn(async () => ({ runId: 'run-2', people: 1 }));
    const [result] = await applyItems(plan.items, ACTOR, { createPayRun } as unknown as AiServices);
    expect(createPayRun.mock.calls[0][3]).toMatchObject({ onlyUserId: DANA.userId });
    expect(result).toMatchObject({ ok: true, message: 'Pay run saved as a draft for Dana. Check it on the Payroll page, then finish it to make the payslip.', link: { to: '/payroll', label: 'Open payroll' } });
  });

  it('is left out when the person it is for cannot be found', () => {
    expect(resolvePlan('hr', [{ ...payRun, person: 'U99' }], ctx()).notes).toEqual(['A pay run was left out: the person it is for could not be found.']);
  });

  it('tells the AI who is on the team, so it can point at one person', () => {
    expect(section(dataFor('hr', ctx()), 'people')).toEqual(expect.arrayContaining([expect.stringContaining('U2 Dana')]));
    expect(dataFor('hr', ctx({ rights: { ...RIGHTS, owner: false, canRunPayroll: false } })).some((s) => s.name === 'people')).toBe(false);
    expect(outputSchemaOf('hr').safeParse({ reply: 'x', question: null, actions: [{ ...payRun, person: 'U2' }] }).success).toBe(true);
  });

  it('is only for somebody who runs the payroll', () => {
    const member = resolvePlan('hr', [payRun], ctx({ rights: { ...RIGHTS, owner: false, canRunPayroll: false } }));
    expect(member.items).toEqual([]);
    expect(member.notes).toEqual(['Only the people who run the payroll can make a pay run, so that was left out.']);
  });

  it('needs a period that is real: the end not before the start, and not longer than 62 days', () => {
    expect(resolvePlan('hr', [{ ...payRun, period_end: '2026-10-31' }], ctx()).notes).toEqual(['A pay run was left out: its period must end on or after the day it starts.']);
    expect(resolvePlan('hr', [{ ...payRun, period_end: '2027-02-01' }], ctx()).notes).toEqual(['A pay run was left out: a pay period can be 62 days at most.']);
    expect(resolvePlan('hr', [{ ...payRun, period_start: 'soon' }], ctx()).items).toEqual([]);
    // No pay day and no note are fine.
    const bare = resolvePlan('hr', [{ ...payRun, pay_date: null, notes: null }], ctx());
    expect(bare.items[0]).toMatchObject({ payDay: null, notes: '' });
    expect(bare.items[0].details[0]).toBe('The hours of everybody on the payroll are added up. Nobody is paid until you check it and finish it on the Payroll page.');
  });

  it('says so in plain words when nobody is on the payroll yet', async () => {
    const plan = resolvePlan('hr', [payRun], ctx());
    const createPayRun = vi.fn(async () => { throw new Error('NO_EMPLOYEES'); });
    const [result] = await applyItems(plan.items, ACTOR, { createPayRun } as unknown as AiServices);
    expect(result.ok).toBe(false);
  });
});

describe('money: an agreement draft', () => {
  it('is made for a lead, with its kind and title, and never sent', async () => {
    const plan = resolvePlan('money', [agreement], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'draft_agreement', workspaceId: WS, customerName: 'Priya Nair', customerEmail: 'priya@acme.example', agreementType: 'NDA', title: 'NDA with Acme' });
    expect(plan.items[0].head).toBe('New agreement draft for “Priya Nair” (not sent)');
    expect(plan.items[0].details).toEqual(['NDA: NDA with Acme', 'Saved as a draft. You write or check the text, then send it for signing yourself.']);
    const draftAgreement = vi.fn(async () => ({ id: 'ag-1' }));
    const [result] = await applyItems(plan.items, ACTOR, { draftAgreement } as unknown as AiServices);
    expect(draftAgreement).toHaveBeenCalledWith(WS, { name: 'Priya Nair', email: 'priya@acme.example' }, { type: 'NDA', title: 'NDA with Acme', brief: '' });
    expect(result).toMatchObject({ ok: true, message: 'Agreement saved as a draft. It was not sent. Open it to write the text, by hand or with “Draft with AI”.', link: { to: '/crm/agreements/ag-1/edit', label: 'Open the agreement' } });
  });

  it('has its text written by the agreement writer when the person said what it must cover', async () => {
    const plan = resolvePlan('money', [{ ...agreement, brief: `  ${BRIEF}  ` }], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'draft_agreement', brief: BRIEF });
    expect(plan.items[0].details).toEqual([
      'NDA: NDA with Acme',
      `The text is written by AI from what you asked for: “${BRIEF}”`,
      'Writing it uses credits (one AI document). It is saved as a draft: read it before you send it for signing yourself.',
    ]);
    const draftAgreement = vi.fn(async () => ({ id: 'ag-1', written: true, problem: null }));
    const [result] = await applyItems(plan.items, ACTOR, { draftAgreement } as unknown as AiServices);
    expect(draftAgreement).toHaveBeenCalledWith(WS, { name: 'Priya Nair', email: 'priya@acme.example' }, { type: 'NDA', title: 'NDA with Acme', brief: BRIEF });
    expect(result).toMatchObject({ ok: true, message: 'Agreement written and saved as a draft. It was not sent. Read it, then send it for signing yourself.', link: { to: '/crm/agreements/ag-1/edit', label: 'Open the agreement' } });
  });

  it('keeps the draft and says why when the text could not be written', async () => {
    const plan = resolvePlan('money', [{ ...agreement, brief: BRIEF }], ctx());
    const draftAgreement = vi.fn(async () => ({ id: 'ag-1', written: false, problem: 'Your team is out of credits. Top up to continue.' }));
    const [result] = await applyItems(plan.items, ACTOR, { draftAgreement } as unknown as AiServices);
    expect(result).toMatchObject({
      ok: true,
      message: 'Agreement saved as a draft, but its text was not written: Your team is out of credits. Top up to continue. Open it to write the text, by hand or with “Draft with AI”.',
      link: { to: '/crm/agreements/ag-1/edit', label: 'Open the agreement' },
    });
  });

  it('leaves the text to the person when what was asked for is too short to write from', () => {
    const plan = resolvePlan('money', [{ ...agreement, brief: 'an NDA' }], ctx());
    expect(plan.items[0]).toMatchObject({ brief: '' });
    expect(plan.items[0].details).toEqual(['NDA: NDA with Acme', 'Saved as a draft. You write or check the text, then send it for signing yourself.']);
  });

  it('is made for somebody who is not a lead, from a name and an email', () => {
    const plan = resolvePlan('money', [{ ...agreement, customer: null, customer_name: 'Elena Rossi', customer_email: ' Elena@Northwind.example ', agreement_type: 'made up', title: null }], ctx());
    expect(plan.items[0]).toMatchObject({ customerName: 'Elena Rossi', customerEmail: 'elena@northwind.example', agreementType: 'Agreement', title: '' });
    expect(plan.items[0].details[0]).toBe('Agreement');
  });

  it('is left out without somebody to make it for', () => {
    expect(resolvePlan('money', [{ ...agreement, customer: 'L2' }], ctx()).notes).toEqual(['Tom Okafor has no email, so no agreement was drafted for them.']);
    expect(resolvePlan('money', [{ ...agreement, customer: 'L9' }], ctx()).notes).toEqual(['An agreement was left out: its customer could not be found.']);
    expect(resolvePlan('money', [{ ...agreement, customer: null, customer_name: 'Elena Rossi', customer_email: 'not an email' }], ctx()).notes).toEqual(['An agreement was left out: its customer could not be found.']);
  });
});

describe('money: an invoice draft for somebody who is not a lead', () => {
  const invoice = { type: 'draft_invoice' as const, customer: null, customer_name: 'Elena Rossi', customer_email: 'elena@northwind.example', currency: null, notes: null, lines: invoiceLines };

  it('is made from a name and an email', () => {
    const plan = resolvePlan('money', [invoice], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'draft_invoice', customerName: 'Elena Rossi', customerEmail: 'elena@northwind.example' });
    expect(plan.items[0].head).toBe('New invoice draft for “Elena Rossi” (not sent)');
  });

  it('still goes by the lead when one is named', () => {
    const plan = resolvePlan('money', [{ ...invoice, customer: 'L1' }], ctx());
    expect(plan.items[0]).toMatchObject({ customerName: 'Priya Nair', customerEmail: 'priya@acme.example' });
  });

  it('is left out when there is no lead and no email to send it to', () => {
    expect(resolvePlan('money', [{ ...invoice, customer_email: null }], ctx()).notes).toEqual(['An invoice was left out: its customer could not be found.']);
  });
});
