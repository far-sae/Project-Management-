// More of the CRM, the money and the rest through the AI page: a company, a
// call written down, a quote from a deal, a payment on an invoice, a post for
// social media as a draft, and the team's HR documents to answer from.
// Nothing here sends, posts or pays; a payment makes a receipt that cannot be
// taken back, so it starts unticked.
import { describe, expect, it, vi } from 'vitest';
import { applyItems, type AiServices } from '@/lib/aiChat/apply';
import { dataFor } from '@/lib/aiChat/data';
import { resolvePlan } from '@/lib/aiChat/plan';
import { readFor, type ReadEnv, type Readers } from '@/lib/aiChat/read';
import { AGENTS, CAREFUL_KINDS } from '../../../api/_automation/shared/aiChat';
import { outputSchemaOf } from '../../../api/_automation/aiChat';
import { DANA, ORG, SAM, TOM, teamCtx, WS } from './fixtures';

const ACTOR = { userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', organizationId: ORG, hr: true };
const RIGHTS = { viewer: false, canDelete: true, owner: true, admin: true, seesTeamTime: true, canRecordPayment: true, canPostSocial: true, seesHrPeople: true };
const INVOICES = [
  { id: 'inv-12', revision: 3, number: 'INV-0012', customer: 'Acme', status: 'Issued', currency: 'GBP', totalMinor: 120000, paidMinor: 20000, issueDate: '2026-11-01', dueDate: '2026-11-15' },
  { id: 'inv-13', revision: 1, number: 'INV-0013', customer: 'Kestrel Gym', status: 'Draft', currency: 'GBP', totalMinor: 50000, paidMinor: 0, issueDate: '2026-12-01', dueDate: '2026-12-15' },
  { id: 'inv-14', revision: 5, number: 'INV-0014', customer: 'Kestrel Gym', status: 'Paid', currency: 'GBP', totalMinor: 30000, paidMinor: 30000, issueDate: '2026-10-01', dueDate: '2026-10-15' },
];
const ctx = (over: Parameters<typeof teamCtx>[0] = {}) => {
  const base = teamCtx({
    companies: [{ id: 'co-acme', name: 'Acme' }, { id: 'co-kestrel', name: 'Kestrel Gym' }],
    invoices: INVOICES,
    ...over,
  });
  return { ...base, rights: { ...RIGHTS, ...(over.rights ?? {}) } };
};
const section = (data: ReturnType<typeof dataFor>, name: string) => data.find((s) => s.name === name)?.lines ?? [];

const newCompany = { type: 'create_company' as const, name: ' Harbour Dental ', website: 'harbourdental.example', email: 'Hello@HarbourDental.example', phone: '020 7946 0958', industry: 'Dentist' };
const call = { type: 'log_call' as const, lead: 'L1', summary: ' Wants the proposal by Friday. ', outcome: 'connected' as const, date: null as string | null };
const quote = { type: 'draft_quote' as const, deal: 'D1', title: null as string | null };
const payment = { type: 'record_payment' as const, invoice: 'inv-0012', amount: 500 as number | null, date: '2026-12-04' as string | null, method: null as string | null, reference: 'BACS 4471' as string | null };
const post = { type: 'draft_social_post' as const, title: 'Winter offer', text: ' Our winter offer is here: 20% off a new website until January. ' };

describe('the kinds of change', () => {
  it('belong to the agent of their part of the app, in the shape the AI must answer in', () => {
    const kinds = (id: string) => AGENTS.find((a) => a.id === id)?.kinds ?? [];
    expect(kinds('sales')).toEqual(expect.arrayContaining(['create_company', 'log_call', 'draft_quote']));
    expect(kinds('money')).toContain('record_payment');
    // A post for social media is the Social agent's now, not the Email agent's.
    expect(kinds('social')).toContain('draft_social_post');
    expect(kinds('email')).not.toContain('draft_social_post');
    expect(outputSchemaOf('sales').safeParse({ reply: 'x', question: null, actions: [newCompany, call, quote] }).success).toBe(true);
    expect(outputSchemaOf('sales').safeParse({ reply: 'x', question: null, actions: [{ ...call, outcome: 'shouted' }] }).success).toBe(false);
    expect(outputSchemaOf('money').safeParse({ reply: 'x', question: null, actions: [payment, { ...payment, amount: null }] }).success).toBe(true);
    expect(outputSchemaOf('social').safeParse({ reply: 'x', question: null, actions: [post] }).success).toBe(true);
  });

  it('a payment is never recorded by "Yes" alone: its receipt cannot be taken back', () => {
    expect(CAREFUL_KINDS).toContain('record_payment');
  });
});

describe('what the AI is told', () => {
  it('the companies that are in the CRM, so it does not add one twice', () => {
    expect(section(dataFor('sales', ctx()), 'companies')).toEqual(['Acme', 'Kestrel Gym']);
  });

  it('whether the person may record payments, and may draft posts for social media', () => {
    expect(section(dataFor('money', ctx()), 'you_may')).toContain('You may record a payment on an invoice.');
    expect(section(dataFor('money', ctx({ rights: { ...RIGHTS, canRecordPayment: false } })), 'you_may')).not.toContain('You may record a payment on an invoice.');
    expect(section(dataFor('social', ctx()), 'you_may')).toEqual(['You may make posts for social media and put them on the calendar.']);
    expect(section(dataFor('social', ctx({ rights: { ...RIGHTS, canPostSocial: false } })), 'you_may')).toEqual(['You may not make posts for social media.']);
    expect(dataFor('email', ctx()).some((s) => s.name === 'you_may')).toBe(false);
  });

  it('the documents of the team, for somebody who sees the people in HR', () => {
    const documents = [
      { userId: DANA.userId, name: 'Dana', category: 'Contract', title: 'Employment contract', expiresOn: null },
      { userId: TOM.userId, name: 'Tom Okafor', category: 'ID', title: 'Passport', expiresOn: '2027-01-31' },
    ];
    const data = dataFor('hr', ctx({ documents }));
    expect(section(data, 'documents')).toEqual([
      'Dana | Contract | Employment contract | no end date',
      'Tom Okafor | ID | Passport | runs out 2027-01-31',
    ]);
    expect(dataFor('hr', ctx({ documents, rights: { ...RIGHTS, owner: false, seesHrPeople: false } })).some((s) => s.name === 'documents')).toBe(false);
    expect(section(dataFor('hr', ctx({ documents: [] })), 'documents')).toEqual(['No documents yet.']);
  });
});

describe('reading for the agents', () => {
  const env = (over: Partial<ReadEnv> = {}): ReadEnv => ({
    organizationId: ORG, organizationName: 'Northwind Studio', workspaceId: WS, me: SAM, timeZone: 'Europe/London', now: new Date('2026-12-07T10:00:00Z'),
    rights: RIGHTS, admin: true, focusProjectId: null, open: { projects: true, crm: true, email: true, invoices: true },
    people: [{ ...SAM, role: 'owner' }, { ...DANA, role: 'member' }, { ...TOM, role: 'admin' }], currency: 'GBP', teamOwnerId: SAM.userId, companyTimeZone: 'Europe/London',
    ...over,
  });
  const readers = (over: Partial<Readers> = {}): Readers => ({
    workspaces: async () => [{ workspaceId: WS, name: 'Studio' }],
    projects: async () => [{ projectId: 'p-web', name: 'Website launch', workspaceId: WS, ownerId: TOM.userId, members: [{ userId: DANA.userId, displayName: 'Dana', email: DANA.email, role: 'admin' }] }],
    tasks: async () => [], plan: async () => null,
    leads: async () => [], companies: async () => [{ id: 'co-acme', name: 'Acme' }],
    stages: async () => [], deals: async () => [{ id: 'd-site', name: 'Acme website', value: 5000, currency: 'GBP', stageId: 'st', status: 'open', contactId: null, companyId: 'co-acme', workspaceId: WS, updatedAt: new Date('2026-12-01T10:00:00Z') }],
    followUps: async () => [], templates: async () => [], campaigns: async () => [], leave: async () => [], hours: async () => [],
    invoices: async () => [{ id: 'inv-12', revision: 3, number: 'INV-0012', customer: { name: 'Acme' }, clientId: 'cl-1', status: 'Issued', currency: 'GBP', totalMinor: 120000, payments: [{ amountMinor: 20000 }], issueDate: '2026-11-01', dueDate: '2026-11-15' }],
    documents: async () => [{ userId: DANA.userId, title: 'Employment contract', category: 'contract', fileName: 'contract.pdf', expiresOn: null }],
    ...over,
  });

  it('keeps each person’s role in the team, who owns it, and who may add people to a project', async () => {
    const read = await readFor('projects', env({ me: DANA, rights: { ...RIGHTS, owner: false, admin: false }, admin: false }), () => {}, readers());
    expect(read.people.find((p) => p.userId === TOM.userId)).toMatchObject({ teamRole: 'admin' });
    expect(read.people.find((p) => p.userId === SAM.userId)).toMatchObject({ teamRole: 'owner' });
    expect(read.teamOwnerId).toBe(SAM.userId);
    // Dana is an admin of this project: she may add people to it, though she does not run it.
    expect(read.projects[0]).toMatchObject({ canManage: false, canAddPeople: true });
  });

  it('keeps the companies, each deal’s company, and what a payment needs of an invoice', async () => {
    const sales = await readFor('sales', env(), () => {}, readers());
    expect(sales.companies).toEqual([{ id: 'co-acme', name: 'Acme' }]);
    expect(sales.deals[0]).toMatchObject({ companyId: 'co-acme' });
    const money = await readFor('money', env(), () => {}, readers());
    expect(money.invoices[0]).toMatchObject({ id: 'inv-12', revision: 3, number: 'INV-0012', paidMinor: 20000 });
    expect(money.companyTimeZone).toBe('Europe/London');
  });

  it('reads the documents only for somebody who sees the people in HR', async () => {
    const documents = vi.fn(async () => [{ userId: DANA.userId, title: '', category: 'id', fileName: 'passport.pdf', expiresOn: '2027-01-31' }]);
    const hr = await readFor('hr', env(), () => {}, readers({ documents }));
    expect(hr.documents).toEqual([{ userId: DANA.userId, name: 'Dana', category: 'ID', title: 'passport.pdf', expiresOn: '2027-01-31' }]);
    const closed = vi.fn(async () => []);
    const mine = await readFor('hr', env({ rights: { ...RIGHTS, owner: false, seesHrPeople: false } }), () => {}, readers({ documents: closed }));
    expect(closed).not.toHaveBeenCalled();
    expect(mine.documents).toBeUndefined();
  });
});

describe('sales: a company', () => {
  it('is added with what is known about it', async () => {
    const plan = resolvePlan('sales', [newCompany], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'create_company', workspaceId: WS, name: 'Harbour Dental', website: 'harbourdental.example', email: 'hello@harbourdental.example', phone: '020 7946 0958', industry: 'Dentist' });
    expect(plan.items[0].head).toBe('New company: “Harbour Dental”');
    expect(plan.items[0].details).toEqual(['harbourdental.example', 'hello@harbourdental.example', '020 7946 0958', 'Dentist']);
    const createCompany = vi.fn(async () => ({ id: 'co-new' }));
    const [result] = await applyItems(plan.items, ACTOR, { createCompany } as unknown as AiServices);
    expect(createCompany).toHaveBeenCalledWith({ organizationId: ORG, workspaceId: WS, name: 'Harbour Dental', website: 'harbourdental.example', email: 'hello@harbourdental.example', phone: '020 7946 0958', industry: 'Dentist' }, SAM.userId);
    expect(result).toMatchObject({ ok: true, message: 'Made.', link: { to: '/crm/companies/co-new', label: 'Open the company' } });
  });

  it('is left out when it is there already (however it is written), has no name, or its email is not one', () => {
    expect(resolvePlan('sales', [{ ...newCompany, name: ' kestrel  gym ' }], ctx()).notes).toEqual(['The company “kestrel gym” is in the CRM already, so it was left out.']);
    expect(resolvePlan('sales', [{ ...newCompany, name: ' ' }], ctx()).notes).toEqual(['A new company without a name was left out.']);
    const plan = resolvePlan('sales', [{ ...newCompany, email: 'not an email', website: null, phone: null, industry: null }], ctx());
    expect(plan.items[0]).toMatchObject({ email: '', website: '' });
    expect(plan.items[0].details).toEqual([]);
  });
});

