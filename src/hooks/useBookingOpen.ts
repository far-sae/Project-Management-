// Whether booking pages are open for the person using the app: the team's
// plan has the CRM, the CRM is open for them, they are not a viewer (a viewer
// has no booking page), and the owner did not close "Booking page" for them
// on the Team page. Closed where there is nothing to say otherwise (no team
// around the screen), so nothing of the CRM shows by accident.
import { useOrganization } from '@/context/OrganizationContext';
import { useSubscription } from '@/context/SubscriptionContext';

export const BOOKING_PART = 'crm_booking';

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
  return plan.hasFeature('crm') && org.canAccessPage('crm') && !org.isViewer && (org.partOpen ? org.partOpen(BOOKING_PART) : true);
}
