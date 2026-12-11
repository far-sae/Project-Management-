import { useCallback, useEffect, useMemo, useState } from 'react';
import { useCredits } from '@/hooks/useCredits';
import type { MailboxHealth, SendWindow } from '@/lib/email/types';
import type { SendingState } from '@/lib/email/whyNotSending';
import { getEmailSettings, listMailboxStatus } from '@/services/supabase/email';

/**
 * What "why it is not sending" is worked out from, for one workspace: its
 * mailboxes, the organisation's sending hours and whether the team is out of
 * credits. A part that could not be read stays null, and the line then says
 * nothing about it: a wrong reason is worse than none.
 */
export function useSendingState(orgId: string, workspaceId: string | null): { state: SendingState; refresh: () => void } {
  const [mailboxes, setMailboxes] = useState<MailboxHealth[] | null>(null);
  const [hours, setHours] = useState<SendWindow | null>(null);
  const [now, setNow] = useState(() => new Date());
  const { credits } = useCredits();

  const refresh = useCallback(() => {
    setNow(new Date());
    if (!orgId) { setMailboxes(null); setHours(null); return; }
    // Each read stands alone: one that fails leaves its part unknown and never breaks the list it sits on.
    void (async () => {
      try { setMailboxes(await listMailboxStatus(orgId, workspaceId)); } catch { setMailboxes(null); }
    })();
    void (async () => {
      try { setHours((await getEmailSettings(orgId)).window); } catch { setHours(null); }
    })();
  }, [orgId, workspaceId]);

  useEffect(() => { refresh(); }, [refresh]);

  // The same test the Campaigns tab makes: emails wait while the team cannot pay for one.
  const outOfCredits = Boolean(credits && credits.enforced && !credits.unlimited && credits.balance < (credits.costs.email_sent ?? 0.1));
  const state = useMemo<SendingState>(() => ({ mailboxes, window: hours, outOfCredits, now }), [mailboxes, hours, outOfCredits, now]);
  return { state, refresh };
}
