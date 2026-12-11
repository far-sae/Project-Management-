// @vitest-environment node
import { describe, expect, it } from "vitest";
import { leadLink } from "../../../api/_reminders/crm";
import { remindMeetings } from "../../../api/_reminders/meetings";
import { addDays, daysBetween } from "../../../api/_reminders/times";
import { DANA, ORG, SAM, SHOP, STUDIO, team, VIC } from "./helpers";

/**
 * Meetings planned by hand with a lead: the host hears about it the day
 * before (from 8 in the morning of their own day) and about 15 minutes before.
 */

describe("a meeting planned for tomorrow", () => {
  it("is announced to the host once, on the day before, with its time, its lead, its page and its workspace", async () => {
    // Friday 11 December, 09:00 in London. The meeting is on Saturday at 15:00.
    const t = team("2026-12-11T09:00:00.000Z");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Elena Rossi", ownerId: SAM });
    t.store.seedCrmMeeting({ title: "Website review", startsAt: "2026-12-12T15:00:00.000Z", createdBy: SAM, organizationId: ORG, workspaceId: STUDIO, contactId: lead.id });
    expect(await remindMeetings(t.ctx())).toBe(1);
    expect(t.store.notices()).toEqual([
      { userId: SAM, type: "crm_reminder", title: "Meeting tomorrow: Website review", message: "Tomorrow at 15:00, with Elena Rossi.", link: leadLink(lead.id), workspaceId: STUDIO, details: null },
    ]);
    // Later runs that day say nothing more, also when the notice was deleted.
    t.store.deleteNotices();
    t.setNow("2026-12-11T16:00:00.000Z");
    expect(await remindMeetings(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });

  it("waits for 8 in the morning of the host's own day, and uses their own date for tomorrow", async () => {
    // Dana is in New York. The meeting is on Saturday 12 December at 10:00 there (15:00 UTC).
    const t = team("2026-12-11T09:00:00.000Z");
    t.store.seedCrmMeeting({ title: "Kick-off", startsAt: "2026-12-12T15:00:00.000Z", createdBy: DANA, organizationId: ORG, workspaceId: STUDIO });
    // 04:00 in New York on Friday: too early.
    expect(await remindMeetings(t.ctx())).toBe(0);
    // 08:05 in New York.
    t.setNow("2026-12-11T13:05:00.000Z");
    expect(await remindMeetings(t.ctx())).toBe(1);
    expect(t.noticesOf(DANA)[0]).toMatchObject({ title: "Meeting tomorrow: Kick-off", message: "Tomorrow at 10:00.", link: "/calendar" });
  });

  it("a meeting late in the evening of another zone is tomorrow only when it is tomorrow there", async () => {
    // Saturday 12 December 02:00 UTC is Friday 21:00 in New York: for Dana it is today, not tomorrow.
    const t = team("2026-12-11T14:00:00.000Z");
    t.store.seedCrmMeeting({ title: "Late call", startsAt: "2026-12-12T02:00:00.000Z", createdBy: DANA, organizationId: ORG, workspaceId: STUDIO });
    expect(await remindMeetings(t.ctx())).toBe(0);
  });

  it("is a new reminder when the meeting is moved to another day", async () => {
    const t = team("2026-12-11T09:00:00.000Z");
    const m = t.store.seedCrmMeeting({ title: "Website review", startsAt: "2026-12-12T15:00:00.000Z", createdBy: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remindMeetings(t.ctx())).toBe(1);
    m.startsAt = "2026-12-14T15:00:00.000Z";
    t.setNow("2026-12-13T09:00:00.000Z");
    expect(await remindMeetings(t.ctx())).toBe(1);
  });
});

describe("a meeting that starts soon", () => {
  it("is announced once, about 15 minutes before, whatever the hour", async () => {
    const t = team("2026-12-11T05:42:00.000Z");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Tom Okafor" });
    t.store.seedCrmMeeting({ title: "Early call", startsAt: "2026-12-11T06:00:00.000Z", createdBy: SAM, organizationId: ORG, workspaceId: STUDIO, contactId: lead.id });
    expect(await remindMeetings(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)[0]).toMatchObject({ type: "crm_reminder", title: "Meeting in 18 minutes: Early call", message: "Starts at 06:00, with Tom Okafor.", link: leadLink(lead.id), workspaceId: STUDIO });
    t.setNow("2026-12-11T05:47:00.000Z");
    expect(await remindMeetings(t.ctx())).toBe(0);
    // Once it has started there is nothing to say.
    t.setNow("2026-12-11T06:01:00.000Z");
    expect(await remindMeetings(t.ctx())).toBe(0);
  });

  it("is not announced an hour before", async () => {
    const t = team("2026-12-11T14:00:00.000Z");
    t.store.seedCrmMeeting({ title: "Review", startsAt: "2026-12-11T15:00:00.000Z", createdBy: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remindMeetings(t.ctx())).toBe(0);
  });
});

describe("who is not reminded", () => {
  it("nobody for a cancelled meeting, or one a booking made (the booking page reminds its own)", async () => {
    const t = team("2026-12-11T09:00:00.000Z");
    t.store.seedCrmMeeting({ title: "Cancelled", startsAt: "2026-12-12T15:00:00.000Z", createdBy: SAM, organizationId: ORG, workspaceId: STUDIO, cancelled: true });
    t.store.seedCrmMeeting({ title: "Intro call: Priya Nair", startsAt: "2026-12-12T15:00:00.000Z", createdBy: SAM, organizationId: ORG, workspaceId: STUDIO, booked: true });
    t.store.seedCrmMeeting({ title: "Intro call: Priya Nair", startsAt: "2026-12-11T09:10:00.000Z", createdBy: SAM, organizationId: ORG, workspaceId: STUDIO, booked: true });
    expect(await remindMeetings(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });

  it("a host who cannot open the workspace, a viewer, or somebody whose CRM is switched off", async () => {
    const t = team("2026-12-11T14:00:00.000Z");
    // Dana is on no project of the Shop workspace.
    t.store.seedCrmMeeting({ title: "Shop meeting", startsAt: "2026-12-12T15:00:00.000Z", createdBy: DANA, organizationId: ORG, workspaceId: SHOP });
    t.store.seedCrmMeeting({ title: "Client meeting", startsAt: "2026-12-12T15:00:00.000Z", createdBy: VIC, organizationId: ORG, workspaceId: STUDIO });
    expect(await remindMeetings(t.ctx())).toBe(0);
    t.store.setAccess(ORG, DANA, "crm", "off");
    t.store.seedCrmMeeting({ title: "Studio meeting", startsAt: "2026-12-12T15:00:00.000Z", createdBy: DANA, organizationId: ORG, workspaceId: STUDIO });
    expect(await remindMeetings(t.ctx())).toBe(0);
  });

  it("a host who switched CRM reminders off; and the meeting is not tried again", async () => {
    const t = team("2026-12-11T09:00:00.000Z");
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { crmReminders: false } });
    t.store.seedCrmMeeting({ title: "Website review", startsAt: "2026-12-12T15:00:00.000Z", createdBy: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remindMeetings(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
    expect(t.store.log().filter((l) => l.kind === "crm_meeting_day_before")).toHaveLength(1);
  });
});

describe("days", () => {
  it("adds days across a month and a year, and counts the days between two dates", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-11", "2026-12-18")).toBe(7);
    expect(daysBetween("2026-12-11", "2026-12-11")).toBe(0);
    expect(daysBetween("2026-12-11", "2026-12-10")).toBe(-1);
    // The day the clocks change has 23 hours in London: still one day.
    expect(daysBetween("2026-03-28", "2026-03-29")).toBe(1);
  });
});
