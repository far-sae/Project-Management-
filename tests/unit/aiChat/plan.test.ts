// The AI's answer, turned into the plan the person sees: real things with
// real ids, each change once, and what could not be done said plainly.
import { describe, expect, it } from 'vitest';
import { resolvePlan } from '@/lib/aiChat/plan';
import type { RawAction } from '../../../api/_automation/shared/aiChat';
import { DANA, emptyCtx, PRIYA, SAM, teamCtx, TOM, WS } from './fixtures';

const task = (over: Partial<Extract<RawAction, { type: 'create_task' }>> = {}): RawAction => ({
  type: 'create_task', project: 'P1', title: 'Task', description: null, status: null, due_date: null, assignee: null, priority: null, ...over,
});
const update = (over: Partial<Extract<RawAction, { type: 'update_task' }>> = {}): RawAction => ({
  type: 'update_task', task: 'T1', title: null, status: null, due_date: null, assignee: null, priority: null, ...over,
});

describe('a new account (no workspace, no project)', () => {
  it('makes the workspace, the project in it and its tasks, in that order, each waiting for the one before', () => {
    const plan = resolvePlan('projects', [
      { type: 'create_workspace', name: 'Northwind Studio' },
      { type: 'create_project', name: 'Website launch', description: 'The new site', workspace: 'A1' },
      task({ project: 'A2', title: 'Set up the domain', due_date: '2026-12-11', assignee: 'U1' }),
    ], emptyCtx());
    expect(plan.notes).toEqual([]);
    expect(plan.items.map((i) => [i.id, i.kind, i.needs])).toEqual([['a1', 'create_workspace', null], ['a2', 'create_project', 'a1'], ['a3', 'create_task', 'a2']]);
    const [ws, project, t] = plan.items;
    expect(ws.head).toBe('New workspace: “Northwind Studio”');
    expect(project).toMatchObject({ kind: 'create_project', name: 'Website launch', description: 'The new site', workspaceId: null, workspaceItem: 'a1', workspaceName: 'Northwind Studio' });
    expect(project.head).toBe('New project: “Website launch”');
    expect(t).toMatchObject({ kind: 'create_task', projectId: null, projectItem: 'a2', projectName: 'Website launch', status: 'todo', statusLabel: 'To-do', dueDate: '2026-12-11', priority: 'medium' });
    expect((t as { assignee: unknown }).assignee).toEqual(SAM);
  });

  it('a project with no workspace to go in: a workspace named after the team is added first, so the project is never left without one', () => {
    const plan = resolvePlan('projects', [{ type: 'create_project', name: 'Website launch', description: null, workspace: null }], emptyCtx());
    expect(plan.items.map((i) => i.kind)).toEqual(['create_workspace', 'create_project']);
    expect(plan.items[0]).toMatchObject({ name: 'Northwind Studio' });
    expect(plan.items[1].needs).toBe('a1');
  });

  it('in a new project only the person themself can be given a task', () => {
    const ctx = emptyCtx({ people: [{ ...SAM, ref: 'U1' }, { ...DANA, ref: 'U2' }] });
    const plan = resolvePlan('projects', [{ type: 'create_project', name: 'Site', description: null, workspace: null }, task({ project: 'A1', assignee: 'U2' })], { ...ctx, workspaces: [{ ref: 'W1', id: WS, name: 'Studio' }], workspaceId: WS });
    expect((plan.items[1] as { assignee: unknown }).assignee).toBeNull();
    expect(plan.notes).toEqual(['Dana is not on the project Site, so “Task” was not given to them.']);
  });

  it('says when the plan has no more projects, and still shows the plan', () => {
    const ctx = teamCtx({ projectLimit: { used: 10, limit: 10 } });
    const plan = resolvePlan('projects', [{ type: 'create_project', name: 'Site', description: null, workspace: null }], ctx);
    expect(plan.items).toHaveLength(1);
    expect(plan.notes).toEqual(['Your plan has no more projects. Move to a bigger plan to add more.']);
  });
});

