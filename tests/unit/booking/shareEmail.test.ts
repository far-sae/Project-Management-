// @vitest-environment node
// "Email this link" on the Booking page, on the server: the person's own link
// goes to a few people at once, each in an email of their own, from the CRM's
// mailbox, with everything an email to a lead already respects. Mail is a
// fake: nothing here is sent for real.
import { describe, expect, it } from "vitest";
import type { ShareBooking } from "../../../api/_booking/shareEmail";
import { SHARE_AT_ONCE_MAX, type ShareCheck, type ShareResult, type ShareSender } from "../../../api/_booking/shared/share";
import type { BookingEvent, HostAccess } from "../../../api/_booking/store";
import { DEFAULT_CRM_EMAIL_SETTINGS } from "../../../api/_signroom/crmEmail";
import { readKey } from "../../../api/_signroom/mailbox/crypto";
import { errorOf, MEMBER, ORG, OTHER_OWNER, OUTSIDER, OWNER, VIEWER, world, WS, WS_OTHER } from "../automation/server/helpers";
import { fakeTransport, KEY, mailboxRow } from "../signroom/server/mailboxFixtures";

const PAGE = "0d000000-0000-4000-8000-000000000001";
const LINK = "https://taskcalendar.example/book/sam-carter";
const WORDS = { subject: "Book a time: Intro call", body: "Hi {{first_name}},\n\nPlease pick a time here:\n{{booking_link}}\n\nSam Carter" };

function setup(over: { mail?: boolean } = {}) {
  const w = world({ mail: over.mail });
  const events: BookingEvent[] = [];
  const state = {
    page: { id: PAGE, slug: "sam-carter", enabled: true } as { id: string; slug: string; enabled: boolean } | null,
    access: new Map<string, HostAccess>([
      [OWNER.id, { role: "admin", rows: {} }], [MEMBER.id, { role: "member", rows: {} }], [VIEWER.id, { role: "viewer", rows: {} }],
    ]),
    gone: new Set<string>(),
    logFails: false,
  };
  const booking: ShareBooking = {
    site: "https://taskcalendar.example",
    page: async (workspaceId) => (workspaceId === WS ? state.page : null),
    access: async (_org, userId) => state.access.get(userId) ?? { role: null, rows: {} },
    leadByEmail: async (workspaceId, email) => w.store.leads().find((l) => l.workspaceId === workspaceId && l.email.toLowerCase() === email) ?? null,
    suppressed: async (organizationId, emails) => {
      const out = new Map();
      for (const email of emails) {
        const why = await w.store.emailSuppressed(organizationId, email);
        if (why) out.set(email, why);
      }
      return out;
    },
    doNotContact: async (_org, emails) => new Set(emails.filter((e) => state.gone.has(e))),
    logEvent: async (event) => {
      if (state.logFails) throw new Error("relation does not exist");
      events.push(event);
    },
  };
  w.deps.booking = booking;
  const elena = w.store.seedLead({ workspaceId: WS, firstName: "Elena", lastName: "Rossi", email: "elena@harbourdental.example", leadStatus: "new" });
  const tom = w.store.seedLead({ workspaceId: WS, firstName: "Tom", lastName: "Okafor", email: "tom@okafor.example" });
  const send = (body: Record<string, unknown>, user = OWNER) => w.call(user, "POST", "booking-link/send", { ...WORDS, ...body });
  const sent = () => w.resend.calls.map((c) => c.body);
  return { w, events, state, elena, tom, send, sent };
}

/** The workspace's CRM mailbox (SMTP), so mail goes from it. */
function withCrmMailbox(w: ReturnType<typeof world>) {
  const transport = fakeTransport();
  w.mail.key = readKey(KEY);
  w.mail.transport = transport.factory;
  w.mail.lookup = async () => [{ address: "142.250.27.108", family: 4 }];
  w.mailStore.seedMailbox(mailboxRow({ workspace_id: WS, from_email: "sam@harbourdental.example", username: "sam@harbourdental.example" }));
  return transport;
}

