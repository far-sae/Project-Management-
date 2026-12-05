// @vitest-environment node
// What the server uses to charge: one object, four verbs. It never stands in
// the way when the credits store cannot be reached.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CREDITS_UNKNOWN_MESSAGE, FREE, creditsEnforced, creditsOf, newRef } from '../../../api/_credits/credits';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { AppError } from '../../../api/_signroom/errors';

type Answer = { data: unknown; error: { code?: string; message?: string } | null };
function fakeSb(answer: Answer | (() => Promise<Answer>)) {
  const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => (typeof answer === 'function' ? answer() : answer));
  return { sb: { rpc } as never, rpc };
}
const paid = { data: { ok: true, charged: 4, owed: 0, balance: 46, enforced: false, repeat: false }, error: null };
const refused = { data: { ok: false, charged: 0, owed: 0, balance: 1, enforced: true, repeat: false }, error: null };
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => logged.mockRestore());

describe('charging credits from the server', () => {
  it('charges one unit unless told otherwise, with every id it was given', async () => {
    const { sb, rpc } = fakeSb(paid);
    await creditsOf(sb).charge({ organizationId: ORG, workspaceId: 'ws', userId: 'u', action: 'ai_short', ref: 'ai:1' });
    expect(rpc).toHaveBeenCalledWith('credits_spend', {
      p_org: ORG, p_workspace: 'ws', p_user: 'u', p_action: 'ai_short', p_units: 1, p_ref: 'ai:1', p_note: null, p_mode: 'charge',
    });
    await creditsOf(sb).charge({ organizationId: ORG, action: 'lead_found', units: 25, ref: 'leads:1', note: 'page 1' });
    expect(rpc).toHaveBeenLastCalledWith('credits_spend', {
      p_org: ORG, p_workspace: null, p_user: null, p_action: 'lead_found', p_units: 25, p_ref: 'leads:1', p_note: 'page 1', p_mode: 'charge',
    });
  });

  it('refuses with the one sentence a person may see, as "payment needed"', async () => {
    const { sb } = fakeSb(refused);
    const tried = creditsOf(sb).charge({ organizationId: ORG, action: 'ai_big', ref: 'ai:2' });
    await expect(tried).rejects.toBeInstanceOf(AppError);
    await expect(tried).rejects.toMatchObject({ status: 402, message: 'Your team is out of credits. Top up to continue.' });
    expect(OUT_OF_CREDITS_MESSAGE).toBe('Your team is out of credits. Top up to continue.');
  });

  it('settles use that already happened and never refuses', async () => {
    const { sb, rpc } = fakeSb(refused);
    await expect(creditsOf(sb).settle({ organizationId: ORG, action: 'call_minute_home', units: 4, ref: 'call:1' })).resolves.toBeUndefined();
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_mode: 'settle', p_units: 4, p_ref: 'call:1' });
  });

  it('does not ask the database about nothing', async () => {
    const { sb, rpc } = fakeSb(paid);
    await creditsOf(sb).settle({ organizationId: ORG, action: 'call_minute_home', units: 0, ref: 'call:2' });
    await creditsOf(sb).charge({ organizationId: ORG, action: 'lead_found', units: -3, ref: 'leads:2' });
    await creditsOf(sb).check({ organizationId: ORG, action: 'lead_found', units: 0 });
    await creditsOf(sb).charge({ action: 'ai_short', ref: 'ai:nobody' }); // nobody to charge
    expect(rpc).not.toHaveBeenCalled();
  });

  it('checks without taking, and refuses like a charge', async () => {
    const ok = fakeSb(paid);
    await creditsOf(ok.sb).check({ organizationId: ORG, action: 'lead_found', units: 100 });
    expect(ok.rpc).toHaveBeenCalledWith('credits_spend', expect.objectContaining({ p_mode: 'check', p_ref: null, p_units: 100 }));
    await expect(creditsOf(fakeSb(refused).sb).check({ organizationId: ORG, action: 'lead_found', units: 100 })).rejects.toMatchObject({ status: 402 });
  });

  it('gives back by the reference of the charge, and never throws', async () => {
    const { sb, rpc } = fakeSb(paid);
    await creditsOf(sb).refund('ai:1');
    expect(rpc).toHaveBeenCalledWith('credits_refund', { p_ref: 'ai:1' });
    await expect(creditsOf(fakeSb(async () => { throw new Error('socket hang up'); }).sb).refund('ai:1')).resolves.toBeUndefined();
  });

  it('lets the action go ahead when the credits store is not there or cannot be reached', async () => {
    for (const broken of [
      { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.credits_spend' } },
      { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } },
      async () => { throw new Error('fetch failed'); },
      { data: null, error: null }, // an answer that is not an answer
    ]) {
      const { sb } = fakeSb(broken as never);
      const credits = creditsOf(sb);
      await expect(credits.charge({ organizationId: ORG, action: 'ai_short', ref: 'ai:1' })).resolves.toBeUndefined();
      await expect(credits.check({ organizationId: ORG, action: 'ai_short' })).resolves.toBeUndefined();
      await expect(credits.settle({ organizationId: ORG, action: 'ai_short', ref: 'ai:1' })).resolves.toBeUndefined();
      await expect(credits.refund('ai:1')).resolves.toBeUndefined();
    }
    expect(logged).toHaveBeenCalled();
    // The log line names the action and a code, never a person or what was written.
    for (const call of logged.mock.calls) {
      expect(call[0]).toBe('[credits]');
      expect(call.join(' ')).not.toContain(ORG);
    }
  });

  it('FREE charges nothing and asks nobody', async () => {
    await expect(FREE.charge({ organizationId: ORG, action: 'ai_big', ref: 'x' })).resolves.toBeUndefined();
    await expect(FREE.check({ organizationId: ORG, action: 'ai_big' })).resolves.toBeUndefined();
    await expect(FREE.settle({ organizationId: ORG, action: 'ai_big', ref: 'x' })).resolves.toBeUndefined();
    await expect(FREE.refund('x')).resolves.toBeUndefined();
  });

  it('makes a reference nobody else has', () => {
    const a = newRef('ai');
    expect(a).toMatch(/^ai:[0-9a-f-]{36}$/);
    expect(newRef('ai')).not.toBe(a);
  });
});

