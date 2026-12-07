// What an agent read, as the data sent to the AI: one section per kind of
// thing, one line per thing, each named by a ref the AI uses in its plan.
import { describe, expect, it } from 'vitest';
import { dataFor } from '@/lib/aiChat/data';
import { emptyCtx, teamCtx } from './fixtures';

const section = (sections: ReturnType<typeof dataFor>, name: string) => sections.find((s) => s.name === name)?.lines;

describe('dataFor', () => {
  it('a new account: says plainly that there is no workspace and no project yet, and who is asking', () => {
    const d = dataFor('projects', emptyCtx());
    expect(section(d, 'you')).toEqual(['You are Sam (U1), the owner of the team Northwind Studio.', 'You may delete things.']);
    expect(section(d, 'workspaces')).toEqual(['No workspace yet.']);
    expect(section(d, 'projects')).toEqual(['No projects yet.']);
    expect(section(d, 'tasks')).toEqual(['No tasks yet.']);
  });

  it('projects: workspaces, projects with columns and people, tasks with their refs, the plan limit and the project the person came from', () => {
    const d = dataFor('projects', teamCtx({ focusProjectId: 'p-web', projectLimit: { used: 2, limit: 10 } }));
    expect(section(d, 'workspaces')).toEqual(['W1 Studio (the one you are in now)']);
    expect(section(d, 'projects')).toEqual([
      'P1 Website launch | workspace W1 | columns: undefined (Undefined task), todo (To-do), inprogress (On-Progress), done (Done, a done column) | people: U1 Sam, U2 Dana, U3 Tom Okafor',
      'P2 Hiring | workspace W1 | columns: undefined (Undefined task), todo (To-do), inprogress (On-Progress), done (Done, a done column) | people: U4 Priya Nair | you can only look at it',
    ]);
    expect(section(d, 'tasks')?.[0]).toBe('T1 Logo | project P1 | status inprogress | due 2026-12-03 | people: U3 Tom Okafor | priority medium');
    expect(section(d, 'limits')).toEqual(['Projects on the plan: 2 of 10 used.']);
    expect(section(d, 'looking_at')).toEqual(['The person opened this from the project P1 Website launch.']);
  });

  it('sales: leads, statuses, stages, deals and follow-ups', () => {
    const d = dataFor('sales', teamCtx({ followUps: [{ title: 'Call back', dueDay: '2026-12-08', contactId: 'c-priya', done: false }] }));
    expect(section(d, 'leads')).toEqual([
      'L1 Priya Nair | company Acme | job Founder | email priya@acme.example | status new',
      'L2 Tom Okafor | phone +447700900123 | status open',
    ]);
    expect(section(d, 'lead_statuses')).toEqual(['new, open, in_progress, connected']);
    expect(section(d, 'stages')).toEqual(['S1 New (open)', 'S2 Won (won)']);
    expect(section(d, 'deals')).toEqual(['D1 Acme website | 5000.00 GBP | stage S1 New | lead L1 | open']);
    expect(section(d, 'follow_ups')).toEqual(['Call back | due 2026-12-08 | lead L1 | open']);
  });

  it('only what the agent needs: Email never gets the CRM, Projects never gets invoices', () => {
    const ctx = teamCtx({ invoices: [{ number: 'INV-1', customer: 'Acme', status: 'Issued', currency: 'GBP', totalMinor: 12000, paidMinor: 0, issueDate: '2026-11-01', dueDate: '2026-11-15' }] });
    expect(dataFor('email', ctx).map((s) => s.name)).toEqual(['you', 'templates', 'campaigns']);
    expect(dataFor('projects', ctx).map((s) => s.name)).not.toContain('invoices');
    expect(section(dataFor('money', ctx), 'invoices')).toEqual(['INV-1 | Acme | Issued | 120.00 GBP, 0.00 paid | issued 2026-11-01 | due 2026-11-15']);
  });

  it('hours are added up per person and day; leave is listed', () => {
    const ctx = teamCtx({
      hours: [
        { userId: 'u-sam', name: 'Sam', day: '2026-12-04', seconds: 3 * 3600, open: false },
        { userId: 'u-sam', name: 'Sam', day: '2026-12-04', seconds: 1800, open: false },
        { userId: 'u-dana', name: 'Dana', day: '2026-12-07', seconds: 3600, open: true },
      ],
      leave: [{ userId: 'u-dana', name: 'Dana', leaveType: 'annual', startDate: '2026-12-21', endDate: '2026-12-24', days: 4, status: 'pending' }],
    });
    const d = dataFor('hr', ctx);
    expect(section(d, 'hours')).toEqual(['Sam | 2026-12-04 | 3h 30m', 'Dana | 2026-12-07 | 1h 0m (still clocked in)']);
    expect(section(d, 'leave')).toEqual(['Dana | annual | 2026-12-21 to 2026-12-24 | 4 days | pending']);
  });

  it('Reports gets everything the person could read', () => {
    const names = dataFor('reports', teamCtx()).map((s) => s.name);
    for (const n of ['projects', 'tasks', 'leads', 'deals', 'invoices', 'hours']) expect(names).toContain(n);
  });
});

describe('fitData', () => {
  it('keeps what fits the server, cutting the biggest parts first and saying how many were left out', async () => {
    const { fitData } = await import('@/lib/aiChat/data');
    const { AI_DATA_CHARS_MAX, AI_DATA_LINES_MAX, AI_DATA_LINE_MAX } = await import('../../../api/_automation/shared/aiChat');
    const big = Array.from({ length: 900 }, (_, i) => `T${i + 1} ${'x'.repeat(300)}`);
    const out = fitData([{ name: 'you', lines: ['You are Sam.'] }, { name: 'tasks', lines: big }, { name: 'notes', lines: ['y'.repeat(2000)] }]);
    const chars = out.reduce((n, s) => n + s.lines.reduce((m, l) => m + l.length, 0), 0);
    expect(chars).toBeLessThanOrEqual(AI_DATA_CHARS_MAX);
    for (const s of out) {
      expect(s.lines.length).toBeLessThanOrEqual(AI_DATA_LINES_MAX);
      for (const l of s.lines) expect(l.length).toBeLessThanOrEqual(AI_DATA_LINE_MAX);
    }
    expect(out[0].lines).toEqual(['You are Sam.']);
    const tasks = out.find((s) => s.name === 'tasks')!.lines;
    expect(tasks[0].startsWith('T1 ')).toBe(true);
    expect(tasks.at(-1)).toMatch(/^…and \d+ more, not shown\.$/);
  });

  it('leaves small data as it is', async () => {
    const { fitData } = await import('@/lib/aiChat/data');
    const d = [{ name: 'tasks', lines: ['T1 Logo'] }];
    expect(fitData(d)).toEqual(d);
  });
});
