// The "last seen" heartbeat: every minute while the tab is open, also when
// the tab is in the background. Nothing when the person chose "Appear offline".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({ ping: vi.fn(async () => undefined), keepalive: vi.fn() }));
vi.mock('@/services/supabase/lastSeen', () => ({
  pingLastSeen: h.ping,
  pingLastSeenKeepalive: h.keepalive,
}));

import { HEARTBEAT_MS, useLastSeenHeartbeat } from '@/hooks/useLastSeenHeartbeat';

const setVisibility = (v: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
};

beforeEach(() => {
  vi.useFakeTimers();
  h.ping.mockClear();
  h.keepalive.mockClear();
  window.localStorage.clear();
  setVisibility('visible');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setVisibility('visible');
});

describe('Last seen heartbeat', () => {
  it('pings at once and then every minute', () => {
    renderHook(() => useLastSeenHeartbeat('sam'));
    expect(h.ping).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(HEARTBEAT_MS); });
    expect(h.ping).toHaveBeenCalledTimes(2);
  });

  it('keeps pinging while the tab is in the background', () => {
    renderHook(() => useLastSeenHeartbeat('sam'));
    setVisibility('hidden');
    act(() => { vi.advanceTimersByTime(HEARTBEAT_MS * 3); });
    expect(h.ping).toHaveBeenCalledTimes(4);
  });

  it('pings when the window gets focus or comes back online, and once when the tab closes', () => {
    renderHook(() => useLastSeenHeartbeat('sam'));
    act(() => { window.dispatchEvent(new Event('focus')); });
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(h.ping).toHaveBeenCalledTimes(3);
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(h.keepalive).toHaveBeenCalledWith('sam');
  });

  it('does not ping at all when you chose "Appear offline"', () => {
    window.localStorage.setItem('presenceStatusPreferenceV1', 'appear_offline');
    renderHook(() => useLastSeenHeartbeat('sam'));
    act(() => { vi.advanceTimersByTime(HEARTBEAT_MS * 2); });
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(h.ping).not.toHaveBeenCalled();
    expect(h.keepalive).not.toHaveBeenCalled();
  });

  it('stops pinging when you switch to "Appear offline"', () => {
    renderHook(() => useLastSeenHeartbeat('sam'));
    expect(h.ping).toHaveBeenCalledTimes(1);
    act(() => {
      window.localStorage.setItem('presenceStatusPreferenceV1', 'appear_offline');
      window.dispatchEvent(new Event('app:presence-status-preference'));
    });
    act(() => { vi.advanceTimersByTime(HEARTBEAT_MS * 2); });
    expect(h.ping).toHaveBeenCalledTimes(1);
  });

  it('does nothing when signed out', () => {
    renderHook(() => useLastSeenHeartbeat(null));
    act(() => { vi.advanceTimersByTime(HEARTBEAT_MS); });
    expect(h.ping).not.toHaveBeenCalled();
  });
});