describe("the booking link, emailed to a few people at once", () => {
  it("gives each person an email of their own, with their first name and the sender's own link", async () => {
    const s = setup();
    const out = await s.send({ leadIds: [s.elena.id, s.tom.id], emails: ["dana@studio.example"] });
    expect(out.status).toBe(200);
    expect(out.json as ShareResult).toEqual({ sent: 3, queued: 0, when: "", leftOut: [], notSent: 0, problem: null });
    // Never everybody in one email: one address each.
    expect(s.sent().map((m) => m.to)).toEqual([["elena@harbourdental.example"], ["tom@okafor.example"], ["dana@studio.example"]]);
    expect(s.sent().every((m) => m.cc === undefined && m.bcc === undefined)).toBe(true);
    expect(s.sent()[0].subject).toBe("Book a time: Intro call");
    expect(s.sent()[0].text).toContain(`Hi Elena,\n\nPlease pick a time here:\n${LINK}\n\nSam Carter`);
    expect(s.sent()[1].text).toContain("Hi Tom,");
    // Somebody whose name is not known is still greeted well.
    expect(s.sent()[2].text).toContain("Hi,\n\nPlease pick a time here:");
  });

  it("takes the link from the sender's own page, never from the request", async () => {
    const s = setup();
    await s.send({ leadIds: [s.elena.id], link: "https://evil.example/book/x", booking_link: "https://evil.example" });
    expect(s.sent()[0].text).toContain(LINK);
    expect(JSON.stringify(s.sent())).not.toContain("evil.example");
  });

  it("is a normal email to a lead: on the timeline, with the words that went", async () => {
    const s = setup();
    await s.send({ leadIds: [s.elena.id] }, MEMBER);
    const line = s.w.store.activities().find((a) => a.contactId === s.elena.id && a.type === "email");
    expect(line?.description).toContain("Sent “Book a time: Intro call”");
    expect(line?.description).toContain(LINK);
    expect(line?.userId).toBe(MEMBER.id);
    expect(s.w.store.leads().find((l) => l.id === s.elena.id)?.leadStatus).toBe("attempted_to_contact");
    // One email to one lead goes as it was written: no line about stopping emails.
    expect(s.sent()[0].text).not.toMatch(/rather not get emails/);
  });

  it("writes to a typed address as the lead it belongs to", async () => {
    const s = setup();
    const out = await s.send({ emails: ["Elena@HarbourDental.example"] });
    expect((out.json as ShareResult).sent).toBe(1);
    expect(s.sent()[0].text).toContain("Hi Elena,");
    expect(s.w.store.activities().filter((a) => a.contactId === s.elena.id && a.type === "email")).toHaveLength(1);
  });

  it("emails somebody once when they were picked and typed", async () => {
    const s = setup();
    const out = await s.send({ leadIds: [s.elena.id, s.elena.id], emails: ["elena@harbourdental.example", "elena@harbourdental.example"] });
    expect((out.json as ShareResult).sent).toBe(1);
    expect(s.sent()).toHaveLength(1);
  });

  it("says how to stop these emails when it goes to several people or to somebody who is not a lead", async () => {
    const s = setup();
    await s.send({ leadIds: [s.elena.id], emails: ["dana@studio.example"] });
    // A lead gets the link that stops all email; a stranger is asked to reply.
    expect(s.sent()[0].text).toMatch(/unsubscribe here: https:\/\/app\.example\.com\/api\/email\/unsubscribe\?c=/);
    expect(s.sent()[1].text).toMatch(/reply to this email and say so/);
    // TaskCalendar's own small line is added where every email passes, once.
    expect(s.sent()[0].text.match(/Sent with TaskCalendar/g)).toHaveLength(1);
  });

  it("goes from the CRM mailbox when one is connected, and its answer is read there", async () => {
    const s = setup();
    const transport = withCrmMailbox(s.w);
    const out = await s.send({ leadIds: [s.elena.id], emails: ["dana@studio.example"], fromMailbox: "main" });
    expect((out.json as ShareResult).sent).toBe(2);
    expect(transport.sent.every((m) => m.from.address === "sam@harbourdental.example")).toBe(true);
    expect(s.w.resend.calls).toHaveLength(0);
    expect(transport.sent.map((m) => m.to)).toEqual(["elena@harbourdental.example", "dana@studio.example"]);
    expect(transport.sent.every((m) => m.replyTo === "sam@harbourdental.example")).toBe(true);
    // Kept for the lead, so the answer shows in the CRM inbox and on the timeline.
    expect(s.w.store.leadEmails().map((e) => e.contactId)).toEqual([s.elena.id]);
  });
});

