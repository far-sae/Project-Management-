// @vitest-environment node
// CRM Settings -> Email on the automation server: emails to leads wait for
// the company's sending hours and for tomorrow when today's limit is reached,
// the person is told when they go, and they go out at that time through the
// very same steps as "send now". Their answers are asked for in the CRM's own
// mailbox, never in a mailbox of the Email page.
import { describe, expect, it } from "vitest";
import { DEFAULT_CRM_EMAIL_SETTINGS } from "../../../../api/_signroom/crmEmail";
import { readKey } from "../../../../api/_signroom/mailbox/crypto";
import { errorOf, MEMBER, OWNER, START, world, WS } from "./helpers";
import { fakeTransport, KEY, mailboxRow } from "../../signroom/server/mailboxFixtures";

const JOIN = "https://taskcalendar.co.uk/join/eyJyb29tIjoiY3JtOndzOm1lZXRpbmcifQ.c2lnbmF0dXJlLW9mLXRoZS1saW5r";
// START is Wednesday 18 November 2026, 10:00 in London.
const HOURS = { ...DEFAULT_CRM_EMAIL_SETTINGS, hoursOn: true, timeZone: "Europe/London", days: [1, 2, 3, 4, 5], startHour: 11, endHour: 17 };

function setup() {
  const w = world();
  const lead = w.store.seedLead({ workspaceId: WS, firstName: "Elena", lastName: "Rossi", email: "elena@northwind.example", leadStatus: "new" });
  const send = (body: Record<string, unknown> = { subject: "Your website", body: "Hello Elena,\n\nThe plan.\n\nSam" }, user = OWNER) => w.call(user, "POST", `leads/${lead.id}/email`, body);
  return { w, lead, send };
}

/** The workspace's CRM mailbox (SMTP), so mail goes from it. */
function withMailbox(w: ReturnType<typeof world>) {
  const transport = fakeTransport();
  w.mail.key = readKey(KEY);
  w.mail.transport = transport.factory;
  w.mail.lookup = async () => [{ address: "142.250.27.108", family: 4 }];
  w.mail.imap = { check: async () => undefined, findReplies: async () => [] };
  w.mailStore.seedMailbox(mailboxRow({ workspace_id: WS, from_email: "sam@northwind.example", username: "sam@northwind.example" }));
  return transport;
}

describe("an email to a lead outside the sending hours", () => {
  it("waits, says when it goes, and goes out then, with its line on the timeline", async () => {
    const s = setup();
    await s.w.mailStore.saveCrmEmailSettings(WS, HOURS);
    const out = await s.send();
    expect(out.status).toBe(200);
    expect(out.json).toEqual({
      sentTo: "elena@northwind.example",
      tracked: false,
      queued: true,
      at: "2026-11-18T11:00:00.000Z",
      when: "It goes on Wednesday at 11:00 (Europe/London).",
    });
    expect(s.w.resend.calls).toHaveLength(0);
    expect(s.w.store.activities().filter((a) => a.type === "email")).toHaveLength(0);

    // Not yet.
    await s.w.cron();
    expect(s.w.resend.calls).toHaveLength(0);

    s.w.setNow("2026-11-18T11:00:00.000Z");
    await s.w.cron();
    expect(s.w.resend.calls).toHaveLength(1);
    expect(s.w.resend.calls[0].body.subject).toBe("Your website");
    expect(s.w.store.crmEmailQueue()[0]).toMatchObject({ state: "sent" });
    const line = s.w.store.activities().find((a) => a.type === "email");
    expect(line?.description).toBe("Sent “Your website”\n\nHello Elena,\n\nThe plan.\n\nSam");
    expect(line?.userId).toBe(OWNER.id);

    // Sent once only.
    await s.w.cron();
    expect(s.w.resend.calls).toHaveLength(1);
  });

  it("is said before it is sent, by the plan the confirm step reads", async () => {
    const s = setup();
    await s.w.mailStore.saveCrmEmailSettings(WS, HOURS);
    const plan = await s.w.ok<{ now: boolean; sentence: string }>(MEMBER, "GET", "crm-email/plan");
    expect(plan).toMatchObject({ now: false, sentence: "It goes on Wednesday at 11:00 (Europe/London)." });
    s.w.setNow("2026-11-18T12:00:00.000Z");
    expect(await s.w.ok(MEMBER, "GET", "crm-email/plan")).toEqual({ now: true, sentence: "It goes now." });
  });

  it("goes at once when the hours are open, as before", async () => {
    const s = setup();
    await s.w.mailStore.saveCrmEmailSettings(WS, { ...HOURS, startHour: 9 });
    const out = await s.send();
    expect(out.json).toEqual({ sentTo: "elena@northwind.example", tracked: false });
    expect(s.w.resend.calls).toHaveLength(1);
  });
});

describe("the daily limit of emails to leads", () => {
  it("lets the day's emails go, then the next waits for tomorrow, and says so", async () => {
    const s = setup();
    await s.w.mailStore.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, dailyLimit: 1 });
    expect((await s.send()).json).toEqual({ sentTo: "elena@northwind.example", tracked: false });
    const second = await s.send({ subject: "One more thing", body: "Hello again." });
    expect(second.json).toMatchObject({ queued: true, at: "2026-11-19T00:00:00.000Z", when: "Today's limit of emails to leads is reached. It goes on Thursday at 00:00 (Europe/London)." });
    expect(s.w.resend.calls).toHaveLength(1);
    s.w.setNow("2026-11-19T00:05:00.000Z");
    await s.w.cron();
    expect(s.w.resend.calls).toHaveLength(2);
  });
});