describe('sales: a call written down', () => {
  it('goes on the lead’s timeline with how it went, now unless a day is said', async () => {
    const plan = resolvePlan('sales', [call], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'log_call', leadId: 'c-priya', leadName: 'Priya Nair', workspaceId: WS, description: 'Spoke to them. Wants the proposal by Friday.', outcome: 'connected', day: null });
    expect(plan.items[0].head).toBe('Log a call with Priya Nair');
    expect(plan.items[0].details).toEqual(['Today', 'Spoke to them. Wants the proposal by Friday.']);
    const logCall = vi.fn(async () => undefined);
    const [result] = await applyItems(plan.items, ACTOR, { logCall } as unknown as AiServices);
    expect(logCall).toHaveBeenCalledWith({ organizationId: ORG, workspaceId: WS, contactId: 'c-priya', description: 'Spoke to them. Wants the proposal by Friday.', outcome: 'connected', occurredAt: null }, SAM.userId);
    expect(result).toMatchObject({ ok: true, message: 'Made.', link: { to: '/crm/contacts/c-priya', label: 'Open the lead' } });
  });

  it('can be for a day that has passed, at noon of that day', async () => {
    const plan = resolvePlan('sales', [{ ...call, outcome: 'no_answer', summary: '', date: '2026-12-03' }], ctx());
    expect(plan.items[0]).toMatchObject({ description: 'No answer.', outcome: 'no_answer', day: '2026-12-03' });
    expect(plan.items[0].details).toEqual(['Thu 3 Dec', 'No answer.']);
    const logCall = vi.fn(async () => undefined);
    await applyItems(plan.items, ACTOR, { logCall } as unknown as AiServices);
    expect(logCall.mock.calls[0][0]).toMatchObject({ occurredAt: new Date(2026, 11, 3, 12, 0, 0) });
  });

  it('is left out for a day that has not come, a lead that is not found, or nothing to write down', () => {
    expect(resolvePlan('sales', [{ ...call, date: '2026-12-20' }], ctx()).notes).toEqual(['A call cannot be written down for a day that has not come yet, so it was left out.']);
    expect(resolvePlan('sales', [{ ...call, lead: 'L9' }], ctx()).notes).toEqual(['A call was left out: its lead could not be found.']);
    expect(resolvePlan('sales', [{ ...call, summary: ' ', outcome: null }], ctx()).notes).toEqual(['The call with Priya Nair was left out: it needs how it went, or a few words about it.']);
  });
});

