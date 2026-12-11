// The link of the signed-in person's own booking page in a workspace, for a
// "Copy booking link" button and the {{booking_link}} fill-in word. There is
// no link while it is not known yet, and none when they have no page or it is
// switched off: the button is then not shown, and the word is left out.
import { useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { myBookingLink } from '@/services/supabase/crmHub/booking';

export interface BookingLinkState {
  /** False until the answer is in: "no link" can then not be told from "not known yet". */
  known: boolean;
  link: string | null;
}

const UNKNOWN: BookingLinkState = { known: false, link: null };

/** The link, and whether the answer is in. Asked again for another workspace or person; never asked when `enabled` is false. */
export function useMyBookingLinkState(workspaceId: string | null | undefined, enabled = true): BookingLinkState {
  let userId: string | null = null;
  try {
    // Called once on every render, always: the try only catches a screen with no sign-in around it (there is then no link).
    // eslint-disable-next-line react-hooks/rules-of-hooks
    userId = useAuth().user?.userId ?? null;
  } catch {
    userId = null;
  }
  const [state, setState] = useState<BookingLinkState>(UNKNOWN);
  useEffect(() => {
    setState(UNKNOWN);
    if (!workspaceId || !userId || !enabled) return;
    let live = true;
    void myBookingLink(workspaceId, userId).then((link) => { if (live) setState({ known: true, link }); });
    return () => { live = false; };
  }, [workspaceId, userId, enabled]);
  return state;
}

/** Only the link: null while it is not known and when there is none. */
export function useMyBookingLink(workspaceId: string | null | undefined, enabled = true): string | null {
  return useMyBookingLinkState(workspaceId, enabled).link;
}
