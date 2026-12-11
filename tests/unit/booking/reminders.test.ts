// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { hostReminderText, reminderHtml, reminderSubject, reminderText } from "../../../api/_booking/email";
import { BOOKING_REMINDER_PURPOSE, REMINDERS_PER_RUN, reminderLinks, runReminders, type ReminderDeps } from "../../../api/_booking/reminders";
import { BOOKING_NOTE_PURPOSE, route, tokenHash, type BookingDeps, type BookingMail } from "../../../api/_booking/router";
import { MAX_REMINDER_ATTEMPTS, type ReminderRow } from "../../../api/_booking/shared/reminders";
import { DEFAULT_FORM } from "../../../api/_booking/shared/types";
import type { BookingEvent, BookingStore, ReminderBooking, ReminderStore, StoredPage } from "../../../api/_booking/store";
import { BOOKING_CRON_ACTION, leadFormHandler } from "../../../api/lead-form";

/**
 * The reminders before a booked meeting: who gets what and when, that nothing
 * is ever sent twice, and that the timer's door opens for the scheduler only.
 * Nothing here touches the network.
 */

const ORG = "0b000000-0000-4000-8000-000000000001";
const WS = "0a000000-0000-4000-8000-000000000001";
const PAGE = "0d000000-0000-4000-8000-000000000001";
const SAM = "0c000000-0000-4000-8000-000000000001";
// A meeting on Wednesday 16 December 2026, 10:00 in London; booked days before.
const START = "2026-12-16T10:00:00.000Z";
const END = "2026-12-16T10:30:00.000Z";
const DAY_BEFORE = new Date("2026-12-15T10:02:00Z");
const HOUR_BEFORE = new Date("2026-12-16T09:03:00Z");
const SECRET = "the-scheduler-secret-of-this-server";

const weekdays = Array.from({ length: 7 }, (_, d) => (d >= 1 && d <= 5 ? [{ from: "09:00", to: "17:00" }] : []));

const page = (over: Partial<StoredPage> = {}): StoredPage => ({
  id: PAGE, organizationId: ORG, workspaceId: WS, userId: SAM, slug: "sam-harbour", enabled: true, title: "Intro call", intro: "",
  durationMinutes: 30, timeZone: "Europe/London", hours: weekdays, bufferMinutes: 0, noticeMinutes: 60, maxDays: 14, stepMinutes: null, dailyMax: null,
  daysOff: [], extraDays: [], form: DEFAULT_FORM, locationKind: "phone", locationDetail: "", confirmEmail: false, notifyEmail: true, sendReminders: true, ...over,
});

const booking = (over: Partial<ReminderBooking> = {}): ReminderBooking => ({
  id: "booking-1", pageId: PAGE, organizationId: ORG, workspaceId: WS, userId: SAM, contactId: "lead-1", taskId: null, title: "Intro call",
  startsAt: START, endsAt: END, name: "Elena Rossi", email: "elena@harbourdental.example", phone: "+44 20 7946 0000", answers: [], timeZone: "Europe/Rome",
  locationKind: "phone", locationDetail: "", meetingId: null, roomName: null, joinUrl: null, status: "booked", sequence: 0,
  setAt: "2026-12-10T09:00:00.000Z", remindTokenHash: null, ...over,
});

