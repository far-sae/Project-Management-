// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { videoSigner } from "../../../api/_booking/invite";
import { BOOKS_PER_PAGE_DAY, BOOKS_PER_SENDER, needsSignIn, route, tokenHash, type BookingDeps, type BookingMail } from "../../../api/_booking/router";
import {
  ABOUT_MESSAGE, BOOKING_GONE_MESSAGE, CHOICE_MESSAGE, COMPANY_MESSAGE, DEFAULT_FORM, EMAIL_MESSAGE, MOVE_CLOSED_MESSAGE, NAME_MESSAGE, NOT_YOURS_MESSAGE, PAGE_GONE_MESSAGE, PHONE_MESSAGE,
  SLOT_NOT_FREE_MESSAGE, SLOT_TAKEN_MESSAGE, TOO_LATE_MESSAGE, TOO_LONG_MESSAGE, TOO_MANY_MESSAGE, answerNeededMessage,
  type BookReply, type BookingForm, type BookingView, type ChangeReply, type PublicPage,
} from "../../../api/_booking/shared/types";
import {
  pageFrom, slotTaken, supabaseStore, type BookingEvent, type BookingStore, type BusyTime, type NewBooking, type NewVideoMeeting, type StoredBooking, type StoredPage,
} from "../../../api/_booking/store";
import { verifyInvite } from "@/supabase-functions/_shared/callInvite.ts";
import { leadFormHandler, MAX_BODY_BYTES, MAX_BOOKING_BODY_BYTES, type LeadFormHandlerDeps } from "../../../api/lead-form";

/**
 * The booking page's server: what a visitor may read, what a booking makes in
 * the CRM, and what stops it being abused. Nothing here touches the network.
 */

const ORG = "0b000000-0000-4000-8000-000000000001";
const WS = "0a000000-0000-4000-8000-000000000001";
const PAGE = "0d000000-0000-4000-8000-000000000001";
const SAM = "0c000000-0000-4000-8000-000000000001";
const DANA = "0c000000-0000-4000-8000-000000000002";
const OWNER = "0c000000-0000-4000-8000-000000000009";
// Monday 14 December 2026, 07:00 in London.
const NOW = new Date("2026-12-14T07:00:00Z");
const NINE = "2026-12-14T09:00:00.000Z";
const TEN = "2026-12-14T10:00:00.000Z";

const weekdays = Array.from({ length: 7 }, (_, d) => (d >= 1 && d <= 5 ? [{ from: "09:00", to: "17:00" }] : []));
/** What the page asks besides the name and the email: the phone if they like, and one question of its own. */
const FORM: BookingForm = { ...DEFAULT_FORM, questions: [{ id: "talk", label: "What would you like to talk about?", kind: "long", required: false, options: [] }] };
const SECRET = "test-secret-that-is-at-least-32-bytes-long!!";

const page = (over: Partial<StoredPage> = {}): StoredPage => ({
  id: PAGE, organizationId: ORG, workspaceId: WS, userId: SAM, slug: "sam-harbour", enabled: true, title: "Intro call", intro: "A short first talk.",
  durationMinutes: 30, timeZone: "Europe/London", hours: weekdays, bufferMinutes: 0, noticeMinutes: 60, maxDays: 14,
  stepMinutes: null, dailyMax: null, daysOff: [], extraDays: [], form: FORM, locationKind: "phone", locationDetail: "", confirmEmail: false, notifyEmail: false, sendReminders: true, ...over,
});

function world(over: Partial<StoredPage> = {}) {
  const state = {
    page: page(over) as StoredPage | null,
    now: NOW,
    bookings: [] as StoredBooking[],
    hashes: new Map<string, string>(),
    busy: [] as BusyTime[],
    leads: [] as Array<{ id: string; email: string; ownerId: string | null; firstName: string; lastName: string | null; phone: string | null; source: string; workspaceId: string }>,
    activities: [] as Array<{ leadId: string; description: string }>,
    followUps: [] as Array<{ id: string; userId: string; contactId: string | null; title: string; description: string; dueAt: string }>,
    notices: [] as Array<{ to: string[]; title: string; message: string; link: string }>,
    mails: [] as BookingMail[],
    spent: [] as string[],
    over: new Set<string>(),
    suppressed: new Set<string>(),
    mailFails: false,
    leadFails: false,
    /** Addresses of people who asked to be deleted (the do-not-contact list). */
    gone: new Set<string>(),
    tokens: 0,
    companies: [] as string[],
    leadCompanies: [] as Array<string | null>,
    /** The meetings video bookings were written down as (crm_meetings). */
    meetings: [] as Array<NewVideoMeeting & { id: string; shortCode: string | null; cancelled: boolean }>,
    /** False: the database makes no short codes (migration 240 not run). */
    shortCodes: true,
    meetingFails: false,
    /** False: this server has no CALL_INVITE_SECRET. */
    video: true,
    /** What was written for the Activity tab of the Booking page. */
    events: [] as BookingEvent[],
    eventFails: false,
    /** When each booking was last moved. */
    movedAt: new Map<string, string>(),
    /** Who the page's person is in the organisation, and what the owner chose for them on the Team page. */
    access: { role: "member" as string | null, rows: {} as Record<string, string> },
    /** True: the database cannot say who has Booking right now. */
    accessFails: false,
    accessReads: 0,
  };
  const overlaps = (a: { startsAt: string; endsAt: string }, b: { startsAt: string; endsAt: string }) => a.startsAt < b.endsAt && a.endsAt > b.startsAt;
  const store: BookingStore = {
    pageBySlug: async (slug) => (state.page && state.page.slug === slug ? state.page : null),
    pageById: async (id) => (state.page && state.page.id === id ? state.page : null),
    host: async (userId) => (userId === SAM ? { name: "Sam Carter", email: "sam@harbourdental.example" } : { name: "", email: null }),
    workspaceName: async () => "Harbour Dental",
    busy: async (userId) => [
      ...state.busy,
      ...state.bookings.filter((b) => b.userId === userId && b.status === "booked").map((b) => ({ start: Date.parse(b.startsAt), end: Date.parse(b.endsAt), bookingId: b.id, booking: true })),
    ],
    insertBooking: async (b: NewBooking) => {
      if (state.bookings.some((x) => x.userId === b.userId && x.status === "booked" && overlaps(x, b))) return "taken";
      const id = `booking-${state.bookings.length + 1}`;
      const { tokenHash: hash, ...rest } = b;
      state.bookings.push({ ...rest, id, contactId: null, taskId: null, meetingId: null, roomName: null, joinUrl: null, status: "booked", sequence: 0 });
      state.hashes.set(hash, id);
      return { id };
    },
    // A copy each time, as a database gives: what is read does not change when the row does.
    bookingByToken: async (hash) => state.bookings.filter((b) => b.id === state.hashes.get(hash)).map((b) => ({ ...b }))[0] ?? null,
    bookingById: async (id) => state.bookings.filter((b) => b.id === id).map((b) => ({ ...b }))[0] ?? null,
    changeBooking: async (id, patch) => {
      const b = state.bookings.find((x) => x.id === id)!;
      const next = { ...b, ...Object.fromEntries(Object.entries(patch).filter(([k]) => k !== "cancelledAt" && k !== "cancelledBy" && k !== "movedAt")) } as StoredBooking;
      if (patch.movedAt) state.movedAt.set(id, patch.movedAt);
      if (next.status === "booked" && state.bookings.some((x) => x.id !== id && x.userId === b.userId && x.status === "booked" && overlaps(x, next))) return "taken";
      Object.assign(b, next);
      return "ok";
    },
    doNotContact: async (_org, email) => state.gone.has(email),
    leadByEmail: async (_ws, email) => state.leads.filter((l) => l.email === email).map((l) => ({ id: l.id, ownerId: l.ownerId }))[0] ?? null,
    insertLead: async (lead) => {
      if (state.leadFails) throw new Error("database down");
      const id = `lead-${state.leads.length + 1}`;
      state.leads.push({ id, email: lead.email, ownerId: lead.ownerId, firstName: lead.firstName, lastName: lead.lastName, phone: lead.phone, source: lead.source, workspaceId: lead.workspaceId });
      state.leadCompanies.push(lead.companyId);
      return id;
    },
    companyByName: async (_org, _ws, name) => {
      if (!state.companies.includes(name)) state.companies.push(name);
      return `company-${state.companies.indexOf(name) + 1}`;
    },
    addMeeting: async (m) => {
      if (state.meetingFails) throw new Error("database down");
      const id = `meeting-${state.meetings.length + 1}`;
      const shortCode = state.shortCodes ? `abc-defg-hi${"jklmnop"[state.meetings.length]}` : null;
      state.meetings.push({ ...m, id, shortCode, cancelled: false });
      return { id, shortCode };
    },
    moveMeeting: async (id, startsAt, joinUrl) => {
      const m = state.meetings.find((x) => x.id === id);
      if (!m) return null;
      Object.assign(m, { startsAt, joinUrl });
      return { shortCode: m.shortCode };
    },
    cancelMeeting: async (id) => void Object.assign(state.meetings.find((x) => x.id === id) ?? {}, { cancelled: true }),
    activity: async (lead, description) => void state.activities.push({ leadId: lead.id, description }),
    addFollowUp: async (f) => {
      const id = `task-${state.followUps.length + 1}`;
      state.followUps.push({ id, userId: f.userId, contactId: f.contactId, title: f.title, description: f.description, dueAt: f.dueAt });
      return id;
    },
    moveFollowUp: async (id, dueAt) => void Object.assign(state.followUps.find((f) => f.id === id) ?? {}, { dueAt }),
    removeFollowUp: async (id) => void state.followUps.splice(state.followUps.findIndex((f) => f.id === id), 1),
    notify: async (to, title, message, link) => void state.notices.push({ to, title, message, link }),
    admins: async () => [OWNER],
    suppressed: async (_org, email) => state.suppressed.has(email),
    logEvent: async (event) => {
      if (state.eventFails) throw new Error("database down");
      state.events.push(event);
    },
    hostAccess: async () => {
      state.accessReads += 1;
      if (state.accessFails) throw new Error("database down");
      return { role: state.access.role, rows: { ...state.access.rows } };
    },
  };
  const deps: BookingDeps = {
    store,
    now: () => state.now,
    site: "https://taskcalendar.co.uk",
    newToken: () => `token-${++state.tokens}-${"x".repeat(40)}`,
    spend: async (key) => {
      state.spent.push(key);
      return ![...state.over].some((prefix) => key.startsWith(prefix));
    },
    mail: async (_page, mail) => {
      if (state.mailFails) throw new Error("smtp down");
      state.mails.push(mail);
    },
    // Asked for on every use, so a test can take the secret away.
    get video() {
      return state.video ? videoSigner(SECRET) : null;
    },
  };
  const call = (action: string, extra: Partial<Parameters<typeof route>[1]> = {}) =>
    route(deps, { method: "POST", action, slug: "sam-harbour", token: "", body: {}, senderHash: "visitor-1", userId: null, ...extra });
  const read = async () => (await call("page", { method: "GET" })).json as PublicPage;
  const book = (body: Record<string, unknown> = {}) =>
    call("book", { body: { start: NINE, name: "Elena Rossi", email: "Elena@HarbourDental.example", phone: "+44 20 7946 0000", answers: { talk: "Our website" }, timeZone: "Europe/Rome", ...body } });
  return { state, deps, call, read, book };
}

