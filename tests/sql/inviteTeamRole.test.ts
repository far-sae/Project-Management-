// @vitest-environment node
// An invitation says two roles (260): the role in the whole team (org_role)
// and the role in the one project. Only the owner may ask somebody in as an
// org admin; accepting gives the team role as chosen, never takes a role away,
// and a project role alone never makes an org admin (173/176 stay true).
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, one, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 120_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const DANA = '22222222-2222-4222-8222-222222222222'; // Dana: an org admin
const SAM = '33333333-3333-4333-8333-333333333333'; // Sam: an org member
const PRIYA = '44444444-4444-4444-8444-444444444444'; // Priya Nair: not in the team yet
const TOM = '55555555-5555-4555-8555-555555555555'; // Tom Okafor: not in the team yet
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WEBSITE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const APP = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

// The columns the hosted tables have and the base of the harness leaves out.
const PRELUDE = `
  alter table public.invitations
    add column if not exists invited_by uuid,
    add column if not exists inviter_name text,
    add column if not exists inviter_email text,
    add column if not exists project_name text,
    add column if not exists custom_role_id uuid,
    add column if not exists accepted_at timestamptz;
  alter table public.projects
    add column if not exists members jsonb default '[]'::jsonb,
    add column if not exists updated_at timestamptz;
  alter table public.organizations add column if not exists updated_at timestamptz;
  alter table public.user_profiles
    add column if not exists email text,
    add column if not exists display_name text,
    add column if not exists photo_url text;
`;
const FILES = ['036_time_tracking_and_expenses.sql', '173_project_admin_scope.sql', '260_invite_team_role.sql'];

type Member = { userId: string; role: string };

async function team(): Promise<PGlite> {
  const db = await openDbWith(PRELUDE, ...FILES);
  await db.query(
    `insert into auth.users (id, email) values ($1, 'owner@northwind.example'), ($2, 'dana@northwind.example'),
       ($3, 'sam@northwind.example'), ($4, 'priya@northwind.example'), ($5, 'tom@northwind.example')`,
    [OWNER, DANA, SAM, PRIYA, TOM],
  );
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER,
    JSON.stringify([
      { userId: OWNER, role: 'owner' },
      { userId: DANA, role: 'admin', email: 'dana@northwind.example' },
      { userId: SAM, role: 'member', email: 'sam@northwind.example' },
    ]),
  ]);
  await db.query(`insert into projects (project_id, organization_id, name, owner_id, members) values
    ($1, $3, 'Website', $4, '[]'::jsonb), ($2, $3, 'App', $4, '[]'::jsonb)`, [WEBSITE, APP, ORG, OWNER]);
  return db;
}

/** An invitation made by `by` in their own browser; returns its id. */
const invite = (db: PGlite, by: string, email: string, project: string | null, role: string, orgRole: string | null) =>
  asUser(db, by, () => one<string>(db,
    `insert into invitations (organization_id, project_id, email, role, org_role, invited_by, expires_at)
       values ($1, $2, $3, $4, $5, $6, now() + interval '7 days') returning invitation_id`,
    [ORG, project, email, role, orgRole, by]));

const accept = (db: PGlite, who: string, invitationId: string) =>
  asUser(db, who, () => one<{ ok: boolean; error?: string }>(db, `select accept_invitation($1, $2, 'Someone', '')`, [invitationId, ORG]));

const orgRole = async (db: PGlite, userId: string) =>
  (await one<Member[]>(db, `select members from organizations where organization_id = $1`, [ORG])).find((m) => m.userId === userId)?.role;

const projectRole = async (db: PGlite, project: string, userId: string) =>
  (await one<Member[]>(db, `select members from projects where project_id = $1`, [project])).find((m) => m.userId === userId)?.role;

