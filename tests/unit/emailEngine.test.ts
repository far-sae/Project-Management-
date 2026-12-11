// Tests for worker/lib/engine.ts — the send cycle.
//
// Every side effect the cycle has reaches it through `CycleDeps`, so the whole
// thing runs here with stubs: no Supabase client, no DNS resolver, no SMTP
// socket, no timers. The assertions are on the calls that were *recorded* —
// which mailbox was claimed for, with what budget, and how each message was
// settled — rather than on what the stubs returned, because the returns are
// this file's own fixtures and asserting them would prove nothing.
//
// The encryption is real: the fake `email_account_secrets` rows hold genuine
// ciphertext from src/lib/email/crypto, so the decrypt path in the worker is
// exercised rather than mocked away, and the "secret will not decrypt" case is
// a genuinely undecryptable value rather than a thrown stub.

import { describe, it, expect, vi, beforeAll } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Transporter } from 'nodemailer';

import { encryptSecret } from '@/lib/email/crypto';
import { runCycle, type CycleDeps } from '../../worker/lib/engine';
import { buildRaw } from '../../worker/lib/mailer';
// Reached through the same public entry point worker/lib/mailer.ts itself
// uses. See the envelope tests at the bottom of this file for why.
import MailComposer from 'nodemailer/lib/mail-composer';

/* ------------------------------------------------------------------ fixtures */

// A real 32-byte base64url key, so encryptSecret/decryptSecret both work.
const KEY = 'Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMDEyMzQ1Njc';

// Wednesday 2026-09-16, 10:00 UTC — inside the default 08:00–18:00 Mon–Fri
// window; and 03:00 the same day, which is outside it.
const INSIDE = new Date('2026-09-16T10:00:00Z');
const OUTSIDE = new Date('2026-09-16T03:00:00Z');

type Row = Record<string, unknown>;

let CIPHERTEXT = '';
beforeAll(async () => {
  CIPHERTEXT = await encryptSecret('app-specific-password', KEY);
});

function mailboxRow(over: Row = {}): Row {
  return {
    id: 'mbx-1',
    organization_id: 'org-1',
    label: 'Ada',
    from_email: 'ada@example.com',
    status: 'active',
    is_active: true,
    paused_reason: null,
    consecutive_failures: 0,
    last_sent_at: '2026-09-15T09:00:00Z',
    daily_limit: 40,
    warmup_enabled: false,
    warmup_started_on: null,
    warmup_start_volume: 5,
    warmup_increment: 3,
    effective_limit: 40,
    sent_today: 0,
    ...over,
  };
}

function accountRow(over: Row = {}): Row {
  return {
    id: 'mbx-1',
    organization_id: 'org-1',
    label: 'Ada',
    from_name: 'Ada Lovelace',
    from_email: 'ada@example.com',
    reply_to: null,
    smtp_host: 'smtp.example.com',
    smtp_port: 587,
    smtp_secure: false,
    smtp_username: 'ada@example.com',
    // No IMAP unless a test asks for it: it is optional, and everything has
    // to work for a mailbox that has none.
    imap_host: null,
    imap_port: null,
    imap_secure: null,
    ...over,
  };
}

/** The same mailbox with IMAP configured, so its sends can be filed. */
function imapAccountRow(over: Row = {}): Row {
  return accountRow({ imap_host: 'imap.example.com', imap_port: 993, imap_secure: true, ...over });
}

function campaignRow(over: Row = {}): Row {
  return {
    id: 'camp-1',
    organization_id: 'org-1',
    kind: 'bulk',
    subject: 'Hello {{first_name}}',
    body_html: '<p>Hi {{first_name}}</p>',
    ...over,
  };
}

function claimedRow(n: number, over: Row = {}): Row {
  return {
    message_id: `msg-${n}`,
    campaign_id: 'camp-1',
    organization_id: 'org-1',
    to_email: `person${n}@recipient.test`,
    to_name: `Person ${n}`,
    merge_data: { first_name: `Person ${n}` },
    attempts: 1,
    ...over,
  };
}

/** An SMTP rejection as nodemailer surfaces one: a numeric `responseCode`. */
function smtpError(responseCode: number, message = 'server said no'): Error {
  return Object.assign(new Error(message), { responseCode });
}

/**
 * A failure that never reached a mail server: nodemailer reports these with a
 * string `code` and no `responseCode`, because nothing ever answered.
 */
function transportError(code: string, message = 'could not connect'): Error {
  // `command: 'CONN'` is what nodemailer stamps on every one of these, whatever
  // was actually in flight when it happened — which is exactly why the engine
  // cannot classify them on the code alone.
  return Object.assign(new Error(message), { code, command: 'CONN' });
}

/* ------------------------------------------------------------- the stub db */

interface Fixtures {
  /** True for a database that has not run 216: a campaign has no sender name or reply address of its own. */
  campaignsBefore216?: boolean;
  settings?: Row[];
  mailboxes?: Row[];
  accounts?: Row[];
  secrets?: Row[];
  campaigns?: Row[];
  /** email_messages rows, which only the sequence thread read consults. */
  messages?: Row[];
  /** email_message_content rows (255): a message's own words, in place of its campaign's. */
  contents?: Row[];
  /** account id -> the rows claim_email_batch hands back for that mailbox. */
  claims?: Record<string, Row[]>;
  /** How many leading record_send_result calls answer with an error. */
  settleErrors?: number;
  /** How many leading record_send_result calls REJECT instead of answering. */
  settleRejects?: number;
  /** A server-side row ceiling, as PostgREST's `db-max-rows` imposes one. */
  rowCap?: number;
}

interface RpcCall {
  name: string;
  args: Record<string, unknown>;
}

/**
 * A Supabase-shaped stub. `from(...)` supports only the chain the engine
 * actually uses (select / eq / in / single, and awaiting the builder), and
 * every write verb records itself so a test can assert the engine wrote
 * nothing — `email_settings` in particular, which the worker must never
 * create a row in.
 */
