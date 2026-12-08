// @vitest-environment node
// 255, part two: more kinds of step. A manual email, a phone call, a to-do and
// a LinkedIn reminder are tasks for a person; doing one moves the person on.
import { describe, expect, it, vi } from 'vitest';
import {
  MEMBER, MAILBOX, ORG, OWNER, STRANGER, asService, asUser, claim, dueNow, enroll, enrollment,
  makeSequence, one, sent, sequenceDb,
} from './sequenceFixture';
import type { PGlite } from '@electric-sql/pglite';

vi.setConfig({ testTimeout: 120_000 });

const task = async (db: PGlite, enrollmentId: string) =>
  (await db.query<Record<string, unknown>>(`select * from email_sequence_tasks where enrollment_id = $1 order by step_index desc limit 1`, [enrollmentId])).rows[0];

const complete = (db: PGlite, who: string, taskId: unknown, outcome: string, subject: string | null = null, body: string | null = null, note: string | null = null) =>
  asUser(db, who, () => one<string>(db, `select complete_sequence_task($1, $2, $3, $4, $5)`, [taskId, outcome, subject, body, note]));

describe('kinds of step', () => {
  it('keeps every step that was there an automatic email, and refuses a made-up kind', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    expect(await one(db, `select kind from email_sequence_steps where id = $1`, [seq.steps[0].id])).toBe('auto_email');
    await expect(db.query(`update email_sequence_steps set kind = 'fax' where id = $1`, [seq.steps[0].id])).rejects.toThrow();
  });
});

describe('a phone call step', () => {
  it('gives the sequence owner a task, sends nothing, and waits', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{ kind: 'call' }, { delayHours: 24 }], { createdBy: MEMBER });
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    expect(await claim(db)).toHaveLength(0);
    const t = await task(db, sam);
    expect(t).toMatchObject({ kind: 'call', status: 'open', assigned_to: MEMBER, step_index: 0 });
    expect(await one(db, `select count(*)::int from email_messages`)).toBe(0);
    // The net under the engine must not take a person waiting on a task for a stall.
    await asService(db, () => db.query(`select reconcile_stalled_enrollments()`));
    expect((await enrollment(db, sam)).status).toBe('active');
    expect(await claim(db)).toHaveLength(0);
  });

  it('moves the person on when done, after the next step\'s wait', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{ kind: 'call' }, { delayHours: 24 }]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    await claim(db);
    const t = await task(db, sam);
    expect(await complete(db, MEMBER, t.id, 'done', null, null, 'Left a message')).toBe('done');
    const hours = await one<number>(db, `select round(extract(epoch from (next_due_at - now())) / 3600)::int from email_sequence_enrollments where id = $1`, [sam]);
    expect(hours).toBe(24);
    expect(await one(db, `select outcome_note from email_sequence_tasks where id = $1`, [t.id])).toBe('Left a message');
    await dueNow(db, sam);
    const next = await claim(db);
    expect(next).toHaveLength(1);
    expect(next[0].step_index).toBe(1);
  });

  it('finishes the person when the last step is skipped', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}, { kind: 'todo' }]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    const [first] = await claim(db);
    await sent(db, first.message_id);
    await dueNow(db, sam);
    await claim(db);
    const t = await task(db, sam);
    expect(t.kind).toBe('todo');
    await complete(db, OWNER, t.id, 'skipped');
    expect((await enrollment(db, sam)).status).toBe('completed');
    await expect(complete(db, OWNER, t.id, 'done')).rejects.toThrow(/already/);
  });

  it('is closed when the person replies, and cannot be done by a stranger or while paused', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{ kind: 'linkedin' }]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    const dana = await enroll(db, seq.id, 'dana@northwind.example');
    await claim(db);
    const samTask = await task(db, sam);
    const danaTask = await task(db, dana);
    await expect(complete(db, STRANGER, samTask.id, 'done')).rejects.toThrow();
    await asUser(db, OWNER, () => db.query(`select pause_sequence_enrollments($1::uuid[])`, [[dana]]));
    await expect(complete(db, OWNER, danaTask.id, 'done')).rejects.toThrow(/paused/);
    await asService(db, () => db.query(`select stop_enrollments_for_address($1, 'sam@northwind.example', 'replied')`, [ORG]));
    expect((await task(db, sam)).status).toBe('cancelled');
  });
});

describe('a manual email step', () => {
  it('waits for a person to write it, then sends what they wrote in the same thread', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}, { kind: 'manual_email', delayHours: 0 }, { delayHours: 48 }]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    const [first] = await claim(db);
    await sent(db, first.message_id);
    await claim(db);
    const t = await task(db, sam);
    expect(t.kind).toBe('manual_email');
    expect(await one(db, `select count(*)::int from email_messages where enrollment_id = $1`, [sam])).toBe(1);

    await expect(complete(db, MEMBER, t.id, 'sent', 'Re: Hello', '   ')).rejects.toThrow(/write/i);
    expect(await complete(db, MEMBER, t.id, 'sent', 'Re: Hello from Northwind', '<p>Sam, a quick thought.</p>')).toBe('sent');

    const msg = (await db.query<Record<string, unknown>>(`select * from email_messages where enrollment_id = $1 and step_index = 1`, [sam])).rows[0];
    expect(msg).toMatchObject({ status: 'queued', campaign_id: seq.steps[1].campaignId, pinned_account_id: MAILBOX });
    expect(await one(db, `select body_html from email_message_content where message_id = $1`, [msg.id])).toBe('<p>Sam, a quick thought.</p>');
    expect(await one(db, `select message_id from email_sequence_tasks where id = $1`, [t.id])).toBe(msg.id);

    // Once it goes out, the step after it is due after its own wait.
    await sent(db, String(msg.id));
    const hours = await one<number>(db, `select round(extract(epoch from (next_due_at - now())) / 3600)::int from email_sequence_enrollments where id = $1`, [sam]);
    expect(hours).toBe(48);
  });

  it('does not send to an address on the do-not-email list', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{ kind: 'manual_email' }]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    await claim(db);
    const t = await task(db, sam);
    await db.query(`insert into email_suppressions (organization_id, email, reason) values ($1, 'sam@northwind.example', 'unsubscribed')`, [ORG]);
    await expect(complete(db, OWNER, t.id, 'sent', 'Hello', '<p>Hi</p>')).rejects.toThrow(/do-not-email/);
    expect(await one(db, `select count(*)::int from email_messages`)).toBe(0);
  });

  it('cannot be read or changed straight from the browser', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{ kind: 'todo' }]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    await claim(db);
    const t = await task(db, sam);
    await expect(asUser(db, MEMBER, () => db.query(`update email_sequence_tasks set status = 'done' where id = $1`, [t.id]))).rejects.toThrow();
    await expect(asUser(db, MEMBER, () => db.query(`insert into email_message_content (message_id, organization_id, subject) values (gen_random_uuid(), $1, 'x')`, [ORG]))).rejects.toThrow();
  });
});
