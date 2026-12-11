/**
 * Who has Booking: the one rule, for the app and for the server.
 *
 * The owner switches Booking on and off for one person on the Team page; the
 * choice is a row of org_member_access under "booking". The app asks this to
 * show the Booking page and the person's link (src/lib/pagePermissions.ts,
 * src/hooks/useBookingOpen.ts). The server asks it before a visitor may read
 * the person's public booking page or book on it (router.ts), so closing
 * Booking for somebody stops their link too.
 *
 * Nothing is imported here: the page and the server both read this file.
 */

/** What a row says: closed, or one of the two working levels. */
export type BookingAccessLevel = "off" | "use" | "manage";

/** Booking was a part of the CRM until it became a page of its own: the key its switch had then. */
export const OLD_BOOKING_PART = "crm_booking";

/**
 * Booking for somebody whose rows were written while it was a part of the CRM
 * (they have no row for 'booking'): they have it as they had it then. The CRM
 * closed, or the old part closed: Booking is closed. The CRM given: Booking
 * is given. No choice for the CRM: none for Booking either. A row for
 * 'booking' itself always wins, and the old part's key is taken out. The
 * database copies the same into rows, once: 284_booking_page_activity_reminders.sql.
 */
export function withBookingCarriedOver<T extends Record<string, BookingAccessLevel | undefined>>(rows: T): T {
  const { [OLD_BOOKING_PART]: oldPart, ...rest } = rows as Record<string, BookingAccessLevel | undefined>;
  if (rest.booking === undefined) {
    if (oldPart === "off" || rest.crm === "off") rest.booking = "off";
    else if (rest.crm === "use" || rest.crm === "manage") rest.booking = "use";
  }
  return rest as T;
}

const level = (value: unknown): BookingAccessLevel | undefined => (value === "off" || value === "use" || value === "manage" ? value : undefined);

/**
 * Whether Booking is open for one person.
 *
 *   role   who they are in the organisation: "owner", "admin", "member" or
 *          "viewer"; null for somebody who is not an active member of it.
 *   rows   their own rows of org_member_access, by page or part key.
 *
 * The owner always has it. A viewer never has it, and neither has somebody who
 * is not in the organisation any more. An admin and a member have it until a
 * row closes it: the row for Booking itself, or, for somebody who has none,
 * what they had while Booking was a part of the CRM (withBookingCarriedOver).
 */
export function bookingOpenFor(who: { role: string | null | undefined; rows: Record<string, string | undefined> }): boolean {
  if (!who.role) return false;
  if (who.role === "owner") return true;
  if (who.role === "viewer") return false;
  const rows: Record<string, BookingAccessLevel | undefined> = {
    booking: level(who.rows.booking),
    crm: level(who.rows.crm),
    [OLD_BOOKING_PART]: level(who.rows[OLD_BOOKING_PART]),
  };
  return withBookingCarriedOver(rows).booking !== "off";
}
