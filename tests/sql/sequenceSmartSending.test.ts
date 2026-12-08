// @vitest-environment node
// 255, part three: smarter sending. A/B versions of a step, a follow-up that
// replies to the subject the person actually got, sending only on chosen days
// and hours in the person's own time zone, more stop rules, and clicks.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  MEMBER, ORG, WS, asService, asUser, claim, dueNow, enroll, enrollment, makeSequence, one, sent, sequenceDb,
} from './sequenceFixture';

vi.setConfig({ testTimeout: 120_000 });

/** Gives a step a version B with its own hidden campaign. */
async function versionB(db: PGlite, stepId: string, subject: string, body = '<p>Version B</p>'): Promise<string> {
  const camp = await one<string>(
    db,
    `insert into email_campaigns (organization_id, workspace_id, kind, name, subject, body_html, status) values ($1, $2, 'sequence', 'B', $3, $4, 'sending') returning id`,
    [ORG, WS, subject, body],
  );
  await db.query(`update email_sequence_steps set subject_b = $2, body_html_b = $3, campaign_b_id = $4 where id = $1`, [stepId, subject, body, camp]);
  return camp;
}

describe('an A/B step', () => {
  it('splits people between the two versions, and sends only the winner once one is picked', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    const b = await versionB(db, seq.steps[0].id, 'A quicker hello');
    for (let i = 0; i < 40; i++) await enroll(db, seq.id, `person${i}@northwind.example`);
    await claim(db);
    const counts = (await db.query<{ campaign_id: string; n: number }>(`select campaign_id, count(*)::int as n from email_messages group by campaign_id`)).rows;
    const onB = counts.find((c) => c.campaign_id === b)?.n ?? 0;
    const onA = counts.find((c) => c.campaign_id === seq.steps[0].campaignId)?.n ?? 0;
    expect(onA + onB).toBe(40);
    expect(onA).toBeGreaterThan(8);
    expect(onB).toBeGreaterThan(8);

    await db.query(`update email_sequence_steps set ab_winner = 'b' where id = $1`, [seq.steps[0].id]);
    for (let i = 0; i < 10; i++) await enroll(db, seq.id, `later${i}@northwind.example`);
    const later = await claim(db);
    const campaigns = await Promise.all(later.map((m) => one<string>(db, `select campaign_id from email_messages where id = $1`, [m.message_id])));
    expect(new Set(campaigns)).toEqual(new Set([b]));
  });

  it('counts each version on its own', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    await versionB(db, seq.steps[0].id, 'A quicker hello');
    for (let i = 0; i < 12; i++) await enroll(db, seq.id, `person${i}@northwind.example`);
    for (const m of await claim(db)) await sent(db, m.message_id);
    const rows = (await asUser(db, MEMBER, () => db.query<{ variant: string; sent: number }>(`select variant, sent from email_sequence_step_stats($1) order by variant`, [seq.id]))).rows;
    expect(rows.map((r) => r.variant)).toEqual(['a', 'b']);
    expect(rows[0].sent + rows[1].sent).toBe(12);
  });

  it('refuses a winner that is neither version', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    await expect(db.query(`update email_sequence_steps set ab_winner = 'c' where id = $1`, [seq.steps[0].id])).rejects.toThrow();
  });
});

describe('a follow-up in the same thread', () => {
  it('replies to the subject the person actually got', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{ subject: 'Hello from Northwind' }, { delayHours: 0 }]);
    await versionB(db, seq.steps[0].id, 'A quicker hello');
    const people = [];
    for (let i = 0; i < 12; i++) people.push(await enroll(db, seq.id, `person${i}@northwind.example`));
    for (const m of await claim(db)) await sent(db, m.message_id);
    const followUps = await claim(db);
    expect(followUps).toHaveLength(12);
    for (const f of followUps) {
      const firstCampaign = await one<string>(db, `select campaign_id from email_messages where enrollment_id = $1 and step_index = 0`, [f.enrollment_id]);
      const own = await one<string | undefined>(db, `select subject from email_message_content where message_id = $1`, [f.message_id]);
      if (firstCampaign === seq.steps[0].campaignId) expect(own).toBeUndefined();
      else expect(own).toBe('Re: A quicker hello');
    }
  });
});

describe('sending days and hours', () => {
  it('waits outside the hours, and uses the person\'s own time zone when known', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    const tokyoHour = await one<number>(db, `select extract(hour from now() at time zone 'Asia/Tokyo')::int`);
    await db.query(
      `update email_sequences set schedule_enabled = true, send_days = '{1,2,3,4,5,6,7}', send_start_hour = $2, send_end_hour = $3, time_zone = 'UTC', use_person_time_zone = true where id = $1`,
      [seq.id, tokyoHour, tokyoHour + 1],
    );
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    const dana = await enroll(db, seq.id, 'dana@northwind.example');
    await db.query(`update email_sequence_enrollments set time_zone = 'Asia/Tokyo' where id = $1`, [sam]);
    await db.query(`update email_sequence_enrollments set time_zone = 'Not/A_Zone' where id = $1`, [dana]);
    const claimed = await claim(db);
    expect(claimed.map((c) => c.enrollment_id)).toEqual([sam]);
    // Dana waits: her zone is not a real one, so the sequence's own (UTC) is used.
    expect((await enrollment(db, dana)).current_step).toBe(0);

    // With the person's zone switched off, Tokyo hours do not apply to anyone.
    await db.query(`update email_sequences set use_person_time_zone = false where id = $1`, [seq.id]);
    await db.query(`update email_sequence_enrollments set time_zone = 'Asia/Tokyo' where id = $1`, [dana]);
    expect(await claim(db)).toHaveLength(0);
  });

  it('changes nothing for a sequence without a schedule', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    await db.query(`update email_sequences set send_days = '{}' where id = $1`, [seq.id]);
    await enroll(db, seq.id, 'sam@northwind.example');
    expect(await claim(db)).toHaveLength(1);
  });

  it('refuses hours that make no sense', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}]);
    await expect(db.query(`update email_sequences set send_start_hour = 18, send_end_hour = 9 where id = $1`, [seq.id])).rejects.toThrow();
    await expect(db.query(`update email_sequences set send_days = '{0,8}' where id = $1`, [seq.id])).rejects.toThrow();
  });
});

