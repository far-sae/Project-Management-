// Who is online across the whole organisation.
//
// Project presence (usePresence) only knows the people on the same project
// page, so a teammate on the CRM, the dashboard or another project never
// looked "online". This provider joins ONE realtime channel per organisation
// for the whole signed-in app and tracks you there, with your status choice
// (Online / Do not disturb / Holiday; "Appear offline" = not tracked).
//
// Project presence still says which task someone has open and who is typing.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/services/supabase/config';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { usePresenceStatusPreference } from '@/hooks/usePresenceStatusPreference';
import { buildAvailability } from '@/lib/presenceAvailability';
import { mergePeer, presenceStatus, type PresenceStatus } from '@/lib/presenceStatus';
import type { PresencePeer } from '@/hooks/usePresence';

export interface OrgPresenceValue {
  /** Everyone connected to the organisation channel, by user id (you included). */
  peers: Map<string, PresencePeer>;
  /** True once the channel is joined and its list has arrived. While false, the heartbeat decides. */
  connected: boolean;
}

const EMPTY: OrgPresenceValue = { peers: new Map(), connected: false };

export const OrgPresenceContext = createContext<OrgPresenceValue>(EMPTY);

type Channel = ReturnType<typeof supabase.channel>;

export const OrgPresenceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { organization } = useOrganization();
  const { preference } = usePresenceStatusPreference();
  const orgId = organization?.organizationId ?? null;
  const userId = user?.userId ?? null;

  const [peers, setPeers] = useState<Map<string, PresencePeer>>(EMPTY.peers);
  const [connected, setConnected] = useState(false);
  const channelRef = useRef<Channel | null>(null);
  const subscribedRef = useRef(false);
  const joinedAtRef = useRef<number | null>(null);

  const buildMeta = useCallback((): PresencePeer | null => {
    if (!user?.userId) return null;
    const availability = buildAvailability(preference);
    if (availability === 'hidden') return null;
    if (joinedAtRef.current === null) joinedAtRef.current = Date.now();
    return {
      userId: user.userId,
      displayName: user.displayName || user.email || 'Someone',
      photoURL: user.photoURL || undefined,
      joinedAt: joinedAtRef.current,
      availability,
    };
  }, [user?.userId, user?.displayName, user?.email, user?.photoURL, preference]);

  const metaRef = useRef(buildMeta);
  metaRef.current = buildMeta;

  /** Send who you are (or nothing, for "Appear offline") — only while the channel is joined. */
  const retrack = useCallback(() => {
    const channel = channelRef.current;
    if (!channel || !subscribedRef.current) return;
    const meta = metaRef.current();
    const sent = meta ? channel.track(meta) : channel.untrack();
    void Promise.resolve(sent).catch(() => {});
  }, []);

  useEffect(() => {
    if (!orgId || !userId) return undefined;
    const channel = supabase.channel(`presence-org-${orgId}`, {
      config: { presence: { key: userId } },
    });
    channelRef.current = channel;

    const collect = () => {
      const state = channel.presenceState() as Record<string, Array<PresencePeer & { presence_ref?: string }>>;
      const next = new Map<string, PresencePeer>();
      for (const metas of Object.values(state)) {
        if (!metas?.length) continue;
        const last = metas[metas.length - 1];
        if (!last?.userId) continue;
        next.set(last.userId, {
          userId: last.userId,
          displayName: last.displayName,
          photoURL: last.photoURL,
          joinedAt: last.joinedAt ?? Date.now(),
          availability: last.availability,
        });
      }
      setPeers(next);
      if (subscribedRef.current) setConnected(true);
    };

    channel
      .on('presence', { event: 'sync' }, collect)
      .on('presence', { event: 'join' }, collect)
      .on('presence', { event: 'leave' }, collect)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          // Also after a reconnect (laptop sleep, network): track again.
          subscribedRef.current = true;
          retrack();
        } else {
          // CHANNEL_ERROR / TIMED_OUT / CLOSED: the list is not to be trusted
          // until we are joined again; the heartbeat decides meanwhile.
          subscribedRef.current = false;
          setConnected(false);
        }
      });

    const onOnline = () => retrack();
    const onVisible = () => {
      if (document.visibilityState === 'visible') retrack();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      subscribedRef.current = false;
      try {
        void Promise.resolve(channel.untrack()).catch(() => {});
        supabase.removeChannel(channel);
      } catch {
        /* closing anyway */
      }
      channelRef.current = null;
      joinedAtRef.current = null;
      setPeers(new Map());
      setConnected(false);
    };
  }, [orgId, userId, retrack]);

  // Status or profile changed: send it again on the same channel.
  useEffect(() => {
    retrack();
  }, [buildMeta, retrack]);

  const value = useMemo<OrgPresenceValue>(() => ({ peers, connected }), [peers, connected]);
  return <OrgPresenceContext.Provider value={value}>{children}</OrgPresenceContext.Provider>;
};

/** Everyone online in the organisation (empty, not connected, outside the provider). */
export const useOrgPresence = (): OrgPresenceValue => useContext(OrgPresenceContext);

/**
 * The status of one person, by the one rule in presenceStatus(): their
 * organisation peer (merged with the project peer, if any) first, then the
 * heartbeat.
 */
export const usePresenceStatusOf = (
  userId: string | null | undefined,
  projectPeer: PresencePeer | undefined,
  lastSeenAt: Date | null | undefined,
): PresenceStatus => {
  const { peers, connected } = useOrgPresence();
  const peer = mergePeer(userId ? peers.get(userId) : undefined, projectPeer);
  return presenceStatus(peer, lastSeenAt, new Date(), connected);
};

export default OrgPresenceProvider;
