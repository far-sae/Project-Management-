// @vitest-environment node
// An Org admin runs the team like the owner (261_admin_powers.sql): takes
// people out of a project, moves them to another project and changes a
// person's role between member and viewer. Making an Org admin, and changing
// or removing one, stays the owner's. A plain member can do none of it.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, one, openDbWith } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const TOM = '22222222-2222-4222-8222-222222222222'; // Tom Okafor: an Org admin, on no project
const PRIYA = '33333333-3333-4333-8333-333333333333'; // Priya Nair: an Org admin
const SAM = '55555555-5555-4555-8555-555555555555'; // Sam: a member
const DANA = '66666666-6666-4666-8666-666666666666'; // Dana: a member
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ALPHA = 'c0000000-0000-4000-8000-000000000001';
const BETA = 'c0000000-0000-4000-8000-000000000002';

// What the files lean on that the harness does not have.
const PRELUDE = `
  alter table public.projects add column members jsonb default '[]'::jsonb, add column stats jsonb, add column updated_at timestamptz;
  alter table public.organizations add column updated_at timestamptz;
  alter table public.invitations add column accepted_at timestamptz, add column custom_role_id uuid;
  alter table public.user_profiles add column email text, add column display_name text, add column photo_url text;
  create table public.tasks (task_id uuid primary key default gen_random_uuid(), project_id uuid, organization_id uuid,
    assignees jsonb default '[]'::jsonb, updated_at timestamptz);
  create table public.project_chat_messages (id uuid primary key default gen_random_uuid(), created_at timestamptz default now());
`;

const FILES = [
  '036_time_tracking_and_expenses.sql',
  '015_remove_member_sync_org_and_chat_retention.sql',
  '173_project_admin_scope.sql',
  '261_admin_powers.sql',
];

const member = (userId: string, role: string, email: string) => ({ userId, role, email, status: 'active' });

async function team(): Promise<PGlite> {
  const db = await openDbWith(PRELUDE, ...FILES);
  await db.query(`insert into auth.users (id, email) values ($1, 'olivia@example.com'), ($2, 'tom@example.com'), ($3, 'priya@example.com'), ($4, 'sam@example.com'), ($5, 'dana@example.com')`,
    [OWNER, TOM, PRIYA, SAM, DANA]);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([
      member(OWNER, 'owner', 'olivia@example.com'), member(TOM, 'admin', 'tom@example.com'), member(PRIYA, 'admin', 'priya@example.com'),
      member(SAM, 'member', 'sam@example.com'), member(DANA, 'member', 'dana@example.com'),
    ]),
  ]);
  await db.query(`insert into projects (project_id, organization_id, name, owner_id, members) values
    ($1, $3, 'Alpha', $4, $5::jsonb), ($2, $3, 'Beta', $4, '[]'::jsonb)`, [
    ALPHA, BETA, ORG, OWNER, JSON.stringify([
      { userId: SAM, role: 'admin', email: 'sam@example.com' },
      { userId: DANA, role: 'member', email: 'dana@example.com' },
      { userId: PRIYA, role: 'member', email: 'priya@example.com' },
    ]),
  ]);
  await db.query(`insert into tasks (project_id, organization_id, assignees) values ($1, $2, $3::jsonb)`, [ALPHA, ORG, JSON.stringify([{ userId: DANA }])]);
  return db;
}

const projectPeople = (db: PGlite, project: string) =>
  one<string[]>(db, `select coalesce(array_agg(m->>'userId' order by m->>'userId'), '{}') from projects, jsonb_array_elements(members) m where project_id = $1`, [project]);
const roleOf = (db: PGlite, who: string) =>
  one<string>(db, `select m->>'role' from organizations, jsonb_array_elements(members) m where m->>'userId' = $1`, [who]);
const inOrg = (db: PGlite, who: string) =>
  one<boolean>(db, `select exists (select 1 from organizations, jsonb_array_elements(members) m where m->>'userId' = $1)`, [who]);

