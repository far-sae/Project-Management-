// The page asks the calling server which countries its own team can call from.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/supabase/config', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
}));
vi.mock('@/services/creditsSignal', () => ({ creditsChanged: () => undefined }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({ areaLevel: () => 'manage', organization: { organizationId: '0b000000-0000-4000-8000-00000000000a' } }),
}));

import { renderHook, waitFor } from '@testing-library/react';
import { buyTeamNumber, forgetVoiceSetup, voiceSetup } from '@/services/voice/client';
import { useCalling } from '@/hooks/useCalling';

const ORG_A = '0b000000-0000-4000-8000-00000000000a';
const ORG_B = '0b000000-0000-4000-8000-00000000000b';

const fetchMock = vi.fn();
beforeEach(() => {
  forgetVoiceSetup();
  fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify({ configured: true, ready: true, problem: null, numbers: { US: true, GB: false } }), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('asking whether calls can be placed', () => {
  it("names the person's team, so the team's own numbers are counted", async () => {
    await voiceSetup(ORG_A);
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/voice/setup?organizationId=${ORG_A}`);
  });

  it('asks once per team, and again for another team', async () => {
    await voiceSetup(ORG_A);
    await voiceSetup(ORG_A);
    await voiceSetup(ORG_B);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([`/api/voice/setup?organizationId=${ORG_A}`, `/api/voice/setup?organizationId=${ORG_B}`]);
  });
});

describe('after a number is bought', () => {
  it('asks again, so the call window knows the team can call from it', async () => {
    const { result } = renderHook(() => useCalling());
    await waitFor(() => expect(result.current.setup.ready).toBe(true));
    await buyTeamNumber('0a000000-0000-4000-8000-000000000001', '+12125550147', 'US');
    await waitFor(() => expect(fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/voice/setup'))).toHaveLength(2));
  });
});

describe('the calling hook', () => {
  it("asks for the person's own team", async () => {
    const { result } = renderHook(() => useCalling());
    await waitFor(() => expect(result.current.setup.ready).toBe(true));
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/voice/setup?organizationId=${ORG_A}`);
  });
});
