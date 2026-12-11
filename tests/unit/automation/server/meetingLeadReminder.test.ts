// @vitest-environment node
// The one reminder that writes to somebody outside the team: an email to the
// lead the day before a meeting planned by hand, and only when "Remind the
// lead by email" was switched on for that meeting.
import { describe, expect, it } from "vitest";
import { MEETING_INVITE_PURPOSE } from "../../../../api/_automation/meetings";
import { MEETING_LEAD_REMINDER, remindLeadsOfMeetings, reminderWords } from "../../../../api/_automation/meetingReminders";
import { fakeReminderStore } from "../../../../api/_reminders/fakeStore";
import { DEFAULT_CRM_EMAIL_SETTINGS } from "../../../../api/_signroom/crmEmail";
import { HOUR, ORG, OWNER, START, world, WS } from "./helpers";

const JOIN = "https://taskcalendar.co.uk/join/eyJyb29tIjoiY3JtOndzOm1lZXRpbmcifQ.c2lnbmF0dXJlLW9mLXRoZS1saW5r";
/** Thursday 19 November 2026, 09:30 in London: 23.5 hours after START. */
const STARTS = "2026-11-19T09:30:00.000Z";
/** Planned (and its invite sent) two days before START. */
const PLANNED = "2026-11-16T10:00:00.000Z";

function setup(over: { remindLead?: boolean; email?: string; booked?: boolean; startsAt?: string; invitedAt?: string | null; createdAt?: string; mail?: boolean } = {}) {
  const w = world({ mail: over.mail });
  const reminders = fakeReminderStore();
  reminders.seedPerson({ userId: OWNER.id, timeZone: "America/New_York" });
  w.deps.reminders = reminders;
  const lead = w.store.seedLead({ workspaceId: WS, firstName: "elena", lastName: "Rossi", email: over.email ?? "elena@harbour.example" });
  const meeting = w.store.seedMeeting({
    workspaceId: WS, contactId: lead.id, title: "Website review", startsAt: over.startsAt ?? STARTS, durationMinutes: 30, joinUrl: JOIN, shortCode: "abc-defg-hij",
    createdBy: OWNER.id, createdAt: over.createdAt ?? PLANNED, invitedAt: over.invitedAt === undefined ? PLANNED : over.invitedAt, remindLead: over.remindLead ?? true, booked: over.booked,
  });
  return { w, reminders, lead, meeting, run: () => remindLeadsOfMeetings(w.deps) };
}

