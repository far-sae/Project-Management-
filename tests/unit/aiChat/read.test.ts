// What an agent reads before it asks the AI: only its own part of the app,
// with the person's own sign-in, each thing given a ref, and a step for the
// screen after each read.
import { describe, expect, it, vi } from 'vitest';
import { readFor, type ReadEnv, type Readers } from '@/lib/aiChat/read';
import { DANA, ORG, PRIYA, SAM, TOM, WS } from './fixtures';

const at = (iso: string) => new Date(iso);

function readers(over: Partial<Readers> = {}): Readers & { asked: string[] } {
  const asked: string[] = [];
  const r = <T,>(name: string, value: T) => vi.fn(async () => {
    asked.push(name);
    return value;
  });
  const base: Readers = {
    workspaces: r('workspaces', [{ workspaceId: WS, name: 'Studio' }]),
    projects: r('projects', [
      { projectId: 'p-hire', name: 'Hiring', workspaceId: WS, ownerId: PRIYA.userId, members: [{ userId: PRIYA.userId, displayName: 'Priya Nair', email: PRIYA.email, photoURL: '', role: 'owner' }, { userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', role: 'viewer' }], columns: [], settings: { isArchived: false } },
      { projectId: 'p-web', name: 'Website launch', workspaceId: WS, ownerId: SAM.userId, members: [{ userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', role: 'owner' }, { userId: DANA.userId, displayName: 'Dana', email: DANA.email, photoURL: '', role: 'member' }], columns: [{ id: 'done', title: 'Done', order: 2 }, { id: 'todo', title: 'To-do', order: 0 }], settings: { isArchived: false } },
      { projectId: 'p-old', name: 'Old', workspaceId: WS, ownerId: SAM.userId, members: [], columns: [], settings: { isArchived: true } },
    ]),
    tasks: r('tasks', [
      { taskId: 't-1', projectId: 'p-web', title: 'Logo', status: 'todo', priority: 'high', dueDate: at('2026-12-10T23:30:00Z'), assignees: [{ userId: DANA.userId, displayName: 'Dana' }], isLocked: false, updatedAt: at('2026-12-01T00:00:00Z') },
      { taskId: 't-2', projectId: 'p-web', title: 'Secret', status: 'todo', priority: 'low', dueDate: null, assignees: [], isLocked: true, updatedAt: at('2026-12-06T00:00:00Z') },
      { taskId: 't-3', projectId: 'p-web', title: 'Copy', status: 'done', priority: 'urgent', dueDate: null, assignees: [], isLocked: false, updatedAt: at('2026-12-05T00:00:00Z') },
      { taskId: 't-4', projectId: 'p-other', title: 'Elsewhere', status: 'todo', priority: 'low', dueDate: null, assignees: [], isLocked: false, updatedAt: at('2026-12-07T00:00:00Z') },
    ]),
    plan: r('plan', { limit: 10, used: 2 }),
    leads: r('leads', [{ id: 'c-1', firstName: 'Tom', lastName: 'Okafor', email: 'tom@acme.example', phone: null, jobTitle: 'CTO', companyId: 'co-1', leadStatus: 'new', workspaceId: WS, updatedAt: at('2026-12-01T00:00:00Z') }]),
    companies: r('companies', [{ id: 'co-1', name: 'Acme' }]),
    stages: r('stages', [{ id: 'st-2', name: 'Won', status: 'won', workspaceId: WS, sortOrder: 2 }, { id: 'st-1', name: 'New', status: 'open', workspaceId: WS, sortOrder: 1 }]),
    deals: r('deals', [{ id: 'd-1', name: 'Acme site', value: 5000, currency: null, stageId: 'st-1', status: 'open', contactId: 'c-1', workspaceId: WS, updatedAt: at('2026-12-01T00:00:00Z') }]),
    followUps: r('followUps', [{ title: 'Call back', dueDate: at('2026-12-08T09:00:00Z'), contactId: 'c-1', status: 'pending' }]),
    templates: r('templates', [{ name: 'Welcome', subject: 'Hello' }]),
    campaigns: r('campaigns', [{ name: 'Winter', status: 'sent', sentCount: 120, createdAt: at('2026-11-20T10:00:00Z') }]),
    leave: r('leave', [
      { userId: SAM.userId, leaveType: 'annual', startDate: '2026-12-21', endDate: '2026-12-24', days: 4, status: 'pending' },
      { userId: DANA.userId, leaveType: 'sick', startDate: '2026-12-02', endDate: '2026-12-02', days: 1, status: 'approved' },
    ]),
    hours: r('hours', [
      { userId: SAM.userId, userName: 'Sam', clockedInAt: at('2026-12-04T09:00:00Z'), clockedOutAt: at('2026-12-04T12:00:00Z'), durationSeconds: 10800 },
      { userId: DANA.userId, userName: 'Dana', clockedInAt: at('2026-12-07T08:00:00Z'), clockedOutAt: null, durationSeconds: null },
      { userId: SAM.userId, userName: 'Sam', clockedInAt: at('2026-09-01T09:00:00Z'), clockedOutAt: at('2026-09-01T10:00:00Z'), durationSeconds: 3600 },
    ]),
    invoices: r('invoices', [{ number: 'INV-1', customer: { name: 'Acme' }, clientId: 'cl-1', status: 'Part paid', currency: 'GBP', totalMinor: 12000, payments: [{ amountMinor: 2000 }], issueDate: '2026-11-01', dueDate: '2026-11-15' }]),
    ...over,
  };
  return Object.assign(base, { asked });
}

const ENV: ReadEnv = {
  organizationId: ORG,
  organizationName: 'Northwind Studio',
  workspaceId: WS,
  me: SAM,
  timeZone: 'Europe/London',
  now: at('2026-12-07T10:00:00Z'),
  rights: { viewer: false, canDelete: true, owner: false, seesTeamTime: false },
  focusProjectId: 'p-web',
  open: { projects: true, crm: true, email: true, invoices: true },
  people: [{ userId: DANA.userId, name: 'Dana', email: DANA.email, photoURL: '' }, { userId: TOM.userId, name: 'Tom Okafor', email: TOM.email, photoURL: '' }],
  currency: 'GBP',
};

describe('readFor, in one workspace', () => {
  const OTHER = '99999999-9999-4999-8999-999999999999';
  const two = () => readers({
    projects: vi.fn(async () => [
      { projectId: 'p-web', name: 'Website launch', workspaceId: WS, ownerId: SAM.userId, members: [{ userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', role: 'owner' }], columns: [], settings: { isArchived: false } },
      { projectId: 'p-shop', name: 'Shop fit-out', workspaceId: OTHER, ownerId: SAM.userId, members: [{ userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', role: 'owner' }, { userId: PRIYA.userId, displayName: 'Priya Nair', email: PRIYA.email, photoURL: '', role: 'member' }], columns: [], settings: { isArchived: false } },
      { projectId: 'p-loose', name: 'No workspace', workspaceId: null, ownerId: SAM.userId, members: [], columns: [], settings: { isArchived: false } },
    ]),
    tasks: vi.fn(async () => [
      { taskId: 't-1', projectId: 'p-web', title: 'Logo', status: 'todo', priority: 'high', dueDate: null, assignees: [], isLocked: false, updatedAt: at('2026-12-01T00:00:00Z') },
      { taskId: 't-9', projectId: 'p-shop', title: 'Order shelves', status: 'todo', priority: 'low', dueDate: null, assignees: [], isLocked: false, updatedAt: at('2026-12-02T00:00:00Z') },
    ]),
  });

  it('Projects and Reports read only the projects and tasks of the workspace the person is in', async () => {
    for (const agent of ['projects', 'reports'] as const) {
      const ctx = await readFor(agent, { ...ENV, focusProjectId: null, onlyWorkspaceId: WS }, () => undefined, two());
      expect(ctx.projects.map((p) => p.name), agent).toEqual(['Website launch']);
      expect(ctx.tasks.map((t) => t.title), agent).toEqual(['Logo']);
      // Nobody who is only on a project of another workspace is named.
      expect(ctx.people.map((x) => x.name), agent).not.toContain('Priya Nair');
    }
  });

  it('a project of another workspace is not read even when the page was opened from it', async () => {
    const ctx = await readFor('projects', { ...ENV, focusProjectId: 'p-shop', onlyWorkspaceId: WS }, () => undefined, two());
    expect(ctx.projects.map((p) => p.name)).toEqual(['Website launch']);
  });

  it('under All workspaces every project is read, as before', async () => {
    for (const env of [{ ...ENV, focusProjectId: null }, { ...ENV, focusProjectId: null, onlyWorkspaceId: null }]) {
      const ctx = await readFor('projects', env, () => undefined, two());
      expect(ctx.projects.map((p) => p.name)).toEqual(['No workspace', 'Shop fit-out', 'Website launch']);
      expect(ctx.tasks).toHaveLength(2);
    }
  });

  it('HR reads the leave and hours of the people of that workspace only, when people are placed in workspaces', async () => {
    const env: ReadEnv = { ...ENV, onlyWorkspaceId: WS, rights: { ...ENV.rights, seesTeamTime: true } };
    const placed = readers({ placements: vi.fn(async () => [{ userId: SAM.userId, workspaceId: WS }, { userId: DANA.userId, workspaceId: OTHER }]) });
    const ctx = await readFor('hr', env, () => undefined, placed);
    expect(ctx.leave.map((l) => l.userId)).toEqual([SAM.userId]);
    expect([...new Set(ctx.hours.map((h) => h.userId))]).toEqual([SAM.userId]);
    // Not placed yet (the list could not be read, or HR is not split by workspace): everybody, as before.
    for (const placements of [vi.fn(async () => null), vi.fn(async () => { throw new Error('no'); })]) {
      const all = await readFor('hr', env, () => undefined, readers({ placements }));
      expect(all.leave.map((l) => l.userId).sort()).toEqual([SAM.userId, DANA.userId].sort());
    }
    // All workspaces: everybody.
    const whole = await readFor('hr', { ...env, onlyWorkspaceId: null }, () => undefined, placed);
    expect(whole.leave).toHaveLength(2);
  });
});

describe('readFor', () => {
  it('Projects: the projects the person is on (the one they came from first), their people and the tasks they may see', async () => {
    const r = readers();
    const steps: string[] = [];
    const ctx = await readFor('projects', ENV, (s) => steps.push(s), r);
    expect(r.asked.sort()).toEqual(['plan', 'projects', 'tasks', 'workspaces']);
    expect(ctx.projects.map((p) => [p.ref, p.name, p.canChange])).toEqual([['P1', 'Website launch', true], ['P2', 'Hiring', false]]);
    expect(ctx.projects[0].columns).toEqual([{ id: 'todo', title: 'To-do' }, { id: 'done', title: 'Done' }]);
    expect(ctx.projects[1].columns.map((c) => c.id)).toEqual(['undefined', 'todo', 'inprogress', 'done', 'needreview']);
    expect(ctx.people.map((p) => [p.ref, p.name])).toEqual([['U1', 'Sam'], ['U2', 'Dana'], ['U3', 'Priya Nair'], ['U4', 'Tom Okafor']]);
    // No locked task, none of a project the person is not on; the newest first; days where the person is.
    expect(ctx.tasks.map((t) => [t.ref, t.title, t.priority, t.dueDay])).toEqual([['T1', 'Copy', 'high', null], ['T2', 'Logo', 'high', '2026-12-10']]);
    expect(ctx.workspaces).toEqual([{ ref: 'W1', id: WS, name: 'Studio' }]);
    expect(ctx.projectLimit).toEqual({ used: 2, limit: 10 });
    expect(ctx.today).toBe('2026-12-07');
    expect(steps).toEqual(['Read 1 workspace', 'Read 2 projects', 'Read 2 tasks']);
  });

  it('Sales: leads with their company, stages in order, deals and follow-ups', async () => {
    const r = readers();
    const ctx = await readFor('sales', ENV, () => undefined, r);
    expect(ctx.leads).toEqual([{ ref: 'L1', id: 'c-1', firstName: 'Tom', lastName: 'Okafor', email: 'tom@acme.example', phone: '', jobTitle: 'CTO', company: 'Acme', status: 'new', workspaceId: WS }]);
    expect(ctx.stages.map((s) => [s.ref, s.name])).toEqual([['S1', 'New'], ['S2', 'Won']]);
    expect(ctx.deals[0]).toMatchObject({ ref: 'D1', name: 'Acme site', stageId: 'st-1', contactId: 'c-1' });
    expect(ctx.followUps).toEqual([{ title: 'Call back', dueDay: '2026-12-08', contactId: 'c-1', done: false }]);
    expect(r.asked).not.toContain('tasks');
  });

  it('HR: only the person\'s own leave and hours unless they see the team\'s; the last month of hours', async () => {
    const mine = await readFor('hr', ENV, () => undefined, readers());
    expect(mine.leave.map((l) => l.name)).toEqual(['Sam']);
    expect(mine.hours).toEqual([{ userId: SAM.userId, name: 'Sam', day: '2026-12-04', seconds: 10800, open: false }]);
    const team = await readFor('hr', { ...ENV, rights: { ...ENV.rights, seesTeamTime: true } }, () => undefined, readers());
    expect(team.leave.map((l) => l.name)).toEqual(['Sam', 'Dana']);
    expect(team.hours.map((h) => [h.name, h.open, h.seconds])).toEqual([['Sam', false, 10800], ['Dana', true, 7200]]);
  });

  it('Money: invoices with what was paid, and the leads to bill', async () => {
    const ctx = await readFor('money', ENV, () => undefined, readers());
    expect(ctx.invoices).toEqual([{ number: 'INV-1', customer: 'Acme', status: 'Part paid', currency: 'GBP', totalMinor: 12000, paidMinor: 2000, issueDate: '2026-11-01', dueDate: '2026-11-15' }]);
    expect(ctx.leads).toHaveLength(1);
  });

  it('Reports reads only the parts that are open for the person, and says which were not', async () => {
    const r = readers();
    const ctx = await readFor('reports', { ...ENV, open: { projects: true, crm: false, email: false, invoices: false } }, () => undefined, r);
    expect(r.asked).not.toContain('leads');
    expect(r.asked).not.toContain('invoices');
    expect(r.asked).toContain('tasks');
    expect(ctx.closed).toEqual(['crm', 'email', 'invoices']);
  });

  it('a read that fails is said in the steps, and the agent goes on with what it has', async () => {
    const r = readers({ deals: vi.fn(async () => { throw new Error('relation "crm_deals" does not exist'); }) });
    const steps: string[] = [];
    const ctx = await readFor('sales', ENV, (s) => steps.push(s), r);
    expect(ctx.deals).toEqual([]);
    expect(steps).toContain('Could not read the deals');
    expect(steps.join(' ')).not.toMatch(/relation|crm_deals/);
  });
});