describe('whether credits are switched on', () => {
  const settings = (answer: { data: unknown; error: unknown } | (() => never)) => {
    const maybeSingle = vi.fn(async () => (typeof answer === 'function' ? answer() : answer));
    const eq = vi.fn(() => ({ maybeSingle }));
    const select = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ select }));
    return { sb: { from } as never, from, select, eq };
  };

  it('reads the one switch, and is on only for a clear yes', async () => {
    const on = settings({ data: { enforce: true }, error: null });
    expect(await creditsEnforced(on.sb)).toBe(true);
    expect(on.from).toHaveBeenCalledWith('credit_settings');
    expect(on.select).toHaveBeenCalledWith('enforce');
    expect(on.eq).toHaveBeenCalledWith('id', 1);
    expect(await creditsEnforced(settings({ data: { enforce: false }, error: null }).sb)).toBe(false);
    expect(await creditsEnforced(settings({ data: null, error: null }).sb)).toBe(false);
    expect(await creditsEnforced(settings({ data: { enforce: 'true' }, error: null }).sb)).toBe(false);
  });

  it('is off when the database does not have it yet or cannot be reached', async () => {
    expect(await creditsEnforced(settings({ data: null, error: { code: '42P01' } }).sb)).toBe(false);
    expect(await creditsEnforced(settings(() => { throw new Error('socket hang up'); }).sb)).toBe(false);
  });
});

