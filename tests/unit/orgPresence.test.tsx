// Who is online across the whole organisation, not just on one project page.
// One realtime channel per organisation, joined once for the signed-in app.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';

type Meta = Record<string, unknown>;
const h = vi.hoisted(() => {
  const state: { presence: Record<string, Meta[]> } = { presence: {} };
  const handlers: Record<string, () => void> = {};
  const subscribers: Array<(status: string) => void> = [];
  const channel = {
    on: vi.fn((_type: string, filter: { event: string }, cb: () => void) => {
      handlers[filter.event] = cb;
      return channel;
    }),
    subscribe: vi.fn((cb: (status: string) => void) => {
      subscribers.push(cb);
      return channel;
    }),
    track: vi.fn(async () => 'ok'),
    untrack: vi.fn(async () => 'ok'),
    presenceState: vi.fn(() => state.presence),
  };
  const supabase = {
    channel: vi.fn(() => channel),
    removeChannel: vi.fn(),
  };
  return {
    state,
    handlers,
    subscribers,
    channel,
    supabase,
    auth: { user: { userId: 'sam', displayName: 'Sam', email: 'sam@example.com', photoURL: '' } as Record<string, unknown> | null },
    org: { organization: { organizationId: 'org-1' } as Record<string, unknown> | null },
  };
});

vi.mock('@/services/supabase/config', () => ({ supabase: h.supabase }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));

import { OrgPresenceProvider, useOrgPresence } from '@/context/OrgPresenceContext';

const Probe: React.FC = () => {
  const { peers, connected } = useOrgPresence();
  const list = [...peers.values()].map((p) => `${p.displayName}:${p.availability}`).sort().join(',');
  return (
    <div>
      <span data-testid="connected">{connected ? 'yes' : 'no'}</span>
      <span data-testid="peers">{list}</span>
    </div>
  );
};

const renderApp = () =>
  render(
    <OrgPresenceProvider>
      <Probe />
    </OrgPresenceProvider>,
  );

const subscribe = async (status = 'SUBSCRIBED') => {
  await act(async () => {
    h.subscribers.forEach((cb) => cb(status));
  });
};
const fire = async (event: 'sync' | 'join' | 'leave') => {
  await act(async () => {
    h.handlers[event]?.();
  });
};
const dana = { userId: 'dana', displayName: 'Dana', availability: 'online', joinedAt: 1 };
const tom = { userId: 'tom', displayName: 'Tom Okafor', availability: 'dnd', joinedAt: 2 };

beforeEach(() => {
  vi.clearAllMocks();
  h.state.presence = {};
  h.subscribers.length = 0;
  for (const k of Object.keys(h.handlers)) delete h.handlers[k];
  h.auth.user = { userId: 'sam', displayName: 'Sam', email: 'sam@example.com', photoURL: '' };
  h.org.organization = { organizationId: 'org-1' };
  window.localStorage.clear();
});
afterEach(cleanup);

describe('Organisation presence', () => {
  it('joins one channel for the organisation and tracks you as online', async () => {
    renderApp();
    expect(h.supabase.channel).toHaveBeenCalledTimes(1);
    expect(h.supabase.channel).toHaveBeenCalledWith('presence-org-org-1', { config: { presence: { key: 'sam' } } });
    await subscribe();
    expect(h.channel.track).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'sam', displayName: 'Sam', availability: 'online' }),
    );
  });

  it('lists who joins and who leaves, and says when it is connected', async () => {
    renderApp();
    expect(screen.getByTestId('connected').textContent).toBe('no');
    await subscribe();
    h.state.presence = { dana: [dana] };
    await fire('sync');
    expect(screen.getByTestId('connected').textContent).toBe('yes');
    expect(screen.getByTestId('peers').textContent).toBe('Dana:online');

    h.state.presence = { dana: [dana], tom: [tom] };
    await fire('join');
    expect(screen.getByTestId('peers').textContent).toBe('Dana:online,Tom Okafor:dnd');

    h.state.presence = { tom: [tom] };
    await fire('leave');
    expect(screen.getByTestId('peers').textContent).toBe('Tom Okafor:dnd');
  });

  it('does not track you when you chose "Appear offline"', async () => {
    window.localStorage.setItem('presenceStatusPreferenceV1', 'appear_offline');
    renderApp();
    await subscribe();
    expect(h.channel.track).not.toHaveBeenCalled();
    expect(h.channel.untrack).toHaveBeenCalled();
  });

  it('untracks you the moment you switch to "Appear offline"', async () => {
    renderApp();
    await subscribe();
    h.channel.untrack.mockClear();
    await act(async () => {
      window.localStorage.setItem('presenceStatusPreferenceV1', 'appear_offline');
      window.dispatchEvent(new Event('app:presence-status-preference'));
    });
    expect(h.channel.untrack).toHaveBeenCalled();
  });

  it('tracks you again after the connection comes back', async () => {
    renderApp();
    await subscribe();
    h.state.presence = { sam: [{ userId: 'sam', displayName: 'Sam', availability: 'online', joinedAt: 1 }] };
    await fire('sync');
    expect(screen.getByTestId('connected').textContent).toBe('yes');

    await subscribe('CHANNEL_ERROR');
    expect(screen.getByTestId('connected').textContent).toBe('no');

    h.channel.track.mockClear();
    await subscribe('SUBSCRIBED');
    expect(h.channel.track).toHaveBeenCalledTimes(1);
  });

  it('tracks you again when the computer is back online', async () => {
    renderApp();
    await subscribe();
    h.channel.track.mockClear();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(h.channel.track).toHaveBeenCalledTimes(1);
  });

  it('does nothing before you are signed in', () => {
    h.auth.user = null;
    renderApp();
    expect(h.supabase.channel).not.toHaveBeenCalled();
    expect(screen.getByTestId('connected').textContent).toBe('no');
  });

  it('leaves the channel when the app closes', async () => {
    const { unmount } = renderApp();
    await subscribe();
    unmount();
    expect(h.supabase.removeChannel).toHaveBeenCalledWith(h.channel);
  });

  it('gives an empty list outside the provider', () => {
    render(<Probe />);
    expect(screen.getByTestId('connected').textContent).toBe('no');
    expect(screen.getByTestId('peers').textContent).toBe('');
  });
});
