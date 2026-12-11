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

/**
 * Where the meeting happens: the person rings the booker (phone), sends their
 * own meeting link (link), or it is a video call in TaskCalendar with a join
 * link of its own for every booking (video).
 */
export type LocationKind = "phone" | "link" | "video";
export const LOCATION_KINDS: readonly LocationKind[] = ["phone", "link", "video"];
export const locationKindOf = (value: unknown): LocationKind => (value === "link" || value === "video" ? value : "phone");

export const TITLE_MAX = 80;
export const INTRO_MAX = 600;
export const QUESTION_MAX = 120;
/** How many questions of their own a person can ask. */
export const QUESTIONS_AT_MOST = 8;
/** Before the form builder (migration 281) a page had up to three plain questions. */
export const OLD_QUESTIONS_AT_MOST = 3;
/** The longest answer to a long-text question, and to "What is this meeting about?". */
export const ANSWER_MAX = 500;
/** The longest answer to a short-text question. */
export const SHORT_ANSWER_MAX = 200;
export const COMPANY_MAX = 120;
export const OPTIONS_AT_MOST = 10;
export const OPTION_MAX = 60;
/** Everything one booker answered, as it is kept, may be this many bytes. */
export const ANSWERS_BYTES_MAX = 20_000;
export const NAME_MAX = 120;
export const EMAIL_MAX = 200;
export const PHONE_MAX = 40;
export const LINK_MAX = 500;
export const BUFFER_MAX = 120;
export const NOTICE_MAX = 14 * 24 * 60;
export const DAYS_AHEAD_MAX = 90;
export const RANGES_PER_DAY = 3;
export const DAYS_OFF_AT_MOST = 30;
export const EXTRA_DAYS_AT_MOST = 30;
/** How far apart the offered start times can be set. */
export const SLOT_STEPS = [15, 30, 60] as const;
export const DAILY_MAX_MOST = 50;
/** A join link of a video call can be long: it carries its own signature. */
export const JOIN_LINK_MAX = 5000;

/** Days when nothing can be booked: one day, or a run of days ("2026-12-24" to "2027-01-02"), both ends included. */
export type DaysOff = { from: string; to: string };
/** One date with hours of its own: they are used on that date in place of the weekly hours. */
export type ExtraDay = { date: string; ranges: DayRange[] };

// ── The form a booker fills in ──────────────────────────────────────────────

/** A built-in field: asked and needed, asked and free to skip, or not asked. */
export type FieldState = "required" | "optional" | "hidden";
export const FIELD_STATES: readonly FieldState[] = ["required", "optional", "hidden"];

/** short: one line. long: a few lines. choice: one of a list. yesno: yes or no. */
export type QuestionKind = "short" | "long" | "choice" | "yesno";
export const QUESTION_KINDS: readonly QuestionKind[] = ["short", "long", "choice", "yesno"];

export type FormQuestion = {
  /** Stays the same when the question is renamed or moved: answers are sent under it. */
  id: string;
  label: string;
  kind: QuestionKind;
  required: boolean;
  /** The choices of a "choice" question; empty for the other kinds. */
  options: string[];
};

/**
 * What a page asks. Name and email are always asked and always needed, so
 * they are not in here. A phone call always needs the phone number, whatever
 * `phone` says.
 */
export type BookingForm = {
  phone: FieldState;
  company: FieldState;
  /** "What is this meeting about?" */
  about: FieldState;
  questions: FormQuestion[];
};

/** One thing a booker answered, as it is kept and shown: the question's words, and theirs. Plain text, both. */
export type Answer = { question: string; answer: string };

export const COMPANY_LABEL = "Company";
export const ABOUT_LABEL = "What is this meeting about?";
export const QUESTION_ID_RULE = /^[a-z0-9]{1,24}$/;

/** What a new page asks: the phone number if they like, and nothing else. */
export const DEFAULT_FORM: BookingForm = { phone: "optional", company: "hidden", about: "hidden", questions: [] };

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
  /** The fields to fill in, besides the name and the email. */
  form: BookingForm;
  /** The start of every free time, as ISO instants, the soonest first. */
  slots: string[];
};

/** What a visitor sends to book. `website` is a trap for robots: a person never sees or fills it. */
export type BookingRequest = {
  start: string;
  name: string;
  email: string;
  phone?: string;
  company?: string;
  /** The answer to "What is this meeting about?". */
  about?: string;
  /** The answers to the page's own questions, each under its question's id. */
  answers?: Record<string, string>;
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
  /** The page to pick another time on; null when the page takes no bookings (switched off, gone, or Booking closed for its person). The booker is not told which. */
  slug: string | null;
  /** False once the meeting has started or was cancelled: nothing is left to change. */
  canChange: boolean;
  /** For the calendar file. */
  uid: string;
  sequence: number;
};

/** What the set-up page may offer on this server. */
export type HostOptions = {
  /** True when a video call in TaskCalendar can be given a join link here. */
  video: boolean;
};

export type BookReply ={ ok: true; token: string; emailed: boolean; booking: BookingView };
export type ChangeReply = { ok: true; emailed: boolean; booking: BookingView };

export const PAGE_GONE_MESSAGE = "This booking page is not available.";
/** What a booker reads when they ask for another time on a page that takes no bookings (switched off, or not there any more). It never says why. */
export const MOVE_CLOSED_MESSAGE = "This page is not taking bookings any more. You can keep your meeting or cancel it.";
export const BOOKING_GONE_MESSAGE = "This booking was not found.";
export const NAME_MESSAGE = "Please enter your name.";
export const EMAIL_MESSAGE = "Please enter a valid email address.";
export const PHONE_MESSAGE = "Please enter the phone number to call you on.";
export const PHONE_NEEDED_MESSAGE = "Please enter your phone number.";
export const COMPANY_MESSAGE = "Please enter your company.";
export const ABOUT_MESSAGE = "Please say what the meeting is about.";
export const CHOICE_MESSAGE = "Please pick one of the choices.";
/** What a booker reads when a question that must be answered was left empty. */
export const answerNeededMessage = (label: string): string => `Please answer: ${label}`;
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
/** The join link of a video call in TaskCalendar: the same rule, and room for its signature. */
export const isJoinLink = (value: unknown): value is string => typeof value === "string" && value.length <= JOIN_LINK_MAX && MEETING_LINK_RULE.test(value);

/** The address of a person's booking page. */
export const bookingPath = (slug: string): string => `/book/${slug}`;
/** The private address of one booking, for the person who made it. */
export const managePath = (token: string): string => `/booked/${token}`;

/** The Booking page in the app: its set-up, the booked meetings and what happened. */
export const HOST_PAGE_PATH = "/booking";
/** The list of booked meetings on it: where a notice about a booking leads when the booking has no lead and no video call. */
export const HOST_MEETINGS_PATH = `${HOST_PAGE_PATH}?tab=meetings`;

/** Where the person the meeting is with opens one booking in the app (and joins its video call). */
export const hostBookingPath = (bookingId: string): string => `/calendar?booking=${encodeURIComponent(bookingId)}`;

/** The id a calendar knows the meeting by, so a moved meeting replaces the old one. */
export const calendarUid = (bookingId: string): string => `booking-${bookingId}@taskcalendar.co.uk`;