describe('projects and tasks', () => {
  it('a new project goes in the workspace the person is in, or the one named', () => {
    const ctx = teamCtx({ workspaces: [{ ref: 'W1', id: WS, name: 'Studio' }, { ref: 'W2', id: 'ws-ret', name: 'Retainers' }] });
    const [a, b] = resolvePlan('projects', [
      { type: 'create_project', name: 'One', description: null, workspace: null },
      { type: 'create_project', name: 'Two', description: null, workspace: 'W2' },
    ], ctx).items;
    expect(a).toMatchObject({ workspaceId: WS, workspaceName: 'Studio', needs: null });
    expect(b).toMatchObject({ workspaceId: 'ws-ret', workspaceName: 'Retainers' });
  });

  it('tasks: only people of the project, real days and real columns; an update shows what changes', () => {
    const plan = resolvePlan('projects', [
      task({ title: 'Brief', assignee: 'U4', due_date: '2026-02-30', status: 'nope' }),
      update({ task: 'T1', status: 'done', due_date: '2026-12-11', assignee: 'U2' }),
      update({ task: 'T2', status: 'todo' }),
    ], teamCtx());
    expect(plan.items).toHaveLength(2);
    expect(plan.items[0]).toMatchObject({ kind: 'create_task', assignee: null, dueDate: null, status: 'todo' });
    expect(plan.items[1]).toMatchObject({ kind: 'update_task', taskId: 't-logo', changes: { status: 'done', statusLabel: 'Done', dueDate: '2026-12-11', assignee: DANA } });
    expect(plan.items[1].details).toEqual(['Website launch', 'Status: On-Progress → Done', 'Due: Thu 3 Dec → Fri 11 Dec', 'Person: Tom Okafor → Dana']);
    expect(plan.notes).toEqual(expect.arrayContaining([
      'Priya Nair is not on the project Website launch, so “Brief” was not given to them.',
      'A date that is not a real day was left out.',
      '“nope” is not a column of Website launch, so it was left out.',
    ]));
  });

  it('a project the person can only look at gets no changes', () => {
    const plan = resolvePlan('projects', [task({ project: 'P2', title: 'x' }), update({ task: 'T3', priority: 'low' })], teamCtx());
    expect(plan.items).toEqual([]);
    expect(plan.notes).toEqual(['You can only look at the project Hiring, so its changes were left out.']);
  });

  it('a comment and a delete; a delete is red, and left out when the owner closed Delete', () => {
    const raw: RawAction[] = [{ type: 'add_comment', task: 'T2', text: 'Draft is ready' }, { type: 'delete_task', task: 'T1' }];
    const plan = resolvePlan('projects', raw, teamCtx());
    expect(plan.items.map((i) => [i.kind, i.danger, i.head])).toEqual([
      ['add_comment', false, 'Comment on “Homepage copy”'],
      ['delete_task', true, 'Delete task “Logo”'],
    ]);
    expect((plan.items[0] as { visibleTo: string[] }).visibleTo).toEqual([SAM.userId, DANA.userId, TOM.userId]);
    const closed = resolvePlan('projects', raw, teamCtx({ rights: { viewer: false, canDelete: false, owner: false, seesTeamTime: false } }));
    expect(closed.items.map((i) => i.kind)).toEqual(['add_comment']);
    expect(closed.notes).toEqual(['You may not delete things, so “Logo” was left out.']);
  });

  it('refs that are not there, and a change that waits for one that was left out', () => {
    const plan = resolvePlan('projects', [
      { type: 'create_project', name: '', description: null, workspace: null },
      task({ project: 'A1', title: 'Child' }),
      update({ task: 'T9', status: 'done' }),
      task({ project: 'P7' }),
    ], teamCtx());
    expect(plan.items).toEqual([]);
    expect(plan.notes).toEqual(expect.arrayContaining(['A new project without a name was left out.', 'A change was left out: its task could not be found.', 'A new task was left out: its project could not be found.']));
  });

  it('a viewer gets no plan at all', () => {
    const plan = resolvePlan('projects', [task()], teamCtx({ rights: { viewer: true, canDelete: false, owner: false, seesTeamTime: false } }));
    expect(plan.items).toEqual([]);
    expect(plan.notes).toEqual(['You can only look at things in this team, so nothing can be changed.']);
  });

  it('numbers its changes from where the agent before it stopped', () => {
    const plan = resolvePlan('projects', [task()], teamCtx(), 4);
    expect(plan.items[0].id).toBe('a5');
  });
});

