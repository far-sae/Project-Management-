import { useEffect } from 'react';
import { pingLastSeen, pingLastSeenKeepalive } from '@/services/supabase/lastSeen';
import { usePresenceStatusPreference } from '@/hooks/usePresenceStatusPreference';

/** How often the open tab stamps `last_seen_at`. */
export const HEARTBEAT_MS = 60_000;

/**
 * Last-seen heartbeat. Stamps `user_profiles.last_seen_at` at once, every
 * minute while the tab is OPEN (also in the background — the status menu
 * says "online while this tab is open"), on focus / back online, and once on
 * pagehide via a keepalive request. Drives "Last seen 5 min ago", and is the
 * fallback for "Online" while live presence is not connected.
 *
 * "Appear offline" sends nothing, so a fresh stamp never gives you away.
 */
export const useLastSeenHeartbeat = (userId: string | null | undefined): void => {
  const { preference } = usePresenceStatusPreference();
  const hidden = preference === 'appear_offline';

  useEffect(() => {
    if (!userId || hidden) return undefined;
    let cancelled = false;

    const ping = () => {
      if (cancelled) return;
      void pingLastSeen(userId);
    };
    ping();
    const interval = setInterval(ping, HEARTBEAT_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') ping();
    };
    const onPageHide = () => pingLastSeenKeepalive(userId);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', ping);
    window.addEventListener('online', ping);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', ping);
      window.removeEventListener('online', ping);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
    };
  }, [userId, hidden]);
};
