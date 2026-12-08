// @vitest-environment node
// Who may send a one-to-one message (258): the owner chooses on Team -> Pages
// whether a person has Messages, and whether they write to everyone in the
// team or only to people in their projects. The database refuses the rest.
// The owner is never limited, and reading your own conversations stays open.
// Somebody whose Messages is off gets no messages either, and a reaction is
// only added where the person may still write.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, one, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111'; // Olivia, the owner
const TOM = '22222222-2222-4222-8222-222222222222'; // Tom Okafor: a member, nothing chosen
const PRIYA = '33333333-3333-4333-8333-333333333333'; // Priya Nair: a member, Messages off
const DANA = '44444444-4444-4444-8444-444444444444'; // Dana: an admin
const SAM = '55555555-5555-4555-8555-555555555555'; // Sam: a member, only people in their projects
const VIC = '66666666-6666-4666-8666-666666666666'; // Vic: a viewer (a client)
const STRANGER = '77777777-7777-4777-8777-777777777777'; // not in the team
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SAMS_OWN_ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const FILES = [
  '036_time_tracking_and_expenses.sql',
  '033_direct_messages.sql',
  '181_direct_message_reactions.sql',
  '213_member_access.sql',
  '214_member_page_access.sql',
  '242_owner_controls_access.sql',
  '258_messages_access.sql',
];
// The projects table of the hosted database has its people in a list.
const PRELUDE = `alter table public.projects add column if not exists members jsonb not null default '[]'::jsonb;`;

async function team(): Promise<PGlite> {
  const db = await openDbWith(PRELUDE, ...FILES);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([
      { userId: OWNER, role: 'owner', status: 'active' },
      { userId: TOM, role: 'member', status: 'active' },
      { userId: PRIYA, role: 'member', status: 'active' },
      { userId: DANA, role: 'admin', status: 'active' },
      { userId: SAM, role: 'member', status: 'active' },
      { userId: VIC, role: 'viewer', status: 'active' },
    ]),
  ]);
  // Sam owns a team of their own, where Priya is not.
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Sam''s side job', '[]'::jsonb)`, [SAMS_OWN_ORG, SAM]);
  // Sam is on a project with Dana and Vic; Tom with Priya.
  await db.query(`insert into projects (organization_id, name, owner_id, members) values ($1, 'Website', $2, $3::jsonb)`, [
    ORG, DANA, JSON.stringify([{ userId: SAM }, { user_id: VIC }]),
  ]);
  await db.query(`insert into projects (organization_id, name, owner_id, members) values ($1, 'Brochure', $2, $3::jsonb)`, [
    ORG, TOM, JSON.stringify([{ userId: PRIYA }]),
  ]);
  // A row of the owner's own says nothing: the owner is never limited.
  await db.query(`insert into org_member_access (organization_id, user_id, area, level) values
    ($1, $2, 'messages', 'off'), ($1, $3, 'messages_anyone', 'off'), ($1, $4, 'messages', 'off')`, [ORG, PRIYA, SAM, OWNER]);
  return db;
}

const send = (db: PGlite, from: string, to: string, org: string | null = ORG) =>
  asUser(db, from, () => db.query(
    `insert into direct_messages (thread_key, sender_id, recipient_id, organization_id, body) values ($1, $2, $3, $4, 'Hello')`,
    [[from, to].sort().join(':'), from, to, org],
  ));
const sent = async (db: PGlite, from: string, to: string, org: string | null = ORG): Promise<boolean> => {
  try {
    await send(db, from, to, org);
    return true;
  } catch {
    return false;
  }
};
/** A message put there as the database itself (as if it was sent before the owner changed anything). */
const message = (db: PGlite, from: string, to: string, org: string | null = ORG) => one<string>(db,
  `insert into direct_messages (thread_key, sender_id, recipient_id, organization_id, body) values ('t', $1, $2, $3, 'Look') returning message_id`, [from, to, org]);
const reacted = async (db: PGlite, who: string, id: string): Promise<boolean> => {
  try {
    await asUser(db, who, () => db.query(`insert into direct_message_reactions (message_id, user_id, emoji) values ($1, $2, '👍')`, [id, who]));
    return true;
  } catch {
    return false;
  }
};