function makeDb(fx: Fixtures) {
  const tables: Record<string, Row[]> = {
    email_settings: fx.settings ?? [],
    mailbox_status: fx.mailboxes ?? [],
    email_accounts: fx.accounts ?? [],
    email_account_secrets: fx.secrets ?? [],
    email_campaigns: fx.campaigns ?? [],
    // Only the sequence thread read touches this one: sentChain() asks for the
    // already-sent steps of an enrollment so a follow-up can name them.
    email_messages: fx.messages ?? [],
    email_message_content: fx.contents ?? [],
  };

  const rpcCalls: RpcCall[] = [];
  const reads: string[] = [];
  const writes: Array<{ table: string; op: string }> = [];

  const from = (table: string) => {
    reads.push(table);
    const filters: Array<(r: Row) => boolean> = [];
    let range: [number, number] | null = null;
    const rows = () => {
      const matched = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      const page = range ? matched.slice(range[0], range[1] + 1) : matched;
      // The server may hand back fewer rows than were asked for, whatever the
      // range says, and never says that it did.
      return fx.rowCap === undefined ? page : page.slice(0, fx.rowCap);
    };
    const write = (op: string) => {
      writes.push({ table, op });
      return builder;
    };

    // A database from before 216 has no sender_name / reply_to on a campaign: asking for them is an error.
    let refused = false;
    const builder: Record<string, unknown> = {
      select: (columns?: string) => {
        if (table === 'email_campaigns' && fx.campaignsBefore216 && /sender_name|reply_to/.test(String(columns ?? ''))) refused = true;
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      range: (start: number, end: number) => {
        range = [start, end];
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      insert: () => write('insert'),
      update: () => write('update'),
      upsert: () => write('upsert'),
      delete: () => write('delete'),
      single: async () => {
        const found = rows();
        return found.length > 0
          ? { data: found[0], error: null }
          : { data: null, error: { message: `no row in ${table}` } };
      },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve(refused
          ? { data: null, error: { code: '42703', message: 'column email_campaigns.sender_name does not exist' } }
          : { data: rows(), error: null }).then(ok, bad),
    };
    return builder;
  };

  let settleCalls = 0;
  const rpc = async (name: string, args: Record<string, unknown>) => {
    rpcCalls.push({ name, args });
    if (name === 'claim_email_batch') {
      const account = String(args.p_account);
      const limit = Number(args.p_limit);
      return { data: (fx.claims?.[account] ?? []).slice(0, limit), error: null };
    }
    if (name === 'record_send_result') {
      settleCalls += 1;
      if (settleCalls <= (fx.settleRejects ?? 0)) {
        // What a client with throwOnError(), or a failed fetch, does.
        throw new Error('network error writing the result');
      }
      if (settleCalls <= (fx.settleErrors ?? 0)) {
        return { data: null, error: { message: 'could not serialize access' } };
      }
    }
    return { data: null, error: null };
  };

  return {
    db: { from, rpc } as unknown as SupabaseClient,
    rpcCalls,
    reads,
    writes,
    claims: () => rpcCalls.filter((c) => c.name === 'claim_email_batch'),
    settlements: () => rpcCalls.filter((c) => c.name === 'record_send_result'),
    strikes: () => rpcCalls.filter((c) => c.name === 'record_mailbox_failure'),
    names: () => rpcCalls.map((c) => c.name),
  };
}

/* -------------------------------------------------------- the stub mailer */

function makeMailer(send: (opts: Record<string, unknown>) => Promise<{ messageId?: string }>) {
  const created: Array<Record<string, unknown>> = [];
  const sent: Array<Record<string, unknown>> = [];
  let closed = 0;

  const createTransport = (cfg: Record<string, unknown>) => {
    created.push(cfg);
    return {
      sendMail: async (opts: Record<string, unknown>) => {
        sent.push(opts);
        return send(opts);
      },
      close: () => {
        closed += 1;
      },
    } as unknown as Transporter;
  };

  return { createTransport, created, sent, closedCount: () => closed };
}

const okSend = async () => ({ messageId: '<generated@smtp.example.com>' });

/**
 * A stand-in for worker/lib/mailer's buildRaw.
 *
 * Every call returns a DISTINCT Buffer, because the assertions that matter
 * here are about identity rather than content: the bytes handed to SMTP have
 * to be the very object the composer produced, and the Sent folder has to be
 * handed those same objects — not a second build of the same inputs, which
 * would carry a different Message-ID and different MIME boundaries. Its
 * content names nothing from the message.
 */
function makeComposer() {
  const built: Array<{ mail: Record<string, unknown>; raw: Buffer }> = [];

  const buildRaw = async (mail: Record<string, unknown>): Promise<Buffer> => {
    const raw = Buffer.from(`raw-${built.length + 1}`);
    built.push({ mail, raw });
    return raw;
  };

  return { buildRaw: buildRaw as unknown as CycleDeps['buildRaw'], built };
}

/**
 * A stand-in for worker/lib/imap's appendToSent. `behaviour` decides how many
 * of the batch were filed, or rejects to stand for a refused IMAP login —
 * which providers hand out routinely while SMTP keeps working.
 */
function makeSentFolder(behaviour: (messages: Buffer[]) => Promise<number> = async (m) => m.length) {
  const calls: Array<{ cfg: Record<string, unknown>; messages: Buffer[] }> = [];

  const appendToSent = async (cfg: Record<string, unknown>, messages: Buffer[]): Promise<number> => {
    calls.push({ cfg, messages });
    return behaviour(messages);
  };

  return { appendToSent: appendToSent as unknown as CycleDeps['appendToSent'], calls };
}

function makeDeps(
  db: SupabaseClient,
  createTransport: (cfg: never) => Transporter,
  over: Partial<CycleDeps> = {},
): CycleDeps {
  return {
    db,
    createTransport: createTransport as CycleDeps['createTransport'],
    // Defaults, so every test that does not care about either still runs; the
    // tests that do care pass their own through `over` and read the calls.
    buildRaw: makeComposer().buildRaw,
    appendToSent: makeSentFolder().appendToSent,
    domainAcceptsMail: async () => true,
    sleep: vi.fn(async () => undefined),
    now: () => INSIDE,
    env: {
      tokenKey: KEY,
      unsubscribeSecret: 'unsubscribe-secret',
      siteUrl: 'https://tasks.example.com',
    },
    maxPerCycle: 25,
    ...over,
  };
}

/** The common "one healthy mailbox, one campaign, N claimed rows" world. */
function oneMailbox(rows: Row[], fx: Fixtures = {}) {
  return makeDb({
    mailboxes: [mailboxRow()],
    accounts: [accountRow()],
    secrets: [{ account_id: 'mbx-1', secret_encrypted: CIPHERTEXT }],
    campaigns: [campaignRow()],
    claims: { 'mbx-1': rows },
    ...fx,
  });
}

/* ------------------------------------------------------------------ tests */

describe('worker/lib/engine — the send window', () => {
  it('claims nothing outside the window and names the window in `blocked`', async () => {
    const stub = oneMailbox([claimedRow(1)]);
    const mailer = makeMailer(okSend);

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport, { now: () => OUTSIDE }));

    expect(stub.claims()).toHaveLength(0);
    expect(mailer.sent).toHaveLength(0);
    expect(result.claimed).toBe(0);
    // The default window, because there is no email_settings row: 08:00-18:00,
    // Mon-Fri, UTC.
    expect(result.blocked).toContain('08:00');
    expect(result.blocked).toContain('18:00');
    expect(result.blocked).toContain('UTC');
    // A missing settings row means the column defaults, never a row the worker
    // writes for itself.
    expect(stub.writes).toEqual([]);
  });

  it('reads the organisation window when a settings row exists', async () => {
    const stub = oneMailbox([claimedRow(1)], {
      settings: [
        {
          organization_id: 'org-1',
          send_window_enabled: true,
          send_window_start: 9,
          send_window_end: 17,
          send_days: [1, 2, 3, 4, 5],
          send_timezone: 'Australia/Sydney',
          jitter_min_ms: 1000,
          jitter_max_ms: 2000,
        },
      ],
    });
    const mailer = makeMailer(okSend);

    // 10:00 UTC on a Wednesday is 20:00 in Sydney — inside the default window,
    // outside this organisation's.
    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.claims()).toHaveLength(0);
    expect(result.blocked).toContain('Australia/Sydney');
  });
});

describe('worker/lib/engine — the mailbox pool', () => {
  it('claims nothing when the pool is empty and says so', async () => {
    const stub = makeDb({ mailboxes: [] });
    const mailer = makeMailer(okSend);

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.claims()).toHaveLength(0);
    expect(result.claimed).toBe(0);
    expect(result.blocked).toMatch(/no mailboxes/i);
  });

  it('claims least-recently-used first, each with its own id and budget', async () => {
    const stub = makeDb({
      mailboxes: [
        // Deliberately out of order, and with different allowances left, so
        // neither the order nor the budgets can come from the input order.
        mailboxRow({
          id: 'mbx-recent',
          from_email: 'recent@example.com',
          last_sent_at: '2026-09-16T09:00:00Z',
          effective_limit: 8,
          sent_today: 3,
        }),
        mailboxRow({
          id: 'mbx-stale',
          from_email: 'stale@example.com',
          last_sent_at: '2026-09-10T09:00:00Z',
        }),
      ],
      accounts: [
        accountRow({ id: 'mbx-recent', from_email: 'recent@example.com' }),
        accountRow({ id: 'mbx-stale', from_email: 'stale@example.com' }),
      ],
      secrets: [
        { account_id: 'mbx-recent', secret_encrypted: CIPHERTEXT },
        { account_id: 'mbx-stale', secret_encrypted: CIPHERTEXT },
      ],
      campaigns: [campaignRow()],
      claims: {},
    });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { maxPerCycle: 15 }));

    expect(stub.claims().map((c) => c.args)).toEqual([
      // Least recently used first, capped at PER_MAILBOX_SLICE (10)...
      { p_account: 'mbx-stale', p_limit: 10 },
      // ...then what is left of the budget, capped at this mailbox's own
      // remaining allowance for today (8 - 3 = 5).
      { p_account: 'mbx-recent', p_limit: 5 },
    ]);
  });
});

describe('worker/lib/engine — settling a send', () => {
  it('records a resolved send once, as `sent`, with the provider message id', async () => {
    const stub = oneMailbox([claimedRow(1)]);
    const mailer = makeMailer(okSend);

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(mailer.sent).toHaveLength(1);
    // Exactly ONE settlement call per message: the status and the provider id
    // are written together, so a crash between two writes cannot strand the
    // row in 'sending'.
    expect(stub.settlements()).toEqual([
      {
        name: 'record_send_result',
        args: {
          p_message: 'msg-1',
          p_account: 'mbx-1',
          p_outcome: 'sent',
          p_error: null,
          p_provider_message_id: '<generated@smtp.example.com>',
          p_restore_attempt: false,
        },
      },
    ]);
    expect(result.sent).toBe(1);
    expect(result.failed).toBe(0);
    expect(result.claimed).toBe(1);
  });

  it('skips a recipient whose domain cannot receive mail and records a hard bounce', async () => {
    const stub = oneMailbox([claimedRow(1)]);
    const mailer = makeMailer(okSend);

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { domainAcceptsMail: async () => false }),
    );

    // Never handed to SMTP: the point of the check is to not spend a send on
    // an address that can only bounce.
    expect(mailer.sent).toHaveLength(0);
    expect(stub.settlements()).toHaveLength(1);
    expect(stub.settlements()[0].args.p_outcome).toBe('hard_bounce');
    expect(stub.settlements()[0].args.p_message).toBe('msg-1');
    expect(result.skipped).toBe(1);
    expect(result.sent).toBe(0);
  });

  it('records a genuine 5xx rejection of the message as `permanent`', async () => {
    const stub = oneMailbox([claimedRow(1)]);
    const mailer = makeMailer(async () => {
      throw smtpError(501, 'syntax error in parameters');
    });

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.settlements()[0].args.p_outcome).toBe('permanent');
    expect(stub.strikes()).toHaveLength(0);
    expect(result.failed).toBe(1);
    expect(result.sent).toBe(0);
  });

  it('records a 550 as `hard_bounce`', async () => {
    const stub = oneMailbox([claimedRow(1)]);
    const mailer = makeMailer(async () => {
      throw smtpError(550, 'no such mailbox');
    });

    await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.settlements()[0].args.p_outcome).toBe('hard_bounce');
  });

  it('records a 451 as `transient`, and reports one error for two identical failures', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2)]);
    const mailer = makeMailer(async () => {
      throw smtpError(451, 'try again later');
    });

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual(['transient', 'transient']);
    expect(result.failed).toBe(2);
    // Deduplicated per mailbox: one throttled mailbox is one problem, not one
    // problem per recipient.
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/throttling/i);
  });

  it('still settles a row that has spent its whole attempt budget as `transient`', async () => {
    // attempts = 3, so record_send_result() will retire this row rather than
    // re-queueing it. That decision belongs in SQL, where the claim's
    // `attempts < 3` budget, the stuck-row sweep and finalize_email_campaigns
    // all live: a worker that second-guessed it here would have to keep its
    // own copy of the retirement rule in step with three separate statements.
    const stub = oneMailbox([claimedRow(1, { attempts: 3 })]);
    const mailer = makeMailer(async () => {
      throw smtpError(451, 'try again later');
    });

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.settlements()).toHaveLength(1);
    expect(stub.settlements()[0].args.p_outcome).toBe('transient');
    // The row really was handed to SMTP and refused, so the attempt it spent
    // stays spent — which is exactly what tips it over into 'failed' there.
    expect(stub.settlements()[0].args.p_restore_attempt).toBe(false);
    expect(result.failed).toBe(1);
  });

  it('sends the message when the resolver itself fails, and suppresses nobody', async () => {
    // A timeout, ESERVFAIL or EREFUSED says nothing about the domain. Read as
    // "this domain cannot receive mail" it would hard-bounce every recipient
    // in the batch, write each one into email_suppressions, and have the claim
    // enforce that against every future campaign in the organisation.
    const stub = oneMailbox([claimedRow(1), claimedRow(2)]);
    const mailer = makeMailer(okSend);
    const domainAcceptsMail = async () => {
      throw Object.assign(new Error('queryMx ETIMEOUT recipient.test'), { code: 'ETIMEOUT' });
    };

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { domainAcceptsMail }),
    );

    expect(mailer.sent).toHaveLength(2);
    // 'hard_bounce' is the only outcome that writes an email_suppressions row.
    expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual(['sent', 'sent']);
    expect(result.sent).toBe(2);
    expect(result.skipped).toBe(0);
    // Reported, so a resolver outage is visible rather than silent.
    expect(result.errors.join(' ')).toContain('so it was sent anyway');
  });

  it('only ever passes an outcome record_send_result understands', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2), claimedRow(3)]);
    let n = 0;
    const mailer = makeMailer(async () => {
      n += 1;
      if (n === 1) return { messageId: '<a@smtp>' };
      throw smtpError(n === 2 ? 421 : 553);
    });

    await runCycle(makeDeps(stub.db, mailer.createTransport));

    for (const call of stub.settlements()) {
      expect(['sent', 'transient', 'permanent', 'hard_bounce']).toContain(call.args.p_outcome);
    }
  });
});

