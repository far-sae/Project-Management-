// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { BOOKS_PER_PAGE_DAY, BOOKS_PER_SENDER, route, tokenHash, type BookingDeps, type BookingMail } from "../../../api/_booking/router";
import {
  BOOKING_GONE_MESSAGE, EMAIL_MESSAGE, NAME_MESSAGE, NOT_YOURS_MESSAGE, PAGE_GONE_MESSAGE, PHONE_MESSAGE, SLOT_NOT_FREE_MESSAGE, SLOT_TAKEN_MESSAGE,
  TOO_LATE_MESSAGE, TOO_LONG_MESSAGE, TOO_MANY_MESSAGE, type BookReply, type BookingView, type ChangeReply, type PublicPage,
} from "../../../api/_booking/shared/types";
import { pageFrom, slotTaken, type BookingStore, type BusyTime, type NewBooking, type StoredBooking, type StoredPage } from "../../../api/_booking/store";
import { leadFormHandler, type LeadFormHandlerDeps } from "../../../api/lead-form";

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

const page = (over: Partial<StoredPage> = {}): StoredPage => ({
  id: PAGE, organizationId: ORG, workspaceId: WS, userId: SAM, slug: "sam-harbour", enabled: true, title: "Intro call", intro: "A short first talk.",
  durationMinutes: 30, timeZone: "Europe/London", hours: weekdays, bufferMinutes: 0, noticeMinutes: 60, maxDays: 14,
  questions: ["What would you like to talk about?"], locationKind: "phone", locationDetail: "", confirmEmail: false, notifyEmail: false, ...over,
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
  };
  const overlaps = (a: { startsAt: string; endsAt: string }, b: { startsAt: string; endsAt: string }) => a.startsAt < b.endsAt && a.endsAt > b.startsAt;
  const store: BookingStore = {
    pageBySlug: async (slug) => (state.page && state.page.slug === slug ? state.page : null),
    pageById: async (id) => (state.page && state.page.id === id ? state.page : null),
    host: async (userId) => (userId === SAM ? { name: "Sam Carter", email: "sam@harbourdental.example" } : { name: "", email: null }),
    workspaceName: async () => "Harbour Dental",
    busy: async (userId) => [
      ...state.busy,
      ...state.bookings.filter((b) => b.userId === userId && b.status === "booked").map((b) => ({ start: Date.parse(b.startsAt), end: Date.parse(b.endsAt), bookingId: b.id })),
    ],
    insertBooking: async (b: NewBooking) => {
      if (state.bookings.some((x) => x.userId === b.userId && x.status === "booked" && overlaps(x, b))) return "taken";
      const id = `booking-${state.bookings.length + 1}`;
      const { tokenHash: hash, ...rest } = b;
      state.bookings.push({ ...rest, id, contactId: null, taskId: null, status: "booked", sequence: 0 });
      state.hashes.set(hash, id);
      return { id };
    },
    // A copy each time, as a database gives: what is read does not change when the row does.
    bookingByToken: async (hash) => state.bookings.filter((b) => b.id === state.hashes.get(hash)).map((b) => ({ ...b }))[0] ?? null,
    bookingById: async (id) => state.bookings.filter((b) => b.id === id).map((b) => ({ ...b }))[0] ?? null,
    changeBooking: async (id, patch) => {
      const b = state.bookings.find((x) => x.id === id)!;
      const next = { ...b, ...Object.fromEntries(Object.entries(patch).filter(([k]) => k !== "cancelledAt" && k !== "cancelledBy")) } as StoredBooking;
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
      return id;
    },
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
  };
  const call = (action: string, extra: Partial<Parameters<typeof route>[1]> = {}) =>
    route(deps, { method: "POST", action, slug: "sam-harbour", token: "", body: {}, senderHash: "visitor-1", userId: null, ...extra });
  const read = async () => (await call("page", { method: "GET" })).json as PublicPage;
  const book = (body: Record<string, unknown> = {}) =>
    call("book", { body: { start: NINE, name: "Elena Rossi", email: "Elena@HarbourDental.example", phone: "+44 20 7946 0000", answers: ["Our website"], timeZone: "Europe/Rome", ...body } });
  return { state, deps, call, read, book };
}

describe("the page a visitor reads", () => {
  it("gives the page's words and the free times, and nothing else", async () => {
    const w = world();
    const out = await w.call("page", { method: "GET" });
    expect(out.status).toBe(200);
    const got = out.json as PublicPage;
    expect(Object.keys(got).sort()).toEqual(["durationMinutes", "hostName", "intro", "location", "questions", "slots", "slug", "timeZone", "title"]);
    expect(got).toMatchObject({ slug: "sam-harbour", hostName: "Sam Carter", title: "Intro call", durationMinutes: 30, timeZone: "Europe/London", location: "phone", questions: ["What would you like to talk about?"] });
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
    expect(w.state.notices[0].link).toBe("/crm/booking");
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
    expect(await w.book({ answers: ["x".repeat(501)] })).toEqual({ status: 400, json: { error: TOO_LONG_MESSAGE } });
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
    await w.book({ answers: ["  <b>Our</b>\r\nwebsite  ", "an answer to nothing", { not: "text" }] });
    expect(w.state.bookings[0].answers).toEqual([{ question: "What would you like to talk about?", answer: "<b>Our</b>\nwebsite" }]);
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

describe("what the server reads from the database", () => {
  it("checks a page again, field by field: the browser wrote it", () => {
    const clean = pageFrom({
      id: PAGE, organization_id: ORG, workspace_id: WS, user_id: SAM, slug: "sam-harbour", enabled: "yes", title: "  ", intro: 7, duration_minutes: 20, time_zone: "Mars/Olympus",
      hours: "nine to five", buffer_minutes: -5, notice_minutes: "soon", max_days: 5000, questions: ["  One?  ", 4, "", "Two?", "Three?", "Four?"],
      location_kind: "link", location_detail: "javascript:alert(1)", confirm_email: "true", notify_email: null,
    });
    expect(clean).toMatchObject({
      enabled: false, title: "Meeting", intro: "", durationMinutes: 30, timeZone: "UTC", bufferMinutes: 0, noticeMinutes: 240, maxDays: 30,
      questions: ["One?", "Two?", "Three?"], locationKind: "link", locationDetail: "", confirmEmail: false, notifyEmail: true,
    });
    expect(clean.hours).toEqual([[], [], [], [], [], [], []]);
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

  it("asks who is signed in only for cancelling from the CRM", async () => {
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
