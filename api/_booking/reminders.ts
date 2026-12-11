import { createHmac } from "node:crypto";
import { hostReminderSubject, hostReminderText, oneLine, reminderHtml, reminderSubject, reminderText, type ReminderWords } from "./email.js";
import { BOOKING_NOTE_PURPOSE, hostNameOf, meetingLinkOf, tokenHash, whereWords, type BookingDeps } from "./router.js";
import {
  MAX_REMINDER_ATTEMPTS, REMINDER_LOOK_AHEAD_MS, reminderJobs, remindersDue, soonWords, type ReminderJob, type ReminderTo,
} from "./shared/reminders.js";
import { rangeWords } from "./shared/slots.js";
import { HOST_MEETINGS_PATH, NAME_MAX, hostBookingPath, managePath } from "./shared/types.js";
import type { BookingStore, ReminderBooking, ReminderStore, StoredPage } from "./store.js";

/**
 * Reminders before a booked meeting, sent by a timer every five minutes
 * (/api/lead-form?booking=ops/run, the scheduler only).
 *
 * One a day before and one an hour before (when each is due: shared/reminders).
 * Each goes
 *   - to the person who booked, by email: the time in their own time zone,
 *     the way in, and their private link to move or cancel;
 *   - to the person the meeting is with, as a notice in the app;
 *   - to that person by email too, when "Email me when somebody books" is on.
 *
 * The page's own switch "Send reminders before the meeting" is the yes for
 * all of it: off, nothing goes. An address that asked for no more email, or
 * asked to be deleted, is never written to.
 *
 * Exactly once: each reminder (meeting, its time, which one, to whom) is
 * first written down, and the database lets only one such row exist. Only the
 * run that wrote it sends it. A send that fails is tried again by a later
 * run, three times in all, and then written on the Activity tab. A meeting
 * that was cancelled is not read at all; one that was moved has reminders of
 * its own for the new time.
 */

export const BOOKING_REMINDER_PURPOSE = "booking-reminder";
/** The most reminders one run sends: the rest wait five minutes for the next. */
export const REMINDERS_PER_RUN = 20;
/** The most meetings one run looks at. */
export const BOOKINGS_PER_RUN = 300;
/** A run starts no new send after this long: the function it runs in has a minute. */
export const RUN_BUDGET_MS = 40_000;
const MINUTE = 60_000;

export type ReminderDeps = Pick<BookingDeps, "mail" | "site" | "now"> & {
  store: BookingStore & ReminderStore;
  /**
   * The private link a reminder carries for one booking. The link of the
   * confirmation cannot be sent again: only its fingerprint was kept. So a
   * reminder has a second link, made from a secret of the server each time
   * (never kept), and only its fingerprint is written to the booking. Null or
   * left out: reminders go without the link.
   */
  linkToken?: ((bookingId: string) => string) | null;
  /** How long this run has been going, in milliseconds. */
  elapsed?: () => number;
};

export type ReminderRun = { sent: number; failed: number; skipped: number };

/**
 * The maker of reminder links for this secret, or null without one. The same
 * booking always gets the same link, so the day's and the hour's reminder
 * both keep working.
 */
export const reminderLinks = (secret: unknown): ((bookingId: string) => string) | null =>
  typeof secret === "string" && secret.trim().length >= 16
    ? (bookingId) => createHmac("sha256", Buffer.from(secret, "utf8")).update(`booking-manage:${bookingId}`, "utf8").digest("base64url")
    : null;

/** A short word for what went wrong, for the row. Never the text of the failure: it can carry an address. */
const problemOf = (e: unknown): string => (e instanceof Error ? e.name : "error").slice(0, 60);

type Sent = "sent" | "skipped";

async function sendOne(
  d: ReminderDeps, b: ReminderBooking, page: StoredPage, to: ReminderTo, now: Date, host: { name: string; email: string | null }, workspaceName: string,
): Promise<Sent> {
  const start = Date.parse(b.startsAt);
  const minutes = Math.round((Date.parse(b.endsAt) - start) / MINUTE);
  const title = oneLine(b.title, 80);
  const soon = soonWords(start - now.getTime());
  const where = whereWords(b, host.name);
  const from = { workspaceId: b.workspaceId, workspaceName, userId: b.userId };
  const hostLink = b.locationKind === "video" && b.roomName ? hostBookingPath(b.id) : null;

  if (to === "host") {
    await d.store.notify(
      [b.userId], oneLine(`Reminder: meeting with ${b.name}`, 150),
      `“${title}” ${soon}: ${rangeWords(start, minutes, page.timeZone)}.${hostLink ? " It is a video call: open it to join." : ""}`,
      // The list of booked meetings: it is open for everybody who has Booking, also without the CRM page; the lead is one press from there.
      hostLink ?? HOST_MEETINGS_PATH,
    );
    return "sent";
  }

  if (!d.mail) return "skipped";

  if (to === "host_email") {
    if (!page.notifyEmail || !host.email) return "skipped";
    const note = {
      hostName: oneLine(host.name, 120), bookerName: oneLine(b.name, NAME_MAX), title, where, soon,
      when: rangeWords(start, minutes, page.timeZone), bookerEmail: b.email, bookerPhone: b.phone, answers: b.answers,
      leadUrl: b.contactId ? `${d.site}/crm/contacts/${b.contactId}` : null,
      hostJoinUrl: hostLink ? `${d.site}${hostLink}` : null,
    };
    // The same kind of email as the note about a new booking: to a colleague, in plain text, without the company's signature.
    await d.mail(from, { to: host.email, subject: hostReminderSubject(note), text: hostReminderText(note), purpose: BOOKING_NOTE_PURPOSE, lead: false });
    return "sent";
  }

  // The person who booked. Never somebody who asked for no more email, or to be deleted.
  if (await d.store.suppressed(b.organizationId, b.email)) return "skipped";
  if (d.store.doNotContact && (await d.store.doNotContact(b.organizationId, b.email, b.phone))) return "skipped";
  let manageUrl: string | null = null;
  const token = d.linkToken ? d.linkToken(b.id) : null;
  if (token) {
    const hash = tokenHash(token);
    if (b.remindTokenHash !== hash) {
      await d.store.setRemindToken(b.id, hash);
      b.remindTokenHash = hash;
    }
    manageUrl = `${d.site}${managePath(token)}`;
  }
  const link = meetingLinkOf(b);
  // The join link of a video call is our own: it may be a button. The person's own meeting link stays words.
  const videoLink = b.locationKind === "video" ? link : null;
  const words: ReminderWords = {
    hostName: oneLine(host.name, 120), bookerName: oneLine(b.name, NAME_MAX), title, where, soon,
    // The time as the person who booked reads it: in the zone they booked in.
    when: rangeWords(start, minutes, b.timeZone), ...(videoLink ? { joinUrl: videoLink } : {}),
  };
  await d.mail(from, {
    to: b.email, subject: reminderSubject(words), text: reminderText(words, manageUrl), html: reminderHtml(words, manageUrl), purpose: BOOKING_REMINDER_PURPOSE, lead: true,
  });
  return "sent";
}