describe("the page a visitor reads", () => {
  it("gives the page's words and the free times, and nothing else", async () => {
    const w = world();
    const out = await w.call("page", { method: "GET" });
    expect(out.status).toBe(200);
    const got = out.json as PublicPage;
    expect(Object.keys(got).sort()).toEqual(["durationMinutes", "form", "hostName", "intro", "location", "slots", "slug", "timeZone", "title"]);
    expect(got).toMatchObject({ slug: "sam-harbour", hostName: "Sam Carter", title: "Intro call", durationMinutes: 30, timeZone: "Europe/London", location: "phone", form: FORM });
    // Now is 07:00 and the notice is an hour: nine o'clock is the first time.
    expect(got.slots[0]).toBe(NINE);
  });

  it("never says what makes a time busy: a busy hour is only missing", async () => {
    const w = world();
    w.state.busy.push({ start: Date.parse(TEN), end: Date.parse("2026-12-14T11:00:00Z") });
    const got = await w.read();
    expect(got.slots).not.toContain(TEN);
    expect(got.slots).not.toContain("2026-12-14T10:30:00.000Z");
    expect(JSON.stringify(got)).not.toMatch(/busy|booking|lead|email|@/i);
  });

  it("does not hand out the person's meeting link before somebody has booked", async () => {
    const w = world({ locationKind: "link", locationDetail: "https://meet.example/sam-private" });
    expect(JSON.stringify(await w.read())).not.toContain("meet.example");
  });

  it("is not there when the page is switched off, never existed, or has a name that is not one", async () => {
    const off = world({ enabled: false });
    expect(await off.call("page", { method: "GET" })).toEqual({ status: 404, json: { error: PAGE_GONE_MESSAGE } });
    const w = world();
    expect((await w.call("page", { method: "GET", slug: "nobody-here" })).status).toBe(404);
    expect((await w.call("page", { method: "GET", slug: "../../etc" })).status).toBe(404);
    w.state.page = null;
    expect((await w.call("page", { method: "GET" })).status).toBe(404);
  });

  it("says no to somebody who reads it far too often", async () => {
    const w = world();
    w.state.over.add("look:");
    expect(await w.call("page", { method: "GET" })).toEqual({ status: 429, json: { error: TOO_MANY_MESSAGE } });
  });
});

describe("booking a time", () => {
  it("saves the booking and gives the booker a private link", async () => {
    const w = world();
    const out = await w.book();
    expect(out.status).toBe(200);
    const reply = out.json as BookReply;
    expect(reply.ok).toBe(true);
    expect(reply.token.length).toBeGreaterThanOrEqual(40);
    expect(reply.booking).toMatchObject({ status: "booked", title: "Intro call", hostName: "Sam Carter", start: NINE, durationMinutes: 30, location: "phone", timeZone: "Europe/Rome", canChange: true, slug: "sam-harbour" });
    const saved = w.state.bookings[0];
    expect(saved).toMatchObject({ userId: SAM, workspaceId: WS, startsAt: NINE, endsAt: "2026-12-14T09:30:00.000Z", name: "Elena Rossi", email: "elena@harbourdental.example", phone: "+44 20 7946 0000" });
    expect(saved.answers).toEqual([{ question: "What would you like to talk about?", answer: "Our website" }]);
    // The link itself is never kept: only its fingerprint.
    expect(w.state.hashes.has(tokenHash(reply.token))).toBe(true);
    expect(JSON.stringify(w.state.bookings)).not.toContain(reply.token);
  });

  it("takes the time away for the next visitor", async () => {
    const w = world();
    await w.book();
    expect((await w.read()).slots).not.toContain(NINE);
  });

  it("makes a new lead for a new address, owned by the person the meeting is with", async () => {
    const w = world();
    await w.book();
    expect(w.state.leads).toEqual([{ id: "lead-1", email: "elena@harbourdental.example", ownerId: SAM, firstName: "Elena", lastName: "Rossi", phone: "+44 20 7946 0000", source: "Booking page", workspaceId: WS }]);
    expect(w.state.bookings[0].contactId).toBe("lead-1");
  });

  it("makes no lead for somebody who asked to be deleted, and still keeps the meeting they booked themselves", async () => {
    const w = world();
    w.state.gone.add("elena@harbourdental.example");
    const got = await w.book();
    expect(got.status).toBe(200);
    expect(w.state.leads).toEqual([]);
    expect(w.state.bookings).toHaveLength(1);
    expect(w.state.bookings[0].contactId).toBeNull();
    // The person the meeting is with still gets their follow-up, with no lead on it.
    expect(w.state.followUps[0].contactId).toBeNull();
  });

  it("never makes a second lead for an address the workspace already has", async () => {
    const w = world();
    w.state.leads.push({ id: "lead-old", email: "elena@harbourdental.example", ownerId: DANA, firstName: "Elena", lastName: null, phone: null, source: "Website form", workspaceId: WS });
    await w.book();
    expect(w.state.leads).toHaveLength(1);
    expect(w.state.bookings[0].contactId).toBe("lead-old");
    expect(w.state.leads[0].ownerId).toBe(DANA);
  });

  it("puts the meeting on the lead and on the person's follow-ups, and tells them in the app", async () => {
    const w = world();
    await w.book();
    expect(w.state.activities).toHaveLength(1);
    expect(w.state.activities[0]).toMatchObject({ leadId: "lead-1" });
    expect(w.state.activities[0].description).toContain("Intro call");
    // The person reads the time in their own zone.
    expect(w.state.activities[0].description).toContain("Monday 14 December 2026 · 09:00 – 09:30 (Europe/London)");
    expect(w.state.followUps).toEqual([expect.objectContaining({ id: "task-1", userId: SAM, contactId: "lead-1", dueAt: NINE, title: "Meeting: Elena Rossi" })]);
    expect(w.state.followUps[0].description).toContain("Our website");
    expect(w.state.bookings[0].taskId).toBe("task-1");
    expect(w.state.notices).toEqual([expect.objectContaining({ to: [SAM], title: "New booking", link: "/crm/contacts/lead-1" })]);
    expect(w.state.notices[0].message).toContain("Elena Rossi");
  });

  it("still books when the CRM steps after it fail: the visitor is never told it failed", async () => {
    const w = world();
    w.state.leadFails = true;
    const out = await w.book();
    expect(out.status).toBe(200);
    expect(w.state.bookings).toHaveLength(1);
    // With no lead the person is still told, and sent to their bookings.
    expect(w.state.notices[0].link).toBe("/booking?tab=meetings");
  });

  it("says the time was just taken when two people pick it at once", async () => {
    const w = world();
    // The second visitor read the page before the first one booked: the check passes, the database says no.
    const first = await w.book();
    expect(first.status).toBe(200);
    w.deps.store.busy = async () => [];
    const second = await w.book({ email: "dana@example.com", name: "Dana" });
    expect(second).toEqual({ status: 409, json: { error: SLOT_TAKEN_MESSAGE } });
    expect(w.state.bookings).toHaveLength(1);
    expect(w.state.leads).toHaveLength(1);
  });

  it("never trusts the visitor's time: it must be one the page offers right now", async () => {
    const w = world();
    for (const start of ["2026-12-14T09:10:00.000Z", "2026-12-14T07:30:00.000Z", "2026-12-13T09:00:00.000Z", "2026-12-19T09:00:00.000Z", "2027-06-14T09:00:00.000Z", "tomorrow", "", 5]) {
      const out = await w.book({ start });
      expect(out, String(start)).toEqual({ status: 409, json: { error: SLOT_NOT_FREE_MESSAGE } });
    }
    w.state.busy.push({ start: Date.parse(NINE), end: Date.parse("2026-12-14T09:30:00Z") });
    expect((await w.book()).status).toBe(409);
    expect(w.state.bookings).toHaveLength(0);
  });

  it("checks every answer: a name, a real address, lengths", async () => {
    const w = world();
    expect(await w.book({ name: "   " })).toEqual({ status: 400, json: { error: NAME_MESSAGE } });
    for (const email of ["", "elena", "elena@", "elena@harbour", "a b@c.de", `${"x".repeat(200)}@example.com`]) {
      expect(await w.book({ email }), email).toEqual({ status: 400, json: { error: EMAIL_MESSAGE } });
    }
    expect(await w.book({ name: "x".repeat(121) })).toEqual({ status: 400, json: { error: TOO_LONG_MESSAGE } });
    expect(await w.book({ answers: { talk: "x".repeat(501) } })).toEqual({ status: 400, json: { error: TOO_LONG_MESSAGE } });
    expect(await w.book({ phone: "1".repeat(41) })).toEqual({ status: 400, json: { error: TOO_LONG_MESSAGE } });
    expect(w.state.bookings).toHaveLength(0);
  });

  it("needs a phone number when the meeting is a phone call, and not when it is on a link", async () => {
    const w = world();
    expect(await w.book({ phone: "" })).toEqual({ status: 400, json: { error: PHONE_MESSAGE } });
    expect(await w.book({ phone: "call me" })).toEqual({ status: 400, json: { error: PHONE_MESSAGE } });
    const link = world({ locationKind: "link", locationDetail: "https://meet.example/sam" });
    const out = await link.book({ phone: "" });
    expect(out.status).toBe(200);
    // The booker, and only the booker, is given the link.
    expect((out.json as BookReply).booking.link).toBe("https://meet.example/sam");
  });

  it("keeps only answers to the questions the page asks, as plain words", async () => {
    const w = world();
    await w.book({ answers: { talk: "  <b>Our</b>\r\nwebsite  ", other: "an answer to nothing", more: { not: "text" } }, company: "Not asked for", about: "Not asked for" });
    expect(w.state.bookings[0].answers).toEqual([{ question: "What would you like to talk about?", answer: "<b>Our</b>\nwebsite" }]);
    // A page that still sends its answers as a list, the way pages did before, is read too.
    const old = world();
    await old.book({ answers: ["Our website", "an answer to nothing"] });
    expect(old.state.bookings[0].answers).toEqual([{ question: "What would you like to talk about?", answer: "Our website" }]);
  });

  it("uses the page's own zone when the visitor's is not a zone", async () => {
    const w = world();
    await w.book({ timeZone: "Mars/Olympus" });
    expect(w.state.bookings[0].timeZone).toBe("Europe/London");
  });

  it("tells a robot all went well and keeps nothing", async () => {
    const w = world();
    const out = await w.book({ website: "https://spam.example" });
    expect(out.status).toBe(200);
    expect((out.json as BookReply).ok).toBe(true);
    expect(w.state.bookings).toHaveLength(0);
    expect(w.state.leads).toHaveLength(0);
    expect(w.state.mails).toHaveLength(0);
  });

  it("stops one sender, and one page, from taking too many", async () => {
    const w = world();
    w.state.over.add("book:");
    expect(await w.book()).toEqual({ status: 429, json: { error: TOO_MANY_MESSAGE } });
    const p = world();
    p.state.over.add("page:");
    expect(await p.book()).toEqual({ status: 429, json: { error: TOO_MANY_MESSAGE } });
    expect(w.state.bookings).toHaveLength(0);
    expect(BOOKS_PER_SENDER).toBeLessThanOrEqual(10);
    expect(BOOKS_PER_PAGE_DAY).toBeLessThanOrEqual(100);
  });

  it("is not there for a page that is switched off", async () => {
    const w = world({ enabled: false });
    expect(await w.book()).toEqual({ status: 404, json: { error: PAGE_GONE_MESSAGE } });
  });
});

