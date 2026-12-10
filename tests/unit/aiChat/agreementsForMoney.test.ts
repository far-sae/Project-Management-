// The Money agent reads the team's agreements, so an invoice can follow what
// was agreed: who it is with, its state, and the lines of its text that name
// money. It reads them as the person (their own sign-in), so it sees what the
// person's role lets them see and nothing more.
import { describe, expect, it, vi } from 'vitest';
import { dataFor } from '@/lib/aiChat/data';
import { moneyTerms, readFor, type ReadEnv, type Readers } from '@/lib/aiChat/read';
import { routeAgents, AGENT_IDS } from '../../../api/_automation/shared/aiChat';
import { systemOf } from '../../../api/_automation/aiChat';
import { ORG, SAM, WS } from './fixtures';

const none = async () => [];
const base = (over: Partial<Readers> = {}): Readers => ({
  workspaces: async () => [{ workspaceId: WS, name: 'Studio' }],
  projects: none, tasks: none, plan: async () => null, leads: none, companies: none, stages: none, deals: none, followUps: none,
  templates: none, campaigns: none, leave: none, hours: none, invoices: none,
  ...over,
});
const ENV: ReadEnv = {
  organizationId: ORG, organizationName: 'Northwind Studio', workspaceId: WS, me: SAM, timeZone: 'Europe/London',
  now: new Date('2026-12-10T10:00:00Z'), rights: { viewer: false, canDelete: true, owner: true, seesTeamTime: true },
  focusProjectId: null, open: { projects: true, crm: true, email: true, invoices: true }, people: [], currency: 'GBP',
};
const agreement = (id: string, title: string, who: string, over: Record<string, unknown> = {}) => ({
  id, title, type: 'Service agreement', status: 'Completed', created: '2026-11-20T10:00:00Z',
  participants: [{ name: who, email: `${who.toLowerCase().split(' ')[0]}@harbour.example`, role: 'signer' }],
  ...over,
});
const TEXT = '# Service agreement\nHarbour Dental and Northwind Studio agree as follows.\n## Fees\nThe monthly fee is £500, paid on the first day of each month.\nA set-up fee of 1,200 GBP is paid once.\n## Term\nTwelve months from 1 December 2026.\nEither side may end it with 30 days of notice.';

describe('the lines of an agreement that name money', () => {
  it('are the lines with an amount, a fee or a price, kept short', () => {
    expect(moneyTerms(TEXT)).toEqual(['The monthly fee is £500, paid on the first day of each month.', 'A set-up fee of 1,200 GBP is paid once.']);
    expect(moneyTerms('Nothing about it here.\nOnly words.')).toEqual([]);
    // Marks of the text are not shown, a long line is cut, and only the first few are kept.
    expect(moneyTerms('**Total:** $2,000 per month')).toEqual(['Total: $2,000 per month']);
    expect(moneyTerms(`Price: ${'9'.repeat(500)}`)[0].length).toBeLessThanOrEqual(300);
    expect(moneyTerms(Array.from({ length: 20 }, (_, i) => `Fee ${i}: £${i}00`).join('\n'))).toHaveLength(8);
  });
});

