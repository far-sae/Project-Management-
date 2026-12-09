// More that the AI page can do for the people who run the team: change and
// delete a project, change a deal, plan a meeting with a lead, and send an
// email to a lead. Sending and deleting are never done without a tick: they
// start unticked, in red, like every change that cannot be taken back.
import { describe, expect, it, vi } from 'vitest';
import { applyItems, type AiServices } from '@/lib/aiChat/apply';
import { resolvePlan } from '@/lib/aiChat/plan';
import { AGENTS, CAREFUL_KINDS, DELETE_KINDS } from '../../../api/_automation/shared/aiChat';
import { outputSchemaOf } from '../../../api/_automation/aiChat';
import { ORG, SAM, teamCtx, WS } from './fixtures';

const ACTOR = { userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', organizationId: ORG, hr: true };
const ctx = (over: Parameters<typeof teamCtx>[0] = {}) => {
  const base = teamCtx(over);
  return {
    ...base,
    rights: { ...base.rights, canEmailLeads: true, canPlanMeetings: true, ...(over.rights ?? {}) },
    projects: over.projects ?? base.projects.map((p) => ({ ...p, canManage: p.canChange })),
  };
};

describe('the kinds of change', () => {
  it('belong to the agent of their part of the app', () => {
    const kinds = (id: string) => AGENTS.find((a) => a.id === id)?.kinds ?? [];
    expect(kinds('projects')).toEqual(expect.arrayContaining(['update_project', 'delete_project']));
    expect(kinds('sales')).toEqual(expect.arrayContaining(['update_deal', 'plan_meeting', 'email_lead']));
    expect(DELETE_KINDS).toContain('delete_project');
    // What cannot be taken back: every delete, and an email that goes out.
    expect(CAREFUL_KINDS).toEqual(expect.arrayContaining([...DELETE_KINDS, 'email_lead']));
  });

  it('are in the shape the AI must answer in', () => {
    const sales = outputSchemaOf('sales');
    const ok = sales.safeParse({ reply: 'Here is the plan.', question: null, actions: [
      { type: 'email_lead', lead: 'L1', subject: 'Your quote', body: 'Hello Priya' },
      { type: 'plan_meeting', lead: 'L1', title: 'Kick-off', date: '2026-12-10', time: '15:00', minutes: 30 },
      { type: 'update_deal', deal: 'D1', name: null, value: 6500, close_date: null },
    ] });
    expect(ok.success).toBe(true);
    const projects = outputSchemaOf('projects');
    expect(projects.safeParse({ reply: 'x', question: null, actions: [{ type: 'update_project', project: 'P1', name: 'New site', description: null }, { type: 'delete_project', project: 'P1' }] }).success).toBe(true);
    // An agent does not take another agent's kinds.
    expect(projects.safeParse({ reply: 'x', question: null, actions: [{ type: 'email_lead', lead: 'L1', subject: 's', body: 'b' }] }).success).toBe(false);
  });
});

describe('projects: change and delete', () => {
  it('renames a project and changes what it says about itself', () => {
    const plan = resolvePlan('projects', [{ type: 'update_project', project: 'P1', name: '  New website ', description: 'The 2027 site' }], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'update_project', projectId: 'p-web', projectName: 'Website launch', changes: { name: 'New website', description: 'The 2027 site' }, danger: false });
    expect(plan.items[0].head).toBe('Change project “Website launch”');
    expect(plan.items[0].details).toEqual(['Name: Website launch → New website', 'Description: The 2027 site']);
  });

  it('plans nothing when nothing changes', () => {
    expect(resolvePlan('projects', [{ type: 'update_project', project: 'P1', name: 'Website launch', description: null }], ctx()).items).toEqual([]);
  });

  it('deletes a project in red, unticked, and only for somebody who runs it and may delete', () => {
    const plan = resolvePlan('projects', [{ type: 'delete_project', project: 'P1' }], ctx());
    expect(plan.items[0]).toMatchObject({ kind: 'delete_project', projectId: 'p-web', projectName: 'Website launch', danger: true });
    expect(plan.items[0].details).toEqual(['With its 2 tasks and their comments. It cannot be brought back.']);

    const noDelete = resolvePlan('projects', [{ type: 'delete_project', project: 'P1' }], ctx({ rights: { viewer: false, canDelete: false, owner: false, seesTeamTime: false } }));
    expect(noDelete.items).toEqual([]);
    expect(noDelete.notes).toEqual(['You may not delete things, so “Website launch” was left out.']);

    const notMine = resolvePlan('projects', [{ type: 'delete_project', project: 'P2' }, { type: 'update_project', project: 'P2', name: 'X', description: null }], ctx());
    expect(notMine.items).toEqual([]);
    expect(notMine.notes).toEqual(['Only the people who run the project Hiring can change or delete it, so that was left out.']);
  });

  it('are made through the project services', async () => {
    const calls: Array<[string, unknown[]]> = [];
    const s = { updateProject: vi.fn(async (...a: unknown[]) => { calls.push(['updateProject', a]); }), deleteProject: vi.fn(async (...a: unknown[]) => { calls.push(['deleteProject', a]); }) } as unknown as AiServices;
    const plan = resolvePlan('projects', [{ type: 'update_project', project: 'P1', name: 'New website', description: null }, { type: 'delete_project', project: 'P1' }], ctx());
    const results = await applyItems(plan.items, ACTOR, s);
    expect(calls).toEqual([['updateProject', ['p-web', { name: 'New website' }, ORG]], ['deleteProject', ['p-web', ORG]]]);
    expect(results.map((r) => [r.ok, r.message])).toEqual([[true, 'Changed.'], [true, 'Deleted.']]);
    expect(results[0].link).toEqual({ to: '/project/p-web', label: 'Open the project' });
  });
});

