// Running the team through the AI page: inviting somebody to a project,
// changing a person's role in the team, opening or closing a page for a
// person, and the company's own settings. Each is offered only to somebody
// who may do it by hand, and what cannot be taken back starts unticked.
import { describe, expect, it, vi } from 'vitest';
import { applyItems, type AiServices } from '@/lib/aiChat/apply';
import { dataFor } from '@/lib/aiChat/data';
import { resolvePlan } from '@/lib/aiChat/plan';
import { AGENTS, CAREFUL_KINDS } from '../../../api/_automation/shared/aiChat';
import { outputSchemaOf } from '../../../api/_automation/aiChat';
import { DANA, ORG, PRIYA, SAM, TOM, teamCtx } from './fixtures';

const ACTOR = { userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', organizationId: ORG, hr: true };
// Sam owns the team. Dana is a member, Tom Okafor an Org admin, Priya Nair a viewer.
const PEOPLE = [
  { ...SAM, ref: 'U1', teamRole: 'owner' as const },
  { ...DANA, ref: 'U2', teamRole: 'member' as const },
  { ...TOM, ref: 'U3', teamRole: 'admin' as const },
  { ...PRIYA, ref: 'U4', teamRole: 'viewer' as const },
];
const OWNER_RIGHTS = { viewer: false, canDelete: true, owner: true, admin: true, seesTeamTime: true, canInvite: true };
const ctx = (over: Parameters<typeof teamCtx>[0] = {}) => {
  const base = teamCtx({ people: PEOPLE, teamOwnerId: SAM.userId, companyTimeZone: 'Europe/London', ...over });
  return {
    ...base,
    rights: { ...OWNER_RIGHTS, ...(over.rights ?? {}) },
    projects: over.projects ?? base.projects.map((p) => ({ ...p, canManage: p.canChange, canAddPeople: p.canChange })),
  };
};
/** Tom Okafor asking: an Org admin, not the owner. */
const asAdmin = (over: Parameters<typeof teamCtx>[0] = {}) => ctx({ me: TOM, rights: { ...OWNER_RIGHTS, owner: false }, ...over });
/** Dana asking: a member. */
const asMember = () => ctx({ me: DANA, rights: { ...OWNER_RIGHTS, owner: false, admin: false, canInvite: false } });
const section = (data: ReturnType<typeof dataFor>, name: string) => data.find((s) => s.name === name)?.lines ?? [];

const invite = { type: 'invite_person' as const, email: ' Elena@Northwind.example ', project: 'P1', project_role: 'member' as const, team_role: null as 'admin' | 'member' | 'viewer' | null };
const role = { type: 'set_person_role' as const, person: 'U2', role: 'admin' as 'admin' | 'member' | 'viewer' };
const page = { type: 'set_person_page' as const, person: 'U2', page: 'crm', open: true };
const company = { type: 'update_company' as const, name: null as string | null, currency: 'usd' as string | null, time_zone: null as string | null };

describe('the kinds of change', () => {
  it('belong to the agent of their part of the app, in the shape the AI must answer in', () => {
    const kinds = (id: string) => AGENTS.find((a) => a.id === id)?.kinds ?? [];
    expect(kinds('projects')).toEqual(expect.arrayContaining(['invite_person', 'set_person_role', 'set_person_page']));
    expect(kinds('money')).toContain('update_company');
    expect(outputSchemaOf('projects').safeParse({ reply: 'x', question: null, actions: [invite, role, page] }).success).toBe(true);
    expect(outputSchemaOf('projects').safeParse({ reply: 'x', question: null, actions: [{ ...role, role: 'owner' }] }).success).toBe(false);
    expect(outputSchemaOf('money').safeParse({ reply: 'x', question: null, actions: [company] }).success).toBe(true);
  });

  it('an invitation and a change of the company settings are never made by "Yes" alone', () => {
    expect(CAREFUL_KINDS).toEqual(expect.arrayContaining(['invite_person', 'update_company']));
  });
});

describe('what the AI is told', () => {
  it('who is in the team and with which role, for somebody who runs the team', () => {
    const data = dataFor('projects', ctx());
    expect(section(data, 'team')).toEqual([
      'U1 Sam <sam@northwind.example> | owner',
      'U2 Dana <dana@northwind.example> | member',
      'U3 Tom Okafor <tom@northwind.example> | Org admin',
      'U4 Priya Nair <priya@northwind.example> | viewer',
    ]);
    expect(section(data, 'you_may')).toEqual([
      'You may invite people to the projects you run.',
      'You may change the role of anybody in the team but your own: Org admin, member or viewer.',
      'You may open and close pages for one person.',
    ]);
  });

  it('what an Org admin may do with roles: less than the owner, and no pages', () => {
    expect(section(dataFor('projects', asAdmin()), 'you_may')).toEqual([
      'You may invite people to the projects you run.',
      'You may change a person between member and viewer. Only the owner makes or changes an Org admin.',
    ]);
  });

  it('nothing about roles and pages for a member, who cannot change them', () => {
    const data = dataFor('projects', asMember());
    expect(data.some((s) => s.name === 'team')).toBe(false);
    expect(data.some((s) => s.name === 'you_may')).toBe(false);
  });

  it('the company as it is set now, and whether the person may change it', () => {
    const data = dataFor('money', ctx());
    expect(section(data, 'company')).toEqual(['Name: Northwind Studio', 'Currency: GBP', 'Time zone: Europe/London']);
    expect(section(data, 'you_may')).toContain('You may change the company settings (name, currency, time zone).');
    expect(section(dataFor('money', asMember()), 'you_may')).not.toContain('You may change the company settings (name, currency, time zone).');
  });
});

describe('projects: invite a person', () => {
  it('is in the plan in red, and sends the invitation only when it is ticked', async () => {
    const plan = resolvePlan('projects', [invite], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'invite_person', projectId: 'p-web', projectName: 'Website launch', email: 'elena@northwind.example', projectRole: 'member', teamRole: 'member', danger: true });
    expect(plan.items[0].head).toBe('Invite elena@northwind.example to “Website launch”');
    expect(plan.items[0].details).toEqual([
      'In the project: Member. In the team: Member.',
      'An email with a link goes to them when you tick this and say yes. It cannot be taken back.',
    ]);
    const invitePerson = vi.fn(async () => ({ emailed: true, link: 'https://app.example/accept-invite/tok' }));
    const [result] = await applyItems(plan.items, ACTOR, { invitePerson } as unknown as AiServices);
    expect(invitePerson).toHaveBeenCalledWith({
      organizationId: ORG, projectId: 'p-web', projectName: 'Website launch', email: 'elena@northwind.example', projectRole: 'member', teamRole: 'member',
      inviter: { userId: SAM.userId, name: 'Sam', email: SAM.email },
    });
    expect(result).toMatchObject({ ok: true, message: 'Invited. The email went to elena@northwind.example.', link: { to: '/team', label: 'Open the team' } });
  });

  it('gives the link to pass on when the email did not go out', async () => {
    const plan = resolvePlan('projects', [invite], ctx());
    const invitePerson = vi.fn(async () => ({ emailed: false, link: 'https://app.example/accept-invite/tok' }));
    const [result] = await applyItems(plan.items, ACTOR, { invitePerson } as unknown as AiServices);
    expect(result).toMatchObject({ ok: true, message: 'The invitation was made, but the email did not go out. Send them this link yourself: https://app.example/accept-invite/tok' });
  });

  it('takes the roles asked for: a viewer of the project is a viewer of the team unless something else is said', () => {
    const viewer = resolvePlan('projects', [{ ...invite, project_role: 'viewer' }], ctx());
    expect(viewer.items[0]).toMatchObject({ projectRole: 'viewer', teamRole: 'viewer' });
    expect(viewer.items[0].details[0]).toBe('In the project: Viewer. In the team: Viewer (only looks).');
    const admin = resolvePlan('projects', [{ ...invite, project_role: 'admin', team_role: 'admin' }], ctx());
    expect(admin.items[0]).toMatchObject({ projectRole: 'admin', teamRole: 'admin' });
    expect(admin.items[0].details[0]).toBe('In the project: Project admin. In the team: Org admin.');
  });

  it('never lets anybody but the owner invite an Org admin: they come in as a member, and the plan says so', () => {
    const plan = resolvePlan('projects', [{ ...invite, project_role: 'admin', team_role: 'admin' }], asAdmin());
    expect(plan.items[0]).toMatchObject({ projectRole: 'admin', teamRole: 'member' });
    expect(plan.notes).toEqual(['Only the owner can invite an Org admin, so elena@northwind.example is invited as a member of the team.']);
  });

  it('is left out, with the reason, when it cannot be done', () => {
    expect(resolvePlan('projects', [invite], asMember()).notes).toEqual(['Inviting people is not open for you, so the invitation to elena@northwind.example was left out.']);
    expect(resolvePlan('projects', [{ ...invite, email: 'elena at northwind' }], ctx()).notes).toEqual(['An invitation was left out: “elena at northwind” is not an email address.']);
    expect(resolvePlan('projects', [{ ...invite, project: 'P9' }], ctx()).notes).toEqual(['An invitation was left out: its project could not be found.']);
    // P2 is a project the person only looks at.
    expect(resolvePlan('projects', [{ ...invite, project: 'P2' }], ctx()).notes).toEqual(['Only the people who run the project Hiring can invite to it, so that was left out.']);
    expect(resolvePlan('projects', [{ ...invite, email: DANA.email }], ctx()).notes).toEqual(['dana@northwind.example is already on the project Website launch, so that was left out.']);
    expect(resolvePlan('projects', [{ ...invite, email: SAM.email }], ctx()).notes).toEqual(['You cannot invite yourself.']);
  });
});