describe("the emails of a booking", () => {
  it("sends nothing to the booker unless the person switched the confirmation on", async () => {
    const w = world();
    const out = await w.book();
    expect((out.json as BookReply).emailed).toBe(false);
    expect(w.state.mails).toHaveLength(0);
  });

  it("sends the booker a confirmation with a calendar file and the private link", async () => {
    const w = world({ confirmEmail: true });
    const out = await w.book();
    const reply = out.json as BookReply;
    expect(reply.emailed).toBe(true);
    expect(w.state.mails).toHaveLength(1);
    const mail = w.state.mails[0];
    expect(mail.to).toBe("elena@harbourdental.example");
    expect(mail.subject).toContain("Booked: Intro call with Sam Carter");
    // The booker reads the time in their own zone.
    expect(mail.text).toContain("Monday 14 December 2026 · 10:00 – 10:30 (Europe/Rome)");
    expect(mail.text).toContain(`https://taskcalendar.co.uk/booked/${reply.token}`);
    expect(mail.calendar?.filename).toMatch(/\.ics$/);
    expect(mail.calendar?.content).toContain("DTSTART:20261214T090000Z");
    expect(mail.calendar?.content).toContain("METHOD:PUBLISH");
  });

  it("keeps a stranger's words as words in the page version of the email", async () => {
    const w = world({ confirmEmail: true });
    await w.book({ name: "<img src=x onerror=alert(1)> Rossi" });
    const html = w.state.mails[0].html ?? "";
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("writes to the person too when they asked for it, in plain text", async () => {
    const w = world({ notifyEmail: true });
    await w.book();
    expect(w.state.mails).toHaveLength(1);
    const mail = w.state.mails[0];
    expect(mail.to).toBe("sam@harbourdental.example");
    expect(mail.subject).toContain("New booking: Elena Rossi");
    expect(mail.text).toContain("Monday 14 December 2026 · 09:00 – 09:30 (Europe/London)");
    expect(mail.text).toContain("Our website");
    expect(mail.text).toContain("https://taskcalendar.co.uk/crm/contacts/lead-1");
    expect(mail.html).toBeUndefined();
    expect(mail.lead).toBe(false);
  });

  it("never emails an address that asked for no more email", async () => {
    const w = world({ confirmEmail: true });
    w.state.suppressed.add("elena@harbourdental.example");
    const out = await w.book();
    expect((out.json as BookReply).emailed).toBe(false);
    expect(w.state.mails).toHaveLength(0);
  });

  it("a failed email never undoes the booking", async () => {
    const w = world({ confirmEmail: true, notifyEmail: true });
    w.state.mailFails = true;
    const out = await w.book();
    expect(out.status).toBe(200);
    expect((out.json as BookReply).emailed).toBe(false);
    expect(w.state.bookings).toHaveLength(1);
  });

  it("books without email when no email can be sent from here", async () => {
    const w = world({ confirmEmail: true });
    w.deps.mail = null;
    const out = await w.book();
    expect(out.status).toBe(200);
    expect((out.json as BookReply).emailed).toBe(false);
  });
});

describe("the booker's private link", () => {
  const booked = async (over: Partial<StoredPage> = {}) => {
    const w = world(over);
    const reply = (await w.book()).json as BookReply;
    w.state.mails.length = 0;
    w.state.notices.length = 0;
    return { w, token: reply.token };
  };

  it("shows the booking to whoever holds the link, and to nobody with a wrong one", async () => {
    const { w, token } = await booked();
    const out = await w.call("manage", { method: "GET", token });
    expect(out.status).toBe(200);
    expect(out.json as BookingView).toMatchObject({ status: "booked", start: NINE, title: "Intro call", canChange: true });
    // Nothing about the lead, the workspace or anybody else.
    expect(JSON.stringify(out.json)).not.toMatch(/lead-1|0a000000|elena@/);
    expect(await w.call("manage", { method: "GET", token: "wrong-token" })).toEqual({ status: 404, json: { error: BOOKING_GONE_MESSAGE } });
    expect((await w.call("manage", { method: "GET", token: "" })).status).toBe(404);
  });

  it("cancels: the time is free again, the follow-up is gone, the lead and the person know", async () => {
    const { w, token } = await booked();
    const out = await w.call("cancel", { token });
    expect(out.status).toBe(200);
    expect((out.json as ChangeReply).booking).toMatchObject({ status: "cancelled", canChange: false });
    expect(w.state.bookings[0].status).toBe("cancelled");
    expect(w.state.followUps).toHaveLength(0);
    expect(w.state.activities.at(-1)?.description).toContain("cancelled");
    expect(w.state.notices).toEqual([expect.objectContaining({ to: [SAM], title: "Booking cancelled" })]);
    expect((await w.read()).slots).toContain(NINE);
  });

  it("cancelling twice changes nothing more", async () => {
    const { w, token } = await booked();
    await w.call("cancel", { token });
    const again = await w.call("cancel", { token });
    expect(again.status).toBe(200);
    expect(w.state.notices).toHaveLength(1);
  });

  it("moves to another free time: one booking, the same follow-up, a calendar file that replaces the old one", async () => {
    const { w, token } = await booked({ confirmEmail: true });
    const out = await w.call("move", { token, body: { start: TEN } });
    expect(out.status).toBe(200);
    expect((out.json as ChangeReply).booking).toMatchObject({ status: "booked", start: TEN, sequence: 1 });
    expect(w.state.bookings).toHaveLength(1);
    expect(w.state.bookings[0]).toMatchObject({ startsAt: TEN, endsAt: "2026-12-14T10:30:00.000Z", sequence: 1 });
    expect(w.state.followUps).toEqual([expect.objectContaining({ id: "task-1", dueAt: TEN })]);
    expect(w.state.mails[0].subject).toContain("New time");
    expect(w.state.mails[0].calendar?.content).toContain("SEQUENCE:1");
    expect(w.state.mails[0].calendar?.content).toContain("DTSTART:20261214T100000Z");
    const slots = (await w.read()).slots;
    expect(slots).toContain(NINE);
    expect(slots).not.toContain(TEN);
  });

  it("offers the booker their own time too while they pick another", async () => {
    const { w, token } = await booked();
    expect((await w.read()).slots).not.toContain(NINE);
    const withToken = (await w.call("page", { method: "GET", token })).json as PublicPage;
    expect(withToken.slots).toContain(NINE);
    // Somebody else's link frees nothing.
    expect(((await w.call("page", { method: "GET", token: "wrong-token" })).json as PublicPage).slots).not.toContain(NINE);
  });

  it("cannot move onto a time that is not free, or that the page does not offer", async () => {
    const { w, token } = await booked();
    await w.book({ start: TEN, email: "dana@example.com", name: "Dana" });
    expect(await w.call("move", { token, body: { start: TEN } })).toEqual({ status: 409, json: { error: SLOT_NOT_FREE_MESSAGE } });
    expect(await w.call("move", { token, body: { start: "2026-12-14T23:00:00.000Z" } })).toEqual({ status: 409, json: { error: SLOT_NOT_FREE_MESSAGE } });
    expect(w.state.bookings[0].startsAt).toBe(NINE);
  });

  it("changes nothing once the meeting has started or was cancelled", async () => {
    const { w, token } = await booked();
    w.state.now = new Date("2026-12-14T09:05:00Z");
    expect(await w.call("cancel", { token })).toEqual({ status: 409, json: { error: TOO_LATE_MESSAGE } });
    expect(await w.call("move", { token, body: { start: TEN } })).toEqual({ status: 409, json: { error: TOO_LATE_MESSAGE } });
    expect(((await w.call("manage", { method: "GET", token })).json as BookingView).canChange).toBe(false);
  });

  it("cannot move when the page was switched off, but can still cancel", async () => {
    const { w, token } = await booked();
    w.state.page = { ...w.state.page!, enabled: false };
    expect(((await w.call("manage", { method: "GET", token })).json as BookingView).slug).toBeNull();
    expect((await w.call("move", { token, body: { start: TEN } })).status).toBe(404);
    expect((await w.call("cancel", { token })).status).toBe(200);
  });
});

describe("cancelling from the CRM", () => {
  const booked = async (over: Partial<StoredPage> = {}) => {
    const w = world(over);
    await w.book();
    w.state.mails.length = 0;
    w.state.notices.length = 0;
    return w;
  };

  it("lets the person the meeting is with cancel it, and tells the booker by email when confirmations are on", async () => {
    const w = await booked({ confirmEmail: true });
    const out = await w.call("host-cancel", { userId: SAM, body: { id: "booking-1" } });
    expect(out.status).toBe(200);
    expect((out.json as ChangeReply).emailed).toBe(true);
    expect(w.state.bookings[0].status).toBe("cancelled");
    expect(w.state.mails[0].to).toBe("elena@harbourdental.example");
    expect(w.state.mails[0].subject).toContain("Cancelled");
    expect(w.state.mails[0].calendar?.content).toContain("METHOD:CANCEL");
    // The person did it themself: no notice to them about it.
    expect(w.state.notices).toHaveLength(0);
  });

  it("says when no email went to the booker, so the person can tell them", async () => {
    const w = await booked();
    const out = await w.call("host-cancel", { userId: SAM, body: { id: "booking-1" } });
    expect((out.json as ChangeReply).emailed).toBe(false);
  });

  it("lets the owner cancel it too, and tells the person", async () => {
    const w = await booked();
    expect((await w.call("host-cancel", { userId: OWNER, body: { id: "booking-1" } })).status).toBe(200);
    expect(w.state.notices).toEqual([expect.objectContaining({ to: [SAM], title: "Booking cancelled" })]);
  });

  it("refuses a colleague, and anybody who is not signed in", async () => {
    const w = await booked();
    expect(await w.call("host-cancel", { userId: DANA, body: { id: "booking-1" } })).toEqual({ status: 403, json: { error: NOT_YOURS_MESSAGE } });
    expect((await w.call("host-cancel", { userId: null, body: { id: "booking-1" } })).status).toBe(401);
    expect((await w.call("host-cancel", { userId: SAM, body: { id: "booking-404" } })).status).toBe(404);
    expect(w.state.bookings[0].status).toBe("booked");
  });
});

describe("what is written for the Activity tab", () => {
  it("writes that somebody booked, as the person who booked, with no words of theirs", async () => {
    const w = world();
    await w.book();
    expect(w.state.events).toEqual([
      { organizationId: ORG, workspaceId: WS, userId: SAM, pageId: PAGE, bookingId: "booking-1", kind: "booked", actor: { kind: "booker" }, detail: { startsAt: NINE } },
    ]);
    expect(JSON.stringify(w.state.events)).not.toMatch(/Elena|harbourdental/i);
  });

  it("writes a move with the old and the new time, and keeps when it was moved for the reminders", async () => {
    const w = world();
    const token = ((await w.book()).json as BookReply).token;
    w.state.now = new Date("2026-12-14T07:30:00Z");
    expect((await w.call("move", { token, body: { start: TEN } })).status).toBe(200);
    expect(w.state.events[1]).toMatchObject({ kind: "moved", actor: { kind: "booker" }, bookingId: "booking-1", detail: { from: NINE, to: TEN } });
    expect(w.state.movedAt.get("booking-1")).toBe("2026-12-14T07:30:00.000Z");
  });

  it("says who cancelled: the person who booked, or the member of the team who did it in the app", async () => {
    const a = world();
    const token = ((await a.book()).json as BookReply).token;
    await a.call("cancel", { token });
    expect(a.state.events[1]).toMatchObject({ kind: "cancelled", actor: { kind: "booker" }, detail: { by: "booker", startsAt: NINE } });

    const b = world();
    await b.book();
    // The account is the one the server found signed in, never one the browser names.
    await b.call("host-cancel", { userId: OWNER, body: { id: "booking-1", userId: DANA, actor: DANA } });
    expect(b.state.events[1]).toMatchObject({ kind: "cancelled", actor: { kind: "member", id: OWNER }, detail: { by: "host" } });
    // Cancelling twice writes nothing more.
    await b.call("host-cancel", { userId: OWNER, body: { id: "booking-1" } });
    expect(b.state.events).toHaveLength(2);
  });

  it("writes nothing for a robot, or for a booking that was refused", async () => {
    const w = world();
    await w.book({ website: "https://spam.example" });
    await w.book({ start: "2026-12-14T03:00:00.000Z" });
    expect(w.state.events).toEqual([]);
  });

  it("never fails a booking because the log could not be written, or is not there yet", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const w = world();
      w.state.eventFails = true;
      expect((await w.book()).status).toBe(200);
      const old = world();
      (old.deps.store as { logEvent?: unknown }).logEvent = undefined;
      expect((await old.book()).status).toBe(200);
    } finally {
      said.mockRestore();
    }
  });
});

