// Whether Booking is open for the person using the app: the team's plan has
// the CRM (a booking makes a lead there), the Booking page is open for them
// (the owner switches it on and off for one person on the Team page), and
// they are not a viewer (a viewer has no booking page). Booking is a page of
// its own: it does not need the CRM page to be open for the person. Closed
// where there is nothing to say otherwise (no team around the screen), so
// nothing of it shows by accident.
//
// Who has Booking is one rule, bookingOpenFor (api/_booking/shared/access.ts).
// The page's answer asked here (canAccessPage, from lib/pagePermissions.ts) is
// that rule's answer for the person's role and rows, and the server asks the
// same rule before a visitor may open the person's public booking link. So
// closing Booking for somebody hides it here and stops their link together.
import { useOrganization } from '@/context/OrganizationContext';
import { useSubscription } from '@/context/SubscriptionContext';
import type { PageKey } from '@/lib/pageCatalog';

/** The page key of Booking: what the owner's switch on the Team page is kept under. */
export const BOOKING_PAGE: PageKey = 'booking';

export function useBookingOpen(): boolean {
  let org: ReturnType<typeof useOrganization> | null = null;
  let plan: ReturnType<typeof useSubscription> | null = null;
  try {
    // Called once on every render, always: the try only catches a screen with no team or plan around it.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    org = useOrganization();
    // eslint-disable-next-line react-hooks/rules-of-hooks
    plan = useSubscription();
  } catch {
    return false;
  }
  if (!org?.organization || typeof org.canAccessPage !== 'function' || typeof plan?.hasFeature !== 'function') return false;
  return plan.hasFeature('crm') && org.canAccessPage(BOOKING_PAGE) && !org.isViewer;
}
