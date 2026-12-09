// @vitest-environment node
// An Org admin runs one workspace (267_org_admin_own_workspace.sql): the one
// the owner put them in. There they do everything; of every other workspace
// they see nothing, also not a project they were added to. An Org admin who is
// not placed yet keeps what they had. Only the owner places an Org admin.
// The owner and plain members are not changed.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDbWith } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const TOM = '22222222-2222-4222-8222-222222222222'; // Tom Okafor: the Org admin of workspace A
const PRIYA = '33333333-3333-4333-8333-333333333333'; // Priya Nair: an Org admin not placed yet
const SAM = '55555555-5555-4555-8555-555555555555'; // Sam: a member, on a project of workspace B
const DANA = '66666666-6666-4666-8666-666666666666'; // Dana: a member, on no project
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS_A = 'b0000000-0000-4000-8000-00000000000a';
const WS_B = 'b0000000-0000-4000-8000-00000000000b';
const ALPHA = 'c0000000-0000-4000-8000-000000000001'; // in A
const BETA = 'c0000000-0000-4000-8000-000000000002'; // in B, Tom was added to it

// What the files lean on that the harness does not have: the people on a
// project, and the row rules of projects as 166 left them.
const PRELUDE = `
  alter table public.projects add column members jsonb default '[]'::jsonb;
`;
const AFTER = `
  alter table public.projects enable row level security;
  grant select, insert, update, delete on public.projects to authenticated;
  drop policy if exists "projects_member_select" on public.projects;
  create policy "projects_member_select" on public.projects for select to authenticated using (public.can_access_project(project_id));
  drop policy if exists "projects_write" on public.projects;
  create policy "projects_write" on public.projects for all to authenticated
    using (owner_id = auth.uid() or public.is_org_admin_or_owner(organization_id))
    with check (owner_id = auth.uid() or public.is_org_admin_or_owner(organization_id));
  grant select, insert, update, delete on public.workspaces to authenticated;
`;

const FILES = ['036_time_tracking_and_expenses.sql', '185_hr_person_workspace.sql', '267_org_admin_own_workspace.sql'];
const member = (userId: string, role: string) => ({ userId, role, status: 'active' });