describe('sales: change a deal', () => {
  it('changes the name, the value and the day it should close, and only what differs', () => {
    const plan = resolvePlan('sales', [{ type: 'update_deal', deal: 'D1', name: null, value: 6500, close_date: '2026-12-18' }], ctx());
    expect(plan.items[0]).toMatchObject({ kind: 'update_deal', dealId: 'd-site', dealName: 'Acme website', changes: { value: 6500, expectedCloseDate: '2026-12-18' } });
    expect(plan.items[0].details).toEqual(['Value: 5000.00 → 6500.00 GBP', 'Closes: Fri 18 Dec']);
    expect(resolvePlan('sales', [{ type: 'update_deal', deal: 'D1', name: 'Acme website', value: 5000, close_date: null }], ctx()).items).toEqual([]);
    expect(resolvePlan('sales', [{ type: 'update_deal', deal: 'D9', name: 'x', value: null, close_date: null }], ctx()).notes).toEqual(['A change was left out: its deal could not be found.']);
  });

  it('is made through the deal service', async () => {
    const updateDeal = vi.fn(async () => ({}));
    const plan = resolvePlan('sales', [{ type: 'update_deal', deal: 'D1', name: 'Acme site', value: -5, close_date: null }], ctx());
    await applyItems(plan.items, ACTOR, { updateDeal } as unknown as AiServices);
    // A value below nothing is not a value.
    expect(updateDeal).toHaveBeenCalledWith('d-site', { name: 'Acme site' });
  });
});

describe('sales: plan a meeting with a lead', () => {
  it('plans it on the day and at the time that were said, for half an hour unless told', () => {
    const plan = resolvePlan('sales', [{ type: 'plan_meeting', lead: 'L1', title: 'Kick-off', date: '2026-12-10', time: '15:00', minutes: null }], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'plan_meeting', leadId: 'c-priya', leadName: 'Priya Nair', workspaceId: WS, title: 'Kick-off', day: '2026-12-10', time: '15:00', minutes: 30, danger: false });
    expect(plan.items[0].head).toBe('Meeting with Priya Nair: “Kick-off”');
    expect(plan.items[0].details).toEqual(['Thu 10 Dec at 15:00, 30 minutes', 'A video meeting with a link. The link is not emailed: send it from the lead’s page.']);
  });

  it('leaves out a meeting in the past, at a time that is not one, or for somebody who may not plan meetings', () => {
    expect(resolvePlan('sales', [{ type: 'plan_meeting', lead: 'L1', title: 'Kick-off', date: '2026-12-01', time: '15:00', minutes: 30 }], ctx()).notes).toEqual(['“Kick-off” was left out: its day has passed.']);
    expect(resolvePlan('sales', [{ type: 'plan_meeting', lead: 'L1', title: 'Kick-off', date: '2026-12-10', time: '25:99', minutes: 30 }], ctx()).notes).toEqual(['“Kick-off” was left out: its time could not be read.']);
    const closed = resolvePlan('sales', [{ type: 'plan_meeting', lead: 'L1', title: 'Kick-off', date: '2026-12-10', time: '15:00', minutes: 30 }], ctx({ rights: { viewer: false, canDelete: true, owner: false, seesTeamTime: false, canPlanMeetings: false, canEmailLeads: true } }));
    expect(closed.items).toEqual([]);
    expect(closed.notes).toEqual(['Meetings with leads are not open for you, so “Kick-off” was left out.']);
  });

  it('makes the link and writes the meeting down, and sends nothing', async () => {
    const planMeeting = vi.fn(async () => ({ id: 'm-1' }));
    const plan = resolvePlan('sales', [{ type: 'plan_meeting', lead: 'L1', title: 'Kick-off', date: '2026-12-10', time: '15:00', minutes: 45 }], ctx());
    const [result] = await applyItems(plan.items, ACTOR, { planMeeting } as unknown as AiServices);
    expect(planMeeting).toHaveBeenCalledWith({ organizationId: ORG, workspaceId: WS, contactId: 'c-priya', title: 'Kick-off', startsAt: new Date(2026, 11, 10, 15, 0, 0), durationMinutes: 45 });
    expect(result).toMatchObject({ ok: true, message: 'Planned. The link was not emailed.', link: { to: '/crm/contacts/c-priya', label: 'Open the lead' } });
  });
});

