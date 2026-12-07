import { describe, expect, it } from 'vitest';
import { mergePeer, presenceStatus } from '@/lib/presenceStatus';
import { ONLINE_THRESHOLD_MS } from '@/services/supabase/lastSeen';
import type { PresencePeer } from '@/hooks/usePresence';

const now = new Date(2026, 10, 13, 15, 0, 0);
const ago = (ms: number) => new Date(now.getTime() - ms);
const peer = (availability?: PresencePeer['availability']) =>
  ({ userId: 'u', displayName: 'Priya Nair', availability }) as PresencePeer;

describe('presenceStatus', () => {
  it('is Online when they are live in the app, whatever the saved time says', () => {
    expect(presenceStatus(peer('online'), null, now)).toMatchObject({ label: 'Online', online: true });
    expect(presenceStatus(peer(undefined), ago(3 * 86_400_000), now)).toMatchObject({ label: 'Online', online: true });
  });

  it('is Online from a recent heartbeat while live presence is not connected yet', () => {
    expect(presenceStatus(undefined, ago(30_000), now)).toMatchObject({ label: 'Online', online: true });
    expect(presenceStatus(undefined, ago(30_000), now, false)).toMatchObject({ label: 'Online', online: true });
  });

  it('allows one late heartbeat before showing them as gone (no flicker)', () => {
    expect(ONLINE_THRESHOLD_MS).toBe(150_000);
    expect(presenceStatus(undefined, ago(140_000), now).online).toBe(true);
    expect(presenceStatus(undefined, ago(160_000), now).online).toBe(false);
  });

  it('never shows green from the heartbeat alone when live presence is connected and they are not in it', () => {
    // Connected, but not there: closed the app, or chose "Appear offline".
    const s = presenceStatus(undefined, ago(10_000), now, true);
    expect(s.online).toBe(false);
    expect(s.label).toBe('Last seen just now');
    expect(s.dot).not.toBe('bg-success');
  });

  it('shows when they were last seen once they are gone', () => {
    expect(presenceStatus(undefined, ago(5 * 60_000), now)).toMatchObject({
      label: 'Last seen 5 min ago',
      online: false,
    });
    expect(presenceStatus(undefined, ago(2 * 3_600_000), now).label).toBe('Last seen 2 hr ago');
    expect(presenceStatus(undefined, ago(5 * 60_000), now, true).label).toBe('Last seen 5 min ago');
  });

  it('respects people who set themselves to offline', () => {
    const s = presenceStatus(peer('offline'), ago(10 * 60_000), now);
    expect(s.online).toBe(false);
    expect(s.label).toBe('Last seen 10 min ago');
  });

  it('keeps Do not disturb and Holiday', () => {
    expect(presenceStatus(peer('dnd'), null, now).label).toBe('Do not disturb');
    expect(presenceStatus(peer('holiday'), null, now).label).toBe('Holiday');
    expect(presenceStatus(peer('dnd'), null, now, true).label).toBe('Do not disturb');
  });

  it('says Offline only when nothing is known', () => {
    expect(presenceStatus(undefined, null, now)).toMatchObject({ label: 'Offline', online: false });
    expect(presenceStatus(undefined, null, now, true)).toMatchObject({ label: 'Offline', online: false });
  });

  it('gives the exact last-seen time for a tooltip', () => {
    const s = presenceStatus(undefined, ago(5 * 60_000), now);
    expect(s.title).toMatch(/^Last seen .*14:55/);
  });

  // The whole rule in one table: [live peer, heartbeat age, live connected] → online?
  it.each([
    ['online', null, true, true],
    ['online', null, false, true],
    ['dnd', null, true, true],
    ['holiday', null, true, false],
    ['offline', 10_000, true, false],
    ['offline', 10_000, false, false],
    [undefined, 10_000, false, true],
    [undefined, 10_000, true, false],
    [undefined, 10 * 60_000, false, false],
    [undefined, 10 * 60_000, true, false],
  ] as const)('peer %s, heartbeat %s ms ago, connected %s → online %s', (av, age, connected, online) => {
    const p = av ? peer(av) : undefined;
    expect(presenceStatus(p, age === null ? null : ago(age), now, connected).online).toBe(online);
  });
});

describe('mergePeer', () => {
  it('uses the organisation peer for status and the project peer for the task they look at', () => {
    const org = { userId: 'u', displayName: 'Dana', availability: 'dnd', joinedAt: 1 } as PresencePeer;
    const project = { userId: 'u', displayName: 'Dana', availability: 'online', currentTaskId: 't1', joinedAt: 2 } as PresencePeer;
    expect(mergePeer(org, project)).toMatchObject({ availability: 'dnd', currentTaskId: 't1' });
  });

  it('works with only one of them, or none', () => {
    const org = { userId: 'u', displayName: 'Sam', availability: 'online', joinedAt: 1 } as PresencePeer;
    expect(mergePeer(org, undefined)).toBe(org);
    expect(mergePeer(undefined, org)).toBe(org);
    expect(mergePeer(undefined, undefined)).toBeUndefined();
  });
});