describe('worker/lib/engine — pacing', () => {
  it('sleeps between messages, for an interval inside the configured jitter range', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2), claimedRow(3)], {
      settings: [
        {
          organization_id: 'org-1',
          send_window_enabled: true,
          send_window_start: 8,
          send_window_end: 18,
          send_days: [1, 2, 3, 4, 5],
          send_timezone: 'UTC',
          jitter_min_ms: 1200,
          jitter_max_ms: 1800,
        },
      ],
    });
    const mailer = makeMailer(okSend);
    const sleep = vi.fn(async () => undefined);

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport, { sleep }));

    expect(result.sent).toBe(3);
    // Between, so three messages produce two pauses.
    expect(sleep).toHaveBeenCalledTimes(2);
    for (const [ms] of sleep.mock.calls as unknown as Array<[number]>) {
      expect(ms).toBeGreaterThanOrEqual(1200);
      expect(ms).toBeLessThanOrEqual(1800);
    }
  });
});

describe('worker/lib/engine — a mailbox that cannot be used', () => {
  it('skips a mailbox whose secret will not decrypt, untouched, and sends from the other', async () => {
    const stub = makeDb({
      mailboxes: [
        // Least recently used, so it is tried first and the cycle has to get
        // past it to reach the healthy one.
        mailboxRow({
          id: 'mbx-broken',
          from_email: 'broken@example.com',
          last_sent_at: null,
        }),
        mailboxRow({ id: 'mbx-good', from_email: 'good@example.com' }),
      ],
      accounts: [
        accountRow({ id: 'mbx-broken', from_email: 'broken@example.com' }),
        accountRow({ id: 'mbx-good', from_email: 'good@example.com' }),
      ],
      secrets: [
        // Not ciphertext at all: decryptSecret throws on it, exactly as it
        // would for a secret encrypted under a rotated key.
        { account_id: 'mbx-broken', secret_encrypted: 'this-is-not-ciphertext' },
        { account_id: 'mbx-good', secret_encrypted: CIPHERTEXT },
      ],
      campaigns: [campaignRow()],
      claims: { 'mbx-broken': [claimedRow(1)], 'mbx-good': [claimedRow(2)] },
    });
    const mailer = makeMailer(okSend);

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    // Nothing was claimed for it, so its rows were never taken out of the
    // queue and nothing was settled against it.
    expect(stub.claims().map((c) => c.args.p_account)).toEqual(['mbx-good']);
    expect(stub.settlements().every((c) => c.args.p_account === 'mbx-good')).toBe(true);
    // ...and the pool carried on.
    expect(result.sent).toBe(1);
    expect(mailer.sent).toHaveLength(1);
    // Reported once, naming the mailbox, and never quoting the secret.
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('broken@example.com');
    expect(result.errors.join(' ')).not.toContain('app-specific-password');
  });

  it('carries on to the next mailbox when one throws outright', async () => {
    const stub = makeDb({
      mailboxes: [
        mailboxRow({ id: 'mbx-broken', from_email: 'broken@example.com', last_sent_at: null }),
        mailboxRow({ id: 'mbx-good', from_email: 'good@example.com' }),
      ],
      accounts: [
        accountRow({
          id: 'mbx-broken',
          from_email: 'broken@example.com',
          smtp_username: 'broken@example.com',
        }),
        accountRow({ id: 'mbx-good', from_email: 'good@example.com' }),
      ],
      secrets: [
        { account_id: 'mbx-broken', secret_encrypted: CIPHERTEXT },
        { account_id: 'mbx-good', secret_encrypted: CIPHERTEXT },
      ],
      campaigns: [campaignRow()],
      claims: { 'mbx-broken': [claimedRow(1)], 'mbx-good': [claimedRow(2)] },
    });
    const mailer = makeMailer(okSend);
    // A thrown error, not a returned one: nothing below catches this except the
    // per-mailbox guard.
    const createTransport = (cfg: Record<string, unknown>) => {
      if (cfg.user === 'broken@example.com') throw new Error('transport exploded');
      return mailer.createTransport(cfg);
    };

    const result = await runCycle(makeDeps(stub.db, createTransport as never));

    expect(result.sent).toBe(1);
    expect(stub.claims().map((c) => c.args.p_account)).toEqual(['mbx-good']);
    expect(result.errors).toContain('broken@example.com: transport exploded');
  });

  it('degrades an unusable timezone to UTC instead of throwing the cycle away', async () => {
    const stub = oneMailbox([claimedRow(1)], {
      settings: [
        {
          organization_id: 'org-1',
          send_window_enabled: true,
          send_window_start: 8,
          send_window_end: 18,
          send_days: [1, 2, 3, 4, 5],
          // Plain text in the table, with no constraint behind it. Intl throws
          // RangeError on this, which would end the pass for every
          // organisation iterated after this one.
          send_timezone: 'Mars/Olympus',
          jitter_min_ms: 1000,
          jitter_max_ms: 2000,
        },
      ],
    });
    const mailer = makeMailer(okSend);

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    // The guard's own words, asserted first and on their own. "Mars/Olympus"
    // would not do: V8's RangeError quotes the offending zone too, so that
    // substring passes even when the guard is gone and the per-organisation
    // catch is what produced the line.
    expect(result.errors.join(' ')).toContain('the send window was read in UTC instead');
    expect(result.sent).toBe(1);
  });
});

describe('worker/lib/engine — a settlement that does not land', () => {
  it('retries the one `sent` call rather than splitting the write', async () => {
    const stub = oneMailbox([claimedRow(1)], { settleErrors: 2 });
    const mailer = makeMailer(okSend);
    const sleep = vi.fn(async () => undefined);

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport, { sleep }));

    // Three attempts at the SAME call, every one of them carrying the provider
    // id: never a status write followed by a second write for the id, which is
    // the pattern that stranded rows in 'sending'.
    expect(stub.settlements()).toHaveLength(3);
    for (const call of stub.settlements()) {
      expect(call.args.p_outcome).toBe('sent');
      expect(call.args.p_provider_message_id).toBe('<generated@smtp.example.com>');
    }
    expect(sleep.mock.calls).toEqual([[200], [1000]]);
    // Retried settlement, not a retried send.
    expect(mailer.sent).toHaveLength(1);
    expect(result.sent).toBe(1);
  });

  it('never lets a rejecting settlement requeue a message that was delivered', async () => {
    // The settle throws rather than answering — a client with throwOnError(),
    // or a fetch that failed outright. If that call sat inside the send's own
    // try/catch, classifySmtpError() would read the Error as 'transient', the
    // delivered row would go back to 'queued' with claimed_at cleared, and the
    // next cycle would mail the same person again within seconds.
    const stub = oneMailbox([claimedRow(1)], { settleRejects: 99 });
    const mailer = makeMailer(okSend);

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(mailer.sent).toHaveLength(1);
    // Every settlement attempted was the 'sent' one. Nothing requeued it, and
    // nothing counted it as a send failure.
    expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual(['sent', 'sent', 'sent']);
    expect(result.failed).toBe(0);
    expect(result.sent).toBe(0);
    expect(result.errors.join(' ')).toContain('DELIVERED BUT NOT RECORDED');
  });

  it('does not count a delivery it could never record, and says so loudly', async () => {
    const stub = oneMailbox([claimedRow(1)], { settleErrors: 99 });
    const mailer = makeMailer(okSend);

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.settlements()).toHaveLength(3);
    expect(mailer.sent).toHaveLength(1);
    // The message went out, so it is not a failure — but the summary must not
    // claim a delivery the database never heard about.
    expect(result.sent).toBe(0);
    expect(result.errors.join(' ')).toContain('DELIVERED BUT NOT RECORDED');
    expect(result.errors.join(' ')).toContain('msg-1');
  });
});