describe('sales: a quote from a deal', () => {
  it('is saved as a draft for the deal’s company, and never sent', async () => {
    const deals = [{ ...teamCtx().deals[0], companyId: 'co-acme' }];
    const plan = resolvePlan('sales', [{ ...quote, title: ' Website quote ' }], ctx({ deals }));
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'draft_quote', workspaceId: WS, dealId: 'd-site', dealName: 'Acme website', customerName: 'Acme', title: 'Website quote', currency: 'GBP' });
    expect(plan.items[0].head).toBe('New quote draft for “Acme” (not sent)');
    expect(plan.items[0].details).toEqual(['From the deal “Acme website”: 5000.00 GBP', 'Saved as a draft with the deal’s price lines. You check it and send it yourself.']);
    const draftQuote = vi.fn(async () => ({ id: 'ag-7' }));
    const [result] = await applyItems(plan.items, ACTOR, { draftQuote } as unknown as AiServices);
    expect(draftQuote).toHaveBeenCalledWith(WS, 'd-site', { title: 'Website quote', currency: 'GBP' });
    expect(result).toMatchObject({ ok: true, message: 'Quote saved as a draft. It was not sent.', link: { to: '/crm/agreements/ag-7/edit', label: 'Open the quote' } });
  });

  it('is for the deal’s lead when the deal has no company', () => {
    const plan = resolvePlan('sales', [quote], ctx());
    expect(plan.items[0]).toMatchObject({ customerName: 'Priya Nair', title: '' });
  });

  it('is left out when there is nobody to make it for', () => {
    const base = teamCtx().deals[0];
    expect(resolvePlan('sales', [{ ...quote, deal: 'D9' }], ctx()).notes).toEqual(['A quote was left out: its deal could not be found.']);
    expect(resolvePlan('sales', [quote], ctx({ deals: [{ ...base, contactId: null }] })).notes).toEqual(['The quote for “Acme website” was left out: the deal has no company and no lead to make it for.']);
    // L2 is Tom Okafor, a lead with no email.
    expect(resolvePlan('sales', [quote], ctx({ deals: [{ ...base, contactId: 'c-tom' }] })).notes).toEqual(['The quote for “Acme website” was left out: Tom Okafor has no email address.']);
  });
});