function world(over: { page?: Partial<StoredPage>; bookings?: ReminderBooking[] } = {}) {
  const state = {
    page: page(over.page) as StoredPage | null,
    bookings: over.bookings ?? [booking()],
    now: DAY_BEFORE,
    rows: [] as ReminderRow[],
    /** False: the database cannot keep reminders yet (migration 284 not run). */
    ready: true,
    mails: [] as BookingMail[],
    notices: [] as Array<{ to: string[]; title: string; message: string; link: string }>,
    events: [] as BookingEvent[],
    suppressed: new Set<string>(),
    gone: new Set<string>(),
    /** Addresses a send fails for. */
    mailFails: new Set<string>(),
    hashes: new Map<string, string>(),
    elapsed: 0,
  };
  const never = async (): Promise<never> => { throw new Error("not used by the reminder run"); };
  const store: BookingStore & ReminderStore = {
    pageBySlug: never, insertBooking: never, bookingByToken: never, bookingById: never, changeBooking: never, leadByEmail: never, insertLead: never,
    addMeeting: never, moveMeeting: never, cancelMeeting: never, activity: never, addFollowUp: never, moveFollowUp: never, removeFollowUp: never, admins: never, busy: never,
    pageById: async (id) => (state.page && state.page.id === id ? state.page : null),
    host: async () => ({ name: "Sam Carter", email: "sam@harbourdental.example" }),
    workspaceName: async () => "Harbour Dental",
    notify: async (to, title, message, link) => void state.notices.push({ to, title, message, link }),
    suppressed: async (_org, email) => state.suppressed.has(email),
    doNotContact: async (_org, email) => state.gone.has(email),
    logEvent: async (e) => void state.events.push(e),
    bookingsToRemind: async (from, to) =>
      state.bookings.filter((b) => b.status === "booked" && b.startsAt > from && b.startsAt <= to).sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map((b) => ({ ...b })),
    remindersFor: async (ids) => (state.ready ? state.rows.filter((r) => ids.includes(r.bookingId)).map((r) => ({ ...r })) : null),
    claimReminder: async (r, now) => {
      // The database lets one row exist for a meeting, its time, the reminder and the reader.
      if (state.rows.some((x) => x.bookingId === r.bookingId && x.kind === r.kind && x.to === r.to && x.startsAt === r.startsAt)) return null;
      const id = `reminder-${state.rows.length + 1}`;
      state.rows.push({ id, ...r, status: "claimed", attempts: 1, claimedAt: now });
      return id;
    },
    reclaimReminder: async (row, now) => {
      const mine = state.rows.find((x) => x.id === row.id && x.status === row.status && x.attempts === row.attempts);
      if (!mine) return false;
      Object.assign(mine, { status: "claimed", attempts: mine.attempts + 1, claimedAt: now });
      return true;
    },
    finishReminder: async (id, status) => void Object.assign(state.rows.find((x) => x.id === id) ?? {}, { status }),
    setRemindToken: async (id, hash) => void state.hashes.set(id, hash),
  };
  const deps: ReminderDeps = {
    store,
    site: "https://taskcalendar.co.uk",
    now: () => state.now,
    mail: async (_from, mail) => {
      if (state.mailFails.has(mail.to)) throw new Error(`smtp refused ${mail.to}`);
      state.mails.push(mail);
    },
    linkToken: reminderLinks(SECRET),
    elapsed: () => state.elapsed,
  };
  const run = () => runReminders(deps);
  const toBooker = () => state.mails.filter((m) => m.to === "elena@harbourdental.example");
  const toHost = () => state.mails.filter((m) => m.to === "sam@harbourdental.example");
  return { state, deps, store, run, toBooker, toHost };
}

