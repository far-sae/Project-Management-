import { createHash, randomBytes } from "node:crypto";
import { AppError } from "../_signroom/errors.js";
import { splitName } from "../_leadForm/router.js";
import { bookerHtml, bookerSubject, bookerText, hostSubject, hostText, oneLine, type BookingWords } from "./email.js";
import { inviteExpiry, inviteLabel, joinUrl, meetingRoom, shortJoinUrl, type VideoSigner } from "./invite.js";
import { bookingOpenFor } from "./shared/access.js";
import { answersText, readAnswers } from "./shared/form.js";
import { calendarFile, calendarFileName } from "./shared/ics.js";
import { freeSlots, isTimeZone, rangeWords, slotIsFree, type SlotRules } from "./shared/slots.js";
import {
  BOOKING_GONE_MESSAGE, EMAIL_MAX, EMAIL_MESSAGE, MOVE_CLOSED_MESSAGE, NAME_MAX, NAME_MESSAGE, NOT_YOURS_MESSAGE, PAGE_GONE_MESSAGE,
  HOST_MEETINGS_PATH, SLOT_NOT_FREE_MESSAGE, SLOT_TAKEN_MESSAGE, SLUG_RULE, TOO_LATE_MESSAGE, TOO_LONG_MESSAGE, TOO_MANY_MESSAGE, calendarUid, hostBookingPath, isJoinLink, isMeetingLink, managePath,
  type BookReply, type BookingView, type ChangeReply, type HostOptions, type PublicPage,
} from "./shared/types.js";
import type { BookingEvent, BookingStore, BusyTime, StoredBooking, StoredPage } from "./store.js";

/**
 * A person's booking page. Public: anyone with the link can read the page and
 * book a time; whoever holds a booking's private link can move or cancel it.
 *
 *   GET  ?booking=page&slug=<name>[&token=<link>]   the page's words and the free times
 *   POST ?booking=book&slug=<name>                  book one of them
 *   GET  ?booking=manage&token=<link>               one booking, for the person who made it
 *   POST ?booking=move&token=<link>                 another time
 *   POST ?booking=cancel&token=<link>               call it off
 *   POST ?booking=host-cancel                       the same from the CRM (signed in)
 *   GET  ?booking=host-options                      what the set-up page may offer (signed in)
 *
 * A visitor is given the page's words, the fields to fill in and the start of
 * each free time, never what makes a time busy, never anybody else's booking
 * or answers, and never anything of the CRM. What keeps it from being abused:
 * the page must be switched on, and its person must still have Booking (the
 * owner can close it for one person on the Team page; a page that is closed
 * that way answers exactly like one that is switched off, and a meeting that
 * was already booked stays and can still be cancelled, only not moved); a
 * hidden field only robots fill; every answer
 * is checked here again against the page's own form (needed, its length, one
 * of the choices); the time must be one the page offers at that moment
 * (worked out here, never taken from the browser) and the database refuses a
 * second meeting on it; and one sender, and one page, can only do so much in
 * a while.
 *
 * A video call in TaskCalendar: each booking gets a room and a join link of
 * its own, signed here (invite.ts) and written down as a meeting of the
 * workspace, so the person joins the same room from the app. The link is
 * handed out only after the booking is made, to the person who made it.
 */

/** One sender may read pages this often in ten minutes. */
export const LOOKS_PER_SENDER = 120;
/** One sender may book this often in ten minutes. */
export const BOOKS_PER_SENDER = 5;
/** One sender may open, move or cancel bookings this often in ten minutes. */
export const CHANGES_PER_SENDER = 20;
export const SENDER_WINDOW_MINUTES = 10;
/** One page takes this many bookings in a day, from everybody together. */
export const BOOKS_PER_PAGE_DAY = 40;
const DAY_MINUTES = 24 * 60;
const MINUTE = 60_000;

export type BookingMail = {
  to: string;
  subject: string;
  text: string;
  /** The same email as a page. Left out for the note to the person: a stranger's words stay plain text there. */
  html?: string;
  purpose: string;
  /** An email to the lead: its answer is asked for in the CRM mailbox. */
  lead: boolean;
  calendar?: { filename: string; content: string };
};

/** Sends one email for the workspace of a page, the way the workspace's other email goes out. Throws when it could not. */
export type BookingMailer = (from: { workspaceId: string; workspaceName: string; userId: string }, mail: BookingMail) => Promise<void>;

