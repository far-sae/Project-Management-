// @vitest-environment node
// An Org admin's workspaces (272_org_admin_workspaces.sql). An Org admin opens
// the workspace the owner put them in, every workspace they made themself, and
// every workspace the owner gave them. A workspace the owner makes is not
// theirs until the owner gives it. The owner sees and gives everything.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const TOM = '22222222-2222-4222-8222-222222222222'; // Tom Okafor: an Org admin, put in workspace A by the owner
const PRIYA = '33333333-3333-4333-8333-333333333333'; // Priya Nair: an Org admin the owner put nowhere
const SAM = '55555555-5555-4555-8555-555555555555'; // Sam: a member, on a project of workspace B
const DANA = '66666666-6666-4666-8666-666666666666'; // Dana: a member, on no project
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS_A = 'b0000000-0000-4000-8000-00000000000a';
const WS_B = 'b0000000-0000-4000-8000-00000000000b';
const WS_C = 'b0000000-0000-4000-8000-00000000000c';
const ALPHA = 'c0000000-0000-4000-8000-000000000001'; // in A
const BETA = 'c0000000-0000-4000-8000-000000000002'; // in B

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

const BEFORE = ['036_time_tracking_and_expenses.sql', '185_hr_person_workspace.sql', '267_org_admin_own_workspace.sql', '268_org_admin_own_people.sql'];
const NEW = '272_org_admin_workspaces.sql';
const member = (userId: string, role: string) => ({ userId, role, status: 'active' });