describe('worker/lib/engine — rows that were never attempted', () => {
  it('returns the rest of the batch after a permanent failure, with the attempt restored', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2)]);
    const mailer = makeMailer(async () => {
      throw smtpError(501, 'syntax error in parameters');
    });

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual(['permanent', 'transient']);
    // The first row really was refused, so it keeps the attempt it spent...
    expect(stub.settlements()[0].args.p_restore_attempt).toBe(false);
    // ...the second never reached SMTP, so the attempt the claim stamped on it
    // comes back. Without that, three cycles against one bad campaign retire
    // every other recipient in the batch permanently.
    expect(stub.settlements()[1].args.p_restore_attempt).toBe(true);
    expect(mailer.sent).toHaveLength(1);
    expect(result.failed).toBe(1);
    expect(result.skipped).toBe(1);
  });

  it('hands the rest of the batch back when the worker is told to stop', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2), claimedRow(3)]);
    let stop = false;
    const mailer = makeMailer(async () => {
      // The signal lands while the first message is in flight.
      stop = true;
      return { messageId: '<a@smtp>' };
    });

    const sleep = vi.fn(async () => undefined);
    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { shouldStop: () => stop, sleep }),
    );

    // Not one jitter pause after the signal. Checked before the sleep as well
    // as after it, because a pause of up to 25 seconds on the way out is most
    // of a container's shutdown grace spent doing nothing.
    expect(sleep).not.toHaveBeenCalled();
    // One message went out; the other two went back on the queue immediately
    // rather than sitting in 'sending' until the ten-minute sweep.
    expect(mailer.sent).toHaveLength(1);
    expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual([
      'sent',
      'transient',
      'transient',
    ]);
    expect(stub.settlements().slice(1).every((c) => c.args.p_restore_attempt === true)).toBe(true);
    expect(result.sent).toBe(1);
    expect(result.skipped).toBe(2);
  });
});

describe('worker/lib/engine — a failure that belongs to the mailbox, not the recipient', () => {
  it('hands the recipient back untouched when the login is rejected, and strikes the mailbox', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2), claimedRow(3)]);
    const mailer = makeMailer(async () => {
      throw smtpError(535, 'authentication failed');
    });

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    // Nothing was ever offered for person 1 to be refused, so they are settled
    // exactly like the two rows behind them — not 'failed' with somebody
    // else's credential error as their reason.
    expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual([
      'transient',
      'transient',
      'transient',
    ]);
    expect(stub.settlements().every((c) => c.args.p_restore_attempt === true)).toBe(true);
    expect(result.failed).toBe(0);
    expect(result.skipped).toBe(3);

    // The strike still lands, exactly once, or the mailbox is never paused.
    expect(stub.strikes()).toHaveLength(1);
    expect(stub.strikes()[0].args.p_account).toBe('mbx-1');
    expect(String(stub.strikes()[0].args.p_error)).toMatch(/username or password/i);
  });

  it.each(['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNRESET'])(
    'stops the batch and strikes the mailbox on %s BEFORE anything has gone out',
    async (code) => {
      const stub = oneMailbox([claimedRow(1), claimedRow(2), claimedRow(3)]);
      const mailer = makeMailer(async () => {
        throw transportError(code);
      });
      const sleep = vi.fn(async () => undefined);

      const result = await runCycle(makeDeps(stub.db, mailer.createTransport, { sleep }));

      // One attempt, then stop. Carrying on means every remaining row waits the
      // full connection timeout and spends an attempt for a wrong port.
      expect(mailer.sent).toHaveLength(1);
      expect(stub.settlements()).toHaveLength(3);
      expect(stub.settlements().every((c) => c.args.p_outcome === 'transient')).toBe(true);
      expect(stub.settlements().every((c) => c.args.p_restore_attempt === true)).toBe(true);
      // classifySmtpError() reads this as 'transient', which leaves mailbox
      // health alone — so without the explicit strike the mailbox is retried
      // forever and never paused with a reason anyone can read.
      expect(stub.strikes()).toHaveLength(1);
      expect(String(stub.strikes()[0].args.p_error)).toMatch(/could not reach/i);
      expect(result.skipped).toBe(3);
      expect(result.failed).toBe(0);
      // No pacing pause for a batch that is going nowhere.
      expect(sleep).not.toHaveBeenCalled();
    },
  );

  it.each(['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNRESET'])(
    'treats %s AFTER a delivery as this recipient\'s problem, not the mailbox\'s',
    async (code) => {
      // Nodemailer stamps a socket that goes quiet mid-DATA exactly as it
      // stamps a connect that never completed: same code, same command 'CONN'.
      // Once a message has been accepted on this connection the host is
      // reachable and the login works, so the next one is about the
      // recipient's gateway. Read the other way, a single slow gateway is
      // re-claimed every cycle with its attempt restored, strikes each mailbox
      // in turn until the whole pool is paused, and holds its campaign in
      // 'sending' for good.
      const stub = oneMailbox([claimedRow(1), claimedRow(2), claimedRow(3)]);
      let n = 0;
      const mailer = makeMailer(async () => {
        n += 1;
        if (n === 2) throw transportError(code);
        return { messageId: `<${n}@smtp>` };
      });

      const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

      // The batch carries on: message 3 still goes out.
      expect(mailer.sent).toHaveLength(3);
      expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual([
        'sent',
        'transient',
        'sent',
      ]);
      // The attempt is SPENT, so the claim's three-try budget still retires
      // the row rather than letting it cycle forever.
      expect(stub.settlements()[1].args.p_restore_attempt).toBe(false);
      // And the mailbox's health is untouched — it just delivered twice.
      expect(stub.strikes()).toHaveLength(0);
      expect(result.sent).toBe(2);
      expect(result.failed).toBe(1);
      expect(result.skipped).toBe(0);
    },
  );

  it.each(['Connection timeout', 'Greeting never received'])(
    'still blames the mailbox for a pre-conversation "%s" wherever it lands',
    async (message) => {
      // These two are nodemailer's own words for a failure that provably
      // happened before the server said anything at all, so they carry their
      // phase with them and stay a mailbox fault even after a delivery.
      const stub = oneMailbox([claimedRow(1), claimedRow(2), claimedRow(3)]);
      let n = 0;
      const mailer = makeMailer(async () => {
        n += 1;
        if (n === 2) throw transportError('ETIMEDOUT', message);
        return { messageId: `<${n}@smtp>` };
      });

      const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

      expect(mailer.sent).toHaveLength(2);
      expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual([
        'sent',
        'transient',
        'transient',
      ]);
      expect(stub.settlements().slice(1).every((c) => c.args.p_restore_attempt === true)).toBe(true);
      expect(stub.strikes()).toHaveLength(1);
      expect(result.skipped).toBe(2);
    },
  );

  it('leaves a row that has spent its budget to the database on that path too', async () => {
    // A post-delivery connection failure on a row already at three attempts.
    // The worker must not decide to fail it itself: record_send_result()
    // retires it because the attempt is spent, and that rule lives in SQL
    // beside the claim, the sweep and the campaign rollup.
    const stub = oneMailbox([claimedRow(1), claimedRow(2, { attempts: 3 })]);
    let n = 0;
    const mailer = makeMailer(async () => {
      n += 1;
      if (n === 2) throw transportError('ETIMEDOUT');
      return { messageId: `<${n}@smtp>` };
    });

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual(['sent', 'transient']);
    expect(stub.settlements()[1].args.p_restore_attempt).toBe(false);
    expect(stub.strikes()).toHaveLength(0);
    expect(result.failed).toBe(1);
  });

  it('still fails the recipient, and never strikes the mailbox, for a hard bounce', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2)]);
    const mailer = makeMailer(async () => {
      throw smtpError(550, 'no such mailbox');
    });

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    // A bad recipient is about that recipient: the batch carries on and the
    // mailbox's health is not touched.
    expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual([
      'hard_bounce',
      'hard_bounce',
    ]);
    expect(stub.strikes()).toHaveLength(0);
    expect(result.failed).toBe(2);
  });
});

describe('worker/lib/engine — reading the pool', () => {
  it('pages past PostgREST\'s 1000-row ceiling', async () => {
    // A thousand mailboxes that cannot send, and the one that can sitting
    // behind them. Read without an explicit range, the last row never arrives
    // and that tenant is silently never served.
    const mailboxes: Row[] = [];
    for (let n = 1; n <= 1000; n++) {
      mailboxes.push(
        mailboxRow({ id: `mbx-${n}`, from_email: `m${n}@example.com`, paused_reason: 'manual' }),
      );
    }
    mailboxes.push(mailboxRow({ id: 'mbx-1001', from_email: 'last@example.com' }));

    const stub = makeDb({
      mailboxes,
      accounts: [accountRow({ id: 'mbx-1001', from_email: 'last@example.com' })],
      secrets: [{ account_id: 'mbx-1001', secret_encrypted: CIPHERTEXT }],
      campaigns: [campaignRow()],
      claims: {},
    });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.claims().map((c) => c.args.p_account)).toEqual(['mbx-1001']);
  });

  it('pages correctly when the server caps rows below the page size', async () => {
    // `db-max-rows` is a server setting. At 500, a read that asks for 1000 gets
    // 500 — and a loop that stepped by its own page size, or stopped on a short
    // page, would skip or never reach the rest.
    const mailboxes: Row[] = [];
    for (let n = 1; n <= 1200; n++) {
      mailboxes.push(
        mailboxRow({ id: `mbx-${n}`, from_email: `m${n}@example.com`, paused_reason: 'manual' }),
      );
    }
    // Row 700 of 1200: past the server's 500-row answer to the first request,
    // and inside the block a loop that stepped by its own 1000-row page size
    // would step straight over.
    mailboxes.splice(700, 0, mailboxRow({ id: 'mbx-last', from_email: 'last@example.com' }));

    const stub = makeDb({
      mailboxes,
      rowCap: 500,
      accounts: [accountRow({ id: 'mbx-last', from_email: 'last@example.com' })],
      secrets: [{ account_id: 'mbx-last', secret_encrypted: CIPHERTEXT }],
      campaigns: [campaignRow()],
      claims: {},
    });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport));

    expect(stub.claims().map((c) => c.args.p_account)).toEqual(['mbx-last']);
  });

  it('serves what it read when the page limit is reached, and reports the truncation', async () => {
    // A tiny server cap turns a modest table into more pages than the loop
    // will take, which is the same shape as a very large one.
    const mailboxes: Row[] = [mailboxRow({ id: 'mbx-first', from_email: 'first@example.com' })];
    for (let n = 1; n <= 599; n++) {
      mailboxes.push(
        mailboxRow({ id: `mbx-${n}`, from_email: `m${n}@example.com`, paused_reason: 'manual' }),
      );
    }

    const stub = makeDb({
      mailboxes,
      rowCap: 10,
      accounts: [accountRow({ id: 'mbx-first', from_email: 'first@example.com' })],
      secrets: [{ account_id: 'mbx-first', secret_encrypted: CIPHERTEXT }],
      campaigns: [campaignRow()],
      claims: {},
    });
    const mailer = makeMailer(okSend);

    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));

    // Sending nothing at all would be a harder failure than the unpaged read
    // this replaced, so the mailboxes that were read are still served...
    expect(stub.claims().map((c) => c.args.p_account)).toEqual(['mbx-first']);
    // ...and the gap is reported rather than swallowed.
    expect(result.errors.join(' ')).toContain('the rest were not read this cycle');
  });
});