export type BookingDeps = {
  store: BookingStore;
  /** Counts one try against a limit. False when that was one too many. */
  spend: (key: string, limit: number, windowMinutes: number) => Promise<boolean>;
  /** Null when no email can be sent from here: bookings then go without. */
  mail: BookingMailer | null;
  /** The site's own address, for the links in emails. */
  site: string;
  /**
   * Signs the join link of a video call (CALL_INVITE_SECRET, read where the
   * server starts). Null or left out when the secret is not set: a video call
   * in TaskCalendar is then not offered, and a booking is made without a link.
   */
  video?: VideoSigner | null;
  now?: () => Date;
  newToken?: () => string;
};

export type BookingCall = {
  method: string;
  action: string;
  slug: string;
  token: string;
  body: Record<string, unknown>;
  /** A one-way fingerprint of where the request came from; never the address itself. */
  senderHash: string;
  /** The signed-in account, for cancelling from the CRM only. */
  userId?: string | null;
};
export type BookingResult = { status: number; json: unknown };

export const BOOKING_CONFIRM_PURPOSE = "booking-confirmation";
export const BOOKING_NOTE_PURPOSE = "booking-note";

const nowOf = (d: BookingDeps): Date => (d.now ? d.now() : new Date());
const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** The fingerprint a private link is kept as. */
export const tokenHash = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");
const newToken = (d: BookingDeps): string => (d.newToken ? d.newToken() : randomBytes(32).toString("base64url"));
/** A private link as we make them: long, and of plain characters only. */
const TOKEN_RULE = /^[A-Za-z0-9_-]{20,200}$/;

const rulesOf = (page: StoredPage): SlotRules => ({
  timeZone: page.timeZone,
  hours: page.hours,
  durationMinutes: page.durationMinutes,
  bufferMinutes: page.bufferMinutes,
  noticeMinutes: page.noticeMinutes,
  maxDays: page.maxDays,
  stepMinutes: page.stepMinutes,
  dailyMax: page.dailyMax,
  daysOff: page.daysOff,
  extraDays: page.extraDays,
});

async function limit(d: BookingDeps, key: string, most: number, windowMinutes: number): Promise<void> {
  if (!(await d.spend(key, most, windowMinutes))) throw new AppError(TOO_MANY_MESSAGE, 429);
}

/**
 * Whether the page's person still has Booking: the owner can close it for one
 * person on the Team page, and that stops their link too. The same rule as in
 * the app (shared/access.ts). Closed only on a clear no: when who has Booking
 * cannot be read at all, the page keeps working and it is written down for us,
 * because an outage must turn no lead away.
 */
async function hostHasBooking(d: BookingDeps, page: Pick<StoredPage, "organizationId" | "userId">): Promise<boolean> {
  const read = d.store.hostAccess;
  if (!read) return true;
  try {
    return bookingOpenFor(await read.call(d.store, page.organizationId, page.userId));
  } catch (e) {
    // The name only: nothing of the page, its person or the visitor.
    console.error("[booking] who has Booking could not be read; the page stays open", e instanceof Error ? e.name : "unknown");
    return true;
  }
}

/** A page that can be booked on right now: it is there, it is switched on, it is the person's own and they still have Booking. */
async function takesBookings(d: BookingDeps, page: StoredPage | null, userId?: string): Promise<boolean> {
  if (!page || !page.enabled || (userId !== undefined && page.userId !== userId)) return false;
  return hostHasBooking(d, page);
}

async function openPage(d: BookingDeps, slug: string): Promise<StoredPage> {
  const page = SLUG_RULE.test(slug) ? await d.store.pageBySlug(slug) : null;
  // Switched off, never existed, and closed for its person by the owner give the same answer: nobody outside learns which.
  if (!page || !(await takesBookings(d, page))) throw new AppError(PAGE_GONE_MESSAGE, 404);
  return page;
}

async function bookingOf(d: BookingDeps, token: string): Promise<StoredBooking> {
  const booking = TOKEN_RULE.test(token) ? await d.store.bookingByToken(tokenHash(token)) : null;
  if (!booking) throw new AppError(BOOKING_GONE_MESSAGE, 404);
  return booking;
}

/** What keeps the person busy while this page can be booked; `except` is a booking that does not block itself. */
async function busyFor(d: BookingDeps, page: StoredPage, now: Date, except?: string): Promise<BusyTime[]> {
  const from = new Date(now.getTime() - 24 * 60 * MINUTE).toISOString();
  const to = new Date(now.getTime() + (page.maxDays + 2) * 24 * 60 * MINUTE).toISOString();
  const busy = await d.store.busy(page.userId, from, to);
  return except ? busy.filter((b) => b.bookingId !== except) : busy;
}

