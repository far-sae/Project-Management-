// @vitest-environment node
import { describe, expect, it } from "vitest";
import { followUpLink } from "../../../api/_reminders/crm";
import { remindFollowUps } from "../../../api/_reminders/followUps";
import { ADA, DANA, ORG, SAM, SHOP, STUDIO, STUDIO_PROJECT, team, VIC, type Team } from "./helpers";

/** One run of the follow-up reminders, on a day when the morning pass has already looked at everybody. */
async function remind(t: Team): Promise<number> {
  await t.morningDone(SAM, DANA, ADA, VIC);
  return remindFollowUps(t.ctx());
}

/**
 * CRM follow-ups: told on the day they are due in the person's own time zone
 * (from 8 in the morning there), and a few minutes before when they have a
 * time. Each once, whatever the person does with the notice.
 */
describe("a follow-up that is due today", () => {
  it("is announced once, with its time, its lead, its own type, its page and its workspace", async () => {
    const t = team("2026-12-11T09:00:00.000Z");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Elena Rossi", ownerId: SAM });
    const f = t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO, contactId: lead.id });

    expect(await remind(t)).toBe(1);
    expect(t.store.notices()).toEqual([
      { userId: SAM, type: "crm_follow_up", title: "Follow-up due today: Call Elena Rossi", message: "Due today at 15:00, about Elena Rossi.", link: followUpLink(f.id), workspaceId: STUDIO, details: null },
    ]);

    // The next runs say nothing more.
    t.setNow("2026-12-11T09:05:00.000Z");
    expect(await remind(t)).toBe(0);
    t.setNow("2026-12-11T13:00:00.000Z");
    expect(await remind(t)).toBe(0);
    expect(t.store.notices()).toHaveLength(1);
  });

  it("does not come back when the person deletes the notice", async () => {
    const t = team("2026-12-11T09:00:00.000Z");
    t.store.seedFollowUp({ title: "Send the quote", dueDate: "2026-12-11T16:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    await remind(t);
    expect(t.store.notices()).toHaveLength(1);

    t.store.deleteNotices();
    t.setNow("2026-12-11T09:05:00.000Z");
    expect(await remind(t)).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });

  it("waits for 8 in the morning of the person's own day", async () => {
    // Due on Friday at 15:00 in New York. 09:00 in London is 04:00 there: too early.
    const t = team("2026-12-11T09:00:00.000Z");
    t.store.seedFollowUp({ title: "Ring Tom Okafor", dueDate: "2026-12-11T20:00:00.000Z", assignedTo: DANA, organizationId: ORG, workspaceId: STUDIO });
    expect(await remind(t)).toBe(0);
    t.setNow("2026-12-11T12:55:00.000Z"); // 07:55 in New York
    expect(await remind(t)).toBe(0);
    t.setNow("2026-12-11T13:00:00.000Z"); // 08:00
    expect(await remind(t)).toBe(1);
    expect(t.noticesOf(DANA)[0].message).toBe("Due today at 15:00.");
  });

  it("takes the day from the person's own zone, not from UTC", async () => {
    // 01:30 UTC on Saturday is Friday 20:30 in New York: due on her Friday.
    const t = team("2026-12-11T14:00:00.000Z"); // Friday 09:00 in New York
    t.store.seedFollowUp({ title: "Evening call", dueDate: "2026-12-12T01:30:00.000Z", assignedTo: DANA, organizationId: ORG, workspaceId: STUDIO });
    // The same moment is Saturday for Sam in London: not due today for him.
    t.store.seedFollowUp({ title: "Night call", dueDate: "2026-12-12T01:30:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remind(t)).toBe(1);
    expect(t.store.notices().map((n) => [n.userId, n.title, n.message])).toEqual([[DANA, "Follow-up due today: Evening call", "Due today at 20:30."]]);

    // On Saturday morning in London, Sam's comes.
    t.setNow("2026-12-12T08:00:00.000Z");
    expect(await remind(t)).toBe(1);
    expect(t.noticesOf(SAM).map((n) => n.message)).toEqual(["Due today at 01:30."]);
  });

  it("keeps the written day of a follow-up that has only a day", async () => {
    // Chosen as "12 December" with no time: kept as midnight UTC, which is still the 11th on a clock in New York.
    const t = team("2026-12-11T14:00:00.000Z");
    t.store.seedFollowUp({ title: "Check the proposal", dueDate: "2026-12-12T00:00:00.000Z", assignedTo: DANA, organizationId: ORG, workspaceId: STUDIO });
    expect(await remind(t)).toBe(0);
    t.setNow("2026-12-12T13:00:00.000Z"); // Saturday 08:00 in New York
    expect(await remind(t)).toBe(1);
    expect(t.noticesOf(DANA)[0]).toMatchObject({ title: "Follow-up due today: Check the proposal", message: "Due today." });
  });

  it("knows 8 in the morning on the day the clocks go forward", async () => {
    // London, Sunday 29 March 2026: 07:00 UTC is 08:00 there (the day before it was 07:00).
    const t = team("2026-03-29T06:59:00.000Z");
    t.store.seedFollowUp({ title: "Sunday check", dueDate: "2026-03-29T14:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remind(t)).toBe(0);
    t.setNow("2026-03-29T07:00:00.000Z");
    expect(await remind(t)).toBe(1);
    expect(t.noticesOf(SAM)[0].message).toBe("Due today at 15:00.");
  });

  it("is announced again when it is moved to another day, and to whoever it is given to next", async () => {
    const t = team("2026-12-11T09:00:00.000Z");
    const f = t.store.seedFollowUp({ title: "Send the quote", dueDate: "2026-12-11T16:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: SHOP });
    await remind(t);
    f.dueDate = "2026-12-14T16:00:00.000Z";
    t.setNow("2026-12-14T09:00:00.000Z");
    expect(await remind(t)).toBe(1);
    f.assignedTo = ADA;
    expect(await remind(t)).toBe(1);
    expect(t.store.notices().map((n) => n.userId)).toEqual([SAM, SAM, ADA]);
  });

  it("leaves alone what needs no reminder", async () => {
    const t = team("2026-12-11T09:00:00.000Z");
    const base = { assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO };
    t.store.seedFollowUp({ ...base, title: "Done already", dueDate: "2026-12-11T15:00:00.000Z", open: false });
    // A follow-up on a project is reminded by the project's own task.
    t.store.seedFollowUp({ ...base, title: "On a project", dueDate: "2026-12-11T15:00:00.000Z", projectId: STUDIO_PROJECT });
    t.store.seedFollowUp({ ...base, title: "Tomorrow", dueDate: "2026-12-12T15:00:00.000Z" });
    // Yesterday's is overdue: the morning line tells about it, not this.
    t.store.seedFollowUp({ ...base, title: "Yesterday", dueDate: "2026-12-10T15:00:00.000Z" });
    expect(await remind(t)).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });

  it("obeys the person's switch, and is not sent later when it is switched on again", async () => {
    const t = team("2026-12-11T09:00:00.000Z");
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { crmReminders: false } });
    t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remind(t)).toBe(0);
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: {} });
    expect(await remind(t)).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });

  it("tells nobody about a workspace they cannot open", async () => {
    const t = team("2026-12-11T14:00:00.000Z");
    // Dana opens the Studio only; Ada the Shop only; Vic is a viewer.
    t.store.seedFollowUp({ title: "Shop thing", dueDate: "2026-12-11T20:00:00.000Z", assignedTo: DANA, organizationId: ORG, workspaceId: SHOP });
    t.store.seedFollowUp({ title: "Studio thing", dueDate: "2026-12-11T16:00:00.000Z", assignedTo: ADA, organizationId: ORG, workspaceId: STUDIO });
    t.store.seedFollowUp({ title: "Client thing", dueDate: "2026-12-11T16:00:00.000Z", assignedTo: VIC, organizationId: ORG, workspaceId: STUDIO });
    expect(await remind(t)).toBe(0);
    expect(t.store.notices()).toEqual([]);
    expect(t.store.log().filter((l) => l.kind !== "morning")).toEqual([]);
  });

  it("waits for the morning pass, so a follow-up in the summary is not announced beside it", async () => {
    // 08:00 in London, and the morning pass has not looked at Sam yet (it takes people in batches).
    const t = team("2026-12-11T08:00:00.000Z");
    t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remindFollowUps(t.ctx())).toBe(0);
    expect(t.store.log()).toEqual([]);
    // The pass came by and sent no summary (switched off, say): now it is announced on its own.
    await t.morningDone(SAM);
    expect(await remindFollowUps(t.ctx())).toBe(1);

    // After the morning nobody waits any longer: a person the pass never reached is still told.
    const late = team("2026-12-11T12:00:00.000Z");
    late.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remindFollowUps(late.ctx())).toBe(1);
  });
});