describe('projects: the role of a person in the team', () => {
  it('is changed by the owner, to any of the three', async () => {
    const plan = resolvePlan('projects', [role], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'set_person_role', personId: DANA.userId, personName: 'Dana', role: 'admin', before: 'member' });
    expect(plan.items[0].head).toBe('Make Dana an Org admin');
    expect(plan.items[0].details).toEqual(['Role in the team: member → Org admin', 'An Org admin runs the team: its projects, people and settings.']);
    const setPersonRole = vi.fn(async () => undefined);
    const [result] = await applyItems(plan.items, ACTOR, { setPersonRole } as unknown as AiServices);
    expect(setPersonRole).toHaveBeenCalledWith(ORG, DANA.userId, 'admin');
    expect(result).toMatchObject({ ok: true, message: 'Changed.', link: { to: '/team', label: 'Open the team' } });

    const viewer = resolvePlan('projects', [{ ...role, role: 'viewer' }], ctx());
    expect(viewer.items[0].head).toBe('Make Dana a viewer');
    expect(viewer.items[0].details).toEqual(['Role in the team: member → viewer', 'A viewer only looks: they cannot change anything.']);
  });

  it('by an Org admin only between member and viewer, and never for another Org admin', () => {
    expect(resolvePlan('projects', [{ ...role, role: 'viewer' }], asAdmin()).items[0]).toMatchObject({ personId: DANA.userId, role: 'viewer' });
    expect(resolvePlan('projects', [role], asAdmin()).notes).toEqual(['Only the owner can make somebody an Org admin, so that was left out.']);
    const other = asAdmin({ people: [...PEOPLE, { userId: 'u-kim', name: 'Kim', email: 'kim@northwind.example', photoURL: '', ref: 'U5', teamRole: 'admin' }] });
    expect(resolvePlan('projects', [{ ...role, person: 'U5', role: 'member' }], other).notes).toEqual(['Only the owner can change the role of an Org admin, so Kim was left out.']);
  });

  it('never for the owner, for oneself, or by a member', () => {
    expect(resolvePlan('projects', [{ ...role, person: 'U1', role: 'member' }], asAdmin()).notes).toEqual(['Sam is the owner of the team: their role cannot be changed.']);
    expect(resolvePlan('projects', [{ ...role, person: 'U3', role: 'member' }], asAdmin()).notes).toEqual(['You cannot change your own role.']);
    expect(resolvePlan('projects', [role], asMember()).notes).toEqual(['Only the owner and Org admins can change roles, so that was left out.']);
  });

  it('is left out when the person is not found, or has that role already', () => {
    expect(resolvePlan('projects', [{ ...role, person: 'U9' }], ctx()).notes).toEqual(['A change of role was left out: its person could not be found.']);
    expect(resolvePlan('projects', [{ ...role, role: 'member' }], ctx()).notes).toEqual(['Dana is a member already, so nothing was changed.']);
  });
});

