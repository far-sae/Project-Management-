import type { PresencePeer } from '@/hooks/usePresence';
import { formatLastSeen, isUserOnline } from '@/services/supabase/lastSeen';

export interface PresenceStatus {
  /** "Online", "Last seen 5 min ago", "Do not disturb", "Offline"… */
  label: string;
  /** Green dot. */
  online: boolean;
  /** Tailwind class for the status dot. */
  dot: string;
  /** Exact last-seen time for a tooltip. */
  title: string;
}

function exact(lastSeenAt: Date | null | undefined): string {
  if (!lastSeenAt) return '';
  const date = lastSeenAt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const time = lastSeenAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `Last seen ${date}, ${time}`;
}

/**
 * One rule for "is this person online?" everywhere (team list, chat header):
 *
 * 1. A live peer wins (from the organisation channel, merged with the project
 *    channel): Online, Do not disturb, Holiday, or offline as they chose.
 * 2. No live peer, and the organisation channel IS connected: they are not in
 *    the app, or they chose "Appear offline". Show "Last seen …" (grey).
 *    The heartbeat alone never turns them green here.
 * 3. No live peer, and the organisation channel is NOT connected (still
 *    starting, or the connection dropped): fall back to the heartbeat — a ping
 *    within ONLINE_THRESHOLD_MS counts as Online, else "Last seen …".
 *    (People who chose "Appear offline" do not ping, so they go grey here too.)
 */
export function presenceStatus(
  peer: PresencePeer | undefined,
  lastSeenAt: Date | null | undefined,
  now: Date = new Date(),
  liveConnected = false,
): PresenceStatus {
  const t = now.getTime();
  const away = (dot: string): PresenceStatus => {
    const label = formatLastSeen(lastSeenAt, false, t);
    return { label, online: false, dot, title: exact(lastSeenAt) || label };
  };

  if (peer) {
    if (peer.availability === 'offline') return away('bg-muted-foreground/70');
    if (peer.availability === 'dnd') return { label: 'Do not disturb', online: true, dot: 'bg-destructive', title: 'Do not disturb' };
    if (peer.availability === 'holiday') return { label: 'Holiday', online: false, dot: 'bg-info', title: 'On holiday' };
    return { label: 'Online', online: true, dot: 'bg-success', title: 'Online now' };
  }
  if (!liveConnected && isUserOnline(lastSeenAt, t)) {
    return { label: 'Online', online: true, dot: 'bg-success', title: 'Online now' };
  }
  return away('bg-muted-foreground/60');
}

/**
 * One person seen on two channels: the organisation channel says how they
 * appear (online, do not disturb…); the project channel adds which task they
 * have open. Either may be missing.
 */
export function mergePeer(
  orgPeer: PresencePeer | undefined,
  projectPeer: PresencePeer | undefined,
): PresencePeer | undefined {
  if (!orgPeer) return projectPeer;
  if (!projectPeer) return orgPeer;
  return {
    ...orgPeer,
    ...projectPeer,
    availability: orgPeer.availability ?? projectPeer.availability,
  };
}

/** Merge the organisation peers into the project peers (by user id). */
export function mergePeerMaps(
  orgPeers: Map<string, PresencePeer>,
  projectPeers: Map<string, PresencePeer>,
): Map<string, PresencePeer> {
  const out = new Map<string, PresencePeer>(orgPeers);
  for (const [id, p] of projectPeers) {
    const merged = mergePeer(orgPeers.get(id), p);
    if (merged) out.set(id, merged);
  }
  return out;
}