describe("a follow-up with a time of day", () => {
  it("also gets a notice about 15 minutes before, once", async () => {
    const t = team("2026-12-11T09:00:00.000Z");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Elena Rossi" });
    const f = t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO, contactId: lead.id });
    await remind(t);

    t.setNow("2026-12-11T14:35:00.000Z"); // 25 minutes before: not yet
    expect(await remind(t)).toBe(0);
    t.setNow("2026-12-11T14:45:00.000Z");
    expect(await remind(t)).toBe(1);
    expect(t.store.notices()[1]).toEqual({ userId: SAM, type: "crm_follow_up", title: "Follow-up in 15 minutes: Call Elena Rossi", message: "Due at 15:00, about Elena Rossi.", link: followUpLink(f.id), workspaceId: STUDIO, details: null });

    t.setNow("2026-12-11T14:50:00.000Z");
    expect(await remind(t)).toBe(0);
    t.setNow("2026-12-11T15:05:00.000Z");
    expect(await remind(t)).toBe(0);
    expect(t.store.notices()).toHaveLength(2);
  });

  it("comes whatever the hour, and then no separate \"due today\" follows", async () => {
    // A call at 07:30 in London: the notice before it comes at 07:15, before the morning.
    const t = team("2026-12-11T07:15:00.000Z");
    t.store.seedFollowUp({ title: "Early call", dueDate: "2026-12-11T07:30:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remind(t)).toBe(1);
    expect(t.store.notices()[0].title).toBe("Follow-up in 15 minutes: Early call");
    t.setNow("2026-12-11T08:00:00.000Z");
    expect(await remind(t)).toBe(0);
    expect(t.store.notices()).toHaveLength(1);
  });

  it("is announced again when its time is moved; one with only a day gets no such notice", async () => {
    const t = team("2026-12-11T14:45:00.000Z");
    const f = t.store.seedFollowUp({ title: "Call", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remind(t)).toBe(1);
    f.dueDate = "2026-12-11T17:00:00.000Z";
    t.setNow("2026-12-11T16:42:00.000Z");
    expect(await remind(t)).toBe(1);
    expect(t.store.notices().map((n) => n.title)).toEqual(["Follow-up in 15 minutes: Call", "Follow-up in 18 minutes: Call"]);

    const d = team("2026-12-11T23:50:00.000Z");
    d.store.seedFollowUp({ title: "Day only", dueDate: "2026-12-12T00:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remind(d)).toBe(0);
  });
});