describe("the fields the person chose", () => {
  const form: BookingForm = {
    phone: "hidden", company: "required", about: "optional",
    questions: [
      { id: "budget", label: "Your budget?", kind: "choice", required: true, options: ["Under 1,000", "1,000 to 5,000"] },
      { id: "first", label: "Is this your first visit?", kind: "yesno", required: false, options: [] },
      { id: "heard", label: "How did you hear about us?", kind: "short", required: false, options: [] },
    ],
  };
  const filled = { phone: "+44 20 7946 0000", company: "Harbour Dental", about: "Our website\nand the shop", answers: { budget: "1,000 to 5,000", first: "yes", heard: "" } };

  it("hands a visitor the fields to fill in, and nothing about anybody who booked before", async () => {
    const w = world({ locationKind: "link", locationDetail: "https://meet.example/sam", form });
    await w.book(filled);
    const got = await w.read();
    expect(got.form).toEqual(form);
    const seen = JSON.stringify(got);
    for (const secret of ["Elena", "elena@", "Harbour Dental", "Our website", "answers", "meet.example"]) expect(seen.includes(secret), secret).toBe(false);
  });

  it("keeps the answers with the booking, and shows them to the person on the follow-up, the lead and in their email", async () => {
    const w = world({ locationKind: "link", locationDetail: "https://meet.example/sam", form, notifyEmail: true });
    expect((await w.book(filled)).status).toBe(200);
    const answers = [
      { question: "Company", answer: "Harbour Dental" },
      { question: "What is this meeting about?", answer: "Our website\nand the shop" },
      { question: "Your budget?", answer: "1,000 to 5,000" },
      { question: "Is this your first visit?", answer: "Yes" },
    ];
    expect(w.state.bookings[0].answers).toEqual(answers);
    // The page does not ask for the phone: what was sent is dropped.
    expect(w.state.bookings[0].phone).toBeNull();
    const words = "Company\nHarbour Dental\n\nWhat is this meeting about?\nOur website\nand the shop\n\nYour budget?\n1,000 to 5,000\n\nIs this your first visit?\nYes";
    expect(w.state.followUps[0].description).toContain(words);
    expect(w.state.activities[0].description).toContain(words);
    expect(w.state.mails[0].text).toContain("Your budget?\n1,000 to 5,000");
    // Plain text only: a stranger's words are never made into a page for the person.
    expect(w.state.mails[0].html).toBeUndefined();
  });

  it("puts a new lead under the company they named", async () => {
    const w = world({ locationKind: "link", locationDetail: "https://meet.example/sam", form });
    await w.book(filled);
    expect(w.state.companies).toEqual(["Harbour Dental"]);
    expect(w.state.leadCompanies).toEqual(["company-1"]);
    // No company asked, none made.
    const plain = world();
    await plain.book({ company: "Harbour Dental" });
    expect(plain.state.companies).toEqual([]);
    expect(plain.state.leadCompanies).toEqual([null]);
  });

  it("checks again here that every needed field is there: the browser is never trusted", async () => {
    const w = world({ locationKind: "link", locationDetail: "https://meet.example/sam", form: { ...form, about: "required" } });
    expect(await w.book({ ...filled, company: "  " })).toEqual({ status: 400, json: { error: COMPANY_MESSAGE } });
    expect(await w.book({ ...filled, about: "" })).toEqual({ status: 400, json: { error: ABOUT_MESSAGE } });
    expect(await w.book({ ...filled, answers: { first: "yes" } })).toEqual({ status: 400, json: { error: answerNeededMessage("Your budget?") } });
    expect(await w.book({ ...filled, answers: undefined })).toEqual({ status: 400, json: { error: answerNeededMessage("Your budget?") } });
    expect(w.state.bookings).toHaveLength(0);
    // A refused form takes no time away and counts against nobody's limit.
    expect(w.state.spent.filter((key) => key.startsWith("book:"))).toHaveLength(0);
  });

  it("takes only one of the choices, yes or no, and answers of the right length", async () => {
    const w = world({ locationKind: "link", locationDetail: "https://meet.example/sam", form });
    expect(await w.book({ ...filled, answers: { budget: "A million" } })).toEqual({ status: 400, json: { error: CHOICE_MESSAGE } });
    expect(await w.book({ ...filled, answers: { budget: "Under 1,000", first: "<script>" } })).toEqual({ status: 400, json: { error: CHOICE_MESSAGE } });
    expect(await w.book({ ...filled, answers: { budget: "Under 1,000", heard: "x".repeat(201) } })).toEqual({ status: 400, json: { error: TOO_LONG_MESSAGE } });
    expect(await w.book({ ...filled, company: "x".repeat(121) })).toEqual({ status: 400, json: { error: TOO_LONG_MESSAGE } });
    expect(w.state.bookings).toHaveLength(0);
  });

  it("a phone call needs the number even when the form hides the phone", async () => {
    const w = world({ form: { ...FORM, phone: "hidden" } });
    expect(await w.book({ phone: "" })).toEqual({ status: 400, json: { error: PHONE_MESSAGE } });
    expect((await w.book()).status).toBe(200);
    expect(w.state.bookings[0].phone).toBe("+44 20 7946 0000");
  });

  it("keeps a stranger's answers as words in the calendar file and the emails", async () => {
    const w = world({ confirmEmail: true, notifyEmail: true, form: { ...FORM, company: "optional" } });
    await w.book({ company: "<b>Harbour</b>\r\nBEGIN:VEVENT", answers: { talk: "</p><script>alert(1)</script>\r\nATTENDEE:mailto:x@example.com" } });
    const [confirmation, note] = w.state.mails;
    // The booker's own email and file carry none of the answers.
    expect(confirmation.html).not.toContain("<script>");
    expect(confirmation.calendar?.content.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(confirmation.calendar?.content).not.toContain("ATTENDEE");
    expect(note.html).toBeUndefined();
    expect(note.text).toContain("<b>Harbour</b> BEGIN:VEVENT");
  });
});

describe("the dates the person chose", () => {
  it("offers nothing on a date that is off, and refuses a booking on it", async () => {
    const w = world({ daysOff: [{ from: "2026-12-14", to: "2026-12-15" }] });
    const got = await w.read();
    expect(got.slots[0]).toBe("2026-12-16T09:00:00.000Z");
    expect(await w.book()).toEqual({ status: 409, json: { error: SLOT_NOT_FREE_MESSAGE } });
    expect(w.state.bookings).toHaveLength(0);
  });

  it("offers an extra date with its own hours, and takes a booking on it", async () => {
    // Saturday 19 December: a day off every week, open this once from ten to eleven.
    const w = world({ extraDays: [{ date: "2026-12-19", ranges: [{ from: "10:00", to: "11:00" }] }] });
    const got = await w.read();
    expect(got.slots.filter((s) => s.startsWith("2026-12-19"))).toEqual(["2026-12-19T10:00:00.000Z", "2026-12-19T10:30:00.000Z"]);
    expect((await w.book({ start: "2026-12-19T10:30:00.000Z" })).status).toBe(200);
  });

  it("steps the start times as the person chose, and takes no time between two steps", async () => {
    const w = world({ stepMinutes: 60 });
    const got = await w.read();
    expect(got.slots.slice(0, 3)).toEqual([NINE, TEN, "2026-12-14T11:00:00.000Z"]);
    expect(await w.book({ start: "2026-12-14T09:30:00.000Z" })).toEqual({ status: 409, json: { error: SLOT_NOT_FREE_MESSAGE } });
  });

  it("closes a day once it has the most bookings, for everybody after", async () => {
    const w = world({ dailyMax: 2 });
    expect((await w.book()).status).toBe(200);
    expect((await w.book({ start: TEN, email: "dana@harbourdental.example" })).status).toBe(200);
    const got = await w.read();
    expect(got.slots.some((s) => s.startsWith("2026-12-14"))).toBe(false);
    expect(got.slots[0]).toBe("2026-12-15T09:00:00.000Z");
    expect(await w.book({ start: "2026-12-14T11:00:00.000Z", email: "third@harbourdental.example" })).toEqual({ status: 409, json: { error: SLOT_NOT_FREE_MESSAGE } });
  });

  it("lets somebody move their own booking on a day that is full: their own does not count against them", async () => {
    const w = world({ dailyMax: 1 });
    const { token } = (await w.book()).json as BookReply;
    const moved = await w.call("move", { token, body: { start: TEN } });
    expect(moved.status).toBe(200);
    expect(w.state.bookings[0].startsAt).toBe(TEN);
  });
});

describe("a video call in TaskCalendar", () => {
  const video = (over: Partial<StoredPage> = {}) => world({ locationKind: "video", locationDetail: "", ...over });
  const inviteOf = (url: string) => url.slice("https://taskcalendar.co.uk/join/".length);

  it("gives the booking a room and a join link of its own, and writes it down as a meeting of the person", async () => {
    const w = video();
    const out = await w.book();
    expect(out.status).toBe(200);
    const reply = out.json as BookReply;
    expect(reply.booking.location).toBe("video");
    // The short link, like a meeting planned from a lead's page.
    expect(reply.booking.link).toBe("https://taskcalendar.co.uk/m/abc-defg-hij");
    expect(w.state.meetings).toHaveLength(1);
    const meeting = w.state.meetings[0];
    expect(meeting).toMatchObject({ organizationId: ORG, workspaceId: WS, userId: SAM, contactId: "lead-1", title: "Intro call: Elena Rossi", startsAt: NINE, durationMinutes: 30 });
    expect(meeting.roomName).toMatch(new RegExp(`^crm:${WS}:[0-9a-f-]{36}$`));
    expect(w.state.bookings[0]).toMatchObject({ meetingId: "meeting-1", roomName: meeting.roomName, joinUrl: "https://taskcalendar.co.uk/m/abc-defg-hij" });
    // Each booking has its own room.
    await w.book({ start: TEN, email: "dana@harbourdental.example" });
    expect(w.state.meetings[1].roomName).not.toBe(meeting.roomName);
  });

  it("signs a link the call server lets in, for this room only, until a day after the meeting starts", async () => {
    const w = video();
    await w.book();
    const meeting = w.state.meetings[0];
    expect(meeting.joinUrl.startsWith("https://taskcalendar.co.uk/join/")).toBe(true);
    const start = Date.parse(NINE) / 1000;
    const claims = await verifyInvite(inviteOf(meeting.joinUrl), SECRET, start);
    expect(claims).toEqual({ room: meeting.roomName, exp: start + 24 * 60 * 60, label: "Intro call", inviterName: "Sam Carter" });
    expect(await verifyInvite(inviteOf(meeting.joinUrl), SECRET, start + 24 * 60 * 60)).toBeNull();
    // The secret is in none of what is kept or sent.
    expect(JSON.stringify([w.state.bookings, w.state.meetings, w.state.notices, w.state.followUps])).not.toContain(SECRET);
  });

  it("never hands the link to somebody who only reads the page", async () => {
    const w = video();
    await w.book();
    const seen = JSON.stringify(await w.read());
    expect(seen).not.toContain("/join/");
    expect(seen).not.toContain("/m/");
    expect(seen).not.toContain("crm:");
  });

  it("puts the booker's link in the confirmation email and the calendar file", async () => {
    const w = video({ confirmEmail: true });
    await w.book();
    const mail = w.state.mails[0];
    expect(mail.text).toContain("Where: a video call. Join here: https://taskcalendar.co.uk/m/abc-defg-hij");
    expect(mail.html).toContain('<a href="https://taskcalendar.co.uk/m/abc-defg-hij"');
    expect(mail.html).toContain("Join the video call");
    const file = (mail.calendar?.content ?? "").replace(/\r\n /g, "");
    expect(file).toContain("LOCATION:https://taskcalendar.co.uk/m/abc-defg-hij");
    expect(file).toContain("DESCRIPTION:Video call. Join: https://taskcalendar.co.uk/m/abc-defg-hij");
  });

  it("gives the person their own way in: on the follow-up, in the notice and in their email", async () => {
    const w = video({ notifyEmail: true });
    await w.book();
    const link = "/calendar?booking=booking-1";
    expect(w.state.followUps[0].description).toContain(`Video call: join from https://taskcalendar.co.uk${link}`);
    expect(w.state.notices[0]).toMatchObject({ to: [SAM], title: "New booking", link });
    expect(w.state.mails[0].text).toContain(`Join the video call: https://taskcalendar.co.uk${link}`);
    // The guest's link is the guest's: the person joins from the app, signed in.
    expect(w.state.mails[0].text).not.toContain("/m/abc-defg-hij");
  });

  it("uses the long link when the database makes no short one, or the meeting could not be written down", async () => {
    const noCodes = video();
    noCodes.state.shortCodes = false;
    const a = ((await noCodes.book()).json as BookReply).booking.link ?? "";
    expect(a).toBe(noCodes.state.meetings[0].joinUrl);
    const down = video();
    down.state.meetingFails = true;
    const out = await down.book();
    expect(out.status).toBe(200);
    const b = (out.json as BookReply).booking.link ?? "";
    expect(await verifyInvite(inviteOf(b), SECRET, Date.parse(NINE) / 1000)).toMatchObject({ room: down.state.bookings[0].roomName });
    expect(down.state.bookings[0].meetingId).toBeNull();
  });

  it("still books when this server has no secret: the meeting is kept, with no link", async () => {
    const w = video({ confirmEmail: true });
    w.state.video = false;
    const out = await w.book();
    expect(out.status).toBe(200);
    expect((out.json as BookReply).booking).toMatchObject({ location: "video", link: null });
    expect(w.state.meetings).toHaveLength(0);
    expect(w.state.mails[0].text).toContain("Where: a video call. The link will be sent to you.");
    expect(w.state.notices[0].link).toBe("/crm/contacts/lead-1");
  });

  it("moves with the booking: the same room and short link, signed again for the new time", async () => {
    const w = video();
    const { token } = (await w.book()).json as BookReply;
    const room = w.state.meetings[0].roomName;
    const before = w.state.meetings[0].joinUrl;
    const moved = (await w.call("move", { token, body: { start: TEN } })).json as ChangeReply;
    expect(moved.booking.link).toBe("https://taskcalendar.co.uk/m/abc-defg-hij");
    expect(w.state.meetings).toHaveLength(1);
    expect(w.state.meetings[0]).toMatchObject({ startsAt: TEN, roomName: room, cancelled: false });
    expect(w.state.meetings[0].joinUrl).not.toBe(before);
    const start = Date.parse(TEN) / 1000;
    expect(await verifyInvite(inviteOf(w.state.meetings[0].joinUrl), SECRET, start)).toMatchObject({ room, exp: start + 24 * 60 * 60 });
    expect(w.state.notices.at(-1)).toMatchObject({ title: "Booking moved", link: "/calendar?booking=booking-1" });
  });

  it("gives the booker the new long link when there is no short one", async () => {
    const w = video();
    w.state.shortCodes = false;
    const { token, booking } = (await w.book()).json as BookReply;
    const moved = (await w.call("move", { token, body: { start: TEN } })).json as ChangeReply;
    expect(moved.booking.link).not.toBe(booking.link);
    expect(moved.booking.link).toBe(w.state.meetings[0].joinUrl);
    expect(w.state.bookings[0].joinUrl).toBe(w.state.meetings[0].joinUrl);
  });

  it("is cancelled with the booking: the meeting comes off the lists and the link is not shown any more", async () => {
    const w = video();
    const { token } = (await w.book()).json as BookReply;
    const gone = (await w.call("cancel", { token })).json as ChangeReply;
    expect(gone.booking).toMatchObject({ status: "cancelled", link: null });
    expect(w.state.meetings[0].cancelled).toBe(true);
    expect(((await w.call("manage", { method: "GET", token })).json as BookingView).link).toBeNull();
  });

  it("does not count the meeting a booking was written down as a second time", async () => {
    // What the database holds: one video booking, the meeting it was written down as, and one other meeting.
    const tables: Record<string, Array<Record<string, unknown>>> = {
      crm_bookings: [{ id: "b1", starts_at: NINE, ends_at: "2026-12-14T09:30:00.000Z", task_id: "t1", meeting_id: "m1" }],
      crm_meetings: [{ id: "m1", starts_at: NINE, duration_minutes: 30 }, { id: "m2", starts_at: TEN, duration_minutes: 60 }],
      crm_tasks: [{ id: "t1", due_date: NINE, assigned_to: SAM, owner_id: SAM }],
      tasks: [],
    };
    const errors: Record<string, { code: string; message: string } | null> = {};
    const asked: string[] = [];
    const sb = {
      from: (table: string) => {
        let columns = "";
        const chain: Record<string, unknown> = new Proxy({}, {
          get: (_t, key: string) => {
            if (key === "then") {
              const failed = errors[table] && columns.includes("meeting_id") ? errors[table] : null;
              const reply = failed ? { data: null, error: failed } : { data: tables[table] ?? [], error: null };
              return (resolve: (v: unknown) => unknown) => Promise.resolve(reply).then(resolve);
            }
            return (...args: unknown[]) => {
              if (key === "select") { columns = String(args[0]); asked.push(`${table}:${columns}`); }
              return chain;
            };
          },
        });
        return chain;
      },
    };
    const store = supabaseStore(sb as never);
    const busy = await store.busy(SAM, "2026-12-14T00:00:00.000Z", "2026-12-15T00:00:00.000Z");
    expect(busy).toEqual([
      { start: Date.parse(NINE), end: Date.parse(NINE) + 30 * 60_000, bookingId: "b1", booking: true },
      { start: Date.parse(TEN), end: Date.parse(TEN) + 60 * 60_000 },
    ]);
    // Before the database knows video bookings (migration 281) the bookings are still read.
    errors.crm_bookings = { code: "42703", message: "column crm_bookings.meeting_id does not exist" };
    const old = await store.busy(SAM, "2026-12-14T00:00:00.000Z", "2026-12-15T00:00:00.000Z");
    expect(old[0]).toMatchObject({ bookingId: "b1", booking: true });
    expect(asked).toContain("crm_bookings:id, starts_at, ends_at, task_id");
  });

  it("tells the set-up page whether a video call can be offered, and only somebody signed in", async () => {
    const w = video();
    expect(needsSignIn("host-options")).toBe(true);
    expect(await w.call("host-options", { method: "GET", userId: SAM })).toEqual({ status: 200, json: { video: true } });
    w.state.video = false;
    expect(await w.call("host-options", { method: "GET", userId: SAM })).toEqual({ status: 200, json: { video: false } });
    expect((await w.call("host-options", { method: "GET", userId: null })).status).toBe(401);
    expect((await w.call("host-options", { method: "POST", userId: SAM })).status).toBe(405);
  });

  it("makes a signer only from a secret as strong as the call server asks for", () => {
    expect(videoSigner(undefined)).toBeNull();
    expect(videoSigner("")).toBeNull();
    expect(videoSigner("too-short")).toBeNull();
    expect(typeof videoSigner(SECRET)).toBe("function");
  });
});

describe("what the server reads from the database", () => {
  it("checks a page again, field by field: the browser wrote it", () => {
    const clean = pageFrom({
      id: PAGE, organization_id: ORG, workspace_id: WS, user_id: SAM, slug: "sam-harbour", enabled: "yes", title: "  ", intro: 7, duration_minutes: 20, time_zone: "Mars/Olympus",
      hours: "nine to five", buffer_minutes: -5, notice_minutes: "soon", max_days: 5000, questions: ["  One?  ", 4, "", "Two?"],
      slot_step: 20, daily_max: 0, days_off: "christmas", extra_days: [{ date: "tomorrow" }],
      location_kind: "link", location_detail: "javascript:alert(1)", confirm_email: "true", notify_email: null,
    });
    expect(clean).toMatchObject({
      enabled: false, title: "Meeting", intro: "", durationMinutes: 30, timeZone: "UTC", bufferMinutes: 0, noticeMinutes: 240, maxDays: 30,
      stepMinutes: null, dailyMax: null, daysOff: [], extraDays: [], locationKind: "link", locationDetail: "", confirmEmail: false, notifyEmail: true,
      // Reminders are on for a page until its person switches them off, also for one saved before they existed.
      sendReminders: true,
    });
    expect(pageFrom({ id: PAGE, organization_id: ORG, workspace_id: WS, user_id: SAM, send_reminders: false }).sendReminders).toBe(false);
    expect(clean.hours).toEqual([[], [], [], [], [], [], []]);
    // A page saved before the form builder: its plain questions are asked as optional short texts.
    expect(clean.form).toEqual({
      phone: "optional", company: "hidden", about: "hidden",
      questions: [
        { id: "old1", label: "One?", kind: "short", required: false, options: [] },
        { id: "old2", label: "Two?", kind: "short", required: false, options: [] },
      ],
    });
  });

  it("reads the form, the dates and the video call of a page saved with them", () => {
    const clean = pageFrom({
      id: PAGE, organization_id: ORG, workspace_id: WS, user_id: SAM, slug: "sam-harbour", enabled: true, questions: ["Old?"],
      form: { phone: "required", company: "optional", about: "hidden", questions: [{ id: "q1", label: "Your budget?", kind: "choice", required: true, options: ["Small", "Large"] }] },
      slot_step: 60, daily_max: 4, days_off: [{ from: "2026-12-24", to: "2027-01-02" }], extra_days: [{ date: "2026-12-19", ranges: [{ from: "10:00", to: "12:00" }] }],
      location_kind: "video", location_detail: "https://meet.example/never-used",
    });
    expect(clean).toMatchObject({
      stepMinutes: 60, dailyMax: 4, daysOff: [{ from: "2026-12-24", to: "2027-01-02" }], extraDays: [{ date: "2026-12-19", ranges: [{ from: "10:00", to: "12:00" }] }],
      // A video call has a link of its own for every booking, never one of the page.
      locationKind: "video", locationDetail: "",
    });
    expect(clean.form).toEqual({ phone: "required", company: "optional", about: "hidden", questions: [{ id: "q1", label: "Your budget?", kind: "choice", required: true, options: ["Small", "Large"] }] });
  });

  it("knows the database's two ways of saying the time is taken, and nothing else as that", () => {
    expect(slotTaken({ code: "23P01", message: "booking_slot_taken" })).toBe(true);
    expect(slotTaken({ code: "23505", message: 'duplicate key value violates unique constraint "crm_bookings_one_start"' })).toBe(true);
    // The same private link twice (it cannot happen) is not a taken time.
    expect(slotTaken({ code: "23505", message: 'duplicate key value violates unique constraint "crm_bookings_token_key"' })).toBe(false);
    expect(slotTaken({ code: "42P01", message: "relation does not exist" })).toBe(false);
    expect(slotTaken(null)).toBe(false);
  });
});

describe("what the server writes to a database that is older or newer", () => {
  type Asked = { table: string; op: string; row: Record<string, unknown> | null; filters: Array<[string, unknown]> };
  /** A database client that answers each call with what the test lined up, and keeps what was asked. */
  function fakeDb(answer: (call: Asked) => { data: unknown; error: { code: string; message: string } | null }) {
    const calls: Asked[] = [];
    const sb = {
      from: (table: string) => {
        const call: Asked = { table, op: "select", row: null, filters: [] };
        const chain: Record<string, unknown> = new Proxy({}, {
          get: (_t, key: string) => {
            if (key === "then") {
              calls.push(call);
              return (resolve: (v: unknown) => unknown) => Promise.resolve(answer(call)).then(resolve);
            }
            return (...args: unknown[]) => {
              if (key === "insert" || key === "update") { call.op = key; call.row = { ...(args[0] as Record<string, unknown>) }; }
              if (key === "eq") call.filters.push([String(args[0]), args[1]]);
              return chain;
            };
          },
        });
        return chain;
      },
    };
    return { store: supabaseStore(sb as never), calls };
  }
  const ROW = {
    id: "b1", page_id: PAGE, organization_id: ORG, workspace_id: WS, user_id: SAM, title: "Intro call", starts_at: NINE, ends_at: "2026-12-14T09:30:00.000Z",
    name: "Elena Rossi", email: "elena@harbourdental.example", time_zone: "Europe/Rome", location_kind: "phone", status: "booked", sequence: 0,
  };
  const NO_COLUMN = { code: "42703", message: "column crm_bookings.remind_token_hash does not exist" };

  it("opens a booking with the link of a reminder too", async () => {
    const db = fakeDb((c) => ({ data: c.filters[0][0] === "remind_token_hash" ? ROW : null, error: null }));
    expect((await db.store.bookingByToken("f".repeat(64)))?.id).toBe("b1");
    expect(db.calls.map((c) => c.filters[0][0])).toEqual(["token_hash", "remind_token_hash"]);
    // The link of the confirmation is looked up first, and alone when it is the one.
    const first = fakeDb(() => ({ data: ROW, error: null }));
    await first.store.bookingByToken("f".repeat(64));
    expect(first.calls).toHaveLength(1);
  });

  it("still answers a wrong link with nothing before the database has reminder links", async () => {
    const db = fakeDb((c) => (c.filters[0][0] === "remind_token_hash" ? { data: null, error: NO_COLUMN } : { data: null, error: null }));
    expect(await db.store.bookingByToken("f".repeat(64))).toBeNull();
  });

  it("still moves a booking before the database keeps when it was moved", async () => {
    const db = fakeDb((c) => (c.row && "moved_at" in c.row ? { data: null, error: { code: "PGRST204", message: "Could not find the 'moved_at' column of 'crm_bookings' in the schema cache" } } : { data: null, error: null }));
    expect(await db.store.changeBooking("b1", { startsAt: TEN, endsAt: "2026-12-14T10:30:00.000Z", movedAt: "2026-12-14T07:30:00.000Z" })).toBe("ok");
    expect(db.calls).toHaveLength(2);
    expect(db.calls[1].row).toMatchObject({ starts_at: TEN });
    expect(db.calls[1].row).not.toHaveProperty("moved_at");
  });

  it("writes the log as it is given, and nothing where the log is not there yet", async () => {
    const event: BookingEvent = { organizationId: ORG, workspaceId: WS, userId: SAM, pageId: PAGE, bookingId: "b1", kind: "cancelled", actor: { kind: "member", id: OWNER }, detail: { by: "host" } };
    const db = fakeDb(() => ({ data: null, error: null }));
    await db.store.logEvent!(event);
    expect(db.calls[0]).toMatchObject({ table: "crm_booking_events", op: "insert", row: { user_id: SAM, booking_id: "b1", kind: "cancelled", actor_kind: "member", actor_id: OWNER, detail: { by: "host" } } });
    const booker = fakeDb(() => ({ data: null, error: null }));
    await booker.store.logEvent!({ ...event, actor: { kind: "booker" } });
    expect(booker.calls[0].row).toMatchObject({ actor_kind: "booker", actor_id: null });
    const old = fakeDb(() => ({ data: null, error: { code: "PGRST205", message: "Could not find the table 'public.crm_booking_events' in the schema cache" } }));
    await expect(old.store.logEvent!(event)).resolves.toBeUndefined();
  });

  it("reads no reminders, and so sends none, before the database can keep them", async () => {
    const old = fakeDb(() => ({ data: null, error: { code: "42P01", message: 'relation "crm_booking_reminders" does not exist' } }));
    expect(await old.store.remindersFor(["b1"])).toBeNull();
    const now = fakeDb(() => ({ data: [{ id: "r1", booking_id: "b1", kind: "day", recipient: "booker", starts_at: NINE, status: "sent", attempts: 1, claimed_at: NINE }, { id: "r2", booking_id: "b1", kind: "week", recipient: "booker", starts_at: NINE, status: "sent", attempts: 1, claimed_at: NINE }], error: null }));
    expect(await now.store.remindersFor(["b1"])).toEqual([{ id: "r1", bookingId: "b1", kind: "day", to: "booker", startsAt: NINE, status: "sent", attempts: 1, claimedAt: NINE }]);
  });

  it("takes a reminder only when the database had none like it", async () => {
    const free = fakeDb(() => ({ data: { id: "r1" }, error: null }));
    expect(await free.store.claimReminder({ bookingId: "b1", kind: "hour", to: "host", startsAt: NINE }, NINE)).toBe("r1");
    expect(free.calls[0].row).toMatchObject({ booking_id: "b1", kind: "hour", recipient: "host", starts_at: NINE, status: "claimed", attempts: 1 });
    const taken = fakeDb(() => ({ data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "crm_booking_reminders_once"' } }));
    expect(await taken.store.claimReminder({ bookingId: "b1", kind: "hour", to: "host", startsAt: NINE }, NINE)).toBeNull();
  });

  it("plans a reminder from when the meeting got its time: when it was booked, or last moved", async () => {
    const db = fakeDb(() => ({ data: [{ ...ROW, created_at: "2026-12-10T09:00:00.000Z" }, { ...ROW, id: "b2", created_at: "2026-12-10T09:00:00.000Z", moved_at: "2026-12-12T15:00:00+00:00", remind_token_hash: "a".repeat(64) }], error: null }));
    const got = await db.store.bookingsToRemind(NINE, TEN, 10);
    expect(got.map((b) => [b.id, b.setAt, b.remindTokenHash])).toEqual([["b1", "2026-12-10T09:00:00.000Z", null], ["b2", "2026-12-12T15:00:00.000Z", "a".repeat(64)]]);
  });
});

describe("when the owner closed Booking for the person", () => {
  const GONE = { status: 404, json: { error: PAGE_GONE_MESSAGE } };
  /** Sam's page is switched on; what the owner chose for Sam on the Team page is what changes. */
  const closed = (access: { role: string | null; rows?: Record<string, string> } = { role: "member", rows: { booking: "off" } }) => {
    const w = world();
    w.state.access = { role: access.role, rows: access.rows ?? {} };
    return w;
  };
  /** Elena booked nine o'clock while Sam still had Booking; then the owner closed it. */
  const bookedThenClosed = async (over: Partial<StoredPage> = {}) => {
    const w = world(over);
    const reply = (await w.book()).json as BookReply;
    w.state.mails.length = 0;
    w.state.notices.length = 0;
    w.state.access = { role: "member", rows: { booking: "off" } };
    return { w, token: reply.token };
  };

  it("answers a visitor exactly like a page that is switched off, and never says why", async () => {
    const w = closed();
    const off = world({ enabled: false });
    const read = await w.call("page", { method: "GET" });
    expect(read).toEqual(GONE);
    expect(read).toEqual(await off.call("page", { method: "GET" }));
    const booked = await w.book();
    expect(booked).toEqual(GONE);
    expect(booked).toEqual(await off.book());
    expect(JSON.stringify([read, booked])).not.toMatch(/owner|access|closed|team|member|Sam/i);
    // Nothing was made of it.
    expect(w.state.bookings).toEqual([]);
    expect(w.state.leads).toEqual([]);
    expect(w.state.notices).toEqual([]);
    expect(w.state.events).toEqual([]);
  });

  it("goes by the same rule as the app: an admin, a member by their rows, a viewer never, the owner always", async () => {
    const status = async (role: string | null, rows: Record<string, string> = {}) => (await closed({ role, rows }).call("page", { method: "GET" })).status;
    expect(await status("owner", { booking: "off" })).toBe(200);
    expect(await status("admin")).toBe(200);
    expect(await status("admin", { booking: "off" })).toBe(404);
    expect(await status("member")).toBe(200);
    expect(await status("member", { booking: "use" })).toBe(200);
    expect(await status("member", { booking: "off" })).toBe(404);
    // As they had it while Booking was a part of the CRM.
    expect(await status("member", { crm: "off" })).toBe(404);
    expect(await status("member", { crm: "use", crm_booking: "off" })).toBe(404);
    expect(await status("member", { crm: "off", booking: "use" })).toBe(200);
    expect(await status("viewer", { booking: "use" })).toBe(404);
  });

  it("is gone too when the person is no longer in the organisation", async () => {
    const w = closed({ role: null });
    expect(await w.call("page", { method: "GET" })).toEqual(GONE);
    expect(await w.book()).toEqual(GONE);
    expect(w.state.bookings).toEqual([]);
  });

  it("keeps working when who has Booking cannot be read: an outage turns no lead away", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const w = closed();
      w.state.accessFails = true;
      expect((await w.call("page", { method: "GET" })).status).toBe(200);
      expect((await w.book()).status).toBe(200);
      expect(w.state.bookings).toHaveLength(1);
      // It is written down for us, with nothing of the visitor or the person in it.
      expect(said).toHaveBeenCalled();
      expect(JSON.stringify(said.mock.calls)).not.toMatch(/elena|harbourdental|sam-harbour/i);
    } finally {
      said.mockRestore();
    }
  });

  it("keeps working on a server whose store cannot ask yet", async () => {
    const w = closed();
    (w.deps.store as { hostAccess?: unknown }).hostAccess = undefined;
    expect((await w.call("page", { method: "GET" })).status).toBe(200);
    expect((await w.book()).status).toBe(200);
  });

  it("still counts every try against the sender, and a robot learns nothing either", async () => {
    const w = closed();
    w.state.over.add("look:");
    expect(await w.call("page", { method: "GET" })).toEqual({ status: 429, json: { error: TOO_MANY_MESSAGE } });
    const robot = closed();
    expect(await robot.book({ website: "https://spam.example" })).toEqual(await world({ enabled: false }).book({ website: "https://spam.example" }));
  });

  it("does not ask for a page that is switched off or not there: there is nothing to close", async () => {
    const off = world({ enabled: false });
    await off.call("page", { method: "GET" });
    await off.call("page", { method: "GET", slug: "nobody-here" });
    expect(off.state.accessReads).toBe(0);
  });

  it("keeps a meeting that was already booked, and shows it to the booker", async () => {
    const { w, token } = await bookedThenClosed();
    expect(w.state.bookings[0]).toMatchObject({ status: "booked", startsAt: NINE });
    expect(w.state.followUps).toHaveLength(1);
    const out = await w.call("manage", { method: "GET", token });
    expect(out.status).toBe(200);
    // Still theirs to cancel; there is no page to pick another time on.
    expect(out.json as BookingView).toMatchObject({ status: "booked", start: NINE, title: "Intro call", hostName: "Sam Carter", canChange: true, slug: null });
    // Just as with a page that is switched off.
    const off = world();
    const other = ((await off.book()).json as BookReply).token;
    off.state.page = { ...off.state.page!, enabled: false };
    expect(out.json).toEqual((await off.call("manage", { method: "GET", token: other })).json);
  });

  it("lets the booker cancel it: the time is free, the follow-up is gone, the person is told", async () => {
    const { w, token } = await bookedThenClosed({ confirmEmail: true });
    const out = await w.call("cancel", { token });
    expect(out.status).toBe(200);
    // Nothing to book a new time on.
    expect((out.json as ChangeReply).booking).toMatchObject({ status: "cancelled", canChange: false, slug: null });
    expect(w.state.bookings[0].status).toBe("cancelled");
    expect(w.state.followUps).toHaveLength(0);
    expect(w.state.notices).toEqual([expect.objectContaining({ to: [SAM], title: "Booking cancelled" })]);
    expect(w.state.mails[0].subject).toContain("Cancelled");
    expect(w.state.events.at(-1)).toMatchObject({ kind: "cancelled", actor: { kind: "booker" } });
  });

  it("lets the person and the owner cancel it from the app", async () => {
    const { w } = await bookedThenClosed();
    expect((await w.call("host-cancel", { userId: OWNER, body: { id: "booking-1" } })).status).toBe(200);
    expect(w.state.bookings[0].status).toBe("cancelled");
  });

  it("refuses another time with a plain sentence, and changes nothing", async () => {
    const { w, token } = await bookedThenClosed({ confirmEmail: true });
    const out = await w.call("move", { token, body: { start: TEN } });
    expect(out).toEqual({ status: 404, json: { error: MOVE_CLOSED_MESSAGE } });
    expect(MOVE_CLOSED_MESSAGE).not.toMatch(/owner|access|closed|team|switched/i);
    expect(w.state.bookings[0]).toMatchObject({ status: "booked", startsAt: NINE, sequence: 0 });
    expect(w.state.followUps[0].dueAt).toBe(NINE);
    expect(w.state.mails).toEqual([]);
    expect(w.state.notices).toEqual([]);
    // The times of the page are not handed out to them either.
    expect(await w.call("page", { method: "GET", token })).toEqual(GONE);
  });

  it("says the same when the page is switched off, so nobody can tell the two apart", async () => {
    const { w, token } = await bookedThenClosed();
    const off = world();
    const other = ((await off.book()).json as BookReply).token;
    off.state.page = { ...off.state.page!, enabled: false };
    expect(await w.call("move", { token, body: { start: TEN } })).toEqual(await off.call("move", { token: other, body: { start: TEN } }));
  });

  it("still lets them move while who has Booking cannot be read", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { w, token } = await bookedThenClosed();
      w.state.accessFails = true;
      expect((await w.call("move", { token, body: { start: TEN } })).status).toBe(200);
      expect(((await w.call("manage", { method: "GET", token })).json as BookingView).slug).toBe("sam-harbour");
    } finally {
      said.mockRestore();
    }
  });

  it("takes bookings again as soon as the owner opens Booking again", async () => {
    const { w, token } = await bookedThenClosed();
    w.state.access = { role: "member", rows: { booking: "use" } };
    expect((await w.call("page", { method: "GET" })).status).toBe(200);
    expect((await w.call("move", { token, body: { start: TEN } })).status).toBe(200);
    expect(((await w.call("manage", { method: "GET", token })).json as BookingView).slug).toBe("sam-harbour");
  });
});

