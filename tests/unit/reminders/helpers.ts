/**
 * Shared set-up for the reminder tests: one team with two workspaces, the
 * reminder store in memory and a clock the test sets. Made-up names only.
 */
import { MORNING, reminderContext } from "../../../api/_reminders/core";
import { localDate } from "../../../api/_reminders/times";
import { fakeReminderStore, type FakeReminderStore } from "../../../api/_reminders/fakeStore";
import type { ReminderStore } from "../../../api/_reminders/store";

export const ORG = "0b000000-0000-4000-8000-000000000001";
export const ORG_OTHER = "0b000000-0000-4000-8000-000000000009";
/** Two workspaces of Northwind Studio. */
export const STUDIO = "0a000000-0000-4000-8000-000000000001";
export const SHOP = "0a000000-0000-4000-8000-000000000002";
export const ELSEWHERE = "0a000000-0000-4000-8000-000000000009";

/** The owner of Northwind Studio, in London. */
export const SAM = "0c000000-0000-4000-8000-000000000001";
/** A member, in New York. She is on a project of the Studio workspace only. */
export const DANA = "0c000000-0000-4000-8000-000000000002";
/** An Org admin who was given the Shop workspace only. */
export const ADA = "0c000000-0000-4000-8000-000000000003";
/** A viewer (a client) on a Studio project. */
export const VIC = "0c000000-0000-4000-8000-000000000004";
/** The owner of another team. */
export const OLGA = "0c000000-0000-4000-8000-000000000009";

export const STUDIO_PROJECT = "0e000000-0000-4000-8000-000000000001";
export const SHOP_PROJECT = "0e000000-0000-4000-8000-000000000002";

export type Team = ReturnType<typeof team>;

/** Friday 11 December 2026, 09:00 in London (04:00 in New York). */
export const START = "2026-12-11T09:00:00.000Z";

export function team(at: string = START) {
  const store: FakeReminderStore = fakeReminderStore();
  let now = new Date(at);

  store.seedOrg({ id: ORG, ownerId: SAM, members: [{ userId: SAM, role: "owner" }, { userId: DANA, role: "member" }, { userId: ADA, role: "admin" }, { userId: VIC, role: "viewer" }] });
  store.seedOrg({ id: ORG_OTHER, ownerId: OLGA, members: [] });
  store.seedWorkspace({ id: STUDIO, organizationId: ORG, name: "Studio" });
  store.seedWorkspace({ id: SHOP, organizationId: ORG, name: "Shop" });
  store.seedWorkspace({ id: ELSEWHERE, organizationId: ORG_OTHER, name: "Elsewhere" });
  store.setFence(ORG, ADA, [SHOP]);
  store.seedProject({ id: STUDIO_PROJECT, organizationId: ORG, workspaceId: STUDIO, name: "Harbour Dental website", ownerId: SAM, members: [DANA, VIC] });
  store.seedProject({ id: SHOP_PROJECT, organizationId: ORG, workspaceId: SHOP, name: "Shop relaunch", ownerId: SAM, members: [] });
  store.seedPerson({ userId: SAM, timeZone: "Europe/London" });
  store.seedPerson({ userId: DANA, timeZone: "America/New_York" });
  store.seedPerson({ userId: ADA, timeZone: "Europe/London" });
  store.seedPerson({ userId: VIC, timeZone: "Europe/London" });
  store.seedPerson({ userId: OLGA, timeZone: "Asia/Kolkata" });

  return {
    store,
    now: () => now,
    setNow(iso: string) {
      now = new Date(iso);
    },
    /** As when the morning pass has looked at these people today (their own date), whatever it found. */
    async morningDone(...userIds: string[]) {
      const ctx = reminderContext<ReminderStore>(store, now);
      for (const userId of userIds) await store.claim(MORNING, userId, userId, localDate(now, (await ctx.person(userId)).timeZone));
    },
    /** What one run hands to a reminder, at the clock's time. */
    ctx: () => reminderContext<ReminderStore>(store, now),
    /** The notices of one person, oldest first. */
    noticesOf: (userId: string) => store.notices().filter((n) => n.userId === userId),
  };
}