/** The person's name as a visitor reads it: their own, else the workspace's. */
export async function hostNameOf(d: Pick<BookingDeps, "store">, page: { userId: string; workspaceId: string }): Promise<{ name: string; email: string | null }> {
  const host = await d.store.host(page.userId);
  return { name: host.name || (await d.store.workspaceName(page.workspaceId)), email: host.email };
}

/** The link the booker opens for the meeting: the person's own meeting link, or the join link of this booking's video call. Null when there is none. */
export function meetingLinkOf(b: Pick<StoredBooking, "locationKind" | "locationDetail" | "joinUrl" | "status">): string | null {
  if (b.locationKind === "link") return isMeetingLink(b.locationDetail) ? b.locationDetail : null;
  // A cancelled video call has no room to join any more.
  if (b.locationKind === "video") return b.status === "booked" && isJoinLink(b.joinUrl) ? b.joinUrl : null;
  return null;
}

/** `page`: the page another time can be picked on; null when it takes no bookings (takesBookings). */
function viewOf(b: StoredBooking, hostName: string, page: StoredPage | null, now: Date): BookingView {
  const start = Date.parse(b.startsAt);
  return {
    status: b.status,
    title: b.title,
    hostName,
    start: b.startsAt,
    durationMinutes: Math.round((Date.parse(b.endsAt) - start) / MINUTE),
    location: b.locationKind,
    link: meetingLinkOf(b),
    timeZone: b.timeZone,
    slug: page && page.enabled && page.userId === b.userId ? page.slug : null,
    canChange: b.status === "booked" && start > now.getTime(),
    uid: calendarUid(b.id),
    sequence: b.sequence,
  };
}

/** Where the meeting happens, as the booker reads it. */
export function whereWords(b: Pick<StoredBooking, "locationKind" | "locationDetail" | "phone" | "joinUrl" | "status">, hostName: string): string {
  if (b.locationKind === "link") return isMeetingLink(b.locationDetail) ? `Where: ${b.locationDetail}` : "Where: a video call. The link will be sent to you.";
  if (b.locationKind === "video") {
    const link = meetingLinkOf(b);
    return link ? `Where: a video call. Join here: ${link}` : "Where: a video call. The link will be sent to you.";
  }
  const who = hostName || "We";
  return b.phone ? `Where: a phone call. ${who} will ring you on ${b.phone}.` : `Where: a phone call. ${who} will ring you.`;
}

async function page(d: BookingDeps, r: BookingCall): Promise<BookingResult> {
  await limit(d, `look:${r.senderHash}`, LOOKS_PER_SENDER, SENDER_WINDOW_MINUTES);
  const found = await openPage(d, r.slug);
  const now = nowOf(d);
  // Somebody moving their own booking sees its time as free.
  let except: string | undefined;
  if (TOKEN_RULE.test(r.token)) {
    const own = await d.store.bookingByToken(tokenHash(r.token));
    if (own && own.userId === found.userId && own.status === "booked") except = own.id;
  }
  const [busy, host] = await Promise.all([busyFor(d, found, now, except), hostNameOf(d, found)]);
  const view: PublicPage = {
    slug: found.slug,
    hostName: host.name,
    title: found.title,
    intro: found.intro,
    durationMinutes: found.durationMinutes,
    timeZone: found.timeZone,
    location: found.locationKind,
    form: found.form,
    slots: freeSlots(rulesOf(found), busy, now).map((ms) => new Date(ms).toISOString()),
  };
  return { status: 200, json: view };
}