describe("the answer to an email to a lead", () => {
  it("is asked for in the CRM mailbox it goes from, never in a mailbox of the Email page", async () => {
    const s = setup();
    const transport = withMailbox(s.w);
    const out = await s.send(undefined, MEMBER);
    expect(out.status).toBe(200);
    expect(transport.sent[0].replyTo).toBe("sam@northwind.example");
    // Kept so its answer can be read in that mailbox, marked with the mailbox it went from.
    expect(s.w.store.leadEmails()).toEqual([expect.objectContaining({ contactId: s.lead.id, toEmail: "elena@northwind.example", fromMailbox: "main", replyTo: "sam@northwind.example" })]);
    // The mailbox does not read replies yet: the person is told the answer goes to their own mailbox.
    expect(out.json).toEqual({ sentTo: "elena@northwind.example", tracked: false });
  });

  it("is tracked once the CRM mailbox reads replies", async () => {
    const s = setup();
    withMailbox(s.w);
    await s.w.mailStore.saveMailboxReading({ workspace_id: WS, mailbox: "main", imap_host: "imap.gmail.com", imap_port: 993, imap_username: null, imap_password_enc: null, checked_at: null, last_error: null });
    expect((await s.send()).json).toEqual({ sentTo: "elena@northwind.example", tracked: true });
  });

  it("goes from the mailbox chosen in From, and says so plainly when it cannot", async () => {
    const s = setup();
    withMailbox(s.w);
    const out = await s.send({ subject: "Hi", body: "Hello.", fromMailbox: "5e000000-0000-4000-8000-000000000009" });
    expect(out.status).toBe(409);
    expect(errorOf(out)).toBe("The mailbox chosen in From can't send right now. Choose another one, or check CRM Settings → Email.");
  });
});

describe("a meeting invite outside the sending hours", () => {
  it("waits for the hours when the meeting is later, and goes then", async () => {
    const s = setup();
    await s.w.mailStore.saveCrmEmailSettings(WS, HOURS);
    const meeting = s.w.store.seedMeeting({ workspaceId: WS, contactId: s.lead.id, title: "Website review", startsAt: "2026-11-20T15:00:00.000Z", durationMinutes: 30, joinUrl: JOIN, shortCode: "abc-defg-hij" });
    const out = await s.w.call(OWNER, "POST", `meetings/${meeting.id}/invite`, { timeZone: "Europe/London" });
    expect(out.json).toMatchObject({ sentTo: "elena@northwind.example", queued: true, when: "It goes on Wednesday at 11:00 (Europe/London)." });
    expect(s.w.resend.calls).toHaveLength(0);
    s.w.setNow("2026-11-18T11:00:00.000Z");
    await s.w.cron();
    expect(s.w.resend.calls).toHaveLength(1);
    expect(s.w.resend.calls[0].body.subject).toMatch(/^Invitation: Website review/);
  });

  it("goes with the subject and the words that were written, when it waited", async () => {
    const s = setup();
    await s.w.mailStore.saveCrmEmailSettings(WS, HOURS);
    const meeting = s.w.store.seedMeeting({ workspaceId: WS, contactId: s.lead.id, title: "Website review", startsAt: "2026-11-20T15:00:00.000Z", durationMinutes: 30, joinUrl: JOIN, shortCode: "abc-defg-hij" });
    const out = await s.w.call(OWNER, "POST", `meetings/${meeting.id}/invite`, { timeZone: "Europe/London", subject: "Our call on Friday", body: "Hello Elena,\n\nHere is the link." });
    expect(out.json).toMatchObject({ queued: true });
    s.w.setNow("2026-11-18T11:00:00.000Z");
    await s.w.cron();
    expect(s.w.resend.calls).toHaveLength(1);
    expect(s.w.resend.calls[0].body.subject).toBe("Our call on Friday");
    expect(String(s.w.resend.calls[0].body.text).startsWith("Hello Elena,\n\nHere is the link.")).toBe(true);
    expect(String(s.w.resend.calls[0].body.text)).toContain("Join the meeting: https://taskcalendar.co.uk/m/abc-defg-hij");
  });

  it("is not held past the start of the meeting", async () => {
    const s = setup();
    await s.w.mailStore.saveCrmEmailSettings(WS, HOURS);
    const meeting = s.w.store.seedMeeting({ workspaceId: WS, contactId: s.lead.id, title: "Quick call", startsAt: "2026-11-18T10:30:00.000Z", durationMinutes: 15, joinUrl: JOIN, shortCode: "abc-defg-hij" });
    const out = await s.w.call(OWNER, "POST", `meetings/${meeting.id}/invite`, { timeZone: "Europe/London" });
    expect(out.status).toBe(400);
    expect(errorOf(out)).toBe("The meeting starts before your sending hours open, so the invite can't wait. Copy the link and send it yourself.");
  });
});

void START;