describe('stop rules', () => {
  async function withContact(db: PGlite) {
    const contact = await one<string>(db, `insert into crm_contacts (organization_id, workspace_id, first_name, email) values ($1, $2, 'Priya', 'priya@northwind.example') returning id`, [ORG, WS]);
    const stopping = await makeSequence(db, [{}]);
    const going = await makeSequence(db, [{}]);
    await db.query(`update email_sequences set stop_on_meeting = true, stop_on_lead_statuses = '{unqualified}' where id = $1`, [stopping.id]);
    const a = await enroll(db, stopping.id, 'priya@northwind.example', { contactId: contact });
    // Somebody else in the same sequence, who has nothing to do with it.
    const b = await enroll(db, stopping.id, 'tom@northwind.example');
    const c = await enroll(db, going.id, 'priya@northwind.example', { contactId: contact });
    return { contact, a, b, c };
  }

  it('stops when a meeting is booked with the lead, only where the sequence says so', async () => {
    const db = await sequenceDb();
    const { contact, a, b, c } = await withContact(db);
    await db.query(`insert into crm_meetings (organization_id, workspace_id, contact_id) values ($1, $2, $3)`, [ORG, WS, contact]);
    expect(await enrollment(db, a)).toMatchObject({ status: 'stopped', stop_reason: 'meeting_booked' });
    expect((await enrollment(db, b)).status).toBe('active');
    expect((await enrollment(db, c)).status).toBe('active');
  });

  it('stops when the lead moves to a chosen CRM step, matched by address too', async () => {
    const db = await sequenceDb();
    const { contact, a, c } = await withContact(db);
    const seq2 = await makeSequence(db, [{}]);
    await db.query(`update email_sequences set stop_on_lead_statuses = '{unqualified}' where id = $1`, [seq2.id]);
    const byAddress = await enroll(db, seq2.id, 'PRIYA@northwind.example');
    await db.query(`update crm_contacts set lead_status = 'connected' where id = $1`, [contact]);
    expect((await enrollment(db, a)).status).toBe('active');
    await db.query(`update crm_contacts set lead_status = 'unqualified' where id = $1`, [contact]);
    expect(await enrollment(db, a)).toMatchObject({ status: 'stopped', stop_reason: 'lead_stage' });
    expect(await enrollment(db, byAddress)).toMatchObject({ status: 'stopped', stop_reason: 'lead_stage' });
    expect((await enrollment(db, c)).status).toBe('active');
  });

  it('never stands in the way of saving a meeting or a lead', async () => {
    const db = await sequenceDb();
    const { contact } = await withContact(db);
    await db.exec(`alter table email_sequence_enrollments rename to email_sequence_enrollments_gone`);
    await db.query(`insert into crm_meetings (organization_id, workspace_id, contact_id) values ($1, $2, $3)`, [ORG, WS, contact]);
    await db.query(`update crm_contacts set lead_status = 'unqualified' where id = $1`, [contact]);
    expect(await one(db, `select lead_status from crm_contacts where id = $1`, [contact])).toBe('unqualified');
  });
});

describe('clicks', () => {
  async function sentMessage(db: PGlite): Promise<string> {
    const seq = await makeSequence(db, [{}]);
    await enroll(db, seq.id, 'sam@northwind.example');
    const [m] = await claim(db);
    await sent(db, m.message_id);
    return m.message_id;
  }

  it('counts the first click once and every click after it, when clicks are tracked', async () => {
    const db = await sequenceDb();
    const msg = await sentMessage(db);
    await db.query(`insert into email_settings (organization_id, track_clicks) values ($1, true)`, [ORG]);
    for (let i = 0; i < 3; i++) await asService(db, () => db.query(`select record_email_click($1)`, [msg]));
    expect(await one(db, `select click_count from email_messages where id = $1`, [msg])).toBe(3);
    expect(await one(db, `select clicked_at is not null from email_messages where id = $1`, [msg])).toBe(true);
    expect(await one(db, `select c.clicked_count from email_campaigns c join email_messages m on m.campaign_id = c.id where m.id = $1`, [msg])).toBe(1);
  });

  it('records nothing when clicks are not tracked, and cannot be called from the browser', async () => {
    const db = await sequenceDb();
    const msg = await sentMessage(db);
    await asService(db, () => db.query(`select record_email_click($1)`, [msg]));
    expect(await one(db, `select click_count from email_messages where id = $1`, [msg])).toBe(0);
    await expect(asUser(db, MEMBER, () => db.query(`select record_email_click($1)`, [msg]))).rejects.toThrow();
  });
});

describe('a follow-up after a step that bounced', () => {
  it('is never sent: the bounce stops the person', async () => {
    const db = await sequenceDb();
    const seq = await makeSequence(db, [{}, { delayHours: 0 }]);
    const sam = await enroll(db, seq.id, 'sam@northwind.example');
    const [m] = await claim(db);
    await asService(db, () => db.query(`select record_send_result($1, null, 'hard_bounce', 'No such person')`, [m.message_id]));
    await dueNow(db, sam);
    expect(await claim(db)).toHaveLength(0);
    expect((await enrollment(db, sam)).stop_reason).toBe('bounced');
  });
});
