// @vitest-environment node
import { describe, expect, it } from "vitest";
import { followUpLink, leadLink } from "../../../api/_reminders/crm";
import { remindFollowUps } from "../../../api/_reminders/followUps";
import { DAY_PARTS, dayOf, dayTitle, overdueMessage, runMorning, type DayPart, type DaySection } from "../../../api/_reminders/morning";
import type { ReminderStore } from "../../../api/_reminders/store";
import { ADA, DANA, OLGA, ORG, SAM, SHOP, SHOP_PROJECT, STUDIO, STUDIO_PROJECT, team, VIC } from "./helpers";

/**
 * The morning pass: once a day from 8 in the morning of the person's own day,
 * one line and one email with what today holds. Only when there is something,
 * and only things of workspaces the person opens.
 */

/** Friday 11 December 2026, 08:05 in London. */
const MORNING_LONDON = "2026-12-11T08:05:00.000Z";

function busyDay() {
  const t = team(MORNING_LONDON);
  const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Elena Rossi" });
  // Tasks: one due today, one overdue, one for next week, one done.
  const today = t.store.seedTask({ title: "Send the quote", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T17:00:00.000Z", assignees: [SAM] });
  const late = t.store.seedTask({ title: "Write the brief", projectId: SHOP_PROJECT, dueDate: "2026-12-08T17:00:00.000Z", assignees: [SAM, DANA] });
  t.store.seedTask({ title: "Next week", projectId: STUDIO_PROJECT, dueDate: "2026-12-18T17:00:00.000Z", assignees: [SAM] });
  t.store.seedTask({ title: "Finished", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T17:00:00.000Z", assignees: [SAM], done: true });
  // Follow-ups: one today with a time, one overdue.
  const call = t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO, contactId: lead.id });
  const old = t.store.seedFollowUp({ title: "Chase the invoice", dueDate: "2026-12-02T10:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: SHOP });
  // Meetings: on a task, planned with a lead, and booked.
  const kickoff = t.store.seedTask({ title: "Kick-off", projectId: STUDIO_PROJECT, meetingAt: "2026-12-11T10:30:00.000Z", createdBy: SAM });
  t.store.seedCrmMeeting({ title: "Proposal talk", startsAt: "2026-12-11T14:00:00.000Z", createdBy: SAM, organizationId: ORG, workspaceId: STUDIO, contactId: lead.id });
  t.store.seedBooking({ title: "Intro call", name: "Tom Okafor", startsAt: "2026-12-11T09:30:00.000Z", userId: SAM, organizationId: ORG, workspaceId: SHOP });
  // A manual task of an email sequence, and two approvals that wait in the Shop.
  t.store.seedSequenceTask({ assignedTo: SAM, kind: "call", dueAt: "2026-12-11T09:00:00.000Z", sequenceName: "Dentists in Leeds", organizationId: ORG, workspaceId: STUDIO });
  t.store.setApprovals(SHOP, 2);
  return { t, lead, today, late, call, old, kickoff };
}

describe("the morning summary", () => {
  it("is one line and one list of everything today holds, each thing with its link and its workspace", async () => {
    const { t, lead, today, late, call, old, kickoff } = busyDay();
    // Sam's summary, and one for Ada: she runs the Shop, where two approvals wait.
    expect(await runMorning(t.ctx())).toBe(2);
    expect(t.noticesOf(ADA).map((n) => n.title)).toEqual(["Your day: 2 approvals waiting"]);
    const [n] = t.noticesOf(SAM);
    expect(n).toMatchObject({
      type: "daily_summary",
      title: "Your day: 2 tasks, 2 follow-ups, 3 meetings, 1 email task, 2 approvals waiting",
      message: "1 task due today. 1 overdue task. 1 follow-up today. 1 overdue follow-up. 3 meetings today. 1 email task due. 2 approvals waiting for your yes.",
      link: "/tasks",
      workspaceId: null,
    });
    expect(n.details?.groups).toEqual([
      { title: "Tasks due today", items: [{ text: "Send the quote", link: `/project/${STUDIO_PROJECT}?taskId=${today.id}`, note: "Harbour Dental website · Studio" }] },
      { title: "Overdue tasks", items: [{ text: "Write the brief", link: `/project/${SHOP_PROJECT}?taskId=${late.id}`, note: "due 8 Dec · Shop relaunch · Shop" }] },
      { title: "Follow-ups today", items: [{ text: "15:00 Call Elena Rossi", link: followUpLink(call.id), note: "Elena Rossi · Studio" }] },
      { title: "Overdue follow-ups", items: [{ text: "Chase the invoice", link: followUpLink(old.id), note: "due 2 Dec · Shop" }] },
      {
        title: "Meetings today",
        items: [
          { text: "09:30 Intro call", link: "/calendar", note: "with Tom Okafor · Shop" },
          { text: "10:30 Kick-off", link: `/project/${STUDIO_PROJECT}?taskId=${kickoff.id}`, note: "Harbour Dental website · Studio" },
          { text: "14:00 Proposal talk", link: leadLink(lead.id), note: "Studio" },
        ],
      },
      { title: "Email tasks due", items: [{ text: "Call: Dentists in Leeds", link: "/email?tab=tasks", note: "Studio" }] },
      { title: "Waiting for your yes", items: [{ text: "2 approvals", link: "/crm/automation", note: "Shop" }] },
    ]);
  });

  it("goes once a day, whatever the number of runs, and again the next morning", async () => {
    const { t } = busyDay();
    await runMorning(t.ctx());
    t.setNow("2026-12-11T08:10:00.000Z");
    expect(await runMorning(t.ctx())).toBe(0);
    t.setNow("2026-12-11T11:30:00.000Z");
    expect(await runMorning(t.ctx())).toBe(0);
    expect(t.noticesOf(SAM)).toHaveLength(1);
    // Deleting it does not bring it back.
    t.store.deleteNotices();
    expect(await runMorning(t.ctx())).toBe(0);

    t.setNow("2026-12-14T08:00:00.000Z");
    expect(await runMorning(t.ctx())).toBe(2);
    expect(t.noticesOf(SAM)[0].title).toContain("Your day:");
  });

  it("waits for 8 in the morning of each person's own day, and is not sent after noon", async () => {
    const t = team("2026-12-11T07:55:00.000Z");
    for (const who of [SAM, DANA]) t.store.seedTask({ title: "Send the quote", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T20:00:00.000Z", assignees: [who] });
    expect(await runMorning(t.ctx())).toBe(0);
    t.setNow("2026-12-11T08:00:00.000Z"); // London's morning; 03:00 in New York
    expect(await runMorning(t.ctx())).toBe(1);
    expect(t.store.notices().map((n) => n.userId)).toEqual([SAM]);
    t.setNow("2026-12-11T13:00:00.000Z"); // 08:00 in New York
    expect(await runMorning(t.ctx())).toBe(1);
    expect(t.store.notices().map((n) => n.userId)).toEqual([SAM, DANA]);

    // Somebody the run did not reach in the morning is left alone that day.
    const late = team("2026-12-11T12:00:00.000Z");
    late.store.seedTask({ title: "Send the quote", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T17:00:00.000Z", assignees: [SAM] });
    expect(await runMorning(late.ctx())).toBe(0);
    expect(late.store.log()).toEqual([]);
  });

  it("uses each person's own day for \"today\"", async () => {
    // 13:00 UTC on Friday: 08:00 in New York. Due at 03:00 UTC on Saturday is still her Friday evening.
    const t = team("2026-12-11T13:00:00.000Z");
    t.store.seedTask({ title: "Evening hand-over", projectId: STUDIO_PROJECT, dueDate: "2026-12-12T03:00:00.000Z", assignees: [DANA] });
    t.store.seedTask({ title: "Saturday job", projectId: STUDIO_PROJECT, dueDate: "2026-12-12T15:00:00.000Z", assignees: [DANA] });
    expect(await runMorning(t.ctx())).toBe(1);
    expect(t.noticesOf(DANA)[0]).toMatchObject({ title: "Your day: 1 task", message: "1 task due today." });
  });

  it("says nothing when there is nothing, and does not look again that day", async () => {
    const t = team(MORNING_LONDON);
    expect(await runMorning(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
    // Looked at once: the people of London and their date.
    expect(t.store.log().map((l) => [l.kind, l.userId, l.slot]).sort()).toEqual([["morning", SAM, "2026-12-11"], ["morning", ADA, "2026-12-11"], ["morning", VIC, "2026-12-11"]].sort());
    let reads = 0;
    const reach = t.store.reach.bind(t.store);
    t.store.reach = async (id) => {
      reads += 1;
      return reach(id);
    };
    await runMorning(t.ctx());
    expect(reads).toBe(0);
  });

  it("never shows a thing of a workspace the person cannot open", async () => {
    const t = team("2026-12-11T13:00:00.000Z"); // 08:00 in New York
    // Dana opens the Studio only. These are hers by name, but in the Shop.
    t.store.seedTask({ title: "Shop task", projectId: SHOP_PROJECT, dueDate: "2026-12-11T20:00:00.000Z", assignees: [DANA] });
    t.store.seedFollowUp({ title: "Shop follow-up", dueDate: "2026-12-11T20:00:00.000Z", assignedTo: DANA, organizationId: ORG, workspaceId: SHOP });
    t.store.seedCrmMeeting({ title: "Shop meeting", startsAt: "2026-12-11T20:00:00.000Z", createdBy: DANA, organizationId: ORG, workspaceId: SHOP });
    t.store.seedBooking({ title: "Shop booking", startsAt: "2026-12-11T21:00:00.000Z", userId: DANA, organizationId: ORG, workspaceId: SHOP });
    t.store.seedSequenceTask({ assignedTo: DANA, dueAt: "2026-12-11T15:00:00.000Z", organizationId: ORG, workspaceId: SHOP });
    // Approvals are for the owner and admins: a member is never asked.
    t.store.setApprovals(STUDIO, 3);
    expect(await runMorning(t.ctx())).toBe(0);
    expect(t.noticesOf(DANA)).toEqual([]);

    // One thing in the Studio, and that alone is in her summary.
    const u = team("2026-12-11T13:00:00.000Z");
    u.store.seedTask({ title: "Shop task", projectId: SHOP_PROJECT, dueDate: "2026-12-11T20:00:00.000Z", assignees: [DANA] });
    u.store.seedTask({ title: "Studio task", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T20:00:00.000Z", assignees: [DANA] });
    await runMorning(u.ctx());
    expect(u.noticesOf(DANA)[0].details?.groups).toEqual([{ title: "Tasks due today", items: [{ text: "Studio task", link: expect.stringContaining(`/project/${STUDIO_PROJECT}`), note: "Harbour Dental website · Studio" }] }]);
  });

  it("a viewer hears about their tasks, never about the CRM; an Org admin only about the workspaces they were given", async () => {
    const t = team(MORNING_LONDON);
    t.store.seedTask({ title: "Read the draft", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T17:00:00.000Z", assignees: [VIC] });
    t.store.seedFollowUp({ title: "Client follow-up", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: VIC, organizationId: ORG, workspaceId: STUDIO });
    t.store.setApprovals(STUDIO, 4);
    t.store.setApprovals(SHOP, 1);
    await runMorning(t.ctx());
    expect(t.noticesOf(VIC).map((n) => n.title)).toEqual(["Your day: 1 task"]);
    // Ada runs the Shop: its one approval, not the Studio's four.
    expect(t.noticesOf(ADA).map((n) => n.title)).toEqual(["Your day: 1 approval waiting"]);
    expect(t.noticesOf(SAM).map((n) => n.title)).toEqual(["Your day: 5 approvals waiting"]);
  });

  it("shows a booked meeting once: as a meeting, not also as its follow-up", async () => {
    const t = team(MORNING_LONDON);
    const followUp = t.store.seedFollowUp({ title: "Meeting with Tom Okafor", dueDate: "2026-12-11T09:30:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    t.store.seedBooking({ title: "Intro call", startsAt: "2026-12-11T09:30:00.000Z", userId: SAM, organizationId: ORG, workspaceId: STUDIO, taskId: followUp.id });
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0].title).toBe("Your day: 1 meeting");
    // And its follow-up gets no "due today" notice beside the summary.
    expect(await remindFollowUps(t.ctx())).toBe(0);
    expect(t.noticesOf(SAM)).toHaveLength(1);
  });

  it("lists at most ten things of a kind and counts the rest", async () => {
    const t = team(MORNING_LONDON);
    for (let i = 1; i <= 13; i++) t.store.seedTask({ title: `Task ${i}`, projectId: STUDIO_PROJECT, dueDate: "2026-12-11T17:00:00.000Z", assignees: [SAM] });
    await runMorning(t.ctx());
    const [n] = t.noticesOf(SAM);
    expect(n.title).toBe("Your day: 13 tasks");
    expect(n.details?.groups?.[0].items).toHaveLength(10);
    expect(n.details?.groups?.[0].more).toBe(3);
  });

  it("takes people in small batches, and everybody's turn comes", async () => {
    const t = team(MORNING_LONDON);
    for (let i = 0; i < 60; i++) {
      const userId = `0d000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      t.store.seedPerson({ userId, timeZone: "Europe/London" });
    }
    await runMorning(t.ctx());
    expect(t.store.log().filter((l) => l.kind === "morning")).toHaveLength(40);
    await runMorning(t.ctx());
    await runMorning(t.ctx());
    expect(t.store.log().filter((l) => l.kind === "morning")).toHaveLength(63);
  });

  it("one person's trouble does not cost the others their morning", async () => {
    const t = team(MORNING_LONDON);
    t.store.seedTask({ title: "Send the quote", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T17:00:00.000Z", assignees: [SAM] });
    t.store.seedTask({ title: "Read the draft", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T17:00:00.000Z", assignees: [VIC] });
    const tasksDue = t.store.tasksDue.bind(t.store);
    t.store.tasksDue = async (userId, until, limit) => {
      if (userId === SAM) throw new Error("database hiccup");
      return tasksDue(userId, until, limit);
    };
    expect(await runMorning(t.ctx())).toBe(1);
    expect(t.store.notices().map((n) => n.userId)).toEqual([VIC]);
    // Sam's turn was not used up: the next run tells him.
    t.store.tasksDue = tasksDue;
    expect(await runMorning(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)).toHaveLength(1);
  });
});

describe("the morning line about overdue follow-ups", () => {
  const overdueOnly = () => {
    const t = team(MORNING_LONDON);
    const a = t.store.seedFollowUp({ title: "Send the quote", dueDate: "2026-12-02T10:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-10T10:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    return { t, a };
  };

  it("is part of the summary, never a second notice", async () => {
    const { t } = overdueOnly();
    expect(await runMorning(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)).toHaveLength(1);
    expect(t.noticesOf(SAM)[0]).toMatchObject({ type: "daily_summary", title: "Your day: 2 follow-ups", message: "2 overdue follow-ups.", link: "/crm/tasks" });
  });

  it("goes on its own to a person who switched the summary off, once a day", async () => {
    const { t } = overdueOnly();
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false } });
    expect(await runMorning(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)).toEqual([
      expect.objectContaining({ type: "crm_follow_up", title: "Overdue follow-ups", message: "2 follow-ups are overdue. The oldest is “Send the quote”, due 2 Dec.", link: "/crm/tasks", workspaceId: STUDIO }),
    ]);
    expect(await runMorning(t.ctx())).toBe(0);
    // It comes back each morning while they are open.
    t.setNow("2026-12-14T08:00:00.000Z");
    expect(await runMorning(t.ctx())).toBe(1);
  });

  it("is not sent to a person who switched both off, and tasks alone send nothing on their own", async () => {
    const { t } = overdueOnly();
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false, crmReminders: false } });
    expect(await runMorning(t.ctx())).toBe(0);

    const u = team(MORNING_LONDON);
    u.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false } });
    u.store.seedTask({ title: "Send the quote", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T17:00:00.000Z", assignees: [SAM] });
    expect(await runMorning(u.ctx())).toBe(0);
    expect(u.store.notices()).toEqual([]);
  });

  it("names one overdue follow-up by itself and links to it", async () => {
    const t = team(MORNING_LONDON);
    const f = t.store.seedFollowUp({ title: "Send the quote", dueDate: "2026-12-02T10:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false } });
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({ message: "“Send the quote” has been open since 2 Dec.", link: followUpLink(f.id) });
    expect(overdueMessage([{ title: "  Send the quote  ", day: "2026-11-12" }])).toBe("“Send the quote” has been open since 12 Nov.");
  });
});

describe("a follow-up that is due today, and the summary", () => {
  it("is in the summary and gets no separate notice on top", async () => {
    const t = team(MORNING_LONDON);
    t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await runMorning(t.ctx())).toBe(1);
    expect(await remindFollowUps(t.ctx())).toBe(0);
    expect(t.noticesOf(SAM).map((n) => n.title)).toEqual(["Your day: 1 follow-up"]);
    // The notice a few minutes before its time still comes.
    t.setNow("2026-12-11T14:45:00.000Z");
    expect(await remindFollowUps(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)[1].title).toBe("Follow-up in 15 minutes: Call Elena Rossi");
  });

  it("is announced on its own to a person who switched the summary off", async () => {
    const t = team(MORNING_LONDON);
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false } });
    t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await runMorning(t.ctx())).toBe(0);
    expect(await remindFollowUps(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM).map((n) => n.title)).toEqual(["Follow-up due today: Call Elena Rossi"]);
  });

  it("one that is made later in the day is announced on its own", async () => {
    const t = team(MORNING_LONDON);
    t.store.seedTask({ title: "Send the quote", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T17:00:00.000Z", assignees: [SAM] });
    await runMorning(t.ctx());
    t.setNow("2026-12-11T10:00:00.000Z");
    t.store.seedFollowUp({ title: "Ring Tom Okafor", dueDate: "2026-12-11T16:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    expect(await remindFollowUps(t.ctx())).toBe(1);
  });
});

describe("what the summary is made of", () => {
  it("adds up sections of one kind in the title", () => {
    const section = (word: [string, string], n: number): DaySection => ({ key: word[0], word, title: word[1], summary: "", items: Array.from({ length: n }, (_, i) => ({ text: String(i) })), link: "/tasks" });
    expect(dayTitle([section(["task", "tasks"], 2), section(["task", "tasks"], 1), section(["meeting", "meetings"], 1)])).toBe("Your day: 3 tasks, 1 meeting");
  });

  it("takes another part with no change to the pass (HR requests, posts to approve)", async () => {
    const t = team(MORNING_LONDON);
    const hrPart: DayPart<ReminderStore> = async ({ person }) =>
      person.userId === SAM ? [{ key: "leave", word: ["leave request", "leave requests"], title: "Leave requests waiting", summary: "1 leave request waiting", items: [{ text: "Dana, 22 to 24 Dec", link: "/hr?tab=leave" }], link: "/hr?tab=leave" }] : [];
    expect(await runMorning(t.ctx(), [...DAY_PARTS, hrPart])).toBe(1);
    expect(t.noticesOf(SAM)[0]).toMatchObject({ title: "Your day: 1 leave request", link: "/hr?tab=leave" });
  });

  it("is empty for somebody who is in no team", async () => {
    const t = team(MORNING_LONDON);
    const loner = "0c000000-0000-4000-8000-0000000000aa";
    t.store.seedPerson({ userId: loner, timeZone: "Europe/London" });
    t.store.seedTask({ title: "Old task", projectId: STUDIO_PROJECT, dueDate: "2026-12-11T17:00:00.000Z", assignees: [loner] });
    expect(await dayOf(t.ctx(), loner)).toEqual([]);
    expect(await dayOf(t.ctx(), OLGA)).toEqual([]);
  });
});