describe('worker/lib/engine — campaign rollup', () => {
  it('runs on every cycle, including one that was blocked and claimed nothing', async () => {
    const blocked = makeDb({ mailboxes: [] });
    const mailer = makeMailer(okSend);

    const result = await runCycle(makeDeps(blocked.db, mailer.createTransport));

    expect(result.claimed).toBe(0);
    expect(result.blocked).not.toBeNull();
    // The only cycle that can ever close a campaign whose last recipients were
    // all suppressed is one that claims nothing.
    expect(blocked.names()).toContain('finalize_email_campaigns');

    const busy = oneMailbox([claimedRow(1)]);
    await runCycle(makeDeps(busy.db, makeMailer(okSend).createTransport));
    expect(busy.names()).toContain('finalize_email_campaigns');
  });
});

describe('worker/lib/engine — filing a copy in the mailbox\'s Sent folder', () => {
  it('sends the bytes the composer built, and files those same bytes', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2)], { accounts: [imapAccountRow()] });
    const mailer = makeMailer(okSend);
    const composer = makeComposer();
    const sent = makeSentFolder();

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, {
        buildRaw: composer.buildRaw,
        appendToSent: sent.appendToSent,
      }),
    );

    // Built once per message, and the buffer SMTP was handed is that very
    // object — not a second build, which would carry a different Message-ID
    // and different MIME boundaries and so be a different message.
    expect(composer.built).toHaveLength(2);
    expect(mailer.sent.map((m) => m.raw)).toEqual([composer.built[0].raw, composer.built[1].raw]);
    expect(mailer.sent[0].raw).toBe(composer.built[0].raw);

    // `raw` carries no addresses nodemailer can read, so the envelope is
    // named explicitly or the message is a MAIL FROM with no RCPT TO — as
    // objects, because nodemailer splits a bare envelope string on commas and
    // an address holding one would become a second, unsuppressed recipient.
    expect(mailer.sent[0].envelope).toEqual({
      from: { address: 'ada@example.com' },
      to: { address: 'person1@recipient.test' },
    });

    // One Message-ID, in the bytes that were sent, in what SMTP reports back
    // and in the row — never a second one invented for the raw wrapper.
    expect(composer.built[0].mail.messageId).toBe('<msg-1@example.com>');
    expect(mailer.sent[0].messageId).toBe('<msg-1@example.com>');

    // One connection for the batch, after it, carrying exactly the buffers
    // that were delivered, in order.
    expect(sent.calls).toHaveLength(1);
    expect(sent.calls[0].messages).toEqual([composer.built[0].raw, composer.built[1].raw]);
    expect(sent.calls[0].messages[0]).toBe(composer.built[0].raw);
    // The same credential serves both protocols — there is no imap_username.
    expect(sent.calls[0].cfg).toEqual({
      host: 'imap.example.com',
      port: 993,
      secure: true,
      user: 'ada@example.com',
      password: 'app-specific-password',
    });

    expect(result.sent).toBe(2);
    expect(result.errors).toEqual([]);
  });

  it('files only what was actually delivered', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2)], { accounts: [imapAccountRow()] });
    const composer = makeComposer();
    const sent = makeSentFolder();
    let n = 0;
    const mailer = makeMailer(async () => {
      n += 1;
      // The first recipient's mailbox is full; the second one is fine. A
      // 'transient' failure stops nothing, so the batch runs on.
      if (n === 1) throw smtpError(452, 'mailbox full');
      return { messageId: '<b@smtp>' };
    });

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, {
        buildRaw: composer.buildRaw,
        appendToSent: sent.appendToSent,
      }),
    );

    // Both were composed; only the delivered one is in the mailbox's record.
    expect(composer.built).toHaveLength(2);
    expect(sent.calls[0].messages).toEqual([composer.built[1].raw]);
    expect(result.sent).toBe(1);
    expect(result.failed).toBe(1);
  });

  it('never lets a refused Sent folder change a message\'s outcome', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2)], { accounts: [imapAccountRow()] });
    const mailer = makeMailer(okSend);
    const sent = makeSentFolder(async () => {
      throw new Error('imap login rejected for ada@example.com');
    });

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { appendToSent: sent.appendToSent }),
    );

    // The messages were delivered before the append was ever attempted, and
    // an unreadable Sent folder may not turn a delivery into a failure.
    expect(stub.settlements().map((c) => c.args.p_outcome)).toEqual(['sent', 'sent']);
    expect(result.sent).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.skipped).toBe(0);
    // IMAP is a separate permission from SMTP at every provider, so a mailbox
    // that cannot be written to must never be struck or paused for it.
    expect(stub.strikes()).toHaveLength(0);

    // Noted, so an admin can see it — as a count, never a subject, a body or
    // a recipient. The buffers are whole message sources.
    const errors = result.errors.join(' ');
    expect(errors).toContain('Sent folder');
    // The phrase, not a bare '2': a lone digit matches a port number, a
    // timestamp or half an address, so the assertion would survive the note
    // losing its count entirely.
    expect(errors).toContain('2 delivered messages were not filed');
    expect(errors).not.toContain('person1@recipient.test');
    expect(errors).not.toContain('Hello');
  });

  it('reports the copies a partial append left unfiled, and still counts them sent', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2)], { accounts: [imapAccountRow()] });
    const mailer = makeMailer(okSend);
    // The folder took the first and refused the second.
    const sent = makeSentFolder(async () => 1);

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { appendToSent: sent.appendToSent }),
    );

    expect(result.sent).toBe(2);
    expect(result.errors.join(' ')).toContain('1 of 2');
  });

  it('never attempts an append for a mailbox with no IMAP host', async () => {
    // The default account fixture has none, which is the ordinary mailbox.
    const stub = oneMailbox([claimedRow(1)]);
    const mailer = makeMailer(okSend);
    const sent = makeSentFolder();

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { appendToSent: sent.appendToSent }),
    );

    // Not a connection, and not an error either: IMAP is optional and its
    // absence is not a fault to report on every cycle.
    expect(sent.calls).toHaveLength(0);
    expect(result.sent).toBe(1);
    expect(result.errors).toEqual([]);
  });

  it('opens no IMAP session at all when the worker is told to stop', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2), claimedRow(3)], {
      accounts: [imapAccountRow()],
    });
    const sent = makeSentFolder();
    let stop = false;
    const mailer = makeMailer(async () => {
      stop = true;
      return { messageId: '<a@smtp>' };
    });

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, {
        appendToSent: sent.appendToSent,
        shouldStop: () => stop,
      }),
    );

    // The batch ends early and the rest goes back on the queue. The copy of
    // the one message that did go out is DROPPED rather than filed: an IMAP
    // session is exactly the kind of thing that eats a container's shutdown
    // grace, and nothing is at stake — that message is delivered and settled,
    // and only the convenience copy is lost.
    expect(result.sent).toBe(1);
    expect(result.skipped).toBe(2);
    expect(sent.calls).toHaveLength(0);
    // And it is not an error, so a redeploy does not fill the log with it.
    expect(result.errors).toEqual([]);
  });

  it('never appends for a Google mailbox, which files its own SMTP sends', async () => {
    const stub = oneMailbox([claimedRow(1)], {
      accounts: [imapAccountRow({ smtp_host: 'smtp.gmail.com' })],
    });
    const mailer = makeMailer(okSend);
    const sent = makeSentFolder();

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { appendToSent: sent.appendToSent }),
    );

    // Appending here would give the customer two copies of every message they
    // send, which reads as a bug in this product and which they cannot undo.
    expect(sent.calls).toHaveLength(0);
    expect(result.sent).toBe(1);
    expect(result.errors).toEqual([]);
  });

  it('never appends when the mailbox turned its own Sent-folder switch off', async () => {
    // A non-Google host: the automatic skip above would not catch this one,
    // which is exactly why the mailbox's own switch exists — for a Google
    // Workspace mailbox sent through a custom relay hostname the automatic
    // detection cannot see.
    const stub = oneMailbox([claimedRow(1)], {
      accounts: [imapAccountRow({ sent_folder_enabled: false })],
    });
    const mailer = makeMailer(okSend);
    const sent = makeSentFolder();

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { appendToSent: sent.appendToSent }),
    );

    expect(sent.calls).toHaveLength(0);
    expect(result.sent).toBe(1);
    expect(result.errors).toEqual([]);
  });

  it('still appends when sent_folder_enabled is missing from the row, not explicitly false', async () => {
    // The column defaults to true, and a row read through a narrower select
    // (or a fixture written before this field existed) must behave the same
    // way — only an explicit `false` turns the append off.
    const stub = oneMailbox([claimedRow(1)], { accounts: [imapAccountRow()] });
    const mailer = makeMailer(okSend);
    const sent = makeSentFolder();

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { appendToSent: sent.appendToSent }),
    );

    expect(sent.calls).toHaveLength(1);
    expect(result.sent).toBe(1);
    expect(result.errors).toEqual([]);
  });

  it('walks away from an append that never finishes, and keeps the cycle moving', async () => {
    const stub = oneMailbox([claimedRow(1)], { accounts: [imapAccountRow()] });
    const mailer = makeMailer(okSend);
    // A server that accepts the connection and then says nothing. imapflow's
    // own timers are per operation, so without a deadline of our own this
    // hangs the one loop every other tenant is queued behind.
    let appendStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      appendStarted = resolve;
    });
    const sent = makeSentFolder(() => {
      appendStarted();
      return new Promise<number>(() => undefined);
    });

    vi.useFakeTimers();
    try {
      const cycle = runCycle(
        makeDeps(stub.db, mailer.createTransport, { appendToSent: sent.appendToSent }),
      );
      // Waited for rather than assumed: the send path decrypts a real
      // credential, which settles off the microtask queue, so advancing the
      // clock before the append is in flight would advance past nothing.
      await started;
      // Past the engine's SENT_APPEND_TIMEOUT_MS. If that constant is ever
      // raised above this, the cycle never returns and this test says so.
      await vi.advanceTimersByTimeAsync(31_000);
      const result = await cycle;

      // The append was attempted, never finished, and the cycle completed
      // anyway with the message still recorded as sent.
      expect(sent.calls).toHaveLength(1);
      expect(result.sent).toBe(1);
      expect(result.failed).toBe(0);
      expect(result.errors.join(' ')).toContain('took longer than 30s');
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * The nodemailer behaviours this design rests on, pinned against the REAL
 * library — the way the real crypto is used above rather than mocked away.
 * Every other assertion in this file runs against a buildRaw stub that never
 * loads nodemailer, so without this a version bump that changed any of them
 * would break sending in production and no test would notice. Nothing here
 * opens a socket: composing a message is pure.
 */
describe('worker/lib/mailer — the nodemailer contract the engine depends on', () => {
  const options = {
    from: { name: 'Ada Lovelace', address: 'ada@example.com' },
    to: { name: 'Person 1', address: 'person1@recipient.test' },
    subject: 'Hello',
    html: '<p>Hi</p>',
    text: 'Hi',
    headers: { 'List-Unsubscribe': '<https://tasks.example.com/u/msg-1>' },
  };

  const headersOf = (raw: Buffer): string => raw.toString('utf8').split('\r\n\r\n')[0];

  it('puts exactly the Message-ID it was given in the bytes, once', async () => {
    const raw = await buildRaw({ ...options, messageId: '<msg-1@example.com>' });
    expect(Buffer.isBuffer(raw)).toBe(true);

    // ONE Message-ID, and ours. Nodemailer mints one when it is not told, and
    // the engine records the id it passed as provider_message_id — so a
    // second id, or a replaced one, would put a value in the database naming
    // a message nobody ever received.
    const head = headersOf(raw);
    expect(head.match(/^Message-ID:/gim) ?? []).toHaveLength(1);
    expect(head).toContain('Message-ID: <msg-1@example.com>');
  });

  it('carries the sender and the recipient in the bytes themselves', async () => {
    const head = headersOf(await buildRaw({ ...options, messageId: '<msg-1@example.com>' }));

    // These are what the recipient's client shows. The SMTP envelope is named
    // separately in the engine precisely because nodemailer reads nothing back
    // out of pre-built bytes.
    expect(head).toMatch(/^From: .*ada@example\.com/m);
    expect(head).toMatch(/^To: .*person1@recipient\.test/m);
    expect(head).toMatch(/^Subject: /m);
    expect(head).toMatch(/^List-Unsubscribe: /m);
  });

  it('produces a DIFFERENT message each time the same inputs are composed', async () => {
    const first = await buildRaw(options);
    const second = await buildRaw(options);

    // The whole reason the engine builds once and hands the same buffer to
    // SMTP and to the Sent folder: a fresh Message-ID and fresh MIME
    // boundaries every compile mean a second build is a different message
    // that merely looks alike.
    expect(first.equals(second)).toBe(false);
  });

  it('reads no sender and no recipient back out of pre-built bytes', async () => {
    const raw = await buildRaw({ ...options, messageId: '<msg-1@example.com>' });

    // PROTECTS: a send that reaches nobody. Pre-built bytes are streamed
    // verbatim and nothing is parsed back out of them, so a message handed
    // over without an envelope named is a MAIL FROM with no RCPT TO —
    // accepted by the call, delivered to no one, and silent. This is why the
    // engine names the envelope on every send rather than letting nodemailer
    // derive one. If this ever comes back populated, that explicit envelope
    // has become redundant; if it stays empty, it is load-bearing.
    const envelope = new MailComposer({ raw }).compile().getEnvelope();

    expect(envelope.from).toBe(false);
    expect(envelope.to).toEqual([]);
  });

  it('splits a comma in an envelope STRING into a second recipient, but not in an address object', async () => {
    const raw = await buildRaw({ ...options, messageId: '<msg-1@example.com>' });
    // A contact whose address field carries a comma — from a CSV import, or
    // from someone who meant to type two addresses into one box.
    const smuggled = 'person1@recipient.test, attacker@evil.test';

    const recipientsFor = (to: string | { address: string }): string[] =>
      new MailComposer({ raw, envelope: { from: 'ada@example.com', to } })
        .compile()
        .getEnvelope().to;

    // PROTECTS: mail to somebody no suppression check ever saw. As a bare
    // string the value is parsed as an address LIST, and the extra name
    // becomes a second RCPT TO on a message the queue only ever approved for
    // one recipient.
    expect(recipientsFor(smuggled)).toHaveLength(2);

    // As an address object — the form the engine passes — the whole value is
    // taken as one address. It is a mangled one, which bounces and is
    // somebody's data problem; what it is not is delivery to a stranger.
    expect(recipientsFor({ address: smuggled })).toHaveLength(1);
  });
});

describe('worker/lib/engine — threading a sequence follow-up', () => {
  it('names the messages already sent in this enrollment', async () => {
    // Phase 1 derives every Message-ID from the row id, so the ids of the
    // steps already sent ARE the thread and nothing had to be stored. Without
    // these two headers the follow-up opens a second conversation and the
    // recipient sees a stranger repeating themselves.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(2, { enrollment_id: 'enr-1', step_index: 1 })], {
      messages: [
        { id: 'msg-1', enrollment_id: 'enr-1', status: 'sent', step_index: 0 },
      ],
    });
    const mailer = makeMailer(okSend);

    await runCycle(
      makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }),
    );

    const headers = composer.built[0].mail.headers as Record<string, string>;
    // sender.test is accountRow()'s from_email domain, which is what the
    // Message-ID of every message from this mailbox is built on.
    expect(headers['In-Reply-To']).toMatch(/^<msg-1@/);
    expect(headers['References']).toBe(headers['In-Reply-To']);
  });

  it('adds nothing to a campaign message', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1, { enrollment_id: null, step_index: null })]);
    const mailer = makeMailer(okSend);

    await runCycle(
      makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }),
    );

    const headers = composer.built[0].mail.headers as Record<string, string>;
    expect(headers['In-Reply-To']).toBeUndefined();
    expect(headers['References']).toBeUndefined();
  });

  it('adds nothing to the FIRST step, which has no thread to join', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1, { enrollment_id: 'enr-1', step_index: 0 })]);
    const mailer = makeMailer(okSend);

    await runCycle(
      makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }),
    );

    expect(
      (composer.built[0].mail.headers as Record<string, string>)['In-Reply-To'],
    ).toBeUndefined();
    // And it did not go looking for a thread that cannot exist.
    expect(stub.reads).not.toContain('email_messages');
  });

  it('sends the follow-up unthreaded rather than not at all', async () => {
    // A thread that cannot be read is untidy; a follow-up that never arrives
    // is the feature not working. There is no sent step in the fixture, so the
    // chain comes back empty.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(2, { enrollment_id: 'enr-1', step_index: 1 })], {
      messages: [],
    });
    const mailer = makeMailer(okSend);

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }),
    );

    expect(result.sent).toBe(1);
    expect(
      (composer.built[0].mail.headers as Record<string, string>)['In-Reply-To'],
    ).toBeUndefined();
  });

  it('names only the steps that actually went out', async () => {
    // A queued sibling has no Message-ID in anybody's mailbox, so naming it in
    // References points the recipient's client at a message that does not
    // exist.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(3, { enrollment_id: 'enr-1', step_index: 2 })], {
      messages: [
        { id: 'msg-1', enrollment_id: 'enr-1', status: 'sent', step_index: 0 },
        { id: 'msg-2', enrollment_id: 'enr-1', status: 'queued', step_index: 1 },
      ],
    });
    const mailer = makeMailer(okSend);

    await runCycle(
      makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }),
    );

    const refs = (composer.built[0].mail.headers as Record<string, string>)['References'];
    expect(refs).toMatch(/msg-1/);
    expect(refs).not.toMatch(/msg-2/);
  });
});