/** One run of the timer. Never throws for one meeting or one send: what failed is written down and tried again. */
export async function runReminders(d: ReminderDeps): Promise<ReminderRun> {
  const out: ReminderRun = { sent: 0, failed: 0, skipped: 0 };
  const now = d.now ? d.now() : new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const bookings = await d.store.bookingsToRemind(nowIso, new Date(nowMs + REMINDER_LOOK_AHEAD_MS).toISOString(), BOOKINGS_PER_RUN);
  // Which reminder of which meeting is due at this moment.
  const due = bookings.flatMap((b) => remindersDue(Date.parse(b.startsAt), Date.parse(b.setAt), nowMs).map((kind) => ({ b, kind })));
  if (due.length === 0) return out;
  const written = await d.store.remindersFor([...new Set(due.map((x) => x.b.id))]);
  // The database cannot keep reminders yet (migration 284): nothing is sent, so nothing can be sent twice.
  if (written === null) return out;

  const pages = new Map<string, StoredPage | null>();
  const pageOf = async (id: string | null): Promise<StoredPage | null> => {
    if (!id) return null;
    if (!pages.has(id)) pages.set(id, await d.store.pageById(id));
    return pages.get(id) ?? null;
  };

  let started = 0;
  for (const { b, kind } of due) {
    const jobs: ReminderJob[] = reminderJobs(kind, b.id, b.startsAt, written, nowMs);
    if (jobs.length === 0) continue;
    if (started >= REMINDERS_PER_RUN || (d.elapsed && d.elapsed() > RUN_BUDGET_MS)) break;
    try {
      const page = await pageOf(b.pageId);
      // The page's own switch is the yes. A page that was deleted has nobody's yes.
      if (!page || !page.sendReminders || page.userId !== b.userId) continue;
      const host = await hostNameOf(d, b);
      const workspaceName = await d.store.workspaceName(b.workspaceId).catch(() => "");
      const reached: ReminderTo[] = [];
      for (const job of jobs) {
        if (started >= REMINDERS_PER_RUN || (d.elapsed && d.elapsed() > RUN_BUDGET_MS)) break;
        // Written down first: only the run that holds the row sends.
        const id = job.again
          ? ((await d.store.reclaimReminder(job.again, nowIso)) ? job.again.id : null)
          : await d.store.claimReminder({ bookingId: b.id, kind, to: job.to, startsAt: b.startsAt }, nowIso);
        if (!id) continue;
        started += 1;
        try {
          const how = await sendOne(d, b, page, job.to, now, host, workspaceName);
          await d.store.finishReminder(id, how);
          if (how === "sent") {
            out.sent += 1;
            reached.push(job.to);
          } else {
            out.skipped += 1;
          }
        } catch (e) {
          out.failed += 1;
          const tries = (job.again?.attempts ?? 0) + 1;
          console.error("[booking] reminder not sent", problemOf(e));
          await d.store.finishReminder(id, "failed", problemOf(e)).catch(() => undefined);
          // The last try: it is written on the Activity tab, so somebody can tell them themself.
          if (tries >= MAX_REMINDER_ATTEMPTS) await log(d, b, "reminder_failed", { when: kind, to: [job.to], startsAt: b.startsAt });
        }
      }
      if (reached.length) await log(d, b, "reminder_sent", { when: kind, to: reached, startsAt: b.startsAt });
    } catch (e) {
      // One meeting that cannot be read never stops the others.
      console.error("[booking] reminder run", problemOf(e));
    }
  }
  return out;
}

async function log(d: ReminderDeps, b: ReminderBooking, kind: "reminder_sent" | "reminder_failed", detail: Record<string, string | string[]>): Promise<void> {
  if (!d.store.logEvent) return;
  try {
    await d.store.logEvent({ organizationId: b.organizationId, workspaceId: b.workspaceId, userId: b.userId, pageId: b.pageId, bookingId: b.id, kind, actor: { kind: "system" }, detail });
  } catch (e) {
    console.error("[booking] activity log", problemOf(e));
  }
}
