// @vitest-environment node
// Who made a workspace (273_workspace_made_by.sql). The workspace keeps the
// person who made it, which nobody can fake or change, and when anybody but the
// owner makes one, the owner is told by name.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, one, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const TOM = '22222222-2222-4222-8222-222222222222'; // Tom Okafor: an Org admin
const PRIYA = '33333333-3333-4333-8333-333333333333'; // Priya Nair: an Org admin with no name saved, only an email
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS_A = 'b0000000-0000-4000-8000-00000000000a';
const WS_B = 'b0000000-0000-4000-8000-00000000000b';
const WS_C = 'b0000000-0000-4000-8000-00000000000c';

const PRELUDE = `alter table public.projects add column members jsonb default '[]'::jsonb;`;
const BEFORE = ['036_time_tracking_and_expenses.sql', '185_hr_person_workspace.sql', '267_org_admin_own_workspace.sql', '268_org_admin_own_people.sql', '272_org_admin_workspaces.sql'];
const NEW = '273_workspace_made_by.sql';

async function team(db: PGlite) {
  await db.exec(`grant select, insert, update, delete on public.workspaces to authenticated;`);
  await db.query(`insert into auth.users (id, email) values ($1, 'olivia@example.com'), ($2, 'tom@example.com'), ($3, 'priya@example.com')`, [OWNER, TOM, PRIYA]);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([
      { userId: OWNER, role: 'owner', status: 'active', displayName: 'Olivia' },
      { userId: TOM, role: 'admin', status: 'active', displayName: 'Tom Okafor' },
      { userId: PRIYA, role: 'admin', status: 'active', email: 'priya@example.com' },
    ]),
  ]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Studio')`, [WS_A, ORG]);
}

async function fresh(): Promise<PGlite> {
  const db = await openDbWith(PRELUDE, ...BEFORE, NEW);
  await team(db);
  return db;
}

const make = (db: PGlite, who: string, id: string, name: string, extra = '') =>
  asUser(db, who, () => db.query(`insert into workspaces (workspace_id, organization_id, name${extra ? ', created_by' : ''}) values ($1, $2, $3${extra ? ', $4' : ''})`,
    extra ? [id, ORG, name, extra] : [id, ORG, name]));
const madeBy = (db: PGlite, id: string) => one<string | null>(db, `select created_by from workspaces where workspace_id = $1`, [id]);
const notices = async (db: PGlite) =>
  (await db.query<{ user_id: string; type: string; title: string; message: string; link: string }>(
    `select user_id, type, title, message, link from notifications order by created_at, message`)).rows;

describe('who made a workspace', () => {
  it('the owner is told by name when an Org admin makes one', async () => {
    const db = await fresh();
    await make(db, TOM, WS_B, 'Shop');
    expect(await madeBy(db, WS_B)).toBe(TOM);
    expect(await notices(db)).toEqual([
      { user_id: OWNER, type: 'workspace_made', title: 'New workspace', message: 'Tom Okafor made a new workspace: Shop.', link: '/team' },
    ]);
    // With no name saved, their email address.
    await make(db, PRIYA, WS_C, 'Events');
    expect((await notices(db))[1].message).toBe('priya@example.com made a new workspace: Events.');
  });

  it('the owner making one is kept too, with no notice to themself', async () => {
    const db = await fresh();
    await make(db, OWNER, WS_B, 'Agency');
    expect(await madeBy(db, WS_B)).toBe(OWNER);
    expect(await notices(db)).toEqual([]);
  });

  it('cannot be faked or changed', async () => {
    const db = await fresh();
    await make(db, TOM, WS_B, 'Shop', PRIYA);
    expect(await madeBy(db, WS_B)).toBe(TOM);
    await asUser(db, TOM, () => db.query(`update workspaces set created_by = $1, name = 'Shop 2' where workspace_id = $2`, [PRIYA, WS_B]));
    expect(await madeBy(db, WS_B)).toBe(TOM);
    expect(await one(db, `select name from workspaces where workspace_id = $1`, [WS_B])).toBe('Shop 2');
  });

  it('a workspace an Org admin made before this is known as theirs; the others stay unknown', async () => {
    const db = await openDbWith(PRELUDE, ...BEFORE);
    await team(db);
    await make(db, TOM, WS_B, 'Shop');
    await runFile(db, NEW);
    expect(await madeBy(db, WS_B)).toBe(TOM);
    expect(await madeBy(db, WS_A)).toBeNull();
    // Nobody is told about a workspace made long ago.
    expect(await notices(db)).toEqual([]);
    // A second run changes nothing.
    await runFile(db, NEW);
    expect(await madeBy(db, WS_B)).toBe(TOM);
  });

  it('a notice that cannot be written never stops the workspace', async () => {
    const db = await fresh();
    await db.exec(`alter table public.notifications add constraint no_more check (false) not valid;`);
    await make(db, TOM, WS_B, 'Shop');
    expect(await madeBy(db, WS_B)).toBe(TOM);
  });
});