describe("the reminder for the lead of a meeting", () => {
  it("goes out once, the day before, through the invite's own path, with fixed words and the meeting's link", async () => {
    const s = setup();
    expect(await s.run()).toBe(1);
    expect(s.w.resend.calls).toHaveLength(1);
    const sent = s.w.resend.calls[0].body;
    expect(sent.to).toEqual(["elena@harbour.example"]);
    // The time is in the zone of the person who planned it, with the zone named.
    expect(sent.subject).toBe("Reminder: Website review, Thursday 19 November 2026, 04:30 (America/New_York)");
    expect(String(sent.text)).toContain("Hi Elena,\n\nThis is a reminder of your video meeting with Studio.");
    expect(String(sent.text)).toContain("Website review\nThursday 19 November 2026 · 04:30 – 05:00 (America/New_York)");
    expect(String(sent.text)).toContain("Join the meeting: https://taskcalendar.co.uk/m/abc-defg-hij");
    // It is logged as a delivery of the workspace with the invite's purpose, so the same limits count it.
    expect(s.w.mailStore.dump().deliveries.map((d) => d.purpose)).toEqual([MEETING_INVITE_PURPOSE]);
    // And it is on the lead's timeline.
    expect(s.w.store.activities().find((a) => a.contactId === s.lead.id && a.type === "meeting")?.description).toMatch(/^Meeting reminder sent: “Website review”/);

    // Every later run: nothing more.
    s.w.advance(HOUR);
    expect(await s.run()).toBe(0);
    expect(s.w.resend.calls).toHaveLength(1);
    expect(s.reminders.log().filter((l) => l.kind === MEETING_LEAD_REMINDER)).toHaveLength(1);
  });

  it("is part of the scheduled run", async () => {
    const s = setup();
    expect((await s.w.cron()).status).toBe(200);
    expect(s.w.resend.calls).toHaveLength(1);
    await s.w.cron();
    expect(s.w.resend.calls).toHaveLength(1);
  });

  it("does not go out unless the switch was ticked for that meeting", async () => {
    const s = setup({ remindLead: false });
    expect(await s.run()).toBe(0);
    expect(s.w.resend.calls).toHaveLength(0);
    expect(s.reminders.log()).toEqual([]);
  });

  it("does not go out for a cancelled meeting, or one a booking made", async () => {
    const cancelled = setup();
    cancelled.w.store.cancelMeeting(cancelled.meeting.id);
    expect(await cancelled.run()).toBe(0);
    const booked = setup({ booked: true });
    expect(await booked.run()).toBe(0);
    expect(booked.w.resend.calls).toHaveLength(0);
  });

  it("goes only in the last 24 hours, and not in the last hour", async () => {
    const early = setup({ startsAt: "2026-11-20T10:00:00.000Z" });
    expect(await early.run()).toBe(0);
    // A day later it is time.
    early.w.setNow("2026-11-19T10:30:00.000Z");
    expect(await early.run()).toBe(1);

    const late = setup({ startsAt: new Date(Date.parse(START) + 50 * 60_000).toISOString() });
    expect(await late.run()).toBe(0);
    expect(late.w.resend.calls).toHaveLength(0);
  });

  it("leaves the lead alone right after the invite: it waits until the invite is 12 hours old", async () => {
    const s = setup({ invitedAt: new Date(Date.parse(START) - 2 * HOUR).toISOString() });
    expect(await s.run()).toBe(0);
    expect(s.reminders.log()).toEqual([]);
    // A meeting planned with no invite counts from when it was planned.
    const fresh = setup({ invitedAt: null, createdAt: new Date(Date.parse(START) - HOUR).toISOString() });
    expect(await fresh.run()).toBe(0);
  });

  it("never writes to a lead who unsubscribed, bounced, or asked to be deleted, or who has no address", async () => {
    const unsubscribed = setup();
    unsubscribed.w.store.leadUnsubscribes(ORG, "elena@harbour.example");
    expect(await unsubscribed.run()).toBe(0);
    const erased = setup();
    erased.w.store.leadErased(ORG, "Elena@Harbour.example");
    expect(await erased.run()).toBe(0);
    const noAddress = setup({ email: "" });
    expect(await noAddress.run()).toBe(0);
    for (const s of [unsubscribed, erased, noAddress]) {
      expect(s.w.resend.calls).toHaveLength(0);
      // Nothing was claimed: taking the address off the list later lets the reminder go.
      expect(s.reminders.log()).toEqual([]);
    }
  });

  it("waits for the workspace's sending hours, and then goes", async () => {
    // 03:00 in London: outside the hours. The meeting is at 15:00 the same day.
    const s = setup({ startsAt: "2026-11-18T15:00:00.000Z" });
    await s.w.mailStore.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, hoursOn: true, timeZone: "Europe/London", days: [1, 2, 3, 4, 5], startHour: 9, endHour: 17 });
    s.w.setNow("2026-11-18T03:00:00.000Z");
    expect(await s.run()).toBe(0);
    expect(s.reminders.log()).toEqual([]);
    s.w.setNow("2026-11-18T10:00:00.000Z");
    expect(await s.run()).toBe(1);
  });

  it("is never sent twice when the email fails: the one chance was taken", async () => {
    const s = setup();
    s.w.resend.fail = new Error("network down");
    expect(await s.run()).toBe(0);
    s.w.resend.fail = null;
    expect(await s.run()).toBe(0);
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("is sent again for the new time when the meeting is moved", async () => {
    const s = setup();
    expect(await s.run()).toBe(1);
    s.w.store.changeMeeting(s.meeting.id, { startsAt: "2026-11-23T10:00:00.000Z" });
    s.w.setNow("2026-11-22T11:00:00.000Z");
    expect(await s.run()).toBe(1);
    expect(s.w.resend.calls).toHaveLength(2);
  });

  it("does nothing where email cannot be sent, or before the reminders are set up", async () => {
    const noMail = setup({ mail: false });
    expect(await noMail.run()).toBe(0);
    const s = setup();
    s.w.deps.reminders = undefined;
    expect(await s.run()).toBe(0);
    s.reminders.setReady(false);
    s.w.deps.reminders = s.reminders;
    await s.w.cron();
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("has fixed words, with a greeting for a lead with no name", () => {
    expect(reminderWords({ firstName: "", from: "Northwind Studio", title: "T", when: "W", joinUrl: JOIN }).body).toBe("Hi,\n\nThis is a reminder of your video meeting with Northwind Studio.");
  });
});