describe('what the Money agent reads', () => {
  it('the agreements, with the money lines of the ones the message is about', async () => {
    const text = vi.fn(async (_ws: string, id: string) => (id === 'a-harbour' ? TEXT : 'Fee: £90 a month.'));
    const list = vi.fn(async () => [
      agreement('a-kestrel', 'Kestrel Gym membership site', 'Tom Okafor', { status: 'Draft', created: '2026-12-01T10:00:00Z' }),
      agreement('a-harbour', 'Harbour Dental website care', 'Elena Rossi'),
      agreement('a-gone', 'Thrown away', 'Dana', { trashedAt: '2026-12-02T10:00:00Z' }),
    ]);
    const steps: string[] = [];
    const ctx = await readFor('money', { ...ENV, ask: 'make an invoice for Elena Rossi for £500 as per the agreement' }, (s) => steps.push(s), base({ agreements: list, agreementText: text }));
    expect(list).toHaveBeenCalledWith(WS);
    // Not one in the bin; the newest first.
    expect(ctx.agreements?.map((a) => [a.ref, a.title, a.status])).toEqual([['G1', 'Kestrel Gym membership site', 'Draft'], ['G2', 'Harbour Dental website care', 'Completed']]);
    expect(ctx.agreements?.[1]).toMatchObject({ people: ['Elena Rossi'], terms: ['The monthly fee is £500, paid on the first day of each month.', 'A set-up fee of 1,200 GBP is paid once.'] });
    // The one the message names is read first.
    expect(text.mock.calls[0]).toEqual([WS, 'a-harbour']);
    expect(steps).toContain('Read 2 agreements');
  });

  it('reads the text of a few agreements only, however many there are', async () => {
    const text = vi.fn(async () => 'Fee: £90 a month.');
    const many = Array.from({ length: 40 }, (_, i) => agreement(`a-${i}`, `Agreement ${i}`, `Person ${i}`, { created: new Date(Date.UTC(2026, 10, 1 + (i % 28))).toISOString() }));
    const ctx = await readFor('money', { ...ENV, ask: 'make an invoice' }, () => undefined, base({ agreements: async () => many, agreementText: text }));
    expect(text.mock.calls.length).toBeLessThanOrEqual(6);
    expect(ctx.agreements?.length).toBe(40);
  });

  it('an agreement whose text cannot be read is still listed; when none can be listed, the agent is told nothing of them', async () => {
    const broken = base({ agreements: async () => [agreement('a-1', 'One', 'Elena Rossi')], agreementText: async () => { throw new Error('no'); } });
    const one = await readFor('money', { ...ENV, ask: 'invoice Elena Rossi' }, () => undefined, broken);
    expect(one.agreements).toEqual([expect.objectContaining({ ref: 'G1', title: 'One', terms: [] })]);
    const steps: string[] = [];
    const lost = await readFor('money', ENV, (s) => steps.push(s), base({ agreements: async () => { throw new Error('Forbidden'); } }));
    expect(lost.agreements).toBeUndefined();
    expect(steps).toContain('Could not read the agreements');
    // Readers that have no agreements (an older page) read none, without a word.
    expect((await readFor('money', ENV, () => undefined, base())).agreements).toBeUndefined();
  });

  it('the other agents do not read agreements', async () => {
    const list = vi.fn(async () => [agreement('a-1', 'One', 'Elena Rossi')]);
    for (const agent of ['sales', 'projects', 'hr', 'email'] as const) await readFor(agent, ENV, () => undefined, base({ agreements: list, agreementText: async () => '' }));
    expect(list).not.toHaveBeenCalled();
  });

  it('gives them to the AI as a list it can point at, with their money lines', async () => {
    const ctx = await readFor('money', { ...ENV, ask: 'invoice Elena Rossi' }, () => undefined, base({ agreements: async () => [agreement('a-harbour', 'Harbour Dental website care', 'Elena Rossi')], agreementText: async () => TEXT }));
    const section = dataFor('money', ctx).find((s) => s.name === 'agreements');
    expect(section?.lines).toEqual([
      'G1 | Service agreement | Harbour Dental website care | with Elena Rossi | Completed | made 2026-11-20',
      'G1 says: The monthly fee is £500, paid on the first day of each month.',
      'G1 says: A set-up fee of 1,200 GBP is paid once.',
    ]);
    // None: the AI is told so plainly; not read at all: no such list.
    const empty = await readFor('money', ENV, () => undefined, base({ agreements: none, agreementText: async () => '' }));
    expect(dataFor('money', empty).find((s) => s.name === 'agreements')?.lines).toEqual(['No agreements yet.']);
    expect(dataFor('money', await readFor('money', ENV, () => undefined, base())).find((s) => s.name === 'agreements')).toBeUndefined();
  });
});

describe('what the agents are told', () => {
  it('Money uses the agreement it was asked to follow, and says which one', () => {
    const money = systemOf('money', false);
    expect(money).toMatch(/agreements are listed \(G1/);
    expect(money).toMatch(/say which agreement you used/);
    expect(money).toMatch(/Never invent/);
  });

  it('no agent says it cannot do what another agent does: it leaves that part to that agent', () => {
    for (const agent of AGENT_IDS) {
      const rules = systemOf(agent, false);
      expect(rules, agent).toMatch(/Other agents may be working on this same message/);
      expect(rules, agent).toMatch(/Never say that you cannot do a thing another agent does/);
    }
  });
});

describe('who takes a request for an invoice', () => {
  const ALL = [...AGENT_IDS];
  it('Money alone, when the customer is only named as who it is for', () => {
    for (const message of [
      'make an invoice for the client Harbour Dental for £500 as per the agreement',
      'create an invoice of 500 for my customer Elena Rossi according to her agreement',
      'draft an agreement for the lead Priya Nair',
      'record a payment of 200 from the client on INV-0012',
    ]) expect(routeAgents(message, ALL), message).toEqual(['money']);
  });

  it('Sales too, when there is work for it in the same message', () => {
    expect(routeAgents('add a lead Priya Nair and make an invoice for her', ALL).sort()).toEqual(['money', 'sales']);
    expect(routeAgents('make a deal for the client Harbour Dental and draft the invoice', ALL).sort()).toEqual(['money', 'sales']);
    // With no money word, a customer is Sales' as before.
    expect(routeAgents('write a note for the client Harbour Dental', ALL)).toEqual(['sales']);
  });
});