async function people(db: PGlite) {
  await db.exec(AFTER);
  await db.query(`insert into auth.users (id, email) values ($1, 'olivia@example.com'), ($2, 'tom@example.com'), ($3, 'priya@example.com'), ($4, 'sam@example.com'), ($5, 'dana@example.com')`,
    [OWNER, TOM, PRIYA, SAM, DANA]);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([member(OWNER, 'owner'), member(TOM, 'admin'), member(PRIYA, 'admin'), member(SAM, 'member'), member(DANA, 'member')]),
  ]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $3, 'Studio'), ($2, $3, 'Agency')`, [WS_A, WS_B, ORG]);
  await db.query(`insert into projects (project_id, organization_id, workspace_id, name, owner_id, members) values
    ($1, $3, $4, 'Alpha', $6, '[]'::jsonb), ($2, $3, $5, 'Beta', $6, $7::jsonb)`, [
    ALPHA, BETA, ORG, WS_A, WS_B, OWNER, JSON.stringify([{ userId: SAM, role: 'member' }]),
  ]);
  await asUser(db, OWNER, () => db.query(`insert into hr_person_workspaces (organization_id, user_id, workspace_id) values ($1, $2, $3)`, [ORG, TOM, WS_A]));
}

/** The team, with the new rule in place before anybody was there. */
async function team(files: string[] = BEFORE): Promise<PGlite> {
  const db = await openDbWith(PRELUDE, ...files, NEW);
  await people(db);
  return db;
}

const ask = <T>(db: PGlite, who: string, sql: string, params: unknown[] = []) => asUser(db, who, () => one<T>(db, sql, params));
const opens = (db: PGlite, who: string, ws: string) => ask<boolean>(db, who, `select can_access_workspace($1)`, [ws]);
const names = async (db: PGlite, who: string) =>
  (await asUser(db, who, () => db.query<{ name: string }>(`select name from projects order by name`))).rows.map((r) => r.name);
const give = (db: PGlite, who: string, person: string, ws: string) =>
  asUser(db, who, () => db.query(`insert into org_admin_workspaces (organization_id, user_id, workspace_id) values ($1, $2, $3)`, [ORG, person, ws]));
const given = async (db: PGlite, person: string) =>
  (await db.query<{ workspace_id: string }>(`select workspace_id from org_admin_workspaces where user_id = $1 order by workspace_id`, [person])).rows.map((r) => r.workspace_id);

describe('the workspaces an Org admin opens', () => {
  it('are their own one and the ones the owner gave them, nothing else', async () => {
    const db = await team();
    expect([await opens(db, TOM, WS_A), await opens(db, TOM, WS_B)]).toEqual([true, false]);
    expect(await names(db, TOM)).toEqual(['Alpha']);
    await give(db, OWNER, TOM, WS_B);
    expect(await opens(db, TOM, WS_B)).toBe(true);
    expect(await names(db, TOM)).toEqual(['Alpha', 'Beta']);
    expect(await ask(db, TOM, `select org_admin_reach($1)`, [ORG])).toEqual(expect.arrayContaining([WS_A, WS_B]));
    // The owner takes it back.
    await asUser(db, OWNER, () => db.query(`delete from org_admin_workspaces where user_id = $1 and workspace_id = $2`, [TOM, WS_B]));
    expect(await opens(db, TOM, WS_B)).toBe(false);
    expect(await names(db, TOM)).toEqual(['Alpha']);
  });

  it('an Org admin who was given nothing opens no workspace', async () => {
    const db = await team();
    expect([await opens(db, PRIYA, WS_A), await opens(db, PRIYA, WS_B)]).toEqual([false, false]);
    expect(await names(db, PRIYA)).toEqual([]);
    expect(await ask(db, PRIYA, `select org_admin_reach($1)`, [ORG])).toEqual([]);
    await give(db, OWNER, PRIYA, WS_B);
    expect(await names(db, PRIYA)).toEqual(['Beta']);
  });

  it('the owner and a plain member are not changed', async () => {
    const db = await team();
    expect(await ask(db, OWNER, `select org_admin_reach($1)`, [ORG])).toBeNull();
    expect(await ask(db, SAM, `select org_admin_reach($1)`, [ORG])).toBeNull();
    expect(await names(db, OWNER)).toEqual(['Alpha', 'Beta']);
    expect(await names(db, SAM)).toEqual(['Beta']);
    expect(await ask(db, OWNER, `select admin_fence($1, $2)`, [ORG, WS_B])).toBe(true);
  });
});

describe('making a workspace', () => {
  it('an Org admin makes one; it is theirs, the owner sees it, another Org admin does not', async () => {
    const db = await team();
    await asUser(db, TOM, () => db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Shop')`, [WS_C, ORG]));
    expect(await given(db, TOM)).toEqual([WS_C]);
    expect(await opens(db, TOM, WS_C)).toBe(true);
    expect(await opens(db, OWNER, WS_C)).toBe(true);
    expect(await opens(db, PRIYA, WS_C)).toBe(false);
    // Tom works in it: a project, a new name.
    await asUser(db, TOM, () => db.query(`insert into projects (project_id, organization_id, workspace_id, name, owner_id) values (gen_random_uuid(), $1, $2, 'Shop fit-out', $3)`, [ORG, WS_C, TOM]));
    await asUser(db, TOM, () => db.query(`update workspaces set name = 'Shop 2' where workspace_id = $1`, [WS_C]));
    expect(await names(db, TOM)).toEqual(['Alpha', 'Shop fit-out']);
    expect(await names(db, OWNER)).toEqual(['Alpha', 'Beta', 'Shop fit-out']);
    // Deleting a workspace stays with the owner, and so does changing one that is not theirs.
    await expect(asUser(db, TOM, () => db.query(`delete from workspaces where workspace_id = $1`, [WS_C]))).rejects.toThrow(/Only the owner can delete/);
    await expect(asUser(db, TOM, () => db.query(`update workspaces set name = 'Mine now' where workspace_id = $1`, [WS_B]))).rejects.toThrow(/one of your workspaces/);
  });

  it('a workspace the owner makes is not an Org admin\'s until the owner gives it', async () => {
    const db = await team();
    await asUser(db, OWNER, () => db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Shop')`, [WS_C, ORG]));
    expect(await given(db, TOM)).toEqual([]);
    expect(await opens(db, TOM, WS_C)).toBe(false);
    expect(await opens(db, PRIYA, WS_C)).toBe(false);
    await give(db, OWNER, TOM, WS_C);
    expect(await opens(db, TOM, WS_C)).toBe(true);
    expect(await opens(db, PRIYA, WS_C)).toBe(false);
  });

  it('a member cannot make one, as before, and nothing is given to them', async () => {
    const db = await team();
    await asUser(db, SAM, () => db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Side')`, [WS_C, ORG])).catch(() => undefined);
    expect(await given(db, SAM)).toEqual([]);
  });
});

