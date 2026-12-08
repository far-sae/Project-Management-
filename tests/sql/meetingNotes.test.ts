// @vitest-environment node
// 259: meetings are free. A daily limit per person for meeting summaries and
// transcript parts that only the server can use, a place on a lead's meeting
// for its notes, and meeting minutes out of the price list. Safe to run again
// (the harness runs it twice), also before the CRM and credits files.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000 });

const FILE = '259_meeting_notes.sql';
const SAM = '0c000000-0000-4000-8000-000000000001';
const DANA = '0c000000-0000-4000-8000-000000000002';

const MEETINGS = `
  create table public.crm_meetings (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, workspace_id uuid not null,
    title text not null, notes text
  );
`;

const take = (d: PGlite, user: string, kind: string, limit: number) =>
  asService(d, () => one<boolean>(d, `select public.meeting_notes_take($1, $2, $3)`, [user, kind, limit]));

describe('259_meeting_notes.sql', () => {
  it('counts each person’s meeting notes for the day and says no past the limit', async () => {
    const d = await openDb(FILE);
    expect(await take(d, SAM, 'summary', 2)).toBe(true);
    expect(await take(d, SAM, 'summary', 2)).toBe(true);
    expect(await take(d, SAM, 'summary', 2)).toBe(false);
    // Another person, or the other kind, has its own count.
    expect(await take(d, DANA, 'summary', 2)).toBe(true);
    expect(await take(d, SAM, 'transcribe', 2)).toBe(true);
    // Unknown kinds and nobody are refused.
    expect(await take(d, SAM, 'novel', 2)).toBe(false);
    expect(await asService(d, () => one<boolean>(d, `select public.meeting_notes_take(null, 'summary', 5)`))).toBe(false);
  });

  it('only the server may use the limit: the browser can neither call it nor read the counts', async () => {
    const d = await openDb(FILE);
    await expect(asUser(d, SAM, () => d.query(`select public.meeting_notes_take($1, 'summary', 1000)`, [SAM]))).rejects.toThrow(/permission denied/);
    await expect(asUser(d, SAM, () => d.query(`select * from public.meeting_note_uses`))).rejects.toThrow(/permission denied/);
    await expect(asUser(d, SAM, () => d.query(`delete from public.meeting_note_uses`))).rejects.toThrow(/permission denied/);
  });

  it('takes only the two known kinds in the table', async () => {
    const d = await openDb(FILE);
    await expect(d.query(`insert into meeting_note_uses (user_id, day, kind) values ($1, current_date, 'other')`, [SAM])).rejects.toThrow();
    await d.query(`insert into meeting_note_uses (user_id, day, kind) values ($1, current_date, 'summary')`, [SAM]);
  });

  it('gives a lead’s meeting a place for the notes of its call', async () => {
    const d = await openDbWith(MEETINGS, FILE);
    await d.query(`insert into crm_meetings (organization_id, workspace_id, title) values (gen_random_uuid(), gen_random_uuid(), 'Intro')`);
    expect(await one(d, `select call_notes from crm_meetings`)).toBeNull();
    await d.query(`update crm_meetings set call_notes = '{"title":"Intro","transcript":"Sam: hello"}'::jsonb`);
    expect(await one(d, `select call_notes->>'transcript' from crm_meetings`)).toBe('Sam: hello');
    await expect(d.query(`update crm_meetings set call_notes = '[1,2]'::jsonb`)).rejects.toThrow();
  });

  it('takes meeting minutes out of the price list, and keeps every other price', async () => {
    const d = await openDb('228_credits.sql', FILE);
    expect(await asService(d, () => one(d, `select count(*)::int from credit_costs where action = 'meeting_minute'`))).toBe(0);
    expect(Number(await asService(d, () => one(d, `select credits from credit_costs where action = 'ai_short'`)))).toBe(4);
    // 228 run again (as the whole set-up file does) puts it back; 259 after it takes it out again.
    await runFile(d, '228_credits.sql');
    await runFile(d, FILE);
    expect(await asService(d, () => one(d, `select count(*)::int from credit_costs where action = 'meeting_minute'`))).toBe(0);
  });

  it('does nothing and fails nowhere when the CRM and credits tables are not there yet', async () => {
    const d = await openDb(FILE);
    expect(await one(d, `select to_regclass('public.crm_meetings')::text`)).toBeNull();
    await runFile(d, FILE);
  });
});
