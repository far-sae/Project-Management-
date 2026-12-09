// @vitest-environment node
// The AI page and the Inbox follow the workspace switcher (migration 270).
// A chat remembers the workspace it was started in. A notice about a lead, a
// deal, a company, a follow-up or an automation run gets the workspace of that
// thing, filled in by the database itself, so no writer has to know about it.
import { describe, expect, it, vi } from 'vitest';
import { asService, asUser, one, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const SAM = '22222222-2222-4222-8222-222222222222';
const DANA = '33333333-3333-4333-8333-333333333333';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STUDIO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const SHOP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const LEAD = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const DEAL = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';
const COMPANY = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3';
const FOLLOW_UP = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4';
const RUN = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc5';
const NOBODY = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

// The CRM and automation tables, as far as this file reads them.
const CRM = `
  create table public.crm_contacts (id uuid primary key, organization_id uuid, workspace_id uuid);
  create table public.crm_deals (id uuid primary key, organization_id uuid, workspace_id uuid);
  create table public.crm_companies (id uuid primary key, organization_id uuid, workspace_id uuid);
  create table public.crm_tasks (id uuid primary key, organization_id uuid, workspace_id uuid);
  create table public.auto_runs (id uuid primary key, workspace_id uuid);
  create table public.auto_usage (id uuid primary key default gen_random_uuid(), workspace_id uuid not null, user_id uuid, feature text not null, created_at timestamptz not null default now());
`;

async function seed(d: Awaited<ReturnType<typeof openDbWith>>) {
  await d.query(`insert into auth.users (id, email) values ($1, 'sam@northwind.example'), ($2, 'dana@northwind.example')`, [SAM, DANA]);
  await d.query(`insert into organizations (organization_id, owner_id, name) values ($1, $2, 'Northwind Studio')`, [ORG, SAM]);
  await d.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $3, 'Studio'), ($2, $3, 'Shop')`, [STUDIO, SHOP, ORG]);
  await d.query(`insert into crm_contacts (id, organization_id, workspace_id) values ($1, $2, $3)`, [LEAD, ORG, STUDIO]);
  await d.query(`insert into crm_deals (id, organization_id, workspace_id) values ($1, $2, $3)`, [DEAL, ORG, SHOP]);
  await d.query(`insert into crm_companies (id, organization_id, workspace_id) values ($1, $2, $3)`, [COMPANY, ORG, SHOP]);
  await d.query(`insert into crm_tasks (id, organization_id, workspace_id) values ($1, $2, $3)`, [FOLLOW_UP, ORG, STUDIO]);
  await d.query(`insert into auto_runs (id, workspace_id) values ($1, $2)`, [RUN, SHOP]);
}

/** Both files in place, with a team of two workspaces. */
async function db() {
  const d = await openDbWith(CRM, '253_ai_chat.sql', '270_workspace_follow.sql');
  await seed(d);
  return d;
}

const notice = (d: Awaited<ReturnType<typeof db>>, link: string | null, workspace: string | null = null) =>
  one<string | null>(d, `insert into notifications (user_id, type, title, message, link, workspace_id) values ($1, 'crm_lead', 't', 'm', $2, $3) returning workspace_id`, [SAM, link, workspace]);

describe('a notice gets the workspace of what it is about', () => {
  it('a lead, a deal, a company, a follow-up and an automation run each give theirs', async () => {
    const d = await db();
    expect(await notice(d, `/crm/contacts/${LEAD}`)).toBe(STUDIO);
    expect(await notice(d, `/crm/deals/${DEAL}`)).toBe(SHOP);
    expect(await notice(d, `/crm/companies/${COMPANY}`)).toBe(SHOP);
    expect(await notice(d, `/crm/tasks?follow-up=${FOLLOW_UP}`)).toBe(STUDIO);
    expect(await notice(d, `/crm/automation/runs/${RUN}`)).toBe(SHOP);
    // With more after the id (a tab of the lead's page).
    expect(await notice(d, `/crm/contacts/${LEAD}?tab=notes`)).toBe(STUDIO);
  });

  it('a notice that belongs to no workspace has none, and is still written', async () => {
    const d = await db();
    for (const link of [null, '', '/calls', '/hr?tab=attendance', '/settings?tab=subscription', '/crm/automation', '/crm/tasks?overdue=2026-12-09&u=' + SAM, `/crm/contacts/${NOBODY}`, '/crm/contacts/not-an-id', `https://elsewhere.example/crm/contacts/${LEAD}`]) {
      expect(await notice(d, link), String(link)).toBeNull();
    }
    expect(await one(d, `select count(*)::int from notifications`)).toBe(10);
  });

  it('a workspace that was given is kept', async () => {
    const d = await db();
    expect(await notice(d, `/crm/contacts/${LEAD}`, SHOP)).toBe(SHOP);
  });

  it('the notices that were there before get theirs when the file is run', async () => {
    const d = await openDbWith(CRM, '253_ai_chat.sql');
    await seed(d);
    await d.query(`insert into notifications (user_id, type, title, message, link) values ($1, 'crm_lead', 'old lead', 'm', $2), ($1, 'crm_call', 'old call', 'm', '/calls')`, [SAM, `/crm/contacts/${LEAD}`]);
    await runFile(d, '270_workspace_follow.sql');
    expect(await one(d, `select workspace_id from notifications where title = 'old lead'`)).toBe(STUDIO);
    expect(await one(d, `select workspace_id from notifications where title = 'old call'`)).toBeNull();
    // A second run changes nothing.
    await runFile(d, '270_workspace_follow.sql');
    expect(await one(d, `select count(*)::int from notifications where workspace_id is not null`)).toBe(1);
  });

  it('nobody can ask the database which workspace a lead is in through it', async () => {
    const d = await db();
    await expect(asUser(d, DANA, () => d.query(`select public.notification_workspace($1)`, [`/crm/contacts/${LEAD}`]))).rejects.toThrow(/permission denied/);
    await d.exec(`set role anon`);
    await expect(d.query(`select public.notification_workspace($1)`, [`/crm/contacts/${LEAD}`])).rejects.toThrow(/permission denied/);
    await d.exec(`reset role`);
    // The server's own key may.
    expect(await asService(d, () => one(d, `select public.notification_workspace($1)`, [`/crm/contacts/${LEAD}`]))).toBe(STUDIO);
  });
});