describe('who gives a workspace', () => {
  it('only the owner gives or takes one; an Org admin cannot give themself or anybody a workspace', async () => {
    const db = await team();
    await expect(give(db, TOM, TOM, WS_B)).rejects.toThrow(/row-level security/);
    await expect(give(db, TOM, PRIYA, WS_A)).rejects.toThrow(/row-level security/);
    await expect(give(db, PRIYA, PRIYA, WS_A)).rejects.toThrow(/row-level security/);
    await expect(give(db, SAM, SAM, WS_A)).rejects.toThrow(/row-level security/);
    await give(db, OWNER, TOM, WS_B);
    // Tom cannot take Priya's, and cannot hand his own on.
    await give(db, OWNER, PRIYA, WS_B);
    await asUser(db, TOM, () => db.query(`delete from org_admin_workspaces where user_id = $1`, [PRIYA]));
    expect(await given(db, PRIYA)).toEqual([WS_B]);
    await asUser(db, TOM, () => db.query(`update org_admin_workspaces set user_id = $2 where user_id = $1`, [TOM, SAM])).catch(() => undefined);
    expect(await given(db, TOM)).toEqual([WS_B]);
  });

  it('a person reads their own; the owner reads everybody\'s; nobody else reads any', async () => {
    const db = await team();
    await give(db, OWNER, TOM, WS_B);
    await give(db, OWNER, PRIYA, WS_A);
    const count = (who: string) => ask<number>(db, who, `select count(*)::int from org_admin_workspaces`);
    expect([await count(OWNER), await count(TOM), await count(PRIYA), await count(SAM)]).toEqual([2, 1, 1, 0]);
    await db.exec(`set role anon`);
    await expect(db.query(`select * from org_admin_workspaces`)).rejects.toThrow();
    await db.exec(`reset role`);
  });

  it('a workspace that is deleted is taken from everybody it was given to', async () => {
    const db = await team();
    await give(db, OWNER, TOM, WS_B);
    await asService(db, () => db.query(`delete from projects where workspace_id = $1`, [WS_B]));
    await asUser(db, OWNER, () => db.query(`delete from workspaces where workspace_id = $1`, [WS_B]));
    expect(await given(db, TOM)).toEqual([]);
  });
});