/** The moment a visitor asked for, or NaN: only a full ISO time is read. */
function startOf(v: unknown): number {
  if (typeof v !== "string" || v.length > 40 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return Number.NaN;
  return Date.parse(v);
}

type Mailed = { booker: boolean };

/** The two emails of a change, each only with its own yes. Never throws: an email that fails never undoes what happened. */
async function sendEmails(
  d: BookingDeps,
  kind: BookingWords["kind"],
  b: StoredBooking,
  found: StoredPage | null,
  host: { name: string; email: string | null },
  opts: { token?: string; leadId: string | null; cancelledBy?: "booker" | "host"; /** False when the person did it themself: they need no email saying so. */ tellHost?: boolean; now: Date },
): Promise<Mailed> {
  const out: Mailed = { booker: false };
  if (!d.mail || !found) return out;
  const from = { workspaceId: b.workspaceId, workspaceName: await d.store.workspaceName(b.workspaceId).catch(() => ""), userId: b.userId };
  const start = Date.parse(b.startsAt);
  const minutes = Math.round((Date.parse(b.endsAt) - start) / MINUTE);
  const title = oneLine(b.title, 80);
  const where = whereWords(b, host.name);
  const base = { kind, hostName: oneLine(host.name, 120), bookerName: oneLine(b.name, NAME_MAX), title, where };
  const link = meetingLinkOf(b);
  // The join link of a video call is our own: it may be a button. The person's own meeting link stays words.
  const videoLink = b.locationKind === "video" ? link : null;

  if (found.confirmEmail) {
    try {
      if (!(await d.store.suppressed(b.organizationId, b.email))) {
        const words: BookingWords = { ...base, when: rangeWords(start, minutes, b.timeZone), ...(videoLink ? { joinUrl: videoLink } : {}) };
        const manageUrl = opts.token && kind !== "cancelled" ? `${d.site}${managePath(opts.token)}` : null;
        await d.mail(from, {
          to: b.email,
          subject: bookerSubject(words),
          text: bookerText(words, manageUrl),
          html: bookerHtml(words, manageUrl),
          purpose: BOOKING_CONFIRM_PURPOSE,
          lead: true,
          calendar: {
            filename: calendarFileName(title),
            content: calendarFile({
              uid: calendarUid(b.id), sequence: b.sequence, start, durationMinutes: minutes,
              title: host.name ? `${title} with ${host.name}` : title,
              description: videoLink ? `Video call. Join: ${videoLink}` : where.replace(/^Where: /, ""),
              location: link ?? (b.locationKind === "phone" ? "Phone call" : "Video call"),
              cancelled: kind === "cancelled", now: opts.now,
            }),
          },
        });
        out.booker = true;
      }
    } catch (e) {
      // The status or the name only: the text of a mail failure can carry the address.
      console.error("[booking] confirmation not sent", e instanceof AppError ? e.status : e instanceof Error ? e.name : "unknown");
    }
  }

  if (found.notifyEmail && host.email && opts.tellHost !== false) {
    try {
      const note = {
        ...base,
        when: rangeWords(start, minutes, found.timeZone),
        bookerEmail: b.email,
        bookerPhone: b.phone,
        answers: b.answers,
        leadUrl: opts.leadId ? `${d.site}/crm/contacts/${opts.leadId}` : null,
        // Where the person joins the call themself: the booking in their own calendar, signed in.
        hostJoinUrl: b.locationKind === "video" && b.roomName && kind !== "cancelled" ? `${d.site}${hostBookingPath(b.id)}` : null,
        ...(opts.cancelledBy ? { cancelledBy: opts.cancelledBy } : {}),
      };
      await d.mail(from, { to: host.email, subject: hostSubject(note), text: hostText(note), purpose: BOOKING_NOTE_PURPOSE, lead: false });
    } catch (e) {
      console.error("[booking] note to the person not sent", e instanceof AppError ? e.status : e instanceof Error ? e.name : "unknown");
    }
  }
  return out;
}

/** One step after the booking is saved. A step that fails is written down and never reaches the visitor. */
async function step<T>(what: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (e) {
    console.error(`[booking] ${what} failed`, e instanceof Error ? e.name : "unknown");
    return null;
  }
}

/**
 * One line for the Activity tab of the Booking page: what happened to a
 * booking, and who did it. Who is decided here, on the server: the person
 * who booked (they hold the private link), or the signed-in member.
 */
async function record(d: BookingDeps, b: StoredBooking, kind: BookingEvent["kind"], actor: BookingEvent["actor"], detail: BookingEvent["detail"]): Promise<void> {
  const log = d.store.logEvent;
  if (!log) return;
  await step("activity log", () =>
    log.call(d.store, { organizationId: b.organizationId, workspaceId: b.workspaceId, userId: b.userId, pageId: b.pageId, bookingId: b.id, kind, actor, detail }),
  );
}

/**
 * The video call of one booking: a room of its own, the guest's signed link,
 * and the meeting it is written down as, the way a meeting planned from a
 * lead's page is. The link works until a day after the meeting starts. Null
 * when video calls are not set up on this server: the booking is then kept
 * without a link.
 */
async function videoCall(d: BookingDeps, b: StoredBooking, hostName: string, start: number): Promise<Pick<StoredBooking, "meetingId" | "roomName" | "joinUrl"> | null> {
  if (!d.video) return null;
  const roomName = meetingRoom(b.workspaceId);
  const long = joinUrl(d.video({ room: roomName, exp: inviteExpiry(start), label: inviteLabel(b.title), inviterName: oneLine(hostName, 100) || "A teammate" }));
  // Without the meeting written down the call can still be held: the room is its name, and the long link opens it.
  const meeting = await step("meeting", () =>
    d.store.addMeeting({
      organizationId: b.organizationId, workspaceId: b.workspaceId, userId: b.userId, contactId: b.contactId, title: oneLine(`${b.title}: ${b.name}`, 150),
      startsAt: b.startsAt, durationMinutes: Math.round((Date.parse(b.endsAt) - start) / MINUTE), roomName, joinUrl: long,
    }),
  );
  // The short link when the database made one: it stays the same when the meeting moves.
  const link = shortJoinUrl(meeting?.shortCode) ?? long;
  return { meetingId: meeting?.id ?? null, roomName, joinUrl: isJoinLink(link) ? link : null };
}

async function book(d: BookingDeps, r: BookingCall): Promise<BookingResult> {
  const found = await openPage(d, r.slug);
  const now = nowOf(d);
  const host = await hostNameOf(d, found);
  const zone = isTimeZone(r.body.timeZone) ? r.body.timeZone : found.timeZone;
  const start = startOf(r.body.start);

  // A robot fills every field it finds. It is told all went well and nothing is kept. It still counts against its sender's limit.
  if (text(r.body.website)) {
    await limit(d, `book:${r.senderHash}`, BOOKS_PER_SENDER, SENDER_WINDOW_MINUTES);
    const pretend: BookingView = {
      status: "booked", title: found.title, hostName: host.name, start: Number.isFinite(start) ? new Date(start).toISOString() : now.toISOString(),
      durationMinutes: found.durationMinutes, location: found.locationKind, link: null, timeZone: zone, slug: found.slug, canChange: true, uid: calendarUid("0"), sequence: 0,
    };
    const reply: BookReply = { ok: true, token: newToken(d), emailed: false, booking: pretend };
    return { status: 200, json: reply };
  }

  const name = text(r.body.name);
  const email = text(r.body.email).toLowerCase();
  if (!name) throw new AppError(NAME_MESSAGE, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > EMAIL_MAX) throw new AppError(EMAIL_MESSAGE, 400);
  if (name.length > NAME_MAX) throw new AppError(TOO_LONG_MESSAGE, 400);
  // Every other field is read against the page's own form: what the browser showed or checked counts for nothing.
  const filled = readAnswers(found.form, found.locationKind, r.body);
  if (!filled.ok) throw new AppError(filled.message, 400);
  const phone = filled.phone ?? "";
  const answers = filled.answers;

  await limit(d, `book:${r.senderHash}`, BOOKS_PER_SENDER, SENDER_WINDOW_MINUTES);
  await limit(d, `page:${found.id}`, BOOKS_PER_PAGE_DAY, DAY_MINUTES);

  // The time is worked out here, from the page's own rules and what is busy now. The browser's list is never trusted.
  if (!slotIsFree(rulesOf(found), await busyFor(d, found, now), now, start)) throw new AppError(SLOT_NOT_FREE_MESSAGE, 409);

  const token = newToken(d);
  const startsAt = new Date(start).toISOString();
  const endsAt = new Date(start + found.durationMinutes * MINUTE).toISOString();
  const made = await d.store.insertBooking({
    pageId: found.id, organizationId: found.organizationId, workspaceId: found.workspaceId, userId: found.userId, title: found.title, startsAt, endsAt,
    name, email, phone: phone || null, answers, timeZone: zone, locationKind: found.locationKind, locationDetail: found.locationDetail, tokenHash: tokenHash(token),
  });
  // Somebody else took it between the check and now: the database is the one that decides.
  if (made === "taken") throw new AppError(SLOT_TAKEN_MESSAGE, 409);

  // The booking exists from here on; nothing after this may make the visitor think it failed.
  const booking: StoredBooking = {
    id: made.id, pageId: found.id, organizationId: found.organizationId, workspaceId: found.workspaceId, userId: found.userId, contactId: null, taskId: null,
    title: found.title, startsAt, endsAt, name, email, phone: phone || null, answers, timeZone: zone, locationKind: found.locationKind, locationDetail: found.locationDetail,
    meetingId: null, roomName: null, joinUrl: null, status: "booked", sequence: 0,
  };
  const scope = { organizationId: found.organizationId, workspaceId: found.workspaceId };
  const hostWhen = rangeWords(start, found.durationMinutes, found.timeZone);

  // The lead: the one the workspace already has for this address, else a new one for the person the meeting is with. Never a second one.
  const leadId = await step("lead", async () => {
    const existing = await d.store.leadByEmail(found.workspaceId, email);
    if (existing) return existing.id;
    // Somebody who asked to be deleted is not made a lead again. The meeting they booked themselves is kept.
    if (d.store.doNotContact && (await d.store.doNotContact(found.organizationId, email, phone || null))) return null;
    // The company they named: the workspace's own company of that name, made when it is new. A lead without it is still a lead.
    const company = filled.company;
    const companyId = company && d.store.companyByName ? await d.store.companyByName(found.organizationId, found.workspaceId, company, found.userId).catch(() => null) : null;
    return d.store.insertLead({ ...scope, ownerId: found.userId, ...splitName(name), email, phone: phone || null, companyId, source: "Booking page" });
  });
  booking.contactId = leadId;

  // A video call in TaskCalendar: a room and a join link of this booking's own.
  if (found.locationKind === "video") {
    const made = await step("video call", () => videoCall(d, booking, host.name, start));
    if (made) Object.assign(booking, made);
  }
  // Where the person opens this booking in the app, and joins its call.
  const hostLink = booking.roomName ? hostBookingPath(booking.id) : null;

  const answered = answersText(answers);
  if (leadId) {
    await step("timeline", () =>
      d.store.activity({ id: leadId, ...scope }, `Booked a meeting: “${found.title}”, ${hostWhen}.${phone ? `\nPhone: ${phone}` : ""}${answered ? `\n\n${answered}` : ""}`, booking.id),
    );
  }
  const taskId = await step("follow-up", () =>
    d.store.addFollowUp({
      ...scope, userId: found.userId, contactId: leadId, title: oneLine(`Meeting: ${name}`, 150), dueAt: startsAt,
      description: [
        `${found.title}, ${hostWhen}`, `Email: ${email}`, ...(phone ? [`Phone: ${phone}`] : []),
        ...(hostLink ? [`Video call: join from ${d.site}${hostLink}`] : []),
        ...(answered ? ["", answered] : []),
      ].join("\n"),
    }),
  );
  booking.taskId = taskId;
  if (leadId || taskId || booking.roomName) {
    await step("links", () =>
      d.store.changeBooking(booking.id, {
        contactId: leadId, taskId,
        ...(booking.roomName ? { meetingId: booking.meetingId, roomName: booking.roomName, joinUrl: booking.joinUrl } : {}),
      }),
    );
  }
  await step("notice", () =>
    d.store.notify(
      [found.userId], "New booking",
      `${name} booked “${found.title}” for ${hostWhen}.${hostLink ? " It is a video call: open it to join." : ""}`,
      hostLink ?? (leadId ? `/crm/contacts/${leadId}` : HOST_MEETINGS_PATH),
    ),
  );
  await record(d, booking, "booked", { kind: "booker" }, { startsAt });
  const mailed = await sendEmails(d, "booked", booking, found, host, { token, leadId, now });

  const reply: BookReply = { ok: true, token, emailed: mailed.booker, booking: viewOf(booking, host.name, found, now) };
  return { status: 200, json: reply };
}

async function manage(d: BookingDeps, r: BookingCall): Promise<BookingResult> {
  await limit(d, `change:${r.senderHash}`, CHANGES_PER_SENDER, SENDER_WINDOW_MINUTES);
  const booking = await bookingOf(d, r.token);
  const found = booking.pageId ? await d.store.pageById(booking.pageId) : null;
  // The meeting is theirs to see and to cancel whatever became of the page. Another time is offered only while the page takes bookings.
  const [host, open] = await Promise.all([hostNameOf(d, booking), takesBookings(d, found, booking.userId)]);
  return { status: 200, json: viewOf(booking, host.name, open ? found : null, nowOf(d)) };
}

/** Calls a booking off: the time is free again, the follow-up goes, the lead's timeline and the people concerned are told. */
async function cancelBooking(d: BookingDeps, booking: StoredBooking, by: "booker" | "host", actorId: string | null): Promise<BookingResult> {
  const now = nowOf(d);
  const found = booking.pageId ? await d.store.pageById(booking.pageId) : null;
  // Cancelling never depends on the page: a meeting booked before the page was switched off, or Booking was closed
  // for its person, can still be called off. Only the way to a new time (the page's link) is left out then.
  const [host, open] = await Promise.all([hostNameOf(d, booking), takesBookings(d, found, booking.userId)]);
  const pageToBookOn = open ? found : null;
  // Cancelled already: the same answer, and nothing is done twice.
  if (booking.status === "cancelled") {
    const same: ChangeReply = { ok: true, emailed: false, booking: viewOf(booking, host.name, pageToBookOn, now) };
    return { status: 200, json: same };
  }
  if (Date.parse(booking.startsAt) <= now.getTime()) throw new AppError(TOO_LATE_MESSAGE, 409);

  await d.store.changeBooking(booking.id, { status: "cancelled", cancelledAt: now.toISOString(), cancelledBy: by, sequence: booking.sequence + 1 });
  const after: StoredBooking = { ...booking, status: "cancelled", sequence: booking.sequence + 1 };
  const when = rangeWords(Date.parse(booking.startsAt), Math.round((Date.parse(booking.endsAt) - Date.parse(booking.startsAt)) / MINUTE), found?.timeZone ?? "UTC");
  const taskId = booking.taskId;
  if (taskId) await step("follow-up", () => d.store.removeFollowUp(taskId));
  // The video call goes with it: the meeting comes off the lists and its short link stops working.
  const meetingId = booking.meetingId;
  if (meetingId) await step("meeting", () => d.store.cancelMeeting(meetingId));
  const leadId = booking.contactId;
  if (leadId) {
    await step("timeline", () =>
      d.store.activity(
        { id: leadId, organizationId: booking.organizationId, workspaceId: booking.workspaceId },
        by === "booker" ? `${booking.name} cancelled the meeting “${booking.title}”, ${when}.` : `The meeting “${booking.title}”, ${when}, was cancelled from the CRM.`,
        booking.id,
      ),
    );
  }
  // The person is told, unless they are the one who did it.
  if (actorId !== booking.userId) {
    await step("notice", () =>
      d.store.notify(
        [booking.userId], "Booking cancelled",
        by === "booker" ? `${booking.name} cancelled “${booking.title}”, ${when}.` : `“${booking.title}” with ${booking.name}, ${when}, was cancelled.`,
        leadId ? `/crm/contacts/${leadId}` : HOST_MEETINGS_PATH,
      ),
    );
  }
  await record(d, after, "cancelled", by === "booker" ? { kind: "booker" } : actorId ? { kind: "member", id: actorId } : { kind: "system" }, { startsAt: booking.startsAt, by });
  const mailed = await sendEmails(d, "cancelled", after, found, host, { leadId, cancelledBy: by, tellHost: actorId !== booking.userId, now });
  const reply: ChangeReply = { ok: true, emailed: mailed.booker, booking: viewOf(after, host.name, pageToBookOn, now) };
  return { status: 200, json: reply };
}

async function cancel(d: BookingDeps, r: BookingCall): Promise<BookingResult> {
  await limit(d, `change:${r.senderHash}`, CHANGES_PER_SENDER, SENDER_WINDOW_MINUTES);
  return cancelBooking(d, await bookingOf(d, r.token), "booker", null);
}

async function hostCancel(d: BookingDeps, r: BookingCall): Promise<BookingResult> {
  if (!r.userId) return { status: 401, json: { error: "Please sign in again." } };
  const id = typeof r.body.id === "string" ? r.body.id.slice(0, 64) : "";
  const booking = id ? await d.store.bookingById(id) : null;
  if (!booking) throw new AppError(BOOKING_GONE_MESSAGE, 404);
  // The person the meeting is with, or the owner and admins of the organisation.
  if (booking.userId !== r.userId && !(await d.store.admins(booking.organizationId)).includes(r.userId)) throw new AppError(NOT_YOURS_MESSAGE, 403);
  return cancelBooking(d, booking, "host", r.userId);
}

async function move(d: BookingDeps, r: BookingCall): Promise<BookingResult> {
  await limit(d, `change:${r.senderHash}`, CHANGES_PER_SENDER, SENDER_WINDOW_MINUTES);
  const booking = await bookingOf(d, r.token);
  const now = nowOf(d);
  if (booking.status !== "booked" || Date.parse(booking.startsAt) <= now.getTime()) throw new AppError(TOO_LATE_MESSAGE, 409);
  const found = booking.pageId ? await d.store.pageById(booking.pageId) : null;
  // Another time can only be picked on a page that still takes bookings: switched on, and its person still has Booking.
  // The meeting itself stays as it is, and can still be cancelled. The same sentence whatever the reason.
  if (!found || !(await takesBookings(d, found, booking.userId))) throw new AppError(MOVE_CLOSED_MESSAGE, 404);
  const start = startOf(r.body.start);
  if (!slotIsFree(rulesOf(found), await busyFor(d, found, now, booking.id), now, start)) throw new AppError(SLOT_NOT_FREE_MESSAGE, 409);

  const startsAt = new Date(start).toISOString();
  const endsAt = new Date(start + found.durationMinutes * MINUTE).toISOString();
  const zone = isTimeZone(r.body.timeZone) ? r.body.timeZone : booking.timeZone;
  // When it got this time is kept: the reminders of the new time are planned from it.
  const changed = await d.store.changeBooking(booking.id, { startsAt, endsAt, timeZone: zone, sequence: booking.sequence + 1, movedAt: now.toISOString() });
  if (changed === "taken") throw new AppError(SLOT_TAKEN_MESSAGE, 409);

  const after: StoredBooking = { ...booking, startsAt, endsAt, timeZone: zone, sequence: booking.sequence + 1 };
  const host = await hostNameOf(d, booking);
  const when = rangeWords(start, found.durationMinutes, found.timeZone);
  const taskId = booking.taskId;
  if (taskId) await step("follow-up", () => d.store.moveFollowUp(taskId, startsAt));
  // A video call keeps its room. Its link is signed again, because a link runs out a day after the meeting starts.
  const roomName = booking.roomName;
  const sign = d.video;
  if (booking.locationKind === "video" && roomName && sign) {
    await step("video call", async () => {
      const long = joinUrl(sign({ room: roomName, exp: inviteExpiry(start), label: inviteLabel(booking.title), inviterName: oneLine(host.name, 100) || "A teammate" }));
      const meetingId = booking.meetingId;
      const moved = meetingId ? await step("meeting", () => d.store.moveMeeting(meetingId, startsAt, long)) : null;
      const link = shortJoinUrl(moved?.shortCode) ?? long;
      after.joinUrl = isJoinLink(link) ? link : null;
      if (after.joinUrl !== booking.joinUrl) await d.store.changeBooking(booking.id, { joinUrl: after.joinUrl });
    });
  }
  const leadId = booking.contactId;
  if (leadId) {
    await step("timeline", () =>
      d.store.activity({ id: leadId, organizationId: booking.organizationId, workspaceId: booking.workspaceId }, `${booking.name} moved the meeting “${booking.title}” to ${when}.`, booking.id),
    );
  }
  await step("notice", () =>
    d.store.notify(
      [booking.userId], "Booking moved", `${booking.name} moved “${booking.title}” to ${when}.`,
      booking.roomName ? hostBookingPath(booking.id) : leadId ? `/crm/contacts/${leadId}` : HOST_MEETINGS_PATH,
    ),
  );
  await record(d, after, "moved", { kind: "booker" }, { from: booking.startsAt, to: startsAt });
  const mailed = await sendEmails(d, "moved", after, found, host, { token: r.token, leadId, now });
  const reply: ChangeReply = { ok: true, emailed: mailed.booker, booking: viewOf(after, host.name, found, now) };
  return { status: 200, json: reply };
}

/** What the set-up page may offer on this server. Asked signed in; it says nothing about anybody's page. */
async function hostOptions(d: BookingDeps, r: BookingCall): Promise<BookingResult> {
  if (!r.userId) return { status: 401, json: { error: "Please sign in again." } };
  const options: HostOptions = { video: Boolean(d.video) };
  return { status: 200, json: options };
}

const ACTIONS: Record<string, { method: "GET" | "POST"; run: (d: BookingDeps, r: BookingCall) => Promise<BookingResult> }> = {
  page: { method: "GET", run: page },
  book: { method: "POST", run: book },
  manage: { method: "GET", run: manage },
  move: { method: "POST", run: move },
  cancel: { method: "POST", run: cancel },
  "host-cancel": { method: "POST", run: hostCancel },
  "host-options": { method: "GET", run: hostOptions },
};

/** The actions that need the signed-in account. */
export const needsSignIn = (action: string): boolean => action === "host-cancel" || action === "host-options";

export async function route(d: BookingDeps, r: BookingCall): Promise<BookingResult> {
  const action = Object.prototype.hasOwnProperty.call(ACTIONS, r.action) ? ACTIONS[r.action] : null;
  if (!action) return { status: 404, json: { error: "Not found" } };
  if (r.method !== action.method) return { status: 405, json: { error: "Method not allowed" } };
  try {
    return await action.run(d, r);
  } catch (e) {
    if (e instanceof AppError) return { status: e.status, json: { error: e.message } };
    throw e;
  }
}
