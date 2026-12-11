// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { REMINDER_BUDGET_MS, REMINDER_JOBS, remindersReady, runReminders } from "../../../api/_reminders/run";
import { ORG, SAM, STUDIO, STUDIO_PROJECT, team } from "./helpers";

/**
 * One pass over every reminder, as the scheduled run calls it: a job that
 * fails never stops the others, and the pass keeps to its time.
 */
describe("one pass over every reminder", () => {
  it("runs every job and says how many notices each sent", async () => {
    const t = team("2026-12-14T08:05:00.000Z"); // Monday morning in London
    t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-14T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    t.store.seedTask({ title: "Send the quote", projectId: STUDIO_PROJECT, dueDate: "2026-12-14T17:00:00.000Z", assignees: [SAM] });
    t.store.seedDeal({ name: "Website for Harbour Dental", ownerId: SAM, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-11-01T08:00:00.000Z" });
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, ownerId: SAM, name: "Tom Okafor", created: "2026-12-14T08:00:00.000Z" });
    t.store.seedReply({ organizationId: ORG, workspaceId: STUDIO, contactId: lead.id, at: "2026-12-14T08:03:00.000Z" });

    const out = await runReminders(t.store, t.now());
    // The follow-up that is due today is in the morning summary: no notice of its own beside it.
    expect(out).toMatchObject({ sent: { "lead replies": 1, morning: 1, "follow-ups": 0, "unanswered replies": 0, "new leads": 0, "cold deals": 1 }, failed: [], skipped: [] });
    // Every job ran, and the others had nothing to say.
    expect(Object.keys(out.sent)).toEqual(REMINDER_JOBS.map((j) => j.name));
    expect(Object.values(out.sent).reduce((a, b) => a + b, 0)).toBe(3);
    expect(t.noticesOf(SAM).map((n) => n.type).sort()).toEqual(["crm_deals_cold", "crm_lead_reply", "daily_summary"]);
    expect(t.noticesOf(SAM).find((n) => n.type === "daily_summary")?.title).toBe("Your day: 1 task, 1 follow-up");

    // Five minutes later there is nothing left to say.
    const again = await runReminders(t.store, new Date("2026-12-14T08:10:00.000Z"));
    expect(Object.values(again.sent).reduce((a, b) => a + b, 0)).toBe(0);
    expect(t.noticesOf(SAM)).toHaveLength(3);
  });

  it("goes on when one job fails, and never throws", async () => {
    const t = team("2026-12-14T08:05:00.000Z");
    t.store.seedTask({ title: "Send the quote", projectId: STUDIO_PROJECT, dueDate: "2026-12-14T17:00:00.000Z", assignees: [SAM] });
    t.store.fail("followUpsDue");
    t.store.fail("repliesBetween");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const out = await runReminders(t.store, t.now());
    expect(out.failed).toEqual(["lead replies", "follow-ups", "unanswered replies"]);
    expect(out.sent.morning).toBe(1);
    // The name of the job and of the error only: never its text, which can carry what somebody wrote.
    expect(logged.mock.calls.map((c) => c.join(" "))).toEqual(["[reminders] lead replies failed Error", "[reminders] follow-ups failed Error", "[reminders] unanswered replies failed Error"]);
    logged.mockRestore();
  });

  it("keeps to its time: what is left waits for the next run", async () => {
    const t = team("2026-12-14T08:05:00.000Z");
    let clock = 0;
    const jobs = [
      { name: "slow", run: async () => { clock += 30_000; return 1; } },
      { name: "slower", run: async () => { clock += 30_000; return 2; } },
      { name: "left for later", run: async () => 3 },
    ];
    const out = await runReminders(t.store, t.now(), { clock: () => clock, jobs });
    expect(out).toEqual({ sent: { slow: 1, slower: 2 }, failed: [], skipped: ["left for later"] });
    expect(REMINDER_BUDGET_MS).toBeLessThanOrEqual(60_000);
  });

  it("a job with a share of the time stops there, so the reminders after it still get their turn", async () => {
    const t = team("2026-12-14T08:05:00.000Z");
    let clock = 0;
    const seen: boolean[] = [];
    const jobs = [
      // Each look takes 10 seconds. With 60% of 45 seconds it is told to stop after 27.
      { name: "long", share: 0.6, run: async (ctx: { outOfTime(): boolean }) => { let n = 0; while (!ctx.outOfTime()) { clock += 10_000; n += 1; } return n; } },
      { name: "cannot wait", run: async (ctx: { outOfTime(): boolean }) => { seen.push(ctx.outOfTime()); return 1; } },
    ];
    const out = await runReminders(t.store, t.now(), { clock: () => clock, jobs });
    expect(out).toEqual({ sent: { long: 3, "cannot wait": 1 }, failed: [], skipped: [] });
    expect(seen).toEqual([false]);
    // The morning pass is the one that has much to read for each person.
    expect(REMINDER_JOBS.filter((j) => j.share).map((j) => [j.name, j.share])).toEqual([["morning", 0.6]]);
  });

  it("a job stops at the next person when the time is up", async () => {
    const t = team("2026-12-14T08:05:00.000Z");
    await t.morningDone(SAM);
    for (let i = 0; i < 5; i++) t.store.seedFollowUp({ title: `Call ${i}`, dueDate: "2026-12-14T15:00:00.000Z", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO });
    let clock = 0;
    const insert = t.store.insertNotice.bind(t.store);
    t.store.insertNotice = async (row) => {
      clock += 20_000;
      return insert(row);
    };
    const out = await runReminders(t.store, t.now(), { clock: () => clock, jobs: REMINDER_JOBS.filter((j) => j.name === "follow-ups") });
    // Three fitted in 45 seconds; the other two go out with the next run.
    expect(out.sent["follow-ups"]).toBe(3);
    clock = 0;
    t.store.insertNotice = insert;
    expect((await runReminders(t.store, t.now(), { jobs: REMINDER_JOBS.filter((j) => j.name === "follow-ups") })).sent["follow-ups"]).toBe(2);
  });

  it("knows whether the reminders can run", async () => {
    const t = team();
    expect(await remindersReady(t.store)).toBe(true);
    t.store.setReady(false);
    expect(await remindersReady(t.store)).toBe(false);
    expect(await remindersReady(null)).toBe(false);
    expect(await remindersReady(undefined)).toBe(false);
    // When it cannot be told, it says so: the caller then sends nothing at all.
    t.store.fail("ready");
    await expect(remindersReady(t.store)).rejects.toThrow();
  });

  it("has every reminder on its list, the urgent ones first", () => {
    expect(REMINDER_JOBS.map((j) => j.name)).toEqual(["lead replies", "failed posts", "morning", "follow-ups", "meetings", "open shifts", "posts to approve", "unanswered replies", "new leads", "cold deals", "phone numbers", "plans", "autopilot paused"]);
  });
});