describe('money: a payment on an invoice', () => {
  it('is in the plan in red, and makes the receipt only when it is ticked', async () => {
    const plan = resolvePlan('money', [payment], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'record_payment', workspaceId: WS, invoiceId: 'inv-12', invoiceNumber: 'INV-0012', revision: 3, amount: '500.00', currency: 'GBP', day: '2026-12-04', method: 'Bank transfer', reference: 'BACS 4471', danger: true });
    expect(plan.items[0].head).toBe('Record a payment on INV-0012');
    expect(plan.items[0].details).toEqual([
      '500.00 GBP from Acme, on Fri 4 Dec',
      'Bank transfer, reference BACS 4471',
      '500.00 GBP will still be owed. A receipt is made, and it cannot be taken back.',
    ]);
    const recordPayment = vi.fn(async () => undefined);
    const [result] = await applyItems(plan.items, ACTOR, { recordPayment } as unknown as AiServices);
    expect(recordPayment).toHaveBeenCalledWith(WS, 'inv-12', { revision: 3, amount: '500.00', paidOn: '2026-12-04', method: 'Bank transfer', reference: 'BACS 4471' });
    expect(result).toMatchObject({ ok: true, message: 'Payment recorded. A receipt was made.', link: { to: '/crm/invoices/inv-12', label: 'Open the invoice' } });
  });

  it('is everything still owed, today, when no amount and no day are said', () => {
    const plan = resolvePlan('money', [{ ...payment, amount: null, date: null, reference: null, method: 'Card' }], ctx());
    expect(plan.items[0]).toMatchObject({ amount: '1000.00', day: '2026-12-07', method: 'Card', reference: '' });
    expect(plan.items[0].details).toEqual(['1000.00 GBP from Acme, on Mon 7 Dec', 'Card', 'This pays the invoice in full. A receipt is made, and it cannot be taken back.']);
  });

  it('is left out for a draft, a paid invoice, too much money, a day that has not come, or an invoice that is not found', () => {
    expect(resolvePlan('money', [{ ...payment, invoice: 'INV-0013' }], ctx()).notes).toEqual(['INV-0013 is still a draft: it has to be sent before a payment can be recorded on it.']);
    expect(resolvePlan('money', [{ ...payment, invoice: 'INV-0014' }], ctx()).notes).toEqual(['INV-0014 is paid in full already, so no payment was recorded.']);
    expect(resolvePlan('money', [{ ...payment, amount: 1200 }], ctx()).notes).toEqual(['The payment on INV-0012 was left out: 1200.00 GBP is more than the 1000.00 GBP still owed.']);
    expect(resolvePlan('money', [{ ...payment, amount: 0 }], ctx()).notes).toEqual(['The payment on INV-0012 was left out: it needs an amount above nothing.']);
    expect(resolvePlan('money', [{ ...payment, date: '2026-12-20' }], ctx()).notes).toEqual(['A payment cannot be dated on a day that has not come yet, so it was left out.']);
    expect(resolvePlan('money', [{ ...payment, invoice: 'INV-9999' }], ctx()).notes).toEqual(['A payment was left out: the invoice “INV-9999” could not be found.']);
  });

  it('is only for somebody payments are open for', () => {
    const plan = resolvePlan('money', [payment], ctx({ rights: { ...RIGHTS, canRecordPayment: false } }));
    expect(plan.items).toEqual([]);
    expect(plan.notes).toEqual(['Recording payments is not open for you, so that was left out.']);
  });
});