describe('taking a person out of a project', () => {
  let db: PGlite;
  beforeEach(async () => { db = await team(); });

  it('works for an Org admin who is not on the project', async () => {
    await asUser(db, TOM, () => db.query(`select remove_member_from_project($1, $2, true)`, [ALPHA, DANA]));
    expect(await projectPeople(db, ALPHA)).not.toContain(DANA);
    expect(await one(db, `select jsonb_array_length(assignees) from tasks`)).toBe(0);
  });

  it('is refused to a plain member who does not manage the project', async () => {
    // Dana is a plain member of Alpha; Sam is a project admin there.
    await expect(asUser(db, DANA, () => db.query(`select remove_member_from_project($1, $2, false)`, [ALPHA, SAM]))).rejects.toThrow(/project owner, a project admin or an Org admin/);
    expect(await projectPeople(db, ALPHA)).toContain(SAM);
  });

  it('never takes out the project owner or yourself', async () => {
    await expect(asUser(db, TOM, () => db.query(`select remove_member_from_project($1, $2, false)`, [ALPHA, OWNER]))).rejects.toThrow(/project owner can't/);
    await expect(asUser(db, PRIYA, () => db.query(`select remove_member_from_project($1, $2, false)`, [ALPHA, PRIYA]))).rejects.toThrow(/yourself/);
  });

  it('keeps an Org admin in the team when they leave their last project', async () => {
    await asUser(db, TOM, () => db.query(`select remove_member_from_project($1, $2, false)`, [ALPHA, PRIYA]));
    expect(await projectPeople(db, ALPHA)).not.toContain(PRIYA);
    expect(await roleOf(db, PRIYA)).toBe('admin');
  });

  it('no longer lets anybody signed in run the old unchecked function', async () => {
    await expect(asUser(db, DANA, () => db.query(`select remove_project_member($1, $2, '', false)`, [ALPHA, SAM]))).rejects.toThrow(/permission denied/);
  });
});

describe('moving a person to another project', () => {
  let db: PGlite;
  beforeEach(async () => { db = await team(); });

  it('works for an Org admin, with the same project role, in one step', async () => {
    await asUser(db, TOM, () => db.query(`select move_member_to_project($1, $2, $3, true)`, [ALPHA, BETA, SAM]));
    expect(await projectPeople(db, ALPHA)).not.toContain(SAM);
    expect(await one(db, `select m->>'role' from projects, jsonb_array_elements(members) m where project_id = $1 and m->>'userId' = $2`, [BETA, SAM])).toBe('admin');
    expect(await inOrg(db, SAM)).toBe(true);
  });

  it('is refused to a member who does not manage both projects, and changes nothing', async () => {
    await expect(asUser(db, SAM, () => db.query(`select move_member_to_project($1, $2, $3, true)`, [ALPHA, BETA, DANA]))).rejects.toThrow(/projects you manage/);
    expect(await projectPeople(db, ALPHA)).toContain(DANA);
    expect(await projectPeople(db, BETA)).toEqual([]);
  });
});

describe('a person\'s organisation role', () => {
  let db: PGlite;
  beforeEach(async () => { db = await team(); });

  it('an Org admin changes a member to viewer and back', async () => {
    await asUser(db, TOM, () => db.query(`select set_org_member_role($1, $2, 'viewer')`, [ORG, SAM]));
    expect(await roleOf(db, SAM)).toBe('viewer');
    await asUser(db, TOM, () => db.query(`select set_org_member_role($1, $2, 'member')`, [ORG, SAM]));
    expect(await roleOf(db, SAM)).toBe('member');
  });

  it('an Org admin cannot make an Org admin, nor change or remove one', async () => {
    await expect(asUser(db, TOM, () => db.query(`select set_org_member_role($1, $2, 'admin')`, [ORG, SAM]))).rejects.toThrow(/Only the owner can make someone an Org admin/);
    await expect(asUser(db, TOM, () => db.query(`select set_org_member_role($1, $2, 'member')`, [ORG, PRIYA]))).rejects.toThrow(/Only the owner can change the role of an Org admin/);
    expect(await roleOf(db, SAM)).toBe('member');
    expect(await roleOf(db, PRIYA)).toBe('admin');
  });

  it('nobody changes the owner, and nobody their own role', async () => {
    await expect(asUser(db, TOM, () => db.query(`select set_org_member_role($1, $2, 'viewer')`, [ORG, OWNER]))).rejects.toThrow(/owner's role/);
    await expect(asUser(db, TOM, () => db.query(`select set_org_member_role($1, $2, 'viewer')`, [ORG, TOM]))).rejects.toThrow(/your own role/);
  });

  it('a plain member cannot change roles', async () => {
    await expect(asUser(db, SAM, () => db.query(`select set_org_member_role($1, $2, 'viewer')`, [ORG, DANA]))).rejects.toThrow(/owner and Org admins/);
    expect(await roleOf(db, DANA)).toBe('member');
  });

  it('the owner makes and unmakes an Org admin', async () => {
    await asUser(db, OWNER, () => db.query(`select set_org_member_role($1, $2, 'admin')`, [ORG, SAM]));
    expect(await roleOf(db, SAM)).toBe('admin');
    await asUser(db, OWNER, () => db.query(`select set_org_member_role($1, $2, 'member')`, [ORG, PRIYA]));
    expect(await roleOf(db, PRIYA)).toBe('member');
  });
});

describe('the organisations table keeps Org admins the owner\'s', () => {
  let db: PGlite;
  beforeEach(async () => { db = await team(); });

  // The table as the browser's role, past any row rule: the trigger is what is tested.
  const writeMembers = (who: string, sql: string) =>
    asUser(db, who, () => db.query(`update organizations set members = ${sql} where organization_id = $1`, [ORG]));
  const withRole = (user: string, role: string) =>
    `(select jsonb_agg(case when m->>'userId' = '${user}' then m || '{"role":"${role}"}'::jsonb else m end) from jsonb_array_elements(members) m)`;

  it('refuses an Org admin who writes somebody in as Org admin, or demotes or removes one', async () => {
    await expect(writeMembers(TOM, withRole(SAM, 'admin'))).rejects.toThrow(/make someone an Org admin/);
    await expect(writeMembers(TOM, withRole(PRIYA, 'member'))).rejects.toThrow(/change or remove an Org admin/);
    await expect(writeMembers(TOM, `(select jsonb_agg(m) from jsonb_array_elements(members) m where m->>'userId' <> '${PRIYA}')`))
      .rejects.toThrow(/change or remove an Org admin/);
  });

  it('lets an Org admin change a member to viewer, and the owner anything', async () => {
    await writeMembers(TOM, withRole(SAM, 'viewer'));
    expect(await roleOf(db, SAM)).toBe('viewer');
    await writeMembers(OWNER, withRole(SAM, 'admin'));
    expect(await roleOf(db, SAM)).toBe('admin');
  });

  it('only the owner invites somebody to the whole organisation as Org admin', async () => {
    const invite = (who: string, role: string) =>
      asUser(db, who, () => db.query(`insert into invitations (organization_id, project_id, email, role) values ($1, null, 'kai@example.com', $2)`, [ORG, role]));
    await expect(invite(TOM, 'admin')).rejects.toThrow(/Only the owner can invite someone as an Org admin/);
    await invite(TOM, 'member');
    await invite(OWNER, 'admin');
    expect(await one(db, `select count(*)::int from invitations`)).toBe(2);
  });

  it('still lets a person accept the owner\'s invitation as Org admin', async () => {
    const KAI = '77777777-7777-4777-8777-777777777777';
    await db.query(`insert into auth.users (id, email) values ($1, 'kai@example.com')`, [KAI]);
    const id = await one<string>(db, `insert into invitations (organization_id, project_id, email, role, status) values ($1, null, 'kai@example.com', 'admin', 'pending') returning invitation_id`, [ORG]);
    const answer = await asUser(db, KAI, () => one<{ ok: boolean }>(db, `select accept_invitation($1, $2, 'Kai', '')`, [id, ORG]));
    expect(answer.ok).toBe(true);
    expect(await roleOf(db, KAI)).toBe('admin');
  });
});