describe('a chat remembers its workspace', () => {
  it('a person makes a chat in a workspace, and lists the chats of that workspace', async () => {
    const d = await db();
    await asUser(d, SAM, () => d.query(`insert into ai_chats (organization_id, title, workspace_id) values ($1, 'Studio launch', $2), ($1, 'Shop opening', $3), ($1, 'No workspace', null)`, [ORG, STUDIO, SHOP]));
    const titles = await asUser(d, SAM, async () => (await d.query<{ title: string }>(`select title from ai_chats where workspace_id = $1 or workspace_id is null order by title`, [STUDIO])).rows.map((r) => r.title));
    expect(titles).toEqual(['No workspace', 'Studio launch']);
    // Still private to the person.
    expect(await asUser(d, DANA, () => one(d, `select count(*)::int from ai_chats`))).toBe(0);
  });

  it('a workspace that is deleted leaves its chats, without a workspace', async () => {
    const d = await db();
    await asUser(d, SAM, () => d.query(`insert into ai_chats (organization_id, title, workspace_id) values ($1, 'Shop opening', $2)`, [ORG, SHOP]));
    await d.query(`delete from workspaces where workspace_id = $1`, [SHOP]);
    expect(await one(d, `select workspace_id from ai_chats where title = 'Shop opening'`)).toBeNull();
  });

  it('the chats that were there before get the workspace their answers were made in', async () => {
    const d = await openDbWith(CRM, '253_ai_chat.sql');
    await seed(d);
    const chat = (title: string, user: string, from: string, to: string) =>
      d.query(`insert into ai_chats (user_id, organization_id, title, created_at, updated_at) values ($1, $2, $3, $4, $5)`, [user, ORG, title, from, to]);
    await chat('In the shop', SAM, '2026-12-01T10:00:00Z', '2026-12-01T10:20:00Z');
    await chat('In the studio', SAM, '2026-12-03T09:00:00Z', '2026-12-03T09:05:00Z');
    await chat('Never answered', SAM, '2026-12-05T09:00:00Z', '2026-12-05T09:00:00Z');
    await chat('Dana in the studio', DANA, '2026-12-01T10:00:00Z', '2026-12-01T10:30:00Z');
    const used = (user: string, workspace: string, at: string, feature = 'ai_chat') =>
      d.query(`insert into auto_usage (workspace_id, user_id, feature, created_at) values ($1, $2, $3, $4)`, [workspace, user, feature, at]);
    // Sam's shop chat: two answers in the shop, one stray in the studio at the same time.
    await used(SAM, SHOP, '2026-12-01T10:01:00Z');
    await used(SAM, SHOP, '2026-12-01T10:15:00Z');
    await used(SAM, STUDIO, '2026-12-01T10:10:00Z');
    await used(SAM, STUDIO, '2026-12-03T09:02:00Z');
    // Use that is not the AI page's does not count.
    await used(SAM, SHOP, '2026-12-05T09:00:10Z', 'step');
    await used(DANA, STUDIO, '2026-12-01T10:05:00Z');
    await runFile(d, '270_workspace_follow.sql');
    const of = (title: string) => one(d, `select workspace_id from ai_chats where title = $1`, [title]);
    expect(await of('In the shop')).toBe(SHOP);
    expect(await of('In the studio')).toBe(STUDIO);
    expect(await of('Never answered')).toBeNull();
    expect(await of('Dana in the studio')).toBe(STUDIO);
    // A second run leaves a workspace that is set alone.
    await d.query(`update ai_chats set workspace_id = $1 where title = 'In the shop'`, [STUDIO]);
    await runFile(d, '270_workspace_follow.sql');
    expect(await of('In the shop')).toBe(STUDIO);
  });
});
