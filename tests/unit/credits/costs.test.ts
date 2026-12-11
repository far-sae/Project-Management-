// @vitest-environment node
// The actions the code can charge are exactly the ones the database has a
// price for, at the prices the owner agreed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CREDIT_ACTIONS, CREDIT_LABEL, callAction, startedMinutes } from '../../../api/_credits/shared/actions';

const AGREED: Record<string, number> = {
  ai_short: 4, ai_big: 30, ai_agent_step: 6, ai_agent_web: 15, ai_assistant: 10, ai_chat: 5, meeting_minute: 1, email_sent: 0.1, email_check: 1, lead_found: 40,
  call_minute_home: 5, call_minute_abroad: 10, social_post: 1, social_ai: 4, social_research: 20, social_picture: 10,
  social_video_second: 25, phone_number_month_us: 300, phone_number_month_uk: 500, phone_check: 1,
};

describe('what things cost', () => {
  it('is the same list in the code and in the database files, at the agreed prices', () => {
    // 228 seeds the first prices; a later file adds a price of its own (243: the agents' web look-up; 248: the project AI assistant; 253: the AI page's answers; 256: checking a phone number).
    const seeded: Record<string, number> = {};
    for (const file of ['228_credits.sql', '243_agents_pay_credits.sql', '248_project_ai.sql', '253_ai_chat.sql', '256_phone_check.sql']) {
      const sql = readFileSync(join(process.cwd(), 'supabase', 'migrations', file), 'utf8');
      const block = sql.slice(sql.indexOf('insert into public.credit_costs'), sql.indexOf('on conflict (action) do nothing'));
      for (const m of block.matchAll(/\('([a-z_]+)',\s*([\d.]+)\)/g)) seeded[m[1]] = Number(m[2]);
    }
    // Later files change a price (274: AI video 20 → 25 a second, for the 30-second videos).
    for (const file of ['274_video_price.sql']) {
      const sql = readFileSync(join(process.cwd(), 'supabase', 'migrations', file), 'utf8');
      for (const m of sql.matchAll(/update public\.credit_costs set credits = ([\d.]+) where action = '([a-z_]+)'/g)) seeded[m[2]] = Number(m[1]);
    }
    expect(seeded).toEqual(AGREED);
    expect([...CREDIT_ACTIONS].sort()).toEqual(Object.keys(AGREED).sort());
  });

  it('has words for every action, and none that name a provider', () => {
    for (const action of CREDIT_ACTIONS) {
      expect(CREDIT_LABEL[action].length, action).toBeGreaterThan(3);
      expect(CREDIT_LABEL[action]).not.toMatch(/twilio|anthropic|claude|openai|whisper|runway|people data|millionverifier|post for me/i);
    }
  });

  it('the mail worker charges an action the database knows', () => {
    const worker = readFileSync(join(process.cwd(), 'worker', 'lib', 'credits.ts'), 'utf8');
    const [, action] = /p_action: '([a-z_]+)'/.exec(worker) ?? [];
    expect(action).toBe('email_sent');
    expect(CREDIT_ACTIONS).toContain(action);
  });

  it('prices a call by where the other phone is', () => {
    expect(callAction('+14155550132')).toBe('call_minute_home');
    expect(callAction('+447700900123')).toBe('call_minute_home');
    expect(callAction('+919812345678')).toBe('call_minute_abroad');
    expect(callAction('')).toBe('call_minute_abroad');
  });

  it('counts started minutes', () => {
    expect(startedMinutes(0)).toBe(0);
    expect(startedMinutes(-5)).toBe(0);
    expect(startedMinutes(Number.NaN)).toBe(0);
    expect(startedMinutes(1)).toBe(1);
    expect(startedMinutes(60)).toBe(1);
    expect(startedMinutes(61)).toBe(2);
    expect(startedMinutes(184)).toBe(4);
  });
});