describe('an invitation with a role in the whole team', () => {
  it("makes an org admin when the owner asked for one", async () => {
    const db = await team();
    const id = await invite(db, OWNER, 'priya@northwind.example', WEBSITE, 'admin', 'admin');
    expect(await accept(db, PRIYA, id)).toMatchObject({ ok: true });
    expect(await orgRole(db, PRIYA)).toBe('admin');
    expect(await projectRole(db, WEBSITE, PRIYA)).toBe('admin');
  });

  it('refuses an org admin invitation from an admin, also by changing one later', async () => {
    const db = await team();
    await expect(invite(db, DANA, 'priya@northwind.example', WEBSITE, 'admin', 'admin')).rejects.toThrow(/owner/i);
    const id = await invite(db, DANA, 'tom@northwind.example', WEBSITE, 'member', 'member');
    await expect(asUser(db, DANA, () => db.query(`update invitations set org_role = 'admin' where invitation_id = $1`, [id]))).rejects.toThrow(/owner/i);
    expect(await one(db, `select org_role from invitations where invitation_id = $1`, [id])).toBe('member');
    // Nor by sending the owner's org admin invitation to somebody else.
    const owners = await invite(db, OWNER, 'priya@northwind.example', WEBSITE, 'admin', 'admin');
    await expect(asUser(db, DANA, () => db.query(`update invitations set email = 'tom@northwind.example' where invitation_id = $1`, [owners]))).rejects.toThrow(/owner/i);
    // Cancelling it is fine.
    await asUser(db, DANA, () => db.query(`update invitations set status = 'cancelled' where invitation_id = $1`, [owners]));
    // An organisation-wide invitation as admin (no project, no team role) is the owner's too.
    await expect(invite(db, DANA, 'priya@northwind.example', null, 'admin', null)).rejects.toThrow(/owner/i);
  });

  it('lets an admin invite a member or a viewer', async () => {
    const db = await team();
    const id = await invite(db, DANA, 'tom@northwind.example', WEBSITE, 'member', 'member');
    expect(await accept(db, TOM, id)).toMatchObject({ ok: true });
    expect(await orgRole(db, TOM)).toBe('member');
  });

  it('does not make an org admin from a project admin invitation with team role member', async () => {
    const db = await team();
    const id = await invite(db, OWNER, 'tom@northwind.example', WEBSITE, 'admin', 'member');
    expect(await accept(db, TOM, id)).toMatchObject({ ok: true });
    expect(await orgRole(db, TOM)).toBe('member');
    expect(await projectRole(db, WEBSITE, TOM)).toBe('admin');
  });

  it('keeps the old safety for invitations made before 260 (no team role)', async () => {
    const db = await team();
    const id = await invite(db, OWNER, 'tom@northwind.example', WEBSITE, 'admin', null);
    expect(await accept(db, TOM, id)).toMatchObject({ ok: true });
    expect(await orgRole(db, TOM)).toBe('member');
  });

  it('never takes a role away: an org admin stays admin after a member invitation', async () => {
    const db = await team();
    const id = await invite(db, OWNER, 'dana@northwind.example', APP, 'member', 'member');
    expect(await accept(db, DANA, id)).toMatchObject({ ok: true });
    expect(await orgRole(db, DANA)).toBe('admin');
    expect(await projectRole(db, APP, DANA)).toBe('member');
    // A member asked in as a viewer stays a member.
    const id2 = await invite(db, OWNER, 'sam@northwind.example', APP, 'viewer', 'viewer');
    expect(await accept(db, SAM, id2)).toMatchObject({ ok: true });
    expect(await orgRole(db, SAM)).toBe('member');
  });

  it('makes a member an org admin when the owner asks for that', async () => {
    const db = await team();
    const id = await invite(db, OWNER, 'sam@northwind.example', APP, 'admin', 'admin');
    expect(await accept(db, SAM, id)).toMatchObject({ ok: true });
    expect(await orgRole(db, SAM)).toBe('admin');
    const owner = (await one<Member[]>(db, `select members from organizations where organization_id = $1`, [ORG])).filter((m) => m.role === 'owner');
    expect(owner).toEqual([expect.objectContaining({ userId: OWNER })]);
  });

  it('sets the project role from the team role: org admin -> Admin, org viewer -> Viewer', async () => {
    const db = await team();
    const a = await invite(db, OWNER, 'priya@northwind.example', WEBSITE, 'member', 'admin');
    expect(await one(db, `select role from invitations where invitation_id = $1`, [a])).toBe('admin');
    const v = await invite(db, DANA, 'tom@northwind.example', WEBSITE, 'admin', 'viewer');
    expect(await one(db, `select role from invitations where invitation_id = $1`, [v])).toBe('viewer');
    expect(await accept(db, TOM, v)).toMatchObject({ ok: true });
    expect(await orgRole(db, TOM)).toBe('viewer');
    expect(await projectRole(db, WEBSITE, TOM)).toBe('viewer');
  });

  it('accepts only the three team roles', async () => {
    const db = await team();
    await expect(invite(db, OWNER, 'tom@northwind.example', WEBSITE, 'member', 'owner')).rejects.toThrow();
  });

  it('shows the team role on the invitation link page', async () => {
    const db = await team();
    const id = await invite(db, OWNER, 'tom@northwind.example', WEBSITE, 'member', 'member');
    await db.query(`update invitations set token = 'tok-tom' where invitation_id = $1`, [id]);
    expect(await one(db, `select get_invitation_by_token('tok-tom')`)).toMatchObject({ orgRole: 'member', role: 'member' });
  });

  it('can be run again with invitations in place', async () => {
    const db = await team();
    const id = await invite(db, OWNER, 'priya@northwind.example', WEBSITE, 'admin', 'admin');
    await runFile(db, '260_invite_team_role.sql');
    expect(await accept(db, PRIYA, id)).toMatchObject({ ok: true });
    expect(await orgRole(db, PRIYA)).toBe('admin');
  });
});