describe('projects: a page for one person', () => {
  it('is opened or closed by the owner', async () => {
    const plan = resolvePlan('projects', [page, { ...page, person: 'U3', page: 'Calls', open: false }], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'set_person_page', personId: DANA.userId, personName: 'Dana', personRole: 'member', area: 'crm', pageLabel: 'CRM', open: true });
    expect(plan.items[0].head).toBe('Open CRM for Dana');
    expect(plan.items[0].details).toEqual(['Dana will see the CRM page.']);
    expect(plan.items[1]).toMatchObject({ personId: TOM.userId, personRole: 'admin', area: 'calls', pageLabel: 'Calls', open: false });
    expect(plan.items[1].head).toBe('Close Calls for Tom Okafor');
    expect(plan.items[1].details).toEqual(['Tom Okafor will no longer see the Calls page.']);
    const setPersonPage = vi.fn(async () => undefined);
    const results = await applyItems(plan.items, ACTOR, { setPersonPage } as unknown as AiServices);
    expect(setPersonPage).toHaveBeenNthCalledWith(1, ORG, { userId: DANA.userId, role: 'member' }, 'crm', true, SAM.userId);
    expect(setPersonPage).toHaveBeenNthCalledWith(2, ORG, { userId: TOM.userId, role: 'admin' }, 'calls', false, SAM.userId);
    expect(results[0]).toMatchObject({ ok: true, message: 'Changed.', link: { to: '/team', label: 'Open the team' } });
  });

  it('knows a page by its name on the Team page too', () => {
    expect(resolvePlan('projects', [{ ...page, page: 'Social media' }], ctx()).items[0]).toMatchObject({ area: 'social', pageLabel: 'Social media' });
    expect(resolvePlan('projects', [{ ...page, page: 'project management' }], ctx()).items[0]).toMatchObject({ area: 'dashboard' });
  });

  it('is the owner’s alone, and never for the owner or a viewer', () => {
    expect(resolvePlan('projects', [page], asAdmin()).notes).toEqual(['Only the owner can choose what a person sees, so that was left out.']);
    expect(resolvePlan('projects', [{ ...page, person: 'U1' }], ctx()).notes).toEqual(['Sam is the owner and always sees every page.']);
    expect(resolvePlan('projects', [{ ...page, person: 'U4' }], ctx()).notes).toEqual(['Priya Nair is a viewer: their pages are chosen on the Team page.']);
  });

  it('is left out for a page that is not one, or a person who is not found', () => {
    expect(resolvePlan('projects', [{ ...page, page: 'Billing' }], ctx()).notes).toEqual(['A page change was left out: “Billing” is not one of the pages.']);
    expect(resolvePlan('projects', [{ ...page, person: 'U9' }], ctx()).notes).toEqual(['A page change was left out: its person could not be found.']);
  });
});

