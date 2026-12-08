// Whom the signed-in person may write to with the Messages button, as the
// owner chose on Team -> Pages ("Messages" and "Who they can message"). The
// people of their projects are read only when that is the rule. Where there
// is no organisation around (a screen in a test), nothing is limited. The
// database refuses the same messages (258_messages_access.sql).
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { mayMessage, projectPeopleOf, type MayMessage } from '@/lib/messageAccess';
import { fetchMessageClosedPeople, fetchMyProjectPeople } from '@/services/supabase/messageAccess';

export type MessageAccess = {
  /** "Messages" is on: the button, the chats and the alerts are there. */
  on: boolean;
  /** Whether this person may write to one person now. */
  status: (userId: string) => MayMessage;
};

/** "Messages" on or off, without reading anything. */
export function useMessagesOn(): boolean {
  let org: ReturnType<typeof useOrganization> | null = null;
  try {
    // Called once on every render, always: the try only catches a screen with no organisation around it.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    org = useOrganization();
  } catch {
    org = null;
  }
  if (!org || org.isOwner || !org.partOpen) return true;
  return org.partOpen('messages');
}

export function useMessageAccess(): MessageAccess {
  let org: ReturnType<typeof useOrganization> | null = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    org = useOrganization();
  } catch {
    org = null;
  }
  let user: ReturnType<typeof useAuth>['user'] | null = null;
  try {
    // Called once on every render, always: the try only catches a screen with nobody signed in around it.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    user = useAuth().user;
  } catch {
    user = null;
  }
  const me = user?.userId ?? '';
  const isOwner = Boolean(org?.isOwner);
  const check = org?.partOpen;
  const on = !org || isOwner || !check ? true : check('messages');
  const anyone = !org || isOwner || !check ? true : check('messages_anyone');
  const organizationId = org?.organization?.organizationId ?? '';
  const limited = on && !anyone && !isOwner;

  const [people, setPeople] = useState<{ key: string; set: Set<string> } | null>(null);
  const key = `${organizationId}:${me}`;
  useEffect(() => {
    if (!limited || !organizationId || !me) return undefined;
    let alive = true;
    void fetchMyProjectPeople(organizationId).then((rows) => {
      if (alive) setPeople({ key: `${organizationId}:${me}`, set: projectPeopleOf(rows, me) });
    });
    return () => { alive = false; };
  }, [limited, organizationId, me]);

  // Without a team or a person there is nobody of their projects to find.
  // Who has Messages off: they are left out of the list and get no messages (from anybody, the owner too).
  const [closed, setClosed] = useState<{ key: string; set: Set<string> } | null>(null);
  useEffect(() => {
    if (!on || !organizationId) return undefined;
    let alive = true;
    void fetchMessageClosedPeople(organizationId).then((ids) => {
      if (alive) setClosed({ key: organizationId, set: new Set(ids) });
    });
    return () => { alive = false; };
  }, [on, organizationId]);
  const closedPeople = closed && closed.key === organizationId ? closed.set : null;

  const projectPeople = !organizationId || !me ? new Set<string>() : people && people.key === key ? people.set : null;
  const status = useCallback(
    (userId: string) => mayMessage({ isOwner, on, anyone, projectPeople, closedPeople }, userId),
    [isOwner, on, anyone, projectPeople, closedPeople],
  );
  return { on, status };
}