/** A settings row with tracking switched on; everything else is the default. */
function trackingOn(over: Row = {}): Row {
  return {
    organization_id: 'org-1',
    send_window_enabled: false,
    send_window_start: 0,
    send_window_end: 24,
    send_days: [1, 2, 3, 4, 5, 6, 7],
    send_timezone: 'UTC',
    jitter_min_ms: 0,
    jitter_max_ms: 0,
    track_opens: true,
    ...over,
  };
}

describe('worker/lib/engine — the open-tracking pixel', () => {
  it('adds nothing unless the organisation switched tracking on', async () => {
    // Off is the default and the switch is the only thing that turns it on.
    // Nothing infers consent from anything else.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)]);
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));

    expect(String(composer.built[0].mail.html)).not.toContain('/api/email/open');
  });

  it('puts one pixel in a bulk message when it is on', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], { settings: [trackingOn()] });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));

    const html = String(composer.built[0].mail.html);
    expect(html).toContain('/api/email/open?m=msg-1&t=');
    expect(html.match(/api\/email\/open/g)).toHaveLength(1);
    // The recipient must never see a broken-image placeholder or an alt
    // caption where the pixel is.
    expect(html).toContain('width="1"');
    expect(html).toContain('alt=""');
  });

  it('never tracks a single send', async () => {
    // Transactional mail is somebody confirming a password or a booking.
    // Whether they opened it is not what they came for, and it carries no
    // unsubscribe link either — the token that signs the pixel is the same one.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], {
      settings: [trackingOn()],
      campaigns: [campaignRow({ kind: 'single' })],
    });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));

    expect(String(composer.built[0].mail.html)).not.toContain('/api/email/open');
  });

  it('tracks a sequence step, which is outreach like any other', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], {
      settings: [trackingOn()],
      campaigns: [campaignRow({ kind: 'sequence' })],
    });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));

    expect(String(composer.built[0].mail.html)).toContain('/api/email/open?m=msg-1&t=');
  });

  it('keeps the tracking URL out of the plain-text part', async () => {
    // A text/plain alternative cannot load an image, so a bare tracking URL
    // sitting in the text of somebody's email is both useless and alarming to
    // read.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], { settings: [trackingOn()] });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));

    expect(String(composer.built[0].mail.text)).not.toContain('/api/email/open');
  });

  it('does NOT sign the pixel with the unsubscribe token', async () => {
    // They used to be the same string under the same secret, which made a
    // pixel URL a working unsubscribe token — and a pixel URL is fetched
    // automatically, so it lands in the recipient's gateway inspection log,
    // their egress proxy log, Gmail's image proxy and our own access log.
    // The unsubscribe link reaches none of those, because nobody clicks it.
    // Anyone reading one of those logs could have POSTed that token and
    // suppressed the address organisation-wide, permanently.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], { settings: [trackingOn()] });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));

    const html = String(composer.built[0].mail.html);
    const open = /api\/email\/open\?m=msg-1&t=([^"&]+)/.exec(html);
    const unsub = /api\/email\/unsubscribe\?m=msg-1&t=([^"&]+)/.exec(html);
    expect(open?.[1]).toBeTruthy();
    expect(unsub?.[1]).toBeTruthy();
    expect(open?.[1]).not.toBe(unsub?.[1]);
  });

  it('keeps the pixel out of the copy filed in the sender’s Sent folder', async () => {
    // The Sent copy sits in the SENDER's mailbox. With the pixel in it, the
    // first time the salesperson scrolls their Sent folder their client
    // renders it and fetches the pixel — hours after the send, from a real
    // client, so not classified as automatic — and the campaign reports an
    // open on a message the recipient never saw.
    const composer = makeComposer();
    const folder = makeSentFolder();
    const stub = oneMailbox([claimedRow(1)], {
      settings: [trackingOn()],
      accounts: [imapAccountRow()],
    });
    const mailer = makeMailer(okSend);

    await runCycle(
      makeDeps(stub.db, mailer.createTransport, {
        buildRaw: composer.buildRaw,
        appendToSent: folder.appendToSent,
      }),
    );

    // Two compositions: the wire copy with the pixel, the Sent copy without.
    expect(composer.built).toHaveLength(2);
    expect(String(composer.built[0].mail.html)).toContain('/api/email/open');
    expect(String(composer.built[1].mail.html)).not.toContain('/api/email/open');
    // Same Message-ID, so the Sent copy and the delivered message still agree
    // on the one header anything matches on.
    expect(composer.built[1].mail.messageId).toBe(composer.built[0].mail.messageId);
    // And it is the pixel-free bytes that were filed.
    expect(folder.calls[0].messages[0]).toBe(composer.built[1].raw);
  });

  it('composes once, and files the wire bytes, when tracking is off', async () => {
    const composer = makeComposer();
    const folder = makeSentFolder();
    const stub = oneMailbox([claimedRow(1)], { accounts: [imapAccountRow()] });
    const mailer = makeMailer(okSend);

    await runCycle(
      makeDeps(stub.db, mailer.createTransport, {
        buildRaw: composer.buildRaw,
        appendToSent: folder.appendToSent,
      }),
    );

    expect(composer.built).toHaveLength(1);
    expect(folder.calls[0].messages[0]).toBe(composer.built[0].raw);
  });
});


describe('worker/lib/engine — the sending mailbox signs the message', () => {
  it('appends the signature of the mailbox that actually sent it', async () => {
    // The reason this lives in the send path and not in the composer: which
    // mailbox takes a given message is decided by claim_email_batch() at send
    // time. A signature baked into the body while composing would be right for
    // whichever mailbox the author had in mind and wrong for every other
    // member of the pool.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], {
      accounts: [accountRow({ signature_html: '<div>Ada, Acme</div>' })],
    });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));

    expect(String(composer.built[0].mail.html)).toContain('Ada, Acme');
  });

  it('puts it where the body asks, so a postscript can follow it', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], {
      accounts: [accountRow({ signature_html: '<div>Ada</div>' })],
      campaigns: [campaignRow({ body_html: '<p>Hi</p>{{signature}}<p>P.S. one thing</p>' })],
    });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));

    const html = String(composer.built[0].mail.html);
    expect(html.indexOf('Ada')).toBeLessThan(html.indexOf('P.S.'));
  });

  it('leaves no braces showing when the mailbox has no signature', async () => {
    // Reachable by configuring the pool later than the campaign was written.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], {
      campaigns: [campaignRow({ body_html: '<p>Hi</p>{{signature}}' })],
    });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));

    expect(String(composer.built[0].mail.html)).not.toContain('{{signature}}');
  });

  it('sends exactly as before on a database without the column', async () => {
    // Migration 163 is optional like the rest: an absent column reads as "no
    // signature", never as a failed send.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)]);
    const mailer = makeMailer(okSend);

    const result = await runCycle(
      makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }),
    );

    expect(result.sent).toBe(1);
  });

  it('substitutes merge fields inside the signature too', async () => {
    // Applied before substitution, so a signature may sign off by name.
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], {
      accounts: [accountRow({ signature_html: '<div>— to {{first_name}}</div>' })],
    });
    const mailer = makeMailer(okSend);

    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));

    const html = String(composer.built[0].mail.html);
    expect(html).toContain('— to Person 1');
    expect(html).not.toContain('{{first_name}}');
  });
});

