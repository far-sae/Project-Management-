// @vitest-environment node
// 255, part one: the sequence page like Apollo's. Numbers for the list and for
// every step, and people who can be paused and picked up again.
import { describe, expect, it, vi } from 'vitest';
import {
  ORG, WS, MEMBER, STRANGER, OWNER, again, asService, asUser, claim, dueNow, enroll, enrollment,
  makeSequence, one, sent, sequenceDb,
} from './sequenceFixture';

vi.setConfig({ testTimeout: 120_000 });

describe('255 run twice', () => {
  it('runs again over rows that exist, and leaves an old sequence sending as before', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}, { delayHours: 48 }]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    await again(db);
    await again(db);
    const first = await claim(db);
    expect(first).toHaveLength(1);
    await sent(db, first[0].message_id);
    const e = await enrollment(db, sam);
    expect(e.status).toBe('active');
    expect(e.current_step).toBe(1);
    // 48 hours after the send, as 159 always did.
    const hours = await one<number>(db, `select round(extract(epoch from (next_due_at - now())) / 3600)::int from email_sequence_enrollments where id = $1`, [sam]);
    expect(hours).toBe(48);
  });

  it('accepts the new words for a person and why they stopped, and refuses made-up ones', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    const dana = await enroll(db, seq.id, 'dana@northwind.example');
    await db.query(`update email_sequence_enrollments set status = 'paused' where id = $1`, [dana]);
    await db.query(`update email_sequence_enrollments set status = 'stopped', stop_reason = 'meeting_booked' where id = $1`, [dana]);
    await db.query(`update email_sequence_enrollments set stop_reason = 'lead_stage' where id = $1`, [dana]);
    await expect(db.query(`update email_sequence_enrollments set status = 'asleep' where id = $1`, [dana])).rejects.toThrow();
  });

  it('does not let one address walk the same sequence twice while paused', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    const dana = await enroll(db, seq.id, 'dana@northwind.example');
    await db.query(`update email_sequence_enrollments set status = 'paused' where id = $1`, [dana]);
    await expect(enroll(db, seq.id, 'Dana@northwind.example')).rejects.toThrow();
  });
});

describe('pausing and picking up one person', () => {
  it('takes back a step that waited in the queue, and sends it again after the pick-up', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}, {}]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    const [queued] = await claim(db);
    const paused = await asUser(db, OWNER, () => one<number>(db, `select pause_sequence_enrollments($1::uuid[])`, [[sam]]));
    expect(paused).toBe(1);
    expect(await one(db, `select status from email_messages where id = $1`, [queued.message_id])).toBe('failed');
    let e = await enrollment(db, sam);
    expect(e.status).toBe('paused');
    expect(e.current_step).toBe(0);
    expect(await claim(db)).toHaveLength(0);

    await asUser(db, OWNER, () => db.query(`select resume_sequence_enrollments($1::uuid[])`, [[sam]]));
    e = await enrollment(db, sam);
    expect(e.status).toBe('active');
    const again1 = await claim(db);
    expect(again1).toHaveLength(1);
    expect(again1[0].step_index).toBe(0);
  });

  it('schedules the next step on pick-up when the step went out while paused', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}, { delayHours: 24 }]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    const [queued] = await claim(db);
    // The mail server already has it when the pause comes.
    await db.query(`update email_messages set status = 'sending' where id = $1`, [queued.message_id]);
    await asUser(db, OWNER, () => db.query(`select pause_sequence_enrollments($1::uuid[])`, [[sam]]));
    await sent(db, queued.message_id);
    await asUser(db, OWNER, () => db.query(`select resume_sequence_enrollments($1::uuid[])`, [[sam]]));
    const e = await enrollment(db, sam);
    expect(e.status).toBe('active');
    expect(e.next_due_at).not.toBeNull();
    const hours = await one<number>(db, `select round(extract(epoch from (next_due_at - now())) / 3600)::int from email_sequence_enrollments where id = $1`, [sam]);
    expect(hours).toBe(24);
  });

  it('finishes on pick-up when the last step went out while paused', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    const [queued] = await claim(db);
    await db.query(`update email_messages set status = 'sending' where id = $1`, [queued.message_id]);
    await asUser(db, OWNER, () => db.query(`select pause_sequence_enrollments($1::uuid[])`, [[sam]]));
    await sent(db, queued.message_id);
    await asUser(db, OWNER, () => db.query(`select resume_sequence_enrollments($1::uuid[])`, [[sam]]));
    expect((await enrollment(db, sam)).status).toBe('completed');
  });

  it('still stops a paused person who replies', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    await asUser(db, OWNER, () => db.query(`select pause_sequence_enrollments($1::uuid[])`, [[sam]]));
    await asService(db, () => db.query(`select stop_enrollments_for_address($1, 'Sam@Northwind.example', 'replied')`, [ORG]));
    const e = await enrollment(db, sam);
    expect(e.status).toBe('stopped');
    expect(e.stop_reason).toBe('replied');
  });

  it('removes people by hand, and does nothing for someone outside the team', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    const dana = await enroll(db, seq.id, 'dana@northwind.example');
    await expect(asUser(db, STRANGER, () => db.query(`select pause_sequence_enrollments($1::uuid[])`, [[sam]]))).rejects.toThrow();
    expect((await enrollment(db, sam)).status).toBe('active');
    const removed = await asUser(db, MEMBER, () => one<number>(db, `select stop_sequence_enrollments($1::uuid[])`, [[sam, dana]]));
    expect(removed).toBe(2);
    expect((await enrollment(db, dana)).stop_reason).toBe('manual');
  });
});