describe('the day the rule starts', () => {
  it('an Org admin who was put nowhere keeps the workspaces that were there; one put in a workspace keeps that one', async () => {
    // The team as it was under 267: Priya, put nowhere, opened everything; Tom opened A.
    const db = await openDbWith(PRELUDE, ...BEFORE);
    await people(db);
    expect(await opens(db, PRIYA, WS_B)).toBe(true);
    await runFile(db, NEW);
    expect((await given(db, PRIYA)).sort()).toEqual([WS_A, WS_B]);
    expect(await given(db, TOM)).toEqual([]);
    expect([await opens(db, PRIYA, WS_A), await opens(db, PRIYA, WS_B)]).toEqual([true, true]);
    expect([await opens(db, TOM, WS_A), await opens(db, TOM, WS_B)]).toEqual([true, false]);
    // From now on a workspace the owner makes is not Priya's.
    await asUser(db, OWNER, () => db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Shop')`, [WS_C, ORG]));
    expect(await opens(db, PRIYA, WS_C)).toBe(false);
    // Running the file again gives nothing more, and gives back nothing the owner took.
    await asUser(db, OWNER, () => db.query(`delete from org_admin_workspaces where user_id = $1 and workspace_id = $2`, [PRIYA, WS_A]));
    await runFile(db, NEW);
    expect(await given(db, PRIYA)).toEqual([WS_B]);
  });
});

describe('people and credits follow the same workspaces', () => {
  const reaches = (db: PGlite, who: string, person: string) => ask<boolean>(db, who, `select admin_reaches_person($1, $2)`, [ORG, person]);

  it('an Org admin reaches the people of every workspace they open', async () => {
    const db = await team();
    // Sam is on a project of workspace B only.
    expect(await reaches(db, TOM, SAM)).toBe(false);
    await give(db, OWNER, TOM, WS_B);
    expect(await reaches(db, TOM, SAM)).toBe(true);
    // Somebody put in a workspace Tom does not open is not his.
    await asUser(db, OWNER, () => db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Shop')`, [WS_C, ORG]));
    await asUser(db, OWNER, () => db.query(`insert into hr_person_workspaces (organization_id, user_id, workspace_id) values ($1, $2, $3)`, [ORG, DANA, WS_C]));
    expect(await reaches(db, TOM, DANA)).toBe(false);
    expect(await reaches(db, OWNER, DANA)).toBe(true);
    // An Org admin places people in any workspace they open, and in no other.
    const place = (who: string, person: string, ws: string) =>
      asUser(db, who, () => db.query(`insert into hr_person_workspaces (organization_id, user_id, workspace_id) values ($1, $2, $3)
        on conflict (organization_id, user_id) do update set workspace_id = excluded.workspace_id`, [ORG, person, ws]));
    await place(TOM, SAM, WS_B);
    await expect(place(TOM, SAM, WS_C)).rejects.toThrow(/row-level security/);
  });

  it('an Org admin reads the credits used in the workspaces they open', async () => {
    const db = await team(['036_time_tracking_and_expenses.sql', '185_hr_person_workspace.sql', '228_credits.sql', '234_credit_usage.sql', '267_org_admin_own_workspace.sql', '268_org_admin_own_people.sql']);
    await db.query(`insert into user_profiles (id, organization_id) values ($1, $5), ($2, $5), ($3, $5), ($4, $5)`, [OWNER, TOM, PRIYA, SAM, ORG]);
    const line = (ws: string, user: string, credits: number, ref: string) =>
      db.query(`insert into credit_ledger (owner_id, organization_id, workspace_id, user_id, kind, action, units, credits, ref) values ($1, $2, $3, $4, 'spend', 'ai_short', 1, $5, $6)`,
        [OWNER, ORG, ws, user, -credits, ref]);
    await line(WS_A, TOM, 8, 'a1');
    await line(WS_B, SAM, 40, 'b1');
    await db.query(`insert into credit_ledger (owner_id, organization_id, kind, credits, topup_delta, ref) values ($1, $2, 'grant', 1000, 1000, 'topup:cs_1')`, [OWNER, ORG]);
    type Usage = { allowed: boolean; used: number; bought: number; workspaceId: string | null; workspaceIds?: string[] | null };
    const usage = (who: string) => ask<Usage>(db, who, `select my_credit_usage(30)`);
    expect(await usage(OWNER)).toMatchObject({ allowed: true, used: 48, bought: 1000, workspaceId: null });
    expect(await usage(TOM)).toMatchObject({ allowed: true, used: 8, bought: 0, workspaceId: WS_A, workspaceIds: [WS_A] });
    await give(db, OWNER, TOM, WS_B);
    expect(await usage(TOM)).toMatchObject({ allowed: true, used: 48, bought: 0 });
    // Given nothing: nothing to read, and never what was bought.
    expect(await usage(PRIYA)).toMatchObject({ allowed: true, used: 0, bought: 0, workspaceIds: [] });
    expect(await usage(SAM)).toEqual({ allowed: false });
  });
});