describe("a day before the meeting", () => {
  it("emails the person who booked, tells the person the meeting is with in the app, and emails them too when they asked for emails", async () => {
    const w = world();
    expect(await w.run()).toEqual({ sent: 3, failed: 0, skipped: 0 });
    expect(w.toBooker()).toHaveLength(1);
    expect(w.toHost()).toHaveLength(1);
    expect(w.state.notices).toHaveLength(1);
    // The notice leads to the list of booked meetings: it is open for everybody who has Booking.
    expect(w.state.notices[0]).toMatchObject({ to: [SAM], title: "Reminder: meeting with Elena Rossi", link: "/booking?tab=meetings" });
    expect(w.state.notices[0].message).toContain("is in about a day");
  });

  it("gives the booker the time in their own time zone, the way in, and a private link that opens their booking", async () => {
    const w = world();
    await w.run();
    const mail = w.toBooker()[0];
    expect(mail.purpose).toBe(BOOKING_REMINDER_PURPOSE);
    expect(mail.lead).toBe(true);
    expect(mail.subject).toBe("Reminder: Intro call with Sam Carter, Wednesday 16 December 2026 · 11:00 – 11:30 (Europe/Rome)");
    expect(mail.text).toContain("Hi Elena,");
    expect(mail.text).toContain("A reminder: your meeting with Sam Carter is in about a day.");
    expect(mail.text).toContain("11:00 – 11:30 (Europe/Rome)");
    expect(mail.text).toContain("Sam Carter will ring you on +44 20 7946 0000");
    // No calendar file a second time.
    expect(mail.calendar).toBeUndefined();
    expect(mail.text).not.toMatch(/calendar file/i);
    const link = /https:\/\/taskcalendar\.co\.uk\/booked\/([A-Za-z0-9_-]{20,200})/.exec(mail.text);
    expect(link).not.toBeNull();
    // Only the link's fingerprint is kept, on the booking: the link itself is nowhere.
    expect(w.state.hashes.get("booking-1")).toBe(tokenHash(link![1]));
    expect(mail.html).toContain(`href="https://taskcalendar.co.uk/booked/${link![1]}"`);
  });

  it("gives the person the meeting is with the time in their own zone, and the booker's details", async () => {
    const w = world();
    await w.run();
    const mail = w.toHost()[0];
    expect(mail.subject).toBe("Reminder: Elena Rossi, Wednesday 16 December 2026 · 10:00 – 10:30 (Europe/London)");
    expect(mail.text).toContain("A reminder: your meeting with Elena Rossi is in about a day.");
    expect(mail.text).toContain("Email: elena@harbourdental.example");
    expect(mail.text).toContain("Open the lead: https://taskcalendar.co.uk/crm/contacts/lead-1");
    // A stranger's words stay plain text there.
    expect(mail.html).toBeUndefined();
    expect(mail.lead).toBe(false);
    // A note to a colleague, like the one about a new booking: it does not carry the company's signature.
    expect(mail.purpose).toBe(BOOKING_NOTE_PURPOSE);
  });

  it("sends nothing a second time, however often the timer runs", async () => {
    const w = world();
    await w.run();
    for (let i = 0; i < 5; i++) {
      w.state.now = new Date(w.state.now.getTime() + 5 * 60_000);
      expect(await w.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    }
    expect(w.state.mails).toHaveLength(2);
    expect(w.state.notices).toHaveLength(1);
  });

  it("is not sent before its time, and not for a meeting booked less than about a day ahead", async () => {
    const early = world();
    early.state.now = new Date("2026-12-15T09:55:00Z");
    expect(await early.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    const late = world({ bookings: [booking({ setAt: "2026-12-15T09:45:00.000Z" })] });
    expect(await late.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(late.state.rows).toEqual([]);
  });
});

describe("an hour before the meeting", () => {
  it("reminds everybody once more, and says how soon it is", async () => {
    const w = world();
    await w.run();
    w.state.now = HOUR_BEFORE;
    expect(await w.run()).toEqual({ sent: 3, failed: 0, skipped: 0 });
    expect(w.toBooker()).toHaveLength(2);
    expect(w.toBooker()[1].text).toContain("starts in about an hour");
    expect(w.state.notices[1].message).toContain("starts in about an hour");
    // The same private link in both reminders: the first one keeps working.
    const links = w.toBooker().map((m) => /\/booked\/([A-Za-z0-9_-]+)/.exec(m.text)![1]);
    expect(links[0]).toBe(links[1]);
  });

  it("is the only reminder of a meeting booked a few hours ahead, and there is none for one booked less than an hour ahead", async () => {
    const soon = world({ bookings: [booking({ setAt: "2026-12-16T06:00:00.000Z" })] });
    soon.state.now = HOUR_BEFORE;
    expect((await soon.run()).sent).toBe(3);
    const now = world({ bookings: [booking({ setAt: "2026-12-16T09:20:00.000Z" })] });
    now.state.now = new Date("2026-12-16T09:25:00Z");
    expect(await now.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
  });

  it("puts the join link of a video call in the booker's reminder, and sends the person to the booking in the app", async () => {
    const w = world({ bookings: [booking({ locationKind: "video", roomName: `crm:${WS}:room-1`, joinUrl: "https://taskcalendar.co.uk/m/abc-defg-hij", meetingId: "meeting-1" })] });
    w.state.now = HOUR_BEFORE;
    await w.run();
    expect(w.toBooker()[0].text).toContain("Join here: https://taskcalendar.co.uk/m/abc-defg-hij");
    expect(w.toBooker()[0].html).toContain("Join the video call");
    expect(w.state.notices[0].link).toBe("/calendar?booking=booking-1");
    expect(w.state.notices[0].message).toContain("open it to join");
    expect(w.toHost()[0].text).toContain("Join the video call: https://taskcalendar.co.uk/calendar?booking=booking-1");
    // The guest's own link is theirs.
    expect(w.toHost()[0].text).not.toContain("/m/abc-defg-hij");
  });
});

describe("the person's own yes", () => {
  it("sends nothing at all when reminders are switched off on the page", async () => {
    const w = world({ page: { sendReminders: false } });
    expect(await w.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(w.state.mails).toEqual([]);
    expect(w.state.notices).toEqual([]);
  });

  it("still reminds of a meeting booked before the owner closed Booking for the person, or the page was switched off", async () => {
    // The page takes no new bookings then (router.ts). The meeting itself stays, and so do its reminders.
    const closed = world();
    closed.store.hostAccess = async () => ({ role: "member", rows: { booking: "off" } });
    expect(await closed.run()).toEqual({ sent: 3, failed: 0, skipped: 0 });
    expect(closed.toBooker()).toHaveLength(1);
    expect(closed.state.notices).toHaveLength(1);
    const left = world();
    left.store.hostAccess = async () => ({ role: null, rows: {} });
    expect((await left.run()).sent).toBe(3);
    const off = world({ page: { enabled: false } });
    expect((await off.run()).sent).toBe(3);
  });

  it("reminds the booker whatever the confirmation switch says: the reminder switch is its own yes", async () => {
    const w = world({ page: { confirmEmail: false } });
    await w.run();
    expect(w.toBooker()).toHaveLength(1);
  });

  it("tells the person in the app only, when they did not ask for emails", async () => {
    const w = world({ page: { notifyEmail: false } });
    expect(await w.run()).toEqual({ sent: 2, failed: 0, skipped: 1 });
    expect(w.toHost()).toEqual([]);
    expect(w.state.notices).toHaveLength(1);
  });

  it("never writes to an address that asked for no more email, or that asked to be deleted", async () => {
    const stopped = world();
    stopped.state.suppressed.add("elena@harbourdental.example");
    expect(await stopped.run()).toEqual({ sent: 2, failed: 0, skipped: 1 });
    expect(stopped.toBooker()).toEqual([]);
    const gone = world();
    gone.state.gone.add("elena@harbourdental.example");
    await gone.run();
    expect(gone.toBooker()).toEqual([]);
    // It is written down as left out, so it is not looked at again on every run.
    expect(gone.state.rows.find((r) => r.to === "booker")?.status).toBe("skipped");
  });

  it("sends nothing for a meeting whose page is gone", async () => {
    const w = world();
    w.state.page = null;
    expect(await w.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
  });
});

describe("a meeting that changes", () => {
  it("is not reminded once it was cancelled", async () => {
    const w = world({ bookings: [booking({ status: "cancelled" })] });
    expect(await w.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
  });

  it("gets reminders of its own for the new time when it was moved, also after one went for the old time", async () => {
    const w = world();
    await w.run();
    expect(w.toBooker()).toHaveLength(1);
    // Moved to two days later, right after the first reminder.
    Object.assign(w.state.bookings[0], { startsAt: "2026-12-18T10:00:00.000Z", endsAt: "2026-12-18T10:30:00.000Z", setAt: "2026-12-15T10:30:00.000Z" });
    w.state.now = new Date("2026-12-16T09:03:00Z");
    // Nothing for the old time any more.
    expect(await w.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    w.state.now = new Date("2026-12-17T10:01:00Z");
    expect((await w.run()).sent).toBe(3);
    expect(w.toBooker()[1].subject).toContain("Friday 18 December 2026");
  });

  it("gets no reminder a day before when it was moved to a time less than a day ahead", async () => {
    const w = world({ bookings: [booking({ setAt: "2026-12-15T12:00:00.000Z" })] });
    w.state.now = new Date("2026-12-15T12:05:00Z");
    expect(await w.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    w.state.now = HOUR_BEFORE;
    expect((await w.run()).sent).toBe(3);
  });
});

describe("a reminder that cannot be sent", () => {
  it("is tried again by later runs, three times in all, and then written on the Activity tab", async () => {
    const w = world();
    w.state.mailFails.add("elena@harbourdental.example");
    expect(await w.run()).toEqual({ sent: 2, failed: 1, skipped: 0 });
    expect(w.state.rows.find((r) => r.to === "booker")).toMatchObject({ status: "failed", attempts: 1 });
    w.state.now = new Date(w.state.now.getTime() + 5 * 60_000);
    expect(await w.run()).toEqual({ sent: 0, failed: 1, skipped: 0 });
    expect(w.state.events.filter((e) => e.kind === "reminder_failed")).toEqual([]);
    w.state.now = new Date(w.state.now.getTime() + 5 * 60_000);
    expect(await w.run()).toEqual({ sent: 0, failed: 1, skipped: 0 });
    expect(w.state.rows.find((r) => r.to === "booker")?.attempts).toBe(MAX_REMINDER_ATTEMPTS);
    const failed = w.state.events.filter((e) => e.kind === "reminder_failed");
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ bookingId: "booking-1", userId: SAM, actor: { kind: "system" }, detail: { when: "day", to: ["booker"] } });
    // And then it is left alone.
    w.state.now = new Date(w.state.now.getTime() + 5 * 60_000);
    expect(await w.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    // The others had theirs once.
    expect(w.toHost()).toHaveLength(1);
    expect(w.state.notices).toHaveLength(1);
  });

  it("goes out on a later try when the mail works again", async () => {
    const w = world();
    w.state.mailFails.add("elena@harbourdental.example");
    await w.run();
    w.state.mailFails.clear();
    w.state.now = new Date(w.state.now.getTime() + 5 * 60_000);
    expect(await w.run()).toEqual({ sent: 1, failed: 0, skipped: 0 });
    expect(w.toBooker()).toHaveLength(1);
  });

  it("never puts an address into the log of what went wrong", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const w = world();
      w.state.mailFails.add("elena@harbourdental.example");
      await w.run();
      expect(JSON.stringify(said.mock.calls)).not.toContain("elena@");
    } finally {
      said.mockRestore();
    }
  });
});

describe("two runs at once, and many meetings", () => {
  it("never both send the same reminder: the row is taken first", async () => {
    const w = world();
    const [a, b] = await Promise.all([w.run(), w.run()]);
    expect(a.sent + b.sent).toBe(3);
    expect(w.state.mails).toHaveLength(2);
    expect(w.state.notices).toHaveLength(1);
  });

  it("sends a small batch in one run and the rest in the next", async () => {
    const many = Array.from({ length: 12 }, (_, i) => booking({ id: `booking-${i + 1}`, email: `guest${i + 1}@harbourdental.example`, startsAt: `2026-12-16T10:${String(i).padStart(2, "0")}:00.000Z` }));
    const w = world({ bookings: many });
    // A day before the last of them: all twelve are due.
    w.state.now = new Date("2026-12-15T10:15:00Z");
    const first = await w.run();
    expect(first.sent).toBe(REMINDERS_PER_RUN);
    w.state.now = new Date(w.state.now.getTime() + 5 * 60_000);
    const second = await w.run();
    expect(first.sent + second.sent).toBe(36);
    expect(new Set(w.state.mails.filter((m) => m.lead).map((m) => m.to)).size).toBe(12);
    expect(w.state.mails.filter((m) => m.lead)).toHaveLength(12);
  });

  it("starts nothing new once the run has used its time", async () => {
    const w = world();
    w.state.elapsed = 50_000;
    expect(await w.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(w.state.rows).toEqual([]);
  });
});

describe("before the database can keep reminders", () => {
  it("sends nothing, so nothing can be sent twice", async () => {
    const w = world();
    w.state.ready = false;
    expect(await w.run()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(w.state.mails).toEqual([]);
    expect(w.state.notices).toEqual([]);
  });
});

describe("what is written on the Activity tab", () => {
  it("is one line for a reminder, with who was reached, and no words of the booker", async () => {
    const w = world();
    await w.run();
    expect(w.state.events).toHaveLength(1);
    expect(w.state.events[0]).toMatchObject({
      organizationId: ORG, workspaceId: WS, userId: SAM, pageId: PAGE, bookingId: "booking-1", kind: "reminder_sent", actor: { kind: "system" },
      detail: { when: "day", to: ["booker", "host", "host_email"], startsAt: START },
    });
    expect(JSON.stringify(w.state.events)).not.toMatch(/Elena|elena@/);
  });
});

describe("the words of a reminder", () => {
  const words = { hostName: "Sam Carter", bookerName: "elena rossi", title: "Intro call", when: "Wednesday 16 December 2026 · 11:00 – 11:30 (Europe/Rome)", where: "Where: a phone call. Sam Carter will ring you.", soon: "starts in about an hour" };

  it("are plain and short, with the private link when there is one", () => {
    expect(reminderSubject(words)).toBe("Reminder: Intro call with Sam Carter, Wednesday 16 December 2026 · 11:00 – 11:30 (Europe/Rome)");
    const text = reminderText(words, "https://taskcalendar.co.uk/booked/abc");
    expect(text.split("\n")[0]).toBe("Hi Elena,");
    expect(text).toContain("Need another time? Change or cancel here: https://taskcalendar.co.uk/booked/abc");
    expect(reminderText(words, null)).not.toContain("Change or cancel");
  });

  it("keep a stranger's words as words in the page version", () => {
    const html = reminderHtml({ ...words, bookerName: "<script>alert(1)</script>", title: "<b>Intro</b>" }, null);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>Intro</b>");
    expect(html).toContain("&lt;b&gt;Intro&lt;/b&gt;");
  });

  it("give the person the booker's answers too", () => {
    const text = hostReminderText({ ...words, bookerName: "Elena Rossi", bookerEmail: "elena@harbourdental.example", bookerPhone: null, answers: [{ question: "Company", answer: "Harbour Dental" }], leadUrl: null });
    expect(text).toContain("Their answers");
    expect(text).toContain("Harbour Dental");
  });
});

describe("the private link of a reminder", () => {
  it("is the same for one booking every time, different for another, and never made without a secret", () => {
    const make = reminderLinks(SECRET)!;
    expect(make("booking-1")).toBe(make("booking-1"));
    expect(make("booking-1")).not.toBe(make("booking-2"));
    expect(make("booking-1")).toMatch(/^[A-Za-z0-9_-]{20,200}$/);
    expect(reminderLinks("another-secret-of-this-server")!("booking-1")).not.toBe(make("booking-1"));
    expect(reminderLinks(undefined)).toBeNull();
    expect(reminderLinks("short")).toBeNull();
  });

  it("goes without the link when the server has no secret for it", async () => {
    const w = world();
    w.deps.linkToken = null;
    await w.run();
    expect(w.toBooker()[0].text).not.toContain("/booked/");
    expect(w.state.hashes.size).toBe(0);
  });
});

describe("the timer's door: /api/lead-form?booking=ops/run", () => {
  const req = (over: Record<string, unknown>) => ({ method: "GET", headers: {}, query: { booking: BOOKING_CRON_ACTION }, body: undefined, ...over }) as never;
  const res = () => {
    const out = { status: 0, body: undefined as unknown };
    const r = { setHeader: () => undefined, status: (s: number) => ((out.status = s), r), json: (b: unknown) => void (out.body = b), end: () => undefined };
    return { out, r: r as never };
  };
  const handlerWith = (run: () => Promise<{ sent: number; failed: number; skipped: number }>, cronSecret: () => string | undefined = () => SECRET) => {
    const routed = vi.fn(async () => ({ status: 200, json: {} }));
    const handler = leadFormHandler({
      route: async () => ({ status: 200, json: {} }),
      build: () => ({ store: {} as never }),
      booking: { route: routed, build: () => ({}) as never, signedIn: async () => null, reminders: { deps: () => ({}) as never, run }, cronSecret },
    });
    return { handler, routed };
  };

  it("runs for the scheduler, and answers with three counts only", async () => {
    const run = vi.fn(async () => ({ sent: 2, failed: 1, skipped: 0 }));
    const { handler, routed } = handlerWith(run);
    const a = res();
    await handler(req({ headers: { authorization: `Bearer ${SECRET}` } }), a.r);
    expect(a.out).toEqual({ status: 200, body: { ok: true, sent: 2, failed: 1, skipped: 0 } });
    expect(run).toHaveBeenCalledTimes(1);
    // It is not one of the page's actions.
    expect(routed).not.toHaveBeenCalled();
  });

  it("refuses everybody else: no secret, a wrong one, a visitor's sign-in", async () => {
    const run = vi.fn(async () => ({ sent: 0, failed: 0, skipped: 0 }));
    const { handler } = handlerWith(run);
    for (const headers of [{}, { authorization: "Bearer wrong" }, { authorization: SECRET }, { authorization: `Basic ${SECRET}` }]) {
      const a = res();
      await handler(req({ headers }), a.r);
      expect(a.out.status).toBe(403);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("does nothing on a server that has no scheduler secret", async () => {
    const run = vi.fn(async () => ({ sent: 0, failed: 0, skipped: 0 }));
    const { handler } = handlerWith(run, () => undefined);
    const a = res();
    await handler(req({ headers: { authorization: "Bearer " } }), a.r);
    expect(a.out.status).toBe(503);
    expect(run).not.toHaveBeenCalled();
  });

  it("never says what went wrong inside", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { handler } = handlerWith(async () => { throw new Error('relation "crm_booking_reminders" does not exist'); });
      const a = res();
      await handler(req({ headers: { authorization: `Bearer ${SECRET}` } }), a.r);
      expect(a.out.status).toBe(500);
      expect(JSON.stringify(a.out.body)).not.toContain("crm_booking_reminders");
    } finally {
      said.mockRestore();
    }
  });

  it("cannot be reached as an action of the page", async () => {
    const deps = { store: {} as never, spend: async () => true, mail: null, site: "https://taskcalendar.co.uk" } as BookingDeps;
    expect((await route(deps, { method: "GET", action: BOOKING_CRON_ACTION, slug: "", token: "", body: {}, senderHash: "x" })).status).toBe(404);
  });

  it("is called every five minutes", () => {
    const v = JSON.parse(readFileSync(resolve(process.cwd(), "vercel.json"), "utf8"));
    expect(v.crons).toContainEqual({ path: "/api/lead-form?booking=ops/run", schedule: "*/5 * * * *" });
    // No new function: every function slot is in use.
    expect(Object.keys(v.functions)).toContain("api/lead-form.ts");
  });
});