describe("who is left out", () => {
  it("never writes to somebody who asked for no more email, bounced, or asked to be deleted, and names them", async () => {
    const s = setup();
    s.w.store.leadUnsubscribes(ORG, "elena@harbourdental.example");
    s.w.store.leadUnsubscribes(ORG, "old@bounced.example", "bounced");
    s.state.gone.add("gone@erased.example");
    const out = await s.send({ leadIds: [s.elena.id, s.tom.id], emails: ["old@bounced.example", "gone@erased.example"] });
    expect(out.json as ShareResult).toMatchObject({
      sent: 1,
      leftOut: [
        { email: "elena@harbourdental.example", why: "unsubscribed" },
        { email: "old@bounced.example", why: "bounced" },
        { email: "gone@erased.example", why: "do_not_contact" },
      ],
    });
    expect(s.sent().map((m) => m.to)).toEqual([["tom@okafor.example"]]);
  });

  it("never writes to a lead of another workspace, or to something that is not an address", async () => {
    const s = setup();
    const theirs = s.w.store.seedLead({ workspaceId: WS_OTHER, firstName: "Otto", email: "otto@elsewhere.example" });
    const out = await s.send({ leadIds: [theirs.id, "not-an-id", s.tom.id], emails: ["<b>x</b>", "nobody"] });
    expect((out.json as ShareResult).sent).toBe(1);
    expect(JSON.stringify(s.sent())).not.toContain("otto@elsewhere.example");
    expect(errorOf(await s.send({ leadIds: [theirs.id] }))).toBe("Choose at least one person to email.");
  });

  it("answers who would be left out before anything is sent", async () => {
    const s = setup();
    s.w.store.leadUnsubscribes(ORG, "elena@harbourdental.example");
    s.state.gone.add("gone@erased.example");
    const out = await s.w.call(OWNER, "POST", "booking-link/check", { emails: ["elena@harbourdental.example", "tom@okafor.example", "gone@erased.example", "nope"] });
    expect(out.status).toBe(200);
    expect(out.json as ShareCheck).toEqual({
      leftOut: [{ email: "elena@harbourdental.example", why: "unsubscribed" }, { email: "gone@erased.example", why: "do_not_contact" }],
      now: true,
      when: "",
    });
    expect(s.sent()).toHaveLength(0);
  });
});

describe("how many, and when", () => {
  it("sends to no more than a few at once: more is a campaign", async () => {
    const s = setup();
    const emails = Array.from({ length: SHARE_AT_ONCE_MAX + 1 }, (_, i) => `person${i}@list.example`);
    const out = await s.send({ emails });
    expect(out.status).toBe(400);
    expect(errorOf(out)).toBe(`That is more than ${SHARE_AT_ONCE_MAX} people. Send it as a campaign from the Email page.`);
    expect(s.sent()).toHaveLength(0);
    expect(s.events).toHaveLength(0);
  });

  it("lets emails to leads wait for the sending hours, and tells that the others cannot wait", async () => {
    const s = setup();
    await s.w.mailStore.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, hoursOn: true, startHour: 11, endHour: 17 });
    const out = await s.send({ leadIds: [s.elena.id, s.tom.id], emails: ["dana@studio.example"] });
    const got = out.json as ShareResult;
    expect(got).toMatchObject({ sent: 0, queued: 2, notSent: 1 });
    expect(got.when).toMatch(/It goes on Wednesday at 11:00/);
    expect(got.problem).toMatch(/not a lead yet/);
    expect(s.sent()).toHaveLength(0);
    const waiting = s.w.store.crmEmailQueue();
    expect(waiting.map((q) => q.contactId)).toEqual([s.elena.id, s.tom.id]);
    expect(waiting[0]).toMatchObject({ kind: "lead-email", subject: "Book a time: Intro call", userId: OWNER.id });
    // The waiting email is this person's own already, with the way to stop.
    expect(waiting[0].body).toContain(`Hi Elena,\n\nPlease pick a time here:\n${LINK}`);
    expect(waiting[0].body).toMatch(/unsubscribe here/);
  });

  it("stops at a sending limit, and says how far it came", async () => {
    const s = setup();
    let spent = 0;
    s.w.mail.spend = async () => (++spent > 2 ? { ok: false, minutesLeft: 1 } : { ok: true });
    const out = await s.send({ leadIds: [s.elena.id, s.tom.id], emails: ["dana@studio.example", "kim@studio.example"] });
    expect(out.status).toBe(200);
    expect(out.json as ShareResult).toMatchObject({ sent: 2, notSent: 2, problem: "You can send up to 20 emails a minute. Try again in a minute." });
    expect(s.sent()).toHaveLength(2);
  });

  it("says so plainly when email cannot be sent from this server", async () => {
    const s = setup({ mail: false });
    const out = await s.send({ leadIds: [s.elena.id] });
    expect(out.status).toBe(503);
    expect(errorOf(out)).not.toMatch(/RESEND|SIGNROOM|key|migration/i);
  });
});

describe("the email itself", () => {
  it("needs a subject, some words and the link's word, and knows only its two fill-in words", async () => {
    const s = setup();
    expect(errorOf(await s.send({ leadIds: [s.elena.id], subject: " " }))).toBe("Give the email a subject.");
    expect(errorOf(await s.send({ leadIds: [s.elena.id], body: "Come and see us." }))).toMatch(/Keep \{\{booking_link\}\}/);
    expect(errorOf(await s.send({ leadIds: [s.elena.id], body: "Hi {{company}} {{booking_link}}" }))).toMatch(/\{\{company\}\} is not filled in here/);
    expect(s.sent()).toHaveLength(0);
  });

  it("keeps the subject on one line", async () => {
    const s = setup();
    await s.send({ leadIds: [s.elena.id], subject: "Hello {{first_name}}\r\nBcc: x@y.example" });
    expect(s.sent()[0].subject).toBe("Hello Elena Bcc: x@y.example");
  });
});