describe('the numbers', () => {
  async function world() {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}, {}]);
    const people = await Promise.all(['sam', 'dana', 'priya', 'tom'].map((n) => enroll(db, seq.id, `${n}@northwind.example`)));
    const msgs = await claim(db);
    for (const m of msgs) await sent(db, m.message_id);
    const byPerson = async (who: string) => one<string>(db, `select id from email_messages where to_email = $1 and step_index = 0`, [`${who}@northwind.example`]);
    await db.query(`update email_messages set opened_at = now() where id = $1`, [await byPerson('sam')]);
    await db.query(`update email_messages set opened_at = now(), open_was_prefetch = true where id = $1`, [await byPerson('tom')]);
    await db.query(`update email_messages set clicked_at = now(), click_count = 2 where id = $1`, [await byPerson('sam')]);
    await db.query(`update email_messages set replied_at = now() where id = $1`, [await byPerson('dana')]);
    await asService(db, () => db.query(`select stop_enrollments_for_address($1, 'dana@northwind.example', 'replied')`, [ORG]));
    await db.query(`update email_messages set bounced_at = now() where id = $1`, [await byPerson('priya')]);
    await asService(db, () => db.query(`select stop_enrollments_for_address($1, 'priya@northwind.example', 'bounced')`, [ORG]));
    await db.query(`insert into email_suppressions (organization_id, email, reason, campaign_id) values ($1, 'tom@northwind.example', 'unsubscribed', $2)`, [ORG, seq.steps[0].campaignId]);
    await asService(db, () => db.query(`select stop_enrollments_for_address($1, 'tom@northwind.example', 'unsubscribed')`, [ORG]));
    return { db, seq, people };
  }

  it('counts people and messages for the list', async () => {
    const { db, seq } = await world();
    const row = (await asUser(db, MEMBER, () => db.query<Record<string, number>>(`select * from email_sequence_list_stats($1, $2)`, [ORG, WS]))).rows
      .find((r) => (r as unknown as { sequence_id: string }).sequence_id === seq.id)!;
    expect(row).toMatchObject({
      steps: 2, people: 4, active: 1, paused: 0, finished: 0, replied: 1, bounced: 1, unsubscribed: 1,
      sent: 4, delivered: 3, opened: 1, clicked: 1, replied_messages: 1,
    });
  });

  it('counts each step: opens a machine made are kept apart', async () => {
    const { db, seq } = await world();
    const rows = (await asUser(db, MEMBER, () => db.query<Record<string, unknown>>(`select * from email_sequence_step_stats($1) order by step_index, variant`, [seq.id]))).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      step_index: 0, variant: 'a', sent: 4, delivered: 3, opened: 1, opened_auto: 1, clicked: 1,
      replied: 1, bounced: 1, unsubscribed: 1,
    });
  });

  it('shows a stranger nothing', async () => {
    const { db, seq } = await world();
    await expect(asUser(db, STRANGER, () => db.query(`select * from email_sequence_step_stats($1)`, [seq.id]))).rejects.toThrow();
    await expect(asUser(db, STRANGER, () => db.query(`select * from email_sequence_list_stats($1, null)`, [ORG]))).rejects.toThrow();
  });

  it('counts the next step for the person still walking', async () => {
    const { db, people } = await world();
    await dueNow(db, people[0]);
    const next = await claim(db);
    expect(next).toHaveLength(1);
    expect(next[0].step_index).toBe(1);
  });
});
