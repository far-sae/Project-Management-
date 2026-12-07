// "Yes, do it": the ticked changes are made one by one, with the person's own
// sign-in, through the same services a click uses. A change that waits for
// another that was not made is skipped; one that fails does not stop the
// others; every result says what happened, with a link to what was made.
import { describe, expect, it, vi } from 'vitest';
import { applyItems, type AiServices } from '@/lib/aiChat/apply';
import { resolvePlan } from '@/lib/aiChat/plan';
import { PROJECTS_FULL_MESSAGE } from '@/lib/publicError';
import { emptyCtx, ORG, SAM, teamCtx, WS } from './fixtures';

const ACTOR = { userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', organizationId: ORG, hr: true };

function services(over: Partial<AiServices> = {}): AiServices & { calls: Array<[string, unknown[]]> } {
  const calls: Array<[string, unknown[]]> = [];
  const note = <T,>(name: string, value: T) => vi.fn(async (...args: unknown[]) => {
    calls.push([name, args]);
    return value;
  });
  const s: AiServices = {
    createWorkspace: note('createWorkspace', { workspaceId: 'ws-new', name: 'Northwind Studio' }),
    createProject: note('createProject', { projectId: 'p-new', name: 'Website launch' }),
    createTask: note('createTask', { taskId: 't-new' }),
    updateTask: note('updateTask', undefined),
    addCommentWithGlobalSync: note('addCommentWithGlobalSync', {}),
    createNotificationsForTaskUpdate: note('createNotificationsForTaskUpdate', undefined),
    deleteTask: note('deleteTask', undefined),
    createContact: note('createContact', { id: 'c-new' }),
    updateContact: note('updateContact', {}),
    deleteContact: note('deleteContact', undefined),
    ensureCompaniesByName: note('ensureCompaniesByName', new Map([['acme', 'co-acme']])),
    createNote: note('createNote', { id: 'n-1' }),
    createFollowUp: note('createFollowUp', { id: 'f-1' }),
    createDeal: note('createDeal', { id: 'd-new' }),
    moveDealToStage: note('moveDealToStage', {}),
    saveTemplate: note('saveTemplate', { id: 'tpl-1' }),
    createCampaign: note('createCampaign', { id: 'cmp-1' }),
    createLeaveRequest: note('createLeaveRequest', { id: 'leave-1' }),
    draftInvoice: note('draftInvoice', { id: 'inv-1', number: 'INV-0007' }),
    ...over,
  };
  return Object.assign(s, { calls });
}

describe('applyItems', () => {
  it('a new account: the workspace, then the project in it, then its task in the new project', async () => {
    const plan = resolvePlan('projects', [
      { type: 'create_workspace', name: 'Northwind Studio' },
      { type: 'create_project', name: 'Website launch', description: null, workspace: 'A1' },
      { type: 'create_task', project: 'A2', title: 'Set up the domain', description: null, status: null, due_date: '2026-12-11', assignee: 'U1', priority: 'high' },
    ], emptyCtx());
    const s = services();
    const progress: number[] = [];
    const results = await applyItems(plan.items, ACTOR, s, (done) => progress.push(done));
    expect(results.map((r) => [r.id, r.ok, r.message])).toEqual([['a1', true, 'Made.'], ['a2', true, 'Made.'], ['a3', true, 'Made.']]);
    expect(results.map((r) => r.link?.to)).toEqual(['/dashboard', '/project/p-new', '/project/p-new']);
    expect(progress).toEqual([0, 1, 2, 3]);
    expect(s.calls.map(([n]) => n)).toEqual(['createWorkspace', 'createProject', 'createTask']);
    expect(s.calls[0][1]).toEqual([{ name: 'Northwind Studio', organizationId: ORG }]);
    const [owner, , , , input, org] = s.calls[1][1] as [string, string, string, string, Record<string, unknown>, string];
    expect([owner, org]).toEqual([SAM.userId, ORG]);
    expect(input).toMatchObject({ name: 'Website launch', workspaceId: 'ws-new' });
    const [, task] = s.calls[2][1] as [string, Record<string, unknown>];
    expect(task).toMatchObject({ projectId: 'p-new', projectName: 'Website launch', title: 'Set up the domain', status: 'todo', priority: 'high' });
    expect((task.dueDate as Date).getDate()).toBe(11);
    expect(task.assignees).toEqual([{ userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '' }]);
  });

  it('the plan has no more projects: the friendly sentence, and the tasks of that project are skipped', async () => {
    const plan = resolvePlan('projects', [
      { type: 'create_project', name: 'Website launch', description: null, workspace: null },
      { type: 'create_task', project: 'A1', title: 'Domain', description: null, status: null, due_date: null, assignee: null, priority: null },
      { type: 'add_comment', task: 'T2', text: 'Ready' },
    ], teamCtx());
    const s = services({ createProject: vi.fn(async () => { throw new Error('new row violates check: project_limit'); }) });
    const results = await applyItems(plan.items, ACTOR, s);
    expect(results.map((r) => [r.ok, r.message])).toEqual([
      [false, PROJECTS_FULL_MESSAGE],
      [false, 'Not made: it needs “Website launch”, which was not made.'],
      [true, 'Made.'],
    ]);
  });

  it('a change the person unticked: whatever needs it is skipped too', async () => {
    const plan = resolvePlan('sales', [
      { type: 'create_lead', first_name: 'Dana', last_name: null, email: null, phone: null, job_title: null, company: 'Acme', notes: 'From the fair' },
      { type: 'add_note', lead: 'A1', text: 'Hello' },
    ], teamCtx());
    const results = await applyItems([plan.items[1]], ACTOR, services());
    expect(results).toEqual([{ id: 'a2', ok: false, message: 'Not made: it needs “Dana”, which was not ticked.', link: null }]);
  });

  it('the CRM: a lead in its company, then its note, follow-up and deal on the new lead', async () => {
    const plan = resolvePlan('sales', [
      { type: 'create_lead', first_name: 'Dana', last_name: 'Lee', email: 'dana@acme.example', phone: null, job_title: null, company: 'Acme', notes: null },
      { type: 'add_note', lead: 'A1', text: 'Met at the fair' },
      { type: 'add_follow_up', lead: 'A1', title: 'Call back', due_date: '2026-12-11' },
      { type: 'create_deal', name: 'Acme app', lead: 'A1', value: 1200, currency: null, stage: null },
      { type: 'move_deal', deal: 'D1', stage: 'S2' },
    ], teamCtx());
    const s = services();
    const results = await applyItems(plan.items, ACTOR, s);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.map((r) => r.link?.to)).toEqual(['/crm/contacts/c-new', '/crm/contacts/c-new', '/crm/tasks', '/crm/deals/d-new', '/crm/deals/d-site']);
    const byName = Object.fromEntries(s.calls.map(([n, a]) => [n, a]));
    expect(byName.ensureCompaniesByName).toEqual([ORG, WS, ['Acme'], SAM.userId]);
    expect(byName.createContact).toEqual([expect.objectContaining({ organizationId: ORG, workspaceId: WS, firstName: 'Dana', lastName: 'Lee', companyId: 'co-acme' }), SAM.userId]);
    expect(byName.createNote).toEqual([{ organizationId: ORG, workspaceId: WS, body: 'Met at the fair', contactId: 'c-new' }, SAM.userId]);
    expect(byName.createFollowUp).toEqual([expect.objectContaining({ organizationId: ORG, workspaceId: WS, projectId: null, title: 'Call back', dueDate: '2026-12-11', contactId: 'c-new' }), SAM.userId, { actorId: SAM.userId }]);
    expect(byName.createDeal).toEqual([expect.objectContaining({ name: 'Acme app', stageId: 'st-new', status: 'open', value: 1200, contactId: 'c-new' }), SAM.userId]);
    expect(byName.moveDealToStage).toEqual(['d-site', 'st-won', 'won', 'Won', { actorId: SAM.userId }]);
  });

  it('deletes go through the delete services', async () => {
    const plan = resolvePlan('projects', [{ type: 'delete_task', task: 'T1' }], teamCtx());
    const s = services();
    const [r] = await applyItems(plan.items, ACTOR, s);
    expect(r).toEqual({ id: 'a1', ok: true, message: 'Deleted.', link: null });
    expect(s.calls).toEqual([['deleteTask', ['t-logo', ORG]]]);
  });

  it('email drafts are saved, never sent; leave is asked for; an invoice is drafted', async () => {
    const ctx = teamCtx();
    const items = [
      ...resolvePlan('email', [{ type: 'draft_campaign', name: 'Winter', subject: 'Hello {{first_name}}', body: 'Line one\n\nLine two' }], ctx).items,
      ...resolvePlan('hr', [{ type: 'leave_request', leave_type: 'annual', start_date: '2026-12-21', end_date: '2026-12-24', half_day: false, reason: null }], ctx, 1).items,
      ...resolvePlan('money', [{ type: 'draft_invoice', customer: 'L1', currency: 'EUR', notes: null, lines: [{ description: 'Design', quantity: 3, price: 450 }] }], ctx, 2).items,
    ];
    const s = services();
    const results = await applyItems(items, ACTOR, s);
    expect(results.map((r) => [r.ok, r.message, r.link?.to])).toEqual([
      [true, 'Saved as a draft. It was not sent.', '/email?tab=campaigns'],
      [true, 'Asked for.', '/hr?tab=leave'],
      [true, 'INV-0007 saved as a draft. It was not sent.', '/crm/invoices/inv-1'],
    ]);
    const campaign = s.calls.find(([n]) => n === 'createCampaign')![1][0] as Record<string, unknown>;
    expect(campaign).toMatchObject({ organizationId: ORG, workspaceId: WS, accountId: null, kind: 'bulk', name: 'Winter', subject: 'Hello {{first_name}}', scheduledAt: null });
    expect(String(campaign.bodyHtml)).toContain('Line two');
    expect(s.calls.find(([n]) => n === 'createLeaveRequest')![1]).toEqual([ORG, SAM.userId, { userId: SAM.userId, leaveType: 'annual', startDate: '2026-12-21', endDate: '2026-12-24', days: 4, halfDay: false, reason: null }]);
    expect(s.calls.find(([n]) => n === 'draftInvoice')![1]).toEqual([WS, { name: 'Priya Nair', email: 'priya@acme.example' }, { currency: 'EUR', notes: '', lines: [{ description: 'Design', quantity: 3, price: 450 }] }]);
  });

  it('a raw error never reaches the screen', async () => {
    const plan = resolvePlan('projects', [{ type: 'add_comment', task: 'T2', text: 'x' }], teamCtx());
    const s = services({ addCommentWithGlobalSync: vi.fn(async () => { throw new Error('new row violates row-level security policy for table "comments"'); }) });
    const [r] = await applyItems(plan.items, ACTOR, s);
    expect(r.ok).toBe(false);
    expect(r.message).toBe('You do not have permission to do this.');
  });
});