describe('worker/lib/engine — one campaign through many mailboxes', () => {
  // Every mailbox sends from its own address (a mail server sends for no other), so what makes
  // them one sender to the person reading is the name, and where a reply goes.
  it('shows the campaign\'s own sender name and reply address, whichever mailbox sends it', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], {
      accounts: [accountRow({ reply_to: 'ada-own@example.com' })],
      campaigns: [campaignRow({ sender_name: '  Northwind Studio ', reply_to: 'hello@northwind.test' })],
    });
    await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport, { buildRaw: composer.buildRaw }));
    expect(composer.built[0].mail.from).toEqual({ name: 'Northwind Studio', address: 'ada@example.com' });
    expect(composer.built[0].mail.replyTo).toBe('hello@northwind.test');
  });

  it('keeps the mailbox\'s own name and reply address when the campaign has none', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], {
      accounts: [accountRow({ reply_to: 'ada-own@example.com' })],
      campaigns: [campaignRow({ sender_name: '   ', reply_to: null })],
    });
    await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport, { buildRaw: composer.buildRaw }));
    expect(composer.built[0].mail.from).toEqual({ name: 'Ada Lovelace', address: 'ada@example.com' });
    expect(composer.built[0].mail.replyTo).toBe('ada-own@example.com');
  });

  it('does not use a reply address that is not an address', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], { campaigns: [campaignRow({ reply_to: 'not an address' })] });
    await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport, { buildRaw: composer.buildRaw }));
    expect(composer.built[0].mail.replyTo).toBeUndefined();
  });

  it('still sends on a database that has not got the two columns yet', async () => {
    const composer = makeComposer();
    const mailer = makeMailer(okSend);
    const stub = oneMailbox([claimedRow(1)], { campaignsBefore216: true });
    const result = await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));
    expect(mailer.sent).toHaveLength(1);
    expect(result.sent).toBe(1);
    expect(composer.built[0].mail.from).toEqual({ name: 'Ada Lovelace', address: 'ada@example.com' });
  });
});

describe('worker/lib/engine — credits for a sent email', () => {
  /** What was charged: the question asked before a batch ("could this team pay for one?") takes nothing. */
  const spends = (stub: ReturnType<typeof oneMailbox>) => stub.rpcCalls.filter((c) => c.name === 'credits_spend' && c.args.p_mode !== 'check');

  it('charges one email, to the organisation of the message, named by the message, once it is on its way', async () => {
    const stub = oneMailbox([claimedRow(1), claimedRow(2)]);
    const result = await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport));
    expect(result.sent).toBe(2);
    expect(spends(stub).map((c) => c.args)).toEqual([1, 2].map((n) => ({
      p_org: claimedRow(n).organization_id, p_workspace: null, p_user: null, p_action: 'email_sent', p_units: 1,
      p_ref: `email:msg-${n}`, p_note: null, p_mode: 'settle',
    })));
  });

  it('charges nothing for an email the mail server refused', async () => {
    const stub = oneMailbox([claimedRow(1)]);
    const result = await runCycle(makeDeps(stub.db, makeMailer(async () => { throw smtpError(550, 'no such user'); }).createTransport));
    expect(result.sent).toBe(0);
    expect(spends(stub)).toEqual([]);
  });

  it('never holds an email back, or loses its record, because the credits could not be written down', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      for (const broken of [
        async () => { throw new Error('fetch failed'); },
        async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.credits_spend' } }),
      ]) {
        const stub = oneMailbox([claimedRow(1), claimedRow(2)]);
        const db = stub.db as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> };
        const real = db.rpc;
        db.rpc = async (name, args) => (name === 'credits_spend' ? broken() : real(name, args));
        const mailer = makeMailer(okSend);
        const result = await runCycle(makeDeps(stub.db, mailer.createTransport));
        expect(mailer.sent).toHaveLength(2);
        expect(result.sent).toBe(2);
        expect(stub.settlements().map((s) => s.args.p_outcome)).toEqual(['sent', 'sent']);
      }
      // One line for the people who run the site: what, and a code. Never who or what was written.
      expect(logged.mock.calls.every((c) => c[0] === '[credits]' && c[1] === 'email_sent')).toBe(true);
      expect(logged.mock.calls.length).toBeGreaterThan(0);
    } finally {
      logged.mockRestore();
    }
  });
});