describe('sales: send an email to a lead', () => {
  const email = { type: 'email_lead' as const, lead: 'L1', subject: ' Your quote ', body: 'Hello Priya,\n\nHere is the quote.\n\nSam' };

  it('is in the plan in red and unticked, with who it goes to and what it says', () => {
    const plan = resolvePlan('sales', [email], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'email_lead', leadId: 'c-priya', leadName: 'Priya Nair', leadEmail: 'priya@acme.example', workspaceId: WS, subject: 'Your quote', danger: true });
    expect(plan.items[0].head).toBe('Send an email to Priya Nair');
    expect(plan.items[0].details).toEqual([
      'To priya@acme.example, from your CRM mailbox. It is sent when you tick it and say yes, and cannot be taken back.',
      'Subject: Your quote',
      '“Hello Priya,\n\nHere is the quote.\n\nSam”',
    ]);
  });

  it('is left out for a lead with no address, without a subject or words, with something still to fill in, or when emailing leads is closed', () => {
    expect(resolvePlan('sales', [{ ...email, lead: 'L2' }], ctx()).notes).toEqual(['The email to Tom Okafor was left out: this lead has no email address.']);
    expect(resolvePlan('sales', [{ ...email, subject: ' ' }], ctx()).notes).toEqual(['The email to Priya Nair was left out: it needs a subject and a message.']);
    expect(resolvePlan('sales', [{ ...email, body: 'Hello {{first_name}}, [your name]' }], ctx()).notes).toEqual(['The email to Priya Nair was left out: it still has blanks to fill in.']);
    const closed = resolvePlan('sales', [email], ctx({ rights: { viewer: false, canDelete: true, owner: false, seesTeamTime: false, canEmailLeads: false, canPlanMeetings: true } }));
    expect(closed.items).toEqual([]);
    expect(closed.notes).toEqual(['Emails to leads are not open for you, so the email to Priya Nair was left out.']);
  });

  it('goes out through the CRM mailbox when it was ticked, and says who it went to', async () => {
    const emailLead = vi.fn(async () => ({ sentTo: 'priya@acme.example' }));
    const plan = resolvePlan('sales', [email], ctx());
    const [result] = await applyItems(plan.items, ACTOR, { emailLead } as unknown as AiServices);
    expect(emailLead).toHaveBeenCalledWith(WS, 'c-priya', { subject: 'Your quote', body: 'Hello Priya,\n\nHere is the quote.\n\nSam' });
    expect(result).toMatchObject({ ok: true, message: 'Sent to priya@acme.example.', link: { to: '/crm/contacts/c-priya', label: 'Open the lead' } });
  });

  it('says when it waits for the sending hours instead of going now', async () => {
    const emailLead = vi.fn(async () => ({ sentTo: 'priya@acme.example', queued: true, when: 'It goes on Monday at 09:00 (Europe/London).' }));
    const plan = resolvePlan('sales', [email], ctx());
    const [result] = await applyItems(plan.items, ACTOR, { emailLead } as unknown as AiServices);
    expect(result.message).toBe('It waits. It goes on Monday at 09:00 (Europe/London).');
  });
});
