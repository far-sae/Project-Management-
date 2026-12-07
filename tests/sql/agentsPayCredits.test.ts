// @vitest-environment node
// 243: the AI agents pay only with the team's credits. The web look-up gets a
// price of its own, and the runs the old dollar budget held until next month
// are woken now. Safe to run twice, and on a database that has neither part.
import { describe, expect, it, vi } from 'vitest';
import { one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const FILE = '243_agents_pay_credits.sql';

// auto_runs as 187 made it, as far as 243 looks at it.
const RUNS = `
  create table public.auto_runs (
    id uuid primary key default gen_random_uuid(),
    status text not null default 'running',
    waiting_on text,
    waiting_for text,
    wake_at timestamptz,
    updated_at timestamptz not null default now()
  );
`;

describe('243: the agents pay with credits only', () => {
  it('gives the web look-up its price, and leaves a price the owner changed alone', async () => {
    const db = await openDb('228_credits.sql', FILE);
    expect(await one(db, `select credits::float8 from credit_costs where action = 'ai_agent_web'`)).toBe(15);
    expect(await one(db, `select credits::float8 from credit_costs where action = 'ai_agent_step'`)).toBe(6);
    await db.exec(`update credit_costs set credits = 20 where action = 'ai_agent_web'`);
    await runFile(db, FILE);
    expect(await one(db, `select credits::float8 from credit_costs where action = 'ai_agent_web'`)).toBe(20);
  });

  it('wakes the runs that wait on the budget, and nothing else', async () => {
    const db = await openDb('228_credits.sql');
    await db.exec(RUNS);
    await db.exec(`
      insert into auto_runs (id, status, waiting_on, waiting_for, wake_at) values
        ('00000000-0000-4000-8000-000000000001', 'waiting', 'budget', 'The AI budget for this month is used up.', now() + interval '20 days'),
        ('00000000-0000-4000-8000-000000000002', 'waiting', 'reply', 'A reply from Elena.', null),
        ('00000000-0000-4000-8000-000000000003', 'waiting', 'time', 'A reply from Elena.', now() + interval '3 days'),
        ('00000000-0000-4000-8000-000000000004', 'finished', null, null, null);
    `);
    await runFile(db, FILE);
    await runFile(db, FILE);
    const rows = (await db.query<{ id: string; status: string; waiting_on: string | null; waiting_for: string | null; due: boolean }>(
      `select id::text, status, waiting_on, waiting_for, coalesce(wake_at <= now(), false) as due from auto_runs order by id`)).rows;
    expect(rows[0]).toEqual({ id: '00000000-0000-4000-8000-000000000001', status: 'running', waiting_on: null, waiting_for: null, due: true });
    expect(rows[1]).toMatchObject({ status: 'waiting', waiting_on: 'reply', due: false });
    expect(rows[2]).toMatchObject({ status: 'waiting', waiting_on: 'time', due: false });
    expect(rows[3]).toMatchObject({ status: 'finished', waiting_on: null });
  });

  it('runs on a database that has neither credits nor automation yet', async () => {
    const db = await openDb(FILE);
    expect(await one(db, `select to_regclass('public.credit_costs') is null`)).toBe(true);
  });
});
