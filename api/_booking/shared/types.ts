/**
 * Booking pages: what the set-up page, the public page and the server say to
 * each other. A lead opens a person's link, picks a free time, and the meeting
 * is in the CRM.
 */

/** One stretch of a working day, in the page's own time zone: "09:00" to "17:00". */
export type DayRange = { from: string; to: string };
/** Seven days, Sunday first. A day with no stretch is a day off. */
export type WeekHours = DayRange[][];

export const MEETING_LENGTHS = [15, 30, 45, 60] as const;
export type MeetingLength = (typeof MEETING_LENGTHS)[number];

/** Where the meeting happens: the person rings the booker, or sends their own meeting link. */
export type LocationKind = "phone" | "link";

export const TITLE_MAX = 80;
export const INTRO_MAX = 600;
export const QUESTION_MAX = 120;
export const QUESTIONS_AT_MOST = 3;
export const ANSWER_MAX = 500;
export const NAME_MAX = 120;
export const EMAIL_MAX = 200;
export const PHONE_MAX = 40;
export const LINK_MAX = 500;
export const BUFFER_MAX = 120;
export const NOTICE_MAX = 14 * 24 * 60;
export const DAYS_AHEAD_MAX = 90;
export const RANGES_PER_DAY = 3;

/** What a visitor's browser is given about a page: its words, and the free times. Nothing else. */
export type PublicPage = {
  slug: string;
  hostName: string;
  title: string;
  intro: string;
  durationMinutes: number;
  /** The time zone of the person whose page it is. */
  timeZone: string;
  location: LocationKind;
  questions: string[];
  /** The start of every free time, as ISO instants, the soonest first. */
  slots: string[];
};

/** What a visitor sends to book. `website` is a trap for robots: a person never sees or fills it. */
export type BookingRequest = {
  start: string;
  name: string;
  email: string;
  phone?: string;
  answers?: string[];
  /** The visitor's own time zone, for the words of the confirmation. */
  timeZone?: string;
  website?: string;
};

/** One booking as the person who made it sees it, through their private link. */
export type BookingView = {
  status: "booked" | "cancelled";
  title: string;
  hostName: string;
  start: string;
  durationMinutes: number;
  location: LocationKind;
  /** The meeting link, when the meeting is held on one. */
  link: string | null;
  /** The booker's own time zone, as they sent it. */
  timeZone: string;
  /** The page to pick another time on; null when the page is switched off. */
  slug: string | null;
  /** False once the meeting has started or was cancelled: nothing is left to change. */
  canChange: boolean;
  /** For the calendar file. */
  uid: string;
  sequence: number;
};

export type BookReply = { ok: true; token: string; emailed: boolean; booking: BookingView };
export type ChangeReply = { ok: true; emailed: boolean; booking: BookingView };

export const PAGE_GONE_MESSAGE = "This booking page is not available.";
export const BOOKING_GONE_MESSAGE = "This booking was not found.";
export const NAME_MESSAGE = "Please enter your name.";
export const EMAIL_MESSAGE = "Please enter a valid email address.";
export const PHONE_MESSAGE = "Please enter the phone number to call you on.";
export const TOO_LONG_MESSAGE = "One of the answers is too long. Please shorten it.";
export const SLOT_TAKEN_MESSAGE = "That time was just taken. Please pick another one.";
export const SLOT_NOT_FREE_MESSAGE = "That time is not free any more. Please pick another one.";
export const TOO_MANY_MESSAGE = "Too many bookings were made from here. Please try again later.";
export const TOO_LATE_MESSAGE = "This meeting can no longer be changed.";
export const BOOKING_FAILED_MESSAGE = "The booking could not be made. Please try again.";
export const NOT_YOURS_MESSAGE = "You can only cancel your own bookings.";

/** A link name: small letters, digits and dashes, 3 to 40 long, no dash at either end. */
export const SLUG_RULE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
export const SLUG_MESSAGE = "Use 3 to 40 small letters, numbers or dashes for the link name.";
export const SLUG_TAKEN_MESSAGE = "That link name is taken. Please choose another one.";

/** "Sam O'Neil — Harbour Dental!" as "sam-oneil-harbour-dental": a first idea for a link name. */
export function slugFrom(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug.length >= 3 ? slug : "";
}

/** A meeting link people may be sent to: https only, no spaces or brackets. */
export const MEETING_LINK_RULE = /^https:\/\/[^\s<>"]+$/;
export const isMeetingLink = (value: string): boolean => value.length <= LINK_MAX && MEETING_LINK_RULE.test(value);

/** The address of a person's booking page. */
export const bookingPath = (slug: string): string => `/book/${slug}`;
/** The private address of one booking, for the person who made it. */
export const managePath = (token: string): string => `/booked/${token}`;

/** The id a calendar knows the meeting by, so a moved meeting replaces the old one. */
export const calendarUid = (bookingId: string): string => `booking-${bookingId}@taskcalendar.co.uk`;