async function team(files: string[] = FILES): Promise<PGlite> {
  const db = await openDbWith(PRELUDE, ...files);
  await db.exec(AFTER);
  await db.query(`insert into auth.users (id, email) values ($1, 'olivia@example.com'), ($2, 'tom@example.com'), ($3, 'priya@example.com'), ($4, 'sam@example.com'), ($5, 'dana@example.com')`,
    [OWNER, TOM, PRIYA, SAM, DANA]);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([member(OWNER, 'owner'), member(TOM, 'admin'), member(PRIYA, 'admin'), member(SAM, 'member'), member(DANA, 'member')]),
  ]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $3, 'Studio'), ($2, $3, 'Agency')`, [WS_A, WS_B, ORG]);
  await db.query(`insert into projects (project_id, organization_id, workspace_id, name, owner_id, members) values
    ($1, $3, $4, 'Alpha', $6, '[]'::jsonb), ($2, $3, $5, 'Beta', $6, $7::jsonb)`, [
    ALPHA, BETA, ORG, WS_A, WS_B, OWNER, JSON.stringify([{ userId: TOM, role: 'admin' }, { userId: SAM, role: 'member' }]),
  ]);
  // The owner puts Tom in workspace A.
  await asUser(db, OWNER, () => db.query(`insert into hr_person_workspaces (organization_id, user_id, workspace_id) values ($1, $2, $3)`, [ORG, TOM, WS_A]));
  return db;
}

const ask = <T>(db: PGlite, who: string, sql: string, params: unknown[] = []) => asUser(db, who, () => one<T>(db, sql, params));
const names = async (db: PGlite, who: string) =>
  (await asUser(db, who, () => db.query<{ name: string }>(`select name from projects order by name`))).rows.map((r) => r.name);

describe('the workspace of an Org admin', () => {
  it('is the one the owner put them in; nobody else has a fence', async () => {
    const db = await team();
    expect(await ask(db, TOM, `select org_admin_home($1)`, [ORG])).toBe(WS_A);
    for (const who of [OWNER, PRIYA, SAM, DANA]) expect(await ask(db, who, `select org_admin_home($1)`, [ORG])).toBeNull();
    expect(await ask(db, TOM, `select admin_fence($1, $2)`, [ORG, WS_A])).toBe(true);
    expect(await ask(db, TOM, `select admin_fence($1, $2)`, [ORG, WS_B])).toBe(false);
    // Rows that are in no workspace are not theirs either.
    expect(await ask(db, TOM, `select admin_fence($1, null)`, [ORG])).toBe(false);
    for (const who of [OWNER, PRIYA, SAM]) {
      expect(await ask(db, who, `select admin_fence($1, $2)`, [ORG, WS_B])).toBe(true);
      expect(await ask(db, who, `select admin_fence($1, null)`, [ORG])).toBe(true);
    }
  });

  it('is all of the workspaces they can open, even when they were added to a project of another one', async () => {
    const db = await team();
    expect(await ask(db, TOM, `select can_access_workspace($1)`, [WS_A])).toBe(true);
    expect(await ask(db, TOM, `select can_access_workspace($1)`, [WS_B])).toBe(false);
    expect(await ask(db, TOM, `select can_access_crm_scope($1, $2)`, [ORG, WS_B])).toBe(false);
    expect(await ask(db, TOM, `select can_access_crm_scope($1, null)`, [ORG])).toBe(false);
    expect(await ask(db, TOM, `select can_access_email_scope($1, $2)`, [ORG, WS_A])).toBe(true);
    expect(await ask(db, TOM, `select can_access_email_scope($1, $2)`, [ORG, WS_B])).toBe(false);
    // The owner, an Org admin who is not placed yet, and a member are as before.
    for (const who of [OWNER, PRIYA]) {
      expect(await ask(db, who, `select can_access_workspace($1)`, [WS_A])).toBe(true);
      expect(await ask(db, who, `select can_access_workspace($1)`, [WS_B])).toBe(true);
      expect(await ask(db, who, `select can_access_crm_scope($1, null)`, [ORG])).toBe(true);
    }
    expect(await ask(db, SAM, `select can_access_workspace($1)`, [WS_B])).toBe(true);
    expect(await ask(db, SAM, `select can_access_workspace($1)`, [WS_A])).toBe(false);
    expect(await ask(db, DANA, `select can_access_workspace($1)`, [WS_B])).toBe(false);
  });
});

describe('projects', () => {
  it('are seen and run inside the workspace only', async () => {
    const db = await team();
    expect(await names(db, TOM)).toEqual(['Alpha']);
    expect(await names(db, OWNER)).toEqual(['Alpha', 'Beta']);
    expect(await names(db, PRIYA)).toEqual(['Alpha', 'Beta']);
    expect(await names(db, SAM)).toEqual(['Beta']);
    expect(await ask(db, TOM, `select can_access_project($1)`, [BETA])).toBe(false);
    expect(await ask(db, TOM, `select project_access_role($1)`, [BETA])).toBe('none');
    expect(await ask(db, TOM, `select can_manage_project_members($1)`, [BETA])).toBe(false);
    expect(await ask(db, TOM, `select project_access_role($1)`, [ALPHA])).toBe('admin');
    expect(await ask(db, TOM, `select can_manage_project_members($1)`, [ALPHA])).toBe(true);
    expect(await ask(db, SAM, `select project_access_role($1)`, [BETA])).toBe('member');
  });

  it('are made in the workspace, and never moved out of it or into it from outside', async () => {
    const db = await team();
    await asUser(db, TOM, () => db.query(`insert into projects (organization_id, workspace_id, name, owner_id) values ($1, $2, 'Gamma', $3)`, [ORG, WS_A, TOM]));
    await expect(asUser(db, TOM, () => db.query(`insert into projects (organization_id, workspace_id, name, owner_id) values ($1, $2, 'Delta', $3)`, [ORG, WS_B, TOM])))
      .rejects.toThrow(/your own workspace/);
    await expect(asUser(db, TOM, () => db.query(`update projects set workspace_id = $2 where project_id = $1`, [ALPHA, WS_B]))).rejects.toThrow(/your own workspace/);
    // A function that works for the person (it skips the row rules) is stopped all the same.
    await db.exec(`create or replace function public.test_move(p uuid, w uuid) returns void language sql security definer as $$ update public.projects set workspace_id = w where project_id = p $$`);
    await expect(asUser(db, TOM, () => db.query(`select test_move($1, $2)`, [BETA, WS_A]))).rejects.toThrow(/another workspace/);
    await asUser(db, OWNER, () => db.query(`select test_move($1, $2)`, [BETA, WS_A]));
    expect(await names(db, TOM)).toEqual(['Alpha', 'Beta', 'Gamma']);
    // The server is never fenced.
    await asService(db, () => db.query(`update projects set workspace_id = $2 where project_id = $1`, [BETA, WS_B]));
  });
});

describe('workspaces and who is in them', () => {
  it('are added and deleted by the owner; a placed Org admin changes their own only', async () => {
    const db = await team();
    await expect(asUser(db, TOM, () => db.query(`insert into workspaces (workspace_id, organization_id, name) values (gen_random_uuid(), $1, 'Third')`, [ORG]))).rejects.toThrow(/Only the owner can add/);
    await expect(asUser(db, TOM, () => db.query(`delete from workspaces where workspace_id = $1`, [WS_B]))).rejects.toThrow(/Only the owner can delete/);
    await expect(asUser(db, TOM, () => db.query(`update workspaces set name = 'Mine now' where workspace_id = $1`, [WS_B]))).rejects.toThrow(/your own workspace/);
    await asUser(db, TOM, () => db.query(`update workspaces set name = 'Studio 2' where workspace_id = $1`, [WS_A]));
    await asUser(db, OWNER, () => db.query(`insert into workspaces (workspace_id, organization_id, name) values (gen_random_uuid(), $1, 'Third')`, [ORG]));
  });

  it('an Org admin places people in their own workspace only, and never an Org admin', async () => {
    const db = await team();
    const place = (who: string, person: string, ws: string) =>
      asUser(db, who, () => db.query(`insert into hr_person_workspaces (organization_id, user_id, workspace_id) values ($1, $2, $3)
        on conflict (organization_id, user_id) do update set workspace_id = excluded.workspace_id`, [ORG, person, ws]));
    const home = (person: string) => one<string | null>(db, `select workspace_id from hr_person_workspaces where user_id = $1`, [person]);

    await place(TOM, DANA, WS_A);
    expect(await home(DANA)).toBe(WS_A);
    await expect(place(TOM, SAM, WS_B)).rejects.toThrow(/row-level security/);
    // Tom cannot lift his own fence, or move Priya.
    await expect(place(TOM, TOM, WS_B)).rejects.toThrow(/row-level security/);
    await asUser(db, TOM, () => db.query(`delete from hr_person_workspaces where user_id = $1`, [TOM]));
    expect(await home(TOM)).toBe(WS_A);
    await expect(place(TOM, PRIYA, WS_A)).rejects.toThrow(/row-level security/);
    // An Org admin who is not placed yet cannot place themself either.
    await expect(place(PRIYA, PRIYA, WS_B)).rejects.toThrow(/row-level security/);
    // The owner places anybody.
    await place(OWNER, PRIYA, WS_B);
    await place(OWNER, TOM, WS_B);
    expect(await home(TOM)).toBe(WS_B);
    expect(await ask(db, PRIYA, `select can_access_workspace($1)`, [WS_A])).toBe(false);
  });
});

describe('where the credits went', () => {
  const CREDIT_FILES = ['036_time_tracking_and_expenses.sql', '185_hr_person_workspace.sql', '228_credits.sql', '234_credit_usage.sql', '267_org_admin_own_workspace.sql'];
  type Usage = { allowed: boolean; used: number; bought: number; workspaceId: string | null; byPerson: Array<{ userId: string | null; credits: number }> };

  it('an Org admin reads the use of their own workspace, and not what was bought', async () => {
    const db = await team(CREDIT_FILES);
    await db.query(`insert into user_profiles (id, organization_id) values ($1, $5), ($2, $5), ($3, $5), ($4, $5)`, [OWNER, TOM, PRIYA, SAM, ORG]);
    const line = (ws: string, user: string, credits: number, ref: string) =>
      db.query(`insert into credit_ledger (owner_id, organization_id, workspace_id, user_id, kind, action, units, credits, ref) values ($1, $2, $3, $4, 'spend', 'ai_short', 1, $5, $6)`,
        [OWNER, ORG, ws, user, -credits, ref]);
    await line(WS_A, TOM, 8, 'a1');
    await line(WS_A, DANA, 4, 'a2');
    await line(WS_B, SAM, 40, 'b1');
    await db.query(`insert into credit_ledger (owner_id, organization_id, kind, credits, topup_delta, ref) values ($1, $2, 'grant', 1000, 1000, 'topup:cs_1')`, [OWNER, ORG]);

    const usage = (who: string) => ask<Usage>(db, who, `select my_credit_usage(30)`);
    expect(await usage(OWNER)).toMatchObject({ allowed: true, used: 52, bought: 1000, workspaceId: null });
    const toms = await usage(TOM);
    expect(toms).toMatchObject({ allowed: true, used: 12, bought: 0, workspaceId: WS_A });
    expect(toms.byPerson).toEqual([{ userId: TOM, credits: 8 }, { userId: DANA, credits: 4 }]);
    // Not placed yet: the whole team, as before.
    expect(await usage(PRIYA)).toMatchObject({ allowed: true, used: 52, bought: 1000 });
    expect(await usage(SAM)).toEqual({ allowed: false });
  });
});

describe('the people of an Org admin (268)', () => {
  const PEOPLE_FILES = [...FILES, '268_org_admin_own_people.sql'];
  const reaches = (db: PGlite, who: string, person: string) => ask<boolean>(db, who, `select admin_reaches_person($1, $2)`, [ORG, person]);
  /** The list of people with one person's role changed, or with them taken off it. */
  const changed = async (db: PGlite, person: string, role: string | null) => {
    const list = await one<Array<{ userId: string; role: string; status: string }>>(db, `select members from organizations where organization_id = $1`, [ORG]);
    return JSON.stringify(role === null ? list.filter((m) => m.userId !== person) : list.map((m) => (m.userId === person ? { ...m, role } : m)));
  };
  const setRole = async (db: PGlite, who: string, person: string, role: string | null) => {
    const next = await changed(db, person, role);
    return asUser(db, who, () => db.query(`update organizations set members = $2::jsonb where organization_id = $1`, [ORG, next]));
  };

  it('are the people of their workspace, and people who are in no workspace and on none of the other projects', async () => {
    const db = await team(PEOPLE_FILES);
    // Dana is new: in no workspace, on no project. Sam is on a project of workspace B only.
    expect(await reaches(db, TOM, DANA)).toBe(true);
    expect(await reaches(db, TOM, SAM)).toBe(false);
    await asUser(db, OWNER, () => db.query(`insert into hr_person_workspaces (organization_id, user_id, workspace_id) values ($1, $2, $3)`, [ORG, SAM, WS_A]));
    expect(await reaches(db, TOM, SAM)).toBe(true);
    await asUser(db, OWNER, () => db.query(`insert into hr_person_workspaces (organization_id, user_id, workspace_id) values ($1, $2, $3)`, [ORG, DANA, WS_B]));
    expect(await reaches(db, TOM, DANA)).toBe(false);
    // The owner and an Org admin who is not placed yet reach everybody.
    for (const who of [OWNER, PRIYA]) expect(await reaches(db, who, DANA)).toBe(true);
  });

  it('an Org admin changes or takes out only their own people', async () => {
    const db = await team(PEOPLE_FILES);
    await setRole(db, TOM, DANA, 'viewer');
    await expect(setRole(db, TOM, SAM, 'viewer')).rejects.toThrow(/another workspace/);
    await expect(setRole(db, TOM, SAM, null)).rejects.toThrow(/another workspace/);
    await setRole(db, TOM, DANA, null);
    // Not placed yet, and the owner: as before.
    await setRole(db, PRIYA, SAM, 'viewer');
    await setRole(db, OWNER, SAM, 'member');
    // The server is never fenced.
    const next = await changed(db, SAM, 'viewer');
    await asService(db, () => db.query(`update organizations set members = $2::jsonb where organization_id = $1`, [ORG, next]));
  });
});
