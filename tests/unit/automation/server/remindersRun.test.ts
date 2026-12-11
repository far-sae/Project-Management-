// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { fakeReminderStore } from "../../../../api/_reminders/fakeStore";
import { MEMBER, ORG, OWNER, world, WS } from "./helpers";

/**
 * The scheduled run and the reminders (api/_reminders). Once migration 285 is
 * run the new reminders go out and the follow-up reminders of before stop;
 * before it, everything stays as it was. Never both.
 */
function withReminders(ready: boolean) {
  const w = world();
  w.setNow("2026-12-11T09:00:00.000Z"); // Friday, 09:00 in London
  const reminders = fakeReminderStore();
  reminders.setReady(ready);
  reminders.seedOrg({ id: ORG, ownerId: OWNER.id, members: [{ userId: MEMBER.id, role: "admin" }] });
  reminders.seedWorkspace({ id: WS, organizationId: ORG, name: "Studio" });
  reminders.seedPerson({ userId: OWNER.id, timeZone: "Europe/London" });
  reminders.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: OWNER.id, organizationId: ORG, workspaceId: WS });
  w.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00.000Z", assignedTo: OWNER.id });
  w.deps.reminders = reminders;
  return { w, reminders };
}

describe("the scheduled run and the reminders", () => {
  it("sends the new reminders once migration 285 is run, and no longer the old ones", async () => {
    const { w, reminders } = withReminders(true);
    expect((await w.cron()).status).toBe(200);
    // One notice for the follow-up that is due today: the morning summary it is part of.
    expect(reminders.notices().map((n) => [n.type, n.title])).toEqual([["daily_summary", "Your day: 1 follow-up"]]);
    expect(w.store.notifications().filter((n) => n.title === "Follow-up due")).toEqual([]);
    // The next runs repeat nothing.
    await w.cron();
    expect(reminders.notices()).toHaveLength(1);
  });

  it("keeps the follow-up reminders of before until migration 285 is run", async () => {
    const { w, reminders } = withReminders(false);
    await w.cron();
    expect(w.store.notifications().filter((n) => n.title === "Follow-up due")).toHaveLength(1);
    expect(reminders.notices()).toEqual([]);
    expect(reminders.log()).toEqual([]);
  });

  it("sends none of the two when it cannot tell which, and the run goes on", async () => {
    const { w, reminders } = withReminders(true);
    reminders.fail("ready");
    expect((await w.cron()).status).toBe(200);
    expect(w.store.notifications().filter((n) => n.title === "Follow-up due")).toEqual([]);
    expect(reminders.notices()).toEqual([]);
  });

  it("a reminder that fails never stops the run", async () => {
    const { w, reminders } = withReminders(true);
    reminders.fail("followUpsDue");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await w.cron()).status).toBe(200);
    expect(logged.mock.calls.map((c) => String(c[0]))).toContain("[reminders] follow-ups failed");
    logged.mockRestore();
  });
});