describe("the door itself", () => {
  it("knows only its own actions", async () => {
    const w = world();
    expect((await w.call("delete-everything")).status).toBe(404);
    expect((await w.call("page", { method: "POST" })).status).toBe(405);
    expect((await w.call("book", { method: "GET" })).status).toBe(405);
  });

  const req = (over: Record<string, unknown>) => ({ method: "GET", headers: { "x-forwarded-for": "203.0.113.9" }, query: {}, body: undefined, ...over }) as never;
  const res = () => {
    const out = { status: 0, body: undefined as unknown, headers: {} as Record<string, string> };
    const r = {
      setHeader: (k: string, v: string) => void (out.headers[k] = v),
      status: (s: number) => ((out.status = s), r),
      json: (b: unknown) => void (out.body = b),
      end: () => undefined,
    };
    return { out, r: r as never };
  };

  it("goes through the lead form's function: /api/lead-form?booking=<action>", async () => {
    const seen: unknown[] = [];
    const deps: LeadFormHandlerDeps = {
      route: async () => ({ status: 200, json: { form: true } }),
      build: () => ({ store: {} as never }),
      booking: { route: async (_d, r) => (seen.push(r), { status: 200, json: { booking: true } }), build: () => ({}) as never, signedIn: async () => null },
    };
    const handler = leadFormHandler(deps);
    const a = res();
    await handler(req({ query: { booking: "page", slug: "sam-harbour" } }), a.r);
    expect(a.out.body).toEqual({ booking: true });
    expect(seen[0]).toMatchObject({ method: "GET", action: "page", slug: "sam-harbour", token: "", userId: null });
    // Without ?booking it is the web form, as before.
    const b = res();
    await handler(req({ query: { id: "0f000000-0000-4000-8000-000000000001" } }), b.r);
    expect(b.out.body).toEqual({ form: true });
  });

  it("takes a booking with long answers in any alphabet, and nothing far larger", async () => {
    const handler = leadFormHandler({
      route: async () => ({ status: 200, json: { form: true } }),
      build: () => ({ store: {} as never }),
      booking: { route: async () => ({ status: 200, json: { booking: true } }), build: () => ({}) as never, signedIn: async () => null },
    });
    const sized = async (query: Record<string, string>, bytes: number) => {
      const a = res();
      await handler(req({ method: "POST", query, headers: { "content-length": String(bytes) }, body: {} }), a.r);
      return a.out.status;
    };
    // More than a web form may send, and still a booking.
    expect(await sized({ id: "0f000000-0000-4000-8000-000000000001" }, MAX_BODY_BYTES + 1)).toBe(413);
    expect(await sized({ booking: "book", slug: "sam-harbour" }, MAX_BODY_BYTES + 1)).toBe(200);
    expect(await sized({ booking: "book", slug: "sam-harbour" }, MAX_BOOKING_BODY_BYTES)).toBe(200);
    expect(await sized({ booking: "book", slug: "sam-harbour" }, MAX_BOOKING_BODY_BYTES + 1)).toBe(413);
  });

  it("asks who is signed in only for cancelling from the CRM and for what the set-up page may offer", async () => {
    const signedIn = vi.fn(async () => ({ userId: SAM }));
    const seen: Array<{ userId?: string | null }> = [];
    const handler = leadFormHandler({
      route: async () => ({ status: 200, json: {} }),
      build: () => ({ store: {} as never }),
      booking: { route: async (_d, r) => (seen.push(r), { status: 200, json: {} }), build: () => ({}) as never, signedIn },
    });
    await handler(req({ method: "POST", query: { booking: "book", slug: "sam-harbour" }, body: {} }), res().r);
    expect(signedIn).not.toHaveBeenCalled();
    await handler(req({ method: "POST", query: { booking: "host-cancel" }, body: { id: "booking-1" } }), res().r);
    expect(signedIn).toHaveBeenCalledTimes(1);
    expect(seen[1].userId).toBe(SAM);
    await handler(req({ method: "GET", query: { booking: "host-options" } }), res().r);
    expect(signedIn).toHaveBeenCalledTimes(2);
    expect(seen[2]).toMatchObject({ action: "host-options", userId: SAM });
  });

  it("never shows a visitor what went wrong inside", async () => {
    const handler = leadFormHandler({
      route: async () => ({ status: 200, json: {} }),
      build: () => ({ store: {} as never }),
      booking: { route: async () => { throw new Error('relation "crm_bookings" does not exist'); }, build: () => ({}) as never, signedIn: async () => null },
    });
    const a = res();
    await handler(req({ query: { booking: "page", slug: "sam-harbour" } }), a.r);
    expect(a.out.status).toBe(500);
    expect(JSON.stringify(a.out.body)).not.toContain("crm_bookings");
  });
});
