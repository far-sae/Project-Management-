import type { Charge, Credits } from '../../../api/_credits/credits';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { AppError } from '../../../api/_signroom/errors';

export type Entry = { verb: 'charge' | 'settle' | 'check'; action: string; units: number; ref?: string; organizationId?: string | null; workspaceId?: string | null; userId?: string | null } | { verb: 'refund'; ref: string };

/**
 * A wallet for tests: writes down what was asked of it, in order, and can be
 * told to be empty (every charge and check is then refused, as the database
 * refuses when the team cannot pay).
 */
export function fakeCredits(opts: { empty?: boolean } = {}) {
  const entries: Entry[] = [];
  let empty = opts.empty ?? false;
  const note = (verb: 'charge' | 'settle' | 'check', c: Omit<Charge, 'ref'> & { ref?: string }) =>
    entries.push({ verb, action: c.action, units: c.units ?? 1, ...(c.ref ? { ref: c.ref } : {}), organizationId: c.organizationId ?? null, workspaceId: c.workspaceId ?? null, userId: c.userId ?? null });
  const credits: Credits = {
    async charge(c) {
      note('charge', c);
      if (empty) throw new AppError(OUT_OF_CREDITS_MESSAGE, 402);
    },
    async settle(c) {
      note('settle', c);
    },
    async check(c) {
      note('check', c);
      if (empty) throw new AppError(OUT_OF_CREDITS_MESSAGE, 402);
    },
    async refund(ref) {
      entries.push({ verb: 'refund', ref });
    },
  };
  return {
    credits,
    entries,
    setEmpty(value: boolean) { empty = value; },
    of: (verb: Entry['verb']) => entries.filter((e) => e.verb === verb),
    /** What was really taken: charges and settles that were not refused. */
    clear() { entries.length = 0; },
  };
}