describe('the strict wallet, for a team that is let in only because it pays', () => {
  const on = { data: { ok: true, charged: 4, owed: 0, balance: 46, enforced: true, repeat: false }, error: null };
  const strict = (answer: Parameters<typeof fakeSb>[0]) => creditsOf(fakeSb(answer).sb, { strict: true });
  const c = { organizationId: ORG, action: 'lead_found' as const, units: 10 };

  it('lets a paid action go ahead, and refuses a team that cannot pay with the usual sentence', async () => {
    await expect(strict(on).charge({ ...c, ref: 'leads:1' })).resolves.toBeUndefined();
    await expect(strict(on).check(c)).resolves.toBeUndefined();
    await expect(strict(refused).charge({ ...c, ref: 'leads:2' })).rejects.toMatchObject({ status: 402, message: OUT_OF_CREDITS_MESSAGE });
  });

  it('refuses when the wallet cannot be asked or does not answer: not knowing is never "it is paid"', async () => {
    for (const answer of [
      { data: null, error: { code: '57014' } },
      { data: null, error: null },
      { data: { charged: 1 }, error: null },
      async () => { throw new Error('socket hang up'); },
    ] as Array<Parameters<typeof fakeSb>[0]>) {
      await expect(strict(answer).charge({ ...c, ref: 'leads:3' })).rejects.toMatchObject({ status: 503, message: CREDITS_UNKNOWN_MESSAGE });
      await expect(strict(answer).check(c)).rejects.toMatchObject({ status: 503, message: CREDITS_UNKNOWN_MESSAGE });
    }
    expect(CREDITS_UNKNOWN_MESSAGE).toBe('Your credits could not be checked just now. Please try again.');
  });

  it('refuses when the answer says credits are not switched on after all', async () => {
    await expect(strict(paid).charge({ ...c, ref: 'leads:4' })).rejects.toMatchObject({ status: 503 });
    await expect(strict(paid).check(c)).rejects.toMatchObject({ status: 503 });
  });

  it('still settles and gives back without ever throwing', async () => {
    const down = async () => { throw new Error('socket hang up'); };
    await expect(strict(down).settle({ ...c, ref: 'leads:5' })).resolves.toBeUndefined();
    await expect(strict(down).refund('leads:5')).resolves.toBeUndefined();
  });

  it('the usual wallet is unchanged: it lets the action go ahead when it cannot be asked', async () => {
    await expect(creditsOf(fakeSb({ data: null, error: { code: '57014' } }).sb).charge({ ...c, ref: 'leads:6' })).resolves.toBeUndefined();
  });
});

describe('one charge that can be undone', () => {
  it('undoes only what it took, and only once', async () => {
    const { billOf } = await import('../../../api/_credits/credits');
    const { fakeCredits } = await import('./fakeCredits');
    const wallet = fakeCredits();
    const bill = billOf(wallet.credits, 'ai');
    await bill.undo(); // nothing taken yet
    expect(wallet.entries).toEqual([]);
    await bill.take({ workspaceId: 'ws', userId: 'u', action: 'ai_big' });
    const [charge] = wallet.of('charge');
    expect(charge).toMatchObject({ action: 'ai_big', workspaceId: 'ws', userId: 'u' });
    expect('ref' in charge && charge.ref).toMatch(/^ai:/);
    await bill.undo();
    await bill.undo();
    expect(wallet.of('refund')).toEqual([{ verb: 'refund', ref: 'ref' in charge ? charge.ref : '' }]);
  });

  it('has nothing to undo after a charge that was refused, and charges nothing without a wallet', async () => {
    const { billOf } = await import('../../../api/_credits/credits');
    const { fakeCredits } = await import('./fakeCredits');
    const wallet = fakeCredits({ empty: true });
    const bill = billOf(wallet.credits, 'ai');
    await expect(bill.take({ workspaceId: 'ws', action: 'ai_big' })).rejects.toMatchObject({ status: 402 });
    await bill.undo();
    expect(wallet.of('refund')).toEqual([]);
    const free = billOf(undefined, 'ai');
    await free.take({ workspaceId: 'ws', action: 'ai_big' });
    await free.undo();
  });
});
