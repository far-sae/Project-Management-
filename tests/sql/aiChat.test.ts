// @vitest-environment node
// The AI page keeps each person's chats: private to that person, nobody else
// reads, changes or deletes them (not the owner, not the server's anon key).
// The file also adds the price of an answer and lets the AI's use be recorded.
import { describe, expect, it, vi } from 'vitest';
import { asService, asUser, one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const SAM = '22222222-2222-4222-8222-222222222222';
const DANA = '33333333-3333-4333-8333-333333333333';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function db() {
  const d = await openDb('253_ai_chat.sql');
  await d.query(`insert into auth.users (id, email) values ($1, 'sam@northwind.example'), ($2, 'dana@northwind.example')`, [SAM, DANA]);
  await d.query(`insert into organizations (organization_id, owner_id, name) values ($1, $2, 'Northwind Studio')`, [ORG, SAM]);
  return d;
}

const newChat = (d: Awaited<ReturnType<typeof db>>, user: string, title = 'Website plan') =>
  asUser(d, user, () => one<string>(d, `insert into ai_chats (organization_id, title) values ($1, $2) returning id`, [ORG, title]));

describe('ai_chats and ai_chat_messages', () => {
  it('a person makes a chat and writes messages in it; it is theirs (user_id is them)', async () => {
    const d = await db();
    const chat = await newChat(d, SAM);
    await asUser(d, SAM, () => d.query(`insert into ai_chat_messages (chat_id, role, content, payload) values ($1, 'user', 'Create a project', '{}'), ($1, 'assistant', 'Here is the plan.', '{"runs":[]}')`, [chat]));
    expect(await asUser(d, SAM, () => one(d, `select count(*)::int from ai_chat_messages where chat_id = $1`, [chat]))).toBe(2);
    expect(await asUser(d, SAM, () => one(d, `select user_id from ai_chats where id = $1`, [chat]))).toBe(SAM);
  });

  it('nobody else sees, renames, writes in or deletes it', async () => {
    const d = await db();
    const chat = await newChat(d, SAM);
    await asUser(d, SAM, () => d.query(`insert into ai_chat_messages (chat_id, role, content) values ($1, 'user', 'hello')`, [chat]));
    expect(await asUser(d, DANA, () => one(d, `select count(*)::int from ai_chats`))).toBe(0);
    expect(await asUser(d, DANA, () => one(d, `select count(*)::int from ai_chat_messages`))).toBe(0);
    await asUser(d, DANA, () => d.query(`update ai_chats set title = 'mine now' where id = $1`, [chat]));
    await asUser(d, DANA, () => d.query(`delete from ai_chats where id = $1`, [chat]));
    expect(await asService(d, () => one(d, `select title from ai_chats where id = $1`, [chat]))).toBe('Website plan');
    await expect(asUser(d, DANA, () => d.query(`insert into ai_chat_messages (chat_id, role, content) values ($1, 'user', 'sneaky')`, [chat]))).rejects.toThrow();
    // Nor can a chat be made in somebody else's name.
    await expect(asUser(d, DANA, () => d.query(`insert into ai_chats (user_id, title) values ($1, 'x')`, [SAM]))).rejects.toThrow();
  });

  it('the anon key reads nothing', async () => {
    const d = await db();
    await newChat(d, SAM);
    await d.exec(`set role anon`);
    await expect(d.query(`select * from ai_chats`)).rejects.toThrow();
    await d.exec(`reset role`);
  });

  it('renaming and deleting your own chat; deleting it takes its messages', async () => {
    const d = await db();
    const chat = await newChat(d, SAM);
    await asUser(d, SAM, () => d.query(`insert into ai_chat_messages (chat_id, role, content) values ($1, 'user', 'hello')`, [chat]));
    await asUser(d, SAM, () => d.query(`update ai_chats set title = 'Launch' where id = $1`, [chat]));
    expect(await asUser(d, SAM, () => one(d, `select title from ai_chats where id = $1`, [chat]))).toBe('Launch');
    await asUser(d, SAM, () => d.query(`delete from ai_chats where id = $1`, [chat]));
    expect(await asService(d, () => one(d, `select count(*)::int from ai_chat_messages`))).toBe(0);
  });

  it('a message is a user or an assistant one, and not endless', async () => {
    const d = await db();
    const chat = await newChat(d, SAM);
    await expect(asUser(d, SAM, () => d.query(`insert into ai_chat_messages (chat_id, role, content) values ($1, 'system', 'x')`, [chat]))).rejects.toThrow();
    await expect(asUser(d, SAM, () => d.query(`insert into ai_chat_messages (chat_id, role, content) values ($1, 'user', repeat('x', 30001))`, [chat]))).rejects.toThrow();
    await expect(asUser(d, SAM, () => d.query(`insert into ai_chats (title) values (repeat('x', 201))`))).rejects.toThrow();
  });

  it('writing a message moves its chat to the top of the list', async () => {
    const d = await db();
    const chat = await newChat(d, SAM);
    await asService(d, () => d.query(`update ai_chats set updated_at = now() - interval '1 day' where id = $1`, [chat]));
    await asUser(d, SAM, () => d.query(`insert into ai_chat_messages (chat_id, role, content) values ($1, 'user', 'hello')`, [chat]));
    const age = await asUser(d, SAM, () => one<number>(d, `select extract(epoch from now() - updated_at)::int from ai_chats where id = $1`, [chat]));
    expect(age).toBeLessThan(60);
  });

  it('is safe to run again (the harness runs it twice) and does nothing to prices or usage when credits and automation are not there', async () => {
    const d = await db();
    expect(await one(d, `select to_regclass('public.credit_costs')`)).toBeNull();
  });
});

describe('the price of an answer, and recording the AI use', () => {
  it('adds ai_chat at 5 credits, keeps ai_assistant, and leaves a price the owner changed alone', async () => {
    const d = await openDb('228_credits.sql', '253_ai_chat.sql');
    expect(await one(d, `select credits::float8 from credit_costs where action = 'ai_chat'`)).toBe(5);
    await d.exec(`insert into credit_costs (action, credits) values ('ai_assistant', 10) on conflict (action) do nothing`);
    await d.exec(`update credit_costs set credits = 7 where action = 'ai_chat'`);
    await runFile(d, '253_ai_chat.sql');
    expect(await one(d, `select credits::float8 from credit_costs where action = 'ai_chat'`)).toBe(7);
  });

  it('auto_usage takes the feature ai_chat, and still every feature it took before', async () => {
    const d = await openDb();
    await d.exec(`create table public.auto_usage (id uuid primary key default gen_random_uuid(), feature text not null check (feature in ('step', 'web', 'assistant', 'test')))`);
    await runFile(d, '253_ai_chat.sql');
    for (const f of ['step', 'web', 'assistant', 'test', 'project_ai', 'ai_chat']) await d.query(`insert into auto_usage (feature) values ($1)`, [f]);
    await expect(d.query(`insert into auto_usage (feature) values ('other')`)).rejects.toThrow();
  });

  it('248 can be run again after the AI page has recorded its use (the whole set-up file, run twice)', async () => {
    const d = await openDb();
    await d.exec(`create table public.credit_costs (action text primary key, credits numeric)`);
    await d.exec(`create table public.auto_usage (id uuid primary key default gen_random_uuid(), feature text not null check (feature in ('step', 'web', 'assistant', 'test')))`);
    await runFile(d, '248_project_ai.sql');
    await runFile(d, '253_ai_chat.sql');
    await d.query(`insert into auto_usage (feature) values ('ai_chat')`);
    // The set-up file again: 248 comes before 253.
    await runFile(d, '248_project_ai.sql');
    await runFile(d, '253_ai_chat.sql');
    for (const f of ['step', 'web', 'assistant', 'test', 'project_ai', 'ai_chat']) await d.query(`insert into auto_usage (feature) values ($1)`, [f]);
    await expect(d.query(`insert into auto_usage (feature) values ('other')`)).rejects.toThrow();
  });
});