describe('the CRM', () => {
  it('a new lead with a note, a follow-up and a deal on it, waiting for the lead', () => {
    const plan = resolvePlan('sales', [
      { type: 'create_lead', first_name: 'Dana', last_name: 'Lee', email: 'dana@acme.example', phone: null, job_title: 'CTO', company: 'Acme', notes: null },
      { type: 'add_note', lead: 'A1', text: 'Met at the fair' },
      { type: 'add_follow_up', lead: 'A1', title: 'Call back', due_date: '2026-12-11' },
      { type: 'create_deal', name: 'Acme app', lead: 'A1', value: 1200, currency: 'usd', stage: null },
    ], teamCtx());
    expect(plan.notes).toEqual([]);
    expect(plan.items.map((i) => [i.kind, i.needs])).toEqual([['create_lead', null], ['add_note', 'a1'], ['add_follow_up', 'a1'], ['create_deal', 'a1']]);
    expect(plan.items[0]).toMatchObject({ workspaceId: WS, firstName: 'Dana', lastName: 'Lee', company: 'Acme' });
    expect(plan.items[3]).toMatchObject({ value: 1200, currency: 'USD', stageId: 'st-new', stageName: 'New', stageStatus: 'open', leadName: 'Dana Lee' });
  });

  it('changes to a listed lead and moving a deal; a status that is not a lead status is left out', () => {
    const plan = resolvePlan('sales', [
      { type: 'update_lead', lead: 'L1', status: 'connected', job_title: null, email: null, phone: null },
      { type: 'update_lead', lead: 'L2', status: 'married', job_title: null, email: null, phone: null },
      { type: 'move_deal', deal: 'D1', stage: 'S2' },
      { type: 'delete_lead', lead: 'L2' },
    ], teamCtx());
    expect(plan.items.map((i) => i.kind)).toEqual(['update_lead', 'move_deal', 'delete_lead']);
    expect(plan.items[0]).toMatchObject({ leadId: 'c-priya', changes: { leadStatus: 'connected' } });
    expect(plan.items[1]).toMatchObject({ dealId: 'd-site', stageId: 'st-won', stageStatus: 'won', contactId: 'c-priya' });
    expect(plan.items[2]).toMatchObject({ danger: true, leadName: 'Tom Okafor' });
    expect(plan.notes).toContain('“married” is not a lead status, so it was left out.');
  });

  it('a deal with no stage to go in is left out, plainly', () => {
    const plan = resolvePlan('sales', [{ type: 'create_deal', name: 'X', lead: null, value: null, currency: null, stage: null }], teamCtx({ stages: [] }));
    expect(plan.items).toEqual([]);
    expect(plan.notes).toEqual(['“X” was left out: the CRM has no deal stages in this workspace yet. Open CRM → Deals once to make them.']);
  });
});

describe('email, leave and invoices', () => {
  it('email: drafts only', () => {
    const plan = resolvePlan('email', [
      { type: 'draft_template', name: 'Welcome', subject: 'Hello {{first_name}}', body: 'Hi there' },
      { type: 'draft_campaign', name: 'Winter', subject: 'Winter offer', body: 'Our winter offer.' },
    ], teamCtx());
    expect(plan.items.map((i) => i.head)).toEqual(['New email template: “Welcome”', 'New campaign draft: “Winter” (not sent)']);
  });

  it('leave: counts the working days, and a request that ends before it starts is left out', () => {
    const plan = resolvePlan('hr', [
      { type: 'leave_request', leave_type: 'annual', start_date: '2026-12-21', end_date: '2026-12-24', half_day: false, reason: 'Family' },
      { type: 'leave_request', leave_type: 'sick', start_date: '2026-12-10', end_date: '2026-12-09', half_day: false, reason: null },
    ], teamCtx());
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]).toMatchObject({ leaveType: 'annual', startDate: '2026-12-21', endDate: '2026-12-24', days: 4 });
    expect(plan.items[0].head).toBe('Annual leave: Mon 21 Dec to Thu 24 Dec (4 days)');
    expect(plan.notes).toEqual(['A leave request that ends before it starts was left out.']);
  });

  it('invoices: for a lead with an email, sane lines; the others are left out', () => {
    const plan = resolvePlan('money', [
      { type: 'draft_invoice', customer: 'L1', currency: null, notes: null, lines: [{ description: 'Design', quantity: 3, price: 450 }, { description: '', quantity: 1, price: 1 }] },
      { type: 'draft_invoice', customer: 'L2', currency: 'EUR', notes: null, lines: [{ description: 'x', quantity: 1, price: 1 }] },
    ], teamCtx());
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]).toMatchObject({ customerName: 'Priya Nair', customerEmail: 'priya@acme.example', currency: null, lines: [{ description: 'Design', quantity: 3, price: 450 }] });
    expect(plan.items[0].details).toContain('3 × Design at 450.00 GBP');
    expect(plan.notes).toEqual(['Tom Okafor has no email, so no invoice was drafted for them.']);
  });

  it('a kind the agent does not have is never planned', () => {
    const plan = resolvePlan('email', [{ type: 'create_lead', first_name: 'X', last_name: null, email: null, phone: null, job_title: null, company: null, notes: null }], teamCtx());
    expect(plan.items).toEqual([]);
    expect(PRIYA.name).toBe('Priya Nair');
  });
});
