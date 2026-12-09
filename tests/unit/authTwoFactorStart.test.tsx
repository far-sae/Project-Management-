// Signing in with two-factor: until the code is given, the database answers
// nothing to this person (269), so the app must not read their company, and
// above all must not make a new one because it could not see the old one.
// Everything loads once the code is given.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

type Listener = (event: string, session: unknown) => void;
const h = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: unknown) => void),
  needed: true,
  mfaFails: false,
  tables: [] as string[],
  createUserProfile: vi.fn(async () => undefined),
}));

vi.mock('@/services/supabase/config', () => {
  const query: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'order', 'limit', 'filter', 'or', 'upsert', 'insert', 'update', 'contains']) query[m] = () => query;
  query.maybeSingle = async () => ({ data: null, error: null });
  query.single = async () => ({ data: null, error: null });
  query.then = (done: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(done);
  return {
    supabase: {
      from: (table: string) => { h.tables.push(table); return query; },
      auth: {
        onAuthStateChange: (fn: Listener) => { h.listener = fn; return { data: { subscription: { unsubscribe: () => {} } } }; },
        getUser: async () => ({ data: { user: null }, error: null }),
        getSession: async () => ({ data: { session: null }, error: null }),
        signOut: async () => ({ error: null }),
        mfa: {
          getAuthenticatorAssuranceLevel: async () => {
            if (h.mfaFails) throw new Error('offline');
            return { data: h.needed ? { currentLevel: 'aal1', nextLevel: 'aal2' } : { currentLevel: 'aal2', nextLevel: 'aal2' }, error: null };
          },
        },
      },
    },
  };
});
vi.mock('@/services/supabase/auth', () => ({
  signUpWithEmail: vi.fn(), signInWithEmail: vi.fn(), signInWithGoogle: vi.fn(), signOut: vi.fn(),
  createUserProfile: h.createUserProfile, refreshTokenIfNeeded: vi.fn(), ensureValidSession: vi.fn(),
}));
vi.mock('@/hooks/useLastSeenHeartbeat', () => ({ useLastSeenHeartbeat: () => {} }));
vi.mock('@/services/supabase/auditLog', () => ({ recordAuditEvent: vi.fn() }));

import { AuthProvider } from '@/context/AuthContext';

const SESSION = { user: { id: '55555555-5555-4555-8555-555555555555', email: 'sam@example.com', user_metadata: { full_name: 'Sam' }, app_metadata: { provider: 'email' } } };
/** The sign-in library tells the app what happened; the app starts its loading a moment later. */
const tell = async (event: string) => {
  await act(async () => {
    h.listener?.(event, SESSION);
    await vi.advanceTimersByTimeAsync(50);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  h.listener = null;
  h.needed = true;
  h.mfaFails = false;
  h.tables = [];
  h.createUserProfile.mockClear();
  render(<AuthProvider><p>app</p></AuthProvider>);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('signing in with two-factor', () => {
  it('reads and makes nothing while the code has not been given', async () => {
    await tell('SIGNED_IN');
    expect(h.createUserProfile).not.toHaveBeenCalled();
    expect(h.tables).toEqual([]);
  });

  it('loads the person and their company once the code is given', async () => {
    await tell('SIGNED_IN');
    h.needed = false;
    await tell('MFA_CHALLENGE_VERIFIED');
    expect(h.tables).toContain('user_profiles');
    expect(h.tables).toContain('organizations');
  });

  it('loads straight away for a person without two-factor', async () => {
    h.needed = false;
    await tell('SIGNED_IN');
    expect(h.createUserProfile).toHaveBeenCalledTimes(1);
    expect(h.tables).toContain('organizations');
  });

  it('still starts when it cannot be told whether a code is needed', async () => {
    h.mfaFails = true;
    await tell('SIGNED_IN');
    expect(h.createUserProfile).toHaveBeenCalledTimes(1);
  });
});