describe('who may send a direct message', () => {
  let db: PGlite;
  beforeAll(async () => { db = await team(); });

  it('the file can be run again', async () => {
    await runFile(db, '258_messages_access.sql');
    await runFile(db, '258_messages_access.sql');
    expect(await one(db, `select count(*)::int from pg_policies where tablename = 'direct_messages' and policyname = 'direct_messages_may_message'`)).toBe(1);
    expect(await one(db, `select count(*)::int from pg_policies where tablename = 'direct_message_reactions' and policyname = 'direct_message_reactions_may_react'`)).toBe(1);
  });

  it('a member nothing was chosen for writes to anybody in the team who has Messages', async () => {
    expect(await sent(db, TOM, DANA)).toBe(true);
    expect(await sent(db, TOM, SAM)).toBe(true);
    expect(await sent(db, DANA, TOM)).toBe(true);
  });

  it('nobody writes to somebody whose Messages is off, not even the owner', async () => {
    expect(await sent(db, TOM, PRIYA)).toBe(false);
    expect(await sent(db, DANA, PRIYA)).toBe(false);
    expect(await sent(db, OWNER, PRIYA)).toBe(false);
  });

  it('the team is told who has Messages off, and nobody outside the team is', async () => {
    const closed = (who: string) => asUser(db, who, async () =>
      (await db.query<{ id: string }>(`select public.message_closed_people($1) as id`, [ORG])).rows.map((r) => r.id));
    expect(await closed(TOM)).toEqual([PRIYA]);
    expect(await closed(VIC)).toEqual([PRIYA]);
    expect(await closed(STRANGER)).toEqual([]);
  });

  it('"Only people in their projects": a member writes to people of their projects, and not to anybody else', async () => {
    expect(await sent(db, SAM, DANA)).toBe(true);
    expect(await sent(db, SAM, VIC)).toBe(true);
    expect(await sent(db, SAM, PRIYA)).toBe(false);
    expect(await sent(db, SAM, TOM)).toBe(false);
  });

  it('Messages off: the person cannot send at all, and still reads their own conversations', async () => {
    expect(await sent(db, PRIYA, TOM)).toBe(false);
    await message(db, TOM, PRIYA);
    expect(await asUser(db, PRIYA, () => one(db, `select count(*)::int from direct_messages`))).toBeGreaterThan(0);
  });

  it('the owner always may write to somebody who has Messages, whatever a row of their own says', async () => {
    expect(await sent(db, OWNER, TOM)).toBe(true);
    expect(await sent(db, OWNER, VIC)).toBe(true);
  });

  it('a viewer writes only to people of their projects, until the owner opens everyone', async () => {
    expect(await sent(db, VIC, DANA)).toBe(true);
    expect(await sent(db, VIC, TOM)).toBe(false);
    await db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, 'messages_anyone', 'use')`, [ORG, VIC]);
    expect(await sent(db, VIC, TOM)).toBe(true);
  });

  it('nobody writes to somebody outside the team, nor gets round it with another team', async () => {
    expect(await sent(db, TOM, STRANGER)).toBe(false);
    // Sam is the owner of another team, where Priya is not.
    expect(await sent(db, SAM, PRIYA, SAMS_OWN_ORG)).toBe(false);
  });

  it('a message without its team is put in the team both are in, and the same rule applies', async () => {
    expect(await sent(db, SAM, PRIYA, null)).toBe(false);
    expect(await sent(db, SAM, DANA, null)).toBe(true);
    expect(await one(db, `select organization_id from direct_messages where sender_id = $1 and recipient_id = $2 order by created_at desc limit 1`, [SAM, DANA])).toBe(ORG);
  });

  it('a reaction only in a conversation the person may still write in', async () => {
    // Sam writes only to people of his projects: Dana yes; Tom no (an older conversation, read only).
    expect(await reacted(db, SAM, await message(db, DANA, SAM))).toBe(true);
    expect(await reacted(db, SAM, await message(db, TOM, SAM))).toBe(false);
    // Priya has Messages off: no reaction from her, and none to her.
    expect(await reacted(db, PRIYA, await message(db, TOM, PRIYA))).toBe(false);
    expect(await reacted(db, TOM, await message(db, PRIYA, TOM))).toBe(false);
    // An older message without its team is looked at in the team both are in.
    expect(await reacted(db, TOM, await message(db, DANA, TOM, null))).toBe(true);
    // Somebody who is not in the conversation never reacts.
    expect(await reacted(db, VIC, await message(db, DANA, TOM))).toBe(false);
  });

  it('still refuses writing in somebody else\'s name', async () => {
    await expect(asUser(db, TOM, () => db.query(
      `insert into direct_messages (thread_key, sender_id, recipient_id, organization_id, body) values ('x', $1, $2, $3, 'Hi')`, [PRIYA, TOM, ORG],
    ))).rejects.toThrow();
  });

  it('the helpers are not for the browser to call with anybody\'s id', async () => {
    await expect(asUser(db, TOM, () => db.query(`select public.access_part_open($1, $2, 'messages')`, [ORG, PRIYA]))).rejects.toThrow();
    await expect(asUser(db, TOM, () => db.query(`select public.org_role_of($1, $2)`, [ORG, PRIYA]))).rejects.toThrow();
    await expect(asUser(db, TOM, () => db.query(`select public.shared_org($1, $2)`, [TOM, PRIYA]))).rejects.toThrow();
  });
});
