// @vitest-environment node
// On Auto, the AI page picks the agent(s) for a message by what it is about.
import { describe, expect, it } from 'vitest';
import { AGENTS, AGENT_IDS, routeAgents, type AgentId } from '../../../api/_automation/shared/aiChat';

const ALL = [...AGENT_IDS];

describe('the agents', () => {
  it('are six, each with a name, colour, icon and one short line', () => {
    expect(AGENTS.map((a) => a.id)).toEqual(['projects', 'sales', 'email', 'hr', 'money', 'reports']);
    for (const a of AGENTS) {
      expect(a.name.length).toBeGreaterThan(1);
      expect(a.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(a.icon.length).toBeGreaterThan(2);
      expect(a.line.length).toBeLessThan(70);
      expect(a.reading.endsWith('…')).toBe(true);
    }
  });

  it('only Reports never plans a change; Email and Money never send', () => {
    expect(AGENTS.filter((a) => a.kinds.length === 0).map((a) => a.id)).toEqual(['reports']);
    for (const a of AGENTS) expect(a.kinds.some((k) => /send/.test(k))).toBe(false);
    expect(AGENTS.find((a) => a.id === 'email')?.line).toMatch(/never sends/i);
    expect(AGENTS.find((a) => a.id === 'money')?.line).toMatch(/never sends/i);
  });
});

describe('routeAgents', () => {
  const cases: Array<[string, AgentId[]]> = [
    ['Create a project for Northwind Studio with 5 tasks', ['projects']],
    ['make a new project called Website', ['projects']],
    ['add a lead Priya Nair from Northwind Studio and a follow-up on Friday', ['sales']],
    ['draft an email campaign about our winter offer', ['email']],
    ['book annual leave from 21 to 24 December', ['hr']],
    ['draft an invoice for Tom Okafor for 3 days of design', ['money']],
    ['How many tasks are overdue?', ['projects']],
    ['how much did we invoice this month', ['money']],
    ['Give me a summary of this week', ['reports']],
    ['what happened in the business this month?', ['reports']],
  ];
  it.each(cases)('“%s” goes to %j', (message, agents) => {
    expect(routeAgents(message, ALL)).toEqual(agents);
  });

  it('several parts in one request: several agents, the most named first, at most three', () => {
    expect(routeAgents('create a project for the deal with Northwind and add a follow-up for the lead', ALL)).toEqual(['sales', 'projects']);
    const four = routeAgents('make a task, add a lead, draft an email template and an invoice', ALL);
    expect(four).toHaveLength(3);
  });

  it('sends the team, the company, payments, quotes, calls, social posts and documents to the agent that can do them', () => {
    const goes: Array<[string, AgentId]> = [
      ['invite sam@example.com to the Website project', 'projects'],
      ['send an invitation to elena@northwind.example', 'projects'],
      ['make Dana an admin', 'projects'],
      ['make Tom Okafor a viewer', 'projects'],
      ['change the role of Dana to member', 'projects'],
      ['give Dana the CRM page', 'projects'],
      ['close the Calls page for Sam', 'projects'],
      ['open the Email page for Priya Nair', 'projects'],
      ['add a company called Kestrel Gym', 'sales'],
      ['log a call with Priya', 'sales'],
      ['I had a call with Elena Rossi, write it down', 'sales'],
      ['make a quote for the Acme website deal', 'sales'],
      ['record a payment of 500 on INV-0012', 'money'],
      ['INV-0012 was paid today, mark it', 'money'],
      ['change the company currency to USD', 'money'],
      ['set our time zone to Europe/London', 'money'],
      ['rename the company to Northwind Studio Ltd', 'money'],
      ['draft a social post about our winter offer', 'email'],
      ['write a post for Instagram about the new gym', 'email'],
      ['whose documents expire soon', 'hr'],
      ['what documents does Dana have?', 'hr'],
    ];
    for (const [message, agent] of goes) expect(routeAgents(message, ALL), message).toEqual([agent]);
  });

  it('still sends a company to add, and a project to make, where they went before', () => {
    expect(routeAgents('add a lead Priya Nair at the company Acme', ALL)).toEqual(['sales']);
    expect(routeAgents('create a project called Kestrel Gym website', ALL)).toEqual(['projects']);
    expect(routeAgents('create a project and invite dana@northwind.example to it', ALL)).toEqual(['projects']);
  });

  it('sends pay, payslips and payroll to HR, in the words people really type', () => {
    for (const message of [
      'make payslip for this person', 'make a payslip for Dana for November', 'make the payslips', 'run payroll for last month',
      'create a pay run for 1 to 30 November', 'pay slip for Sam', 'do the salaries for December', 'prepare the wages for this week',
    ]) expect(routeAgents(message, ALL), message).toEqual(['hr']);
  });

  it('sends agreements, contracts and expenses to Money', () => {
    for (const message of [
      'make an agreement for Priya Nair', 'draft an NDA for Elena Rossi at elena@northwind.example', 'write a contract for Kestrel Gym',
      'make a service agreement', 'add an expense of 48.50 for the train', 'make a statement of work for Northwind Studio',
    ]) expect(routeAgents(message, ALL), message).toEqual(['money']);
  });

  it('a request that names nothing goes to Projects; a question that names nothing goes to Reports', () => {
    expect(routeAgents('do the usual for next week', ALL)).toEqual(['projects']);
    expect(routeAgents('what is going on?', ALL)).toEqual(['reports']);
  });

  it('only picks agents the person has', () => {
    expect(routeAgents('add a lead Dana', ['projects', 'reports'])).toEqual(['projects']);
    expect(routeAgents('what is going on?', ['projects', 'hr'])).toEqual(['projects']);
    expect(routeAgents('anything', ['hr'])).toEqual(['hr']);
    expect(routeAgents('anything', [])).toEqual([]);
  });
});