describe('social: a post for social media', () => {
  it('is saved as a draft, and nothing is posted', async () => {
    const plan = resolvePlan('social', [post], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'draft_social_post', workspaceId: WS, title: 'Winter offer', text: 'Our winter offer is here: 20% off a new website until January.' });
    expect(plan.items[0].head).toBe('New social post draft: “Winter offer” (not posted)');
    expect(plan.items[0].details).toEqual([
      '“Our winter offer is here: 20% off a new website until January.”',
      'Saved as a draft on the Social media page. You add the picture or video, choose where it goes and post it yourself.',
    ]);
    const draftSocialPost = vi.fn(async () => undefined);
    const [result] = await applyItems(plan.items, ACTOR, { draftSocialPost } as unknown as AiServices);
    expect(draftSocialPost).toHaveBeenCalledWith({ organizationId: ORG, workspaceId: WS, title: 'Winter offer', body: 'Our winter offer is here: 20% off a new website until January.', userId: SAM.userId });
    expect(result).toMatchObject({ ok: true, message: 'Saved as a draft. It was not posted.', link: { to: '/social', label: 'Open Social media' } });
  });

  it('is left out without words, without a workspace, or when Social media is not open for the person', () => {
    expect(resolvePlan('social', [{ ...post, text: ' ' }], ctx()).notes).toEqual(['A social post without words was left out.']);
    expect(resolvePlan('social', [post], ctx({ workspaceId: null, workspaces: [] })).notes).toEqual(['The social post was left out: posts are kept in a workspace, and there is none yet.']);
    expect(resolvePlan('social', [post], ctx({ rights: { ...RIGHTS, canPostSocial: false } })).notes).toEqual(['Social media is not open for you, so the post was left out.']);
    // A post without a title is named by its first words.
    expect(resolvePlan('social', [{ ...post, title: ' ' }], ctx()).items[0]).toMatchObject({ title: 'Our winter offer is here: 20% off a new website until January.' });
  });
});