describe("who may send it", () => {
  it("is for the people of the workspace who have Booking and may email leads", async () => {
    const s = setup();
    expect((await s.send({ leadIds: [s.elena.id] }, VIEWER)).status).toBe(403);
    expect((await s.send({ leadIds: [s.elena.id] }, OUTSIDER)).status).toBe(403);
    expect((await s.send({ leadIds: [s.elena.id] }, OTHER_OWNER)).status).toBe(403);

    s.state.access.set(MEMBER.id, { role: "member", rows: { crm_lead_email: "off" } });
    const closed = await s.send({ leadIds: [s.elena.id] }, MEMBER);
    expect(closed.status).toBe(403);
    expect(errorOf(closed)).toBe("Emailing leads is switched off for you. Copy the link and send it yourself, or ask the owner of your team.");

    s.state.access.set(MEMBER.id, { role: "member", rows: { booking: "off" } });
    expect(errorOf(await s.send({ leadIds: [s.elena.id] }, MEMBER))).toBe("Booking is switched off for you. Ask the owner of your team.");
    expect(s.sent()).toHaveLength(0);
  });

  it("does not let somebody without the CRM pick leads, only type addresses", async () => {
    const s = setup();
    s.state.access.set(MEMBER.id, { role: "member", rows: { crm: "off", booking: "use" } });
    const out = await s.send({ leadIds: [s.elena.id], emails: ["dana@studio.example"] }, MEMBER);
    expect((out.json as ShareResult).sent).toBe(1);
    expect(s.sent().map((m) => m.to)).toEqual([["dana@studio.example"]]);
  });

  it("needs the person's own page to be on: a link that does not work is not sent", async () => {
    const s = setup();
    s.state.page = { id: PAGE, slug: "sam-carter", enabled: false };
    const off = await s.send({ leadIds: [s.elena.id] });
    expect(off.status).toBe(409);
    expect(errorOf(off)).toBe("Your booking page is off. Switch it on and save it before you send the link.");
    s.state.page = null;
    expect((await s.send({ leadIds: [s.elena.id] })).status).toBe(409);
    expect(s.sent()).toHaveLength(0);
  });
});

describe("what the window is told about the sender", () => {
  it("names the app's own sender when no CRM mailbox is connected, and the person's own link", async () => {
    const s = setup();
    const out = await s.w.call(MEMBER, "GET", "booking-link/sender");
    expect(out.status).toBe(200);
    expect(out.json as ShareSender).toEqual({
      name: "Studio",
      app: { address: "documents@app.example.com", name: "Studio via TaskCalendar", replyTo: null },
      mailboxes: false,
      link: LINK,
      canEmail: true,
      canPickLeads: true,
      atOnce: SHARE_AT_ONCE_MAX,
    });
  });

  it("says what is closed for the person instead of refusing, so the window can explain", async () => {
    const s = setup();
    s.state.access.set(MEMBER.id, { role: "member", rows: { crm_lead_email: "off" } });
    s.state.page = null;
    expect((await s.w.call(MEMBER, "GET", "booking-link/sender")).json).toMatchObject({ canEmail: false, link: null });
    expect((await s.w.call(VIEWER, "GET", "booking-link/sender")).status).toBe(403);
  });
});

describe("the Activity tab", () => {
  it("gets one line for each send: who, and to how many, and nobody's address", async () => {
    const s = setup();
    await s.send({ leadIds: [s.elena.id, s.tom.id], emails: ["dana@studio.example"] }, MEMBER);
    expect(s.events).toEqual([{
      organizationId: ORG, workspaceId: WS, userId: MEMBER.id, pageId: PAGE, bookingId: null, kind: "link_emailed",
      actor: { kind: "member", id: MEMBER.id }, detail: { sent: 3, queued: 0 },
    }]);
    expect(JSON.stringify(s.events)).not.toMatch(/@/);
  });

  it("gets none when nothing went, and never makes a send fail", async () => {
    const s = setup();
    s.w.store.leadUnsubscribes(ORG, "elena@harbourdental.example");
    await s.send({ leadIds: [s.elena.id] });
    expect(s.events).toHaveLength(0);

    s.state.logFails = true;
    const out = await s.send({ leadIds: [s.tom.id] });
    expect(out.status).toBe(200);
    expect((out.json as ShareResult).sent).toBe(1);
  });
});
