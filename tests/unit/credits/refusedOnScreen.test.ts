// A paid action that is refused because the team is out of credits must reach
// the screen as that one sentence: not as "something went wrong", and not
// rewritten by the filter that keeps raw errors off the screen.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';

vi.mock('@/services/supabase/config', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'token' } } }) } },
}));

import { errorSentence, searchPdl } from '@/services/prospects/client';
import { publicMessage } from '@/lib/publicError';

afterEach(() => vi.unstubAllGlobals());

describe('out of credits, on screen', () => {
  it('a Find leads search that the server refuses says the sentence', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: OUT_OF_CREDITS_MESSAGE }), { status: 402, headers: { 'content-type': 'application/json' } })));
    const err = await searchPdl('0a000000-0000-4000-8000-000000000001', { titles: ['Practice Manager'] } as never, { perPage: 25, nextToken: null, excludeEmails: [] }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(errorSentence(err)).toBe('Your team is out of credits. Top up to continue.');
  });

  it('the sentence passes the filter for raw errors unchanged', () => {
    expect(publicMessage(new Error(OUT_OF_CREDITS_MESSAGE), 'Something went wrong.')).toBe(OUT_OF_CREDITS_MESSAGE);
    expect(publicMessage(OUT_OF_CREDITS_MESSAGE, 'Something went wrong.')).toBe(OUT_OF_CREDITS_MESSAGE);
  });
});