describe('worker/lib/engine — a team that is out of credits', () => {
  type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
  /** The wallet's answer to "could this team pay for one email?". */
  const withWallet = (stub: ReturnType<typeof oneMailbox>, answer: () => Promise<unknown>) => {
    const db = stub.db as unknown as { rpc: Rpc };
    const real = db.rpc;
    db.rpc = async (name, args) => {
      if (name === 'credits_spend' && args.p_mode === 'check') {
        stub.rpcCalls.push({ name, args });
        return answer();
      }
      return real(name, args);
    };
    return stub;
  };
  const checks = (stub: ReturnType<typeof oneMailbox>) => stub.rpcCalls.filter((c) => c.name === 'credits_spend' && c.args.p_mode === 'check');

  it('takes nothing from the queue and sends nothing while the team cannot pay for one email, and says why', async () => {
    const stub = withWallet(oneMailbox([claimedRow(1), claimedRow(2)]), async () => ({ data: { ok: false, enforced: true }, error: null }));
    const mailer = makeMailer(okSend);
    const result = await runCycle(makeDeps(stub.db, mailer.createTransport));
    expect(mailer.sent).toHaveLength(0);
    expect(result).toMatchObject({ claimed: 0, sent: 0, failed: 0 });
    expect(result.blocked).toBe('The team is out of credits: its emails wait until it has credits again.');
    // Nothing was claimed, so nothing has to be put back and no try is used up.
    expect(stub.claims()).toEqual([]);
    expect(checks(stub).map((c) => c.args)).toEqual([{
      p_org: 'org-1', p_workspace: null, p_user: null, p_action: 'email_sent', p_units: 1, p_ref: null, p_note: null, p_mode: 'check',
    }]);
  });

  it('asks the wallet about a team at most once a minute, however often the queue is looked at', async () => {
    let clock = new Date('2026-12-04T10:00:00Z').getTime();
    const stub = withWallet(oneMailbox([claimedRow(1)]), async () => ({ data: { ok: false, enforced: true }, error: null }));
    const deps = { ...makeDeps(stub.db, makeMailer(okSend).createTransport), now: () => new Date(clock) };
    for (let i = 0; i < 4; i++) {
      expect((await runCycle(deps)).blocked).toBe('The team is out of credits: its emails wait until it has credits again.');
      clock += 15_000;
    }
    expect(checks(stub)).toHaveLength(1);
    // A minute on, it is asked again: a team that topped up waits no longer than that.
    clock += 60_000;
    await runCycle(deps);
    expect(checks(stub)).toHaveLength(2);
  });

  it('sends as always when the team can pay', async () => {
    const stub = withWallet(oneMailbox([claimedRow(1)]), async () => ({ data: { ok: true, enforced: true }, error: null }));
    const result = await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport));
    expect(result.sent).toBe(1);
    expect(result.blocked).toBeNull();
  });

  it('never holds emails back because the wallet could not be asked', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      for (const broken of [
        async () => { throw new Error('fetch failed'); },
        async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.credits_spend' } }),
        async () => ({ data: null, error: null }),
        async () => ({ data: { balance: 0 }, error: null }),
      ]) {
        const stub = withWallet(oneMailbox([claimedRow(1)]), broken);
        const result = await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport));
        expect(result.sent).toBe(1);
      }
    } finally {
      logged.mockRestore();
    }
  });
});

describe('worker/lib/engine — an email with words of its own (255)', () => {
  it('sends the subject and body a person wrote for a manual email step', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(2, { enrollment_id: 'enr-1', step_index: 1 })], {
      campaigns: [campaignRow({ kind: 'sequence', subject: 'Re: Hello', body_html: '<p>The step words</p>' })],
      contents: [{ message_id: 'msg-2', subject: 'Re: Hello from Northwind', body_html: '<p>Sam, a quick thought.</p>' }],
    });
    const mailer = makeMailer(okSend);
    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));
    const mail = composer.built[0].mail;
    expect(mail.subject).toBe('Re: Hello from Northwind');
    expect(String(mail.html)).toContain('Sam, a quick thought.');
    expect(String(mail.html)).not.toContain('The step words');
  });

  it('keeps the campaign words when the message has none of its own, or only a subject', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([
      claimedRow(1, { enrollment_id: 'enr-1', step_index: 1 }),
      claimedRow(2, { enrollment_id: 'enr-2', step_index: 1 }),
    ], {
      campaigns: [campaignRow({ kind: 'sequence', subject: 'Re: Hello', body_html: '<p>The step words</p>' })],
      contents: [{ message_id: 'msg-2', subject: 'Re: Version B', body_html: null }],
    });
    const mailer = makeMailer(okSend);
    await runCycle(makeDeps(stub.db, mailer.createTransport, { buildRaw: composer.buildRaw }));
    expect(composer.built[0].mail.subject).toBe('Re: Hello');
    expect(composer.built[1].mail.subject).toBe('Re: Version B');
    expect(String(composer.built[1].mail.html)).toContain('The step words');
  });

  it('never looks for words of its own on a campaign email', async () => {
    const stub = oneMailbox([claimedRow(1, { enrollment_id: null, step_index: null })]);
    const mailer = makeMailer(okSend);
    await runCycle(makeDeps(stub.db, mailer.createTransport));
    expect(stub.reads).not.toContain('email_message_content');
  });
});

describe('worker/lib/engine — click tracking (255)', () => {
  const withLink = campaignRow({ kind: 'sequence', body_html: '<p>See <a href="https://northwind.example/plans?a=1&amp;b=2">our plans</a></p>' });

  it('leaves links alone unless the team switched clicks on', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], { settings: [trackingOn({ track_opens: false })], campaigns: [withLink] });
    await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport, { buildRaw: composer.buildRaw }));
    expect(String(composer.built[0].mail.html)).not.toContain('/api/email/click');
  });

  it('sends each web link through a signed click address, and keeps the Sent copy as written', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], { settings: [trackingOn({ track_opens: false, track_clicks: true })], campaigns: [withLink] });
    await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport, { buildRaw: composer.buildRaw }));
    const wire = String(composer.built[0].mail.html);
    expect(wire).toContain('/api/email/click?m=msg-1&amp;u=https%3A%2F%2Fnorthwind.example%2Fplans%3Fa%3D1%26b%3D2&amp;t=');
    expect(wire).not.toContain('href="https://northwind.example/plans');
    // The second build is the sender's own copy for the Sent folder.
    expect(composer.built).toHaveLength(2);
    expect(String(composer.built[1].mail.html)).toContain('href="https://northwind.example/plans?a=1&amp;b=2"');
    // And the plain-text part is left as it was.
    expect(String(composer.built[0].mail.text)).not.toContain('/api/email/click');
  });

  it('never tracks a single send', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], {
      settings: [trackingOn({ track_clicks: true })],
      campaigns: [campaignRow({ kind: 'single', body_html: '<a href="https://northwind.example/">Home</a>' })],
    });
    await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport, { buildRaw: composer.buildRaw }));
    expect(String(composer.built[0].mail.html)).not.toContain('/api/email/click');
  });
});

describe('worker/lib/engine — “Sent with TaskCalendar” under every email', () => {
  const LINE = 'Sent with TaskCalendar: https://taskcalendar.co.uk';
  const count = (whole: string, part: string): number => whole.split(part).length - 1;

  it('adds the line once, after the signature and before the unsubscribe link, in both parts', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], { accounts: [accountRow({ signature_html: '<div>Sam, Harbour Dental</div>' })] });
    await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport, { buildRaw: composer.buildRaw }));

    const mail = composer.built[0].mail;
    const html = String(mail.html);
    expect(count(html, 'Sent with')).toBe(1);
    expect(html.indexOf('Sent with')).toBeGreaterThan(html.indexOf('Sam, Harbour Dental'));
    expect(html.indexOf('/api/email/unsubscribe?m=msg-1')).toBeGreaterThan(html.indexOf('Sent with'));
    expect(html).toContain('href="https://taskcalendar.co.uk"');
    expect(html).not.toContain('<img');

    const text = String(mail.text);
    expect(count(text, 'Sent with TaskCalendar')).toBe(1);
    expect(text.indexOf('Unsubscribe: ')).toBeGreaterThan(text.indexOf(LINE));
    // The one-click headers and the subject are as they were.
    const headers = mail.headers as Record<string, string>;
    expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(headers['List-Unsubscribe']).toContain('/api/email/unsubscribe?m=msg-1');
    expect(mail.subject).toBe('Hello Person 1');
  });

  it('is on a single email and on a sequence step as well', async () => {
    for (const kind of ['single', 'sequence']) {
      const composer = makeComposer();
      const stub = oneMailbox([claimedRow(1)], { campaigns: [campaignRow({ kind })] });
      await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport, { buildRaw: composer.buildRaw }));
      expect(count(String(composer.built[0].mail.html), 'Sent with'), kind).toBe(1);
      expect(String(composer.built[0].mail.text), kind).toContain(LINE);
    }
  });

  it('adds no pixel and no click address of its own', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)]);
    await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport, { buildRaw: composer.buildRaw }));
    const html = String(composer.built[0].mail.html);
    expect(html).not.toContain('/api/email/open');
    expect(html).not.toContain('/api/email/click');
  });

  it('keeps its link plain when the team counts clicks, so the Sent copy is the very email that went out', async () => {
    const composer = makeComposer();
    const stub = oneMailbox([claimedRow(1)], { settings: [trackingOn({ track_opens: false, track_clicks: true })] });
    await runCycle(makeDeps(stub.db, makeMailer(okSend).createTransport, { buildRaw: composer.buildRaw }));
    const html = String(composer.built[0].mail.html);
    expect(html).toContain('href="https://taskcalendar.co.uk"');
    expect(html).not.toContain('/api/email/click');
    // Nothing was rewritten, so no second, different copy was built for the Sent folder.
    expect(composer.built).toHaveLength(1);
  });
});