describe('money: the company settings', () => {
  it('are changed by the people who run the team, in red, and say what the change does', async () => {
    const plan = resolvePlan('money', [{ ...company, name: ' Northwind Studio Ltd ', time_zone: 'America/New_York' }], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'update_company', changes: { name: 'Northwind Studio Ltd', currency: 'USD', timeZone: 'America/New_York' }, danger: true });
    expect(plan.items[0].head).toBe('Change the company settings');
    expect(plan.items[0].details).toEqual([
      'Name: Northwind Studio → Northwind Studio Ltd',
      'Currency: GBP → USD. New deals, invoices, expenses and pay start in it. What is written already keeps its own currency.',
      'Time zone: Europe/London → America/New_York. The days and hours of the team are counted in it.',
    ]);
    const updateCompany = vi.fn(async () => undefined);
    const [result] = await applyItems(plan.items, ACTOR, { updateCompany } as unknown as AiServices);
    expect(updateCompany).toHaveBeenCalledWith(ORG, { name: 'Northwind Studio Ltd', currency: 'USD', timeZone: 'America/New_York' });
    expect(result).toMatchObject({ ok: true, message: 'Changed.', link: { to: '/settings?tab=organization', label: 'Open the settings' } });
  });

  it('give only what changes', () => {
    const plan = resolvePlan('money', [company], ctx());
    expect(plan.items[0]).toMatchObject({ changes: { currency: 'USD' } });
    expect(plan.items[0].details).toHaveLength(1);
  });

  it('are left out when nothing would change, or what was asked for is not real', () => {
    expect(resolvePlan('money', [{ ...company, currency: 'GBP', name: 'Northwind Studio', time_zone: 'Europe/London' }], ctx()).notes).toEqual(['The company settings are like that already, so nothing was changed.']);
    expect(resolvePlan('money', [{ ...company, currency: 'XYZ' }], ctx()).notes).toEqual(['“XYZ” is not a currency the app knows, so it was left out.']);
    expect(resolvePlan('money', [{ ...company, currency: null, time_zone: 'London time' }], ctx()).notes).toEqual(['“London time” is not a time zone the app knows (it needs a name such as Europe/London), so it was left out.']);
    expect(resolvePlan('money', [{ ...company, currency: null }], ctx()).items).toEqual([]);
  });

  it('are not for a member', () => {
    const plan = resolvePlan('money', [company], asMember());
    expect(plan.items).toEqual([]);
    expect(plan.notes).toEqual(['Only the owner and Org admins can change the company settings, so that was left out.']);
  });
});
