// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expiresWords, expiryStep, remindOpenShifts, stillClockedInMessage } from "../../../api/_reminders/hr";
import { runMorning } from "../../../api/_reminders/morning";
import { ADA, DANA, ORG, ORG_OTHER, OLGA, SAM, team, VIC } from "./helpers";

/**
 * HR reminders: a shift that is still open, documents that expire, a pay
 * day that is near. Reminders only: the clock is never stopped for anybody.
 */

describe("a shift that is still open after 10 hours", () => {
  it("reminds that person once, with the time they clocked in on their own clock", async () => {
    // Dana (New York) clocked in at 08:02 her time: 13:02 UTC.
    const t = team("2026-12-11T23:00:00.000Z");
    const shift = t.store.seedShift({ userId: DANA, organizationId: ORG, clockedInAt: "2026-12-11T13:02:00.000Z" });
    // 9 hours and 58 minutes: not yet.
    expect(await remindOpenShifts(t.ctx())).toBe(0);
    t.setNow("2026-12-11T23:05:00.000Z");
    expect(await remindOpenShifts(t.ctx())).toBe(1);
    expect(t.store.notices()).toEqual([
      { userId: DANA, type: "hr_reminder", title: "You are still clocked in", message: "You are still clocked in since 08:02. Clock out if you have finished.", link: "/hr?tab=me", workspaceId: null, details: null },
    ]);
    // Once per shift: not five minutes later, not the next day, not when the notice was deleted.
    t.store.deleteNotices();
    for (const at of ["2026-12-11T23:10:00.000Z", "2026-12-12T23:10:00.000Z"]) {
      t.setNow(at);
      expect(await remindOpenShifts(t.ctx())).toBe(0);
    }
    // REMINDER ONLY: the shift is still open, exactly as it was.
    expect(shift.clockedOutAt).toBeNull();
  });

  it("names the day when the shift began on an earlier one", () => {
    expect(stillClockedInMessage("2026-12-10T08:02:00.000Z", new Date("2026-12-11T09:00:00.000Z"), "Europe/London")).toBe("You are still clocked in since 08:02 on 10 Dec. Clock out if you have finished.");
    expect(stillClockedInMessage("2026-12-11T08:02:00.000Z", new Date("2026-12-11T18:02:00.000Z"), "Europe/London")).toBe("You are still clocked in since 08:02. Clock out if you have finished.");
    // The same moment is the evening before in New York.
    expect(stillClockedInMessage("2026-12-11T03:30:00.000Z", new Date("2026-12-11T13:30:00.000Z"), "America/New_York")).toBe("You are still clocked in since 22:30 on 10 Dec. Clock out if you have finished.");
  });

  it("a new shift is a new reminder; a shift that was ended gets none", async () => {
    const t = team("2026-12-11T20:00:00.000Z");
    t.store.seedShift({ userId: SAM, organizationId: ORG, clockedInAt: "2026-12-11T08:00:00.000Z", clockedOutAt: "2026-12-11T17:00:00.000Z" });
    t.store.seedShift({ userId: SAM, organizationId: ORG, clockedInAt: "2026-12-10T08:00:00.000Z" });
    expect(await remindOpenShifts(t.ctx())).toBe(1);
    t.store.seedShift({ userId: SAM, organizationId: ORG, clockedInAt: "2026-12-11T09:30:00.000Z" });
    t.setNow("2026-12-11T19:35:00.000Z");
    expect(await remindOpenShifts(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)).toHaveLength(2);
  });

  it("says nothing to somebody who left the team, or who switched HR reminders off", async () => {
    const t = team("2026-12-11T20:00:00.000Z");
    t.store.seedShift({ userId: OLGA, organizationId: ORG, clockedInAt: "2026-12-11T08:00:00.000Z" });
    t.store.seedPerson({ userId: ADA, timeZone: "Europe/London", prefs: { hrReminders: false } });
    t.store.seedShift({ userId: ADA, organizationId: ORG, clockedInAt: "2026-12-11T08:00:00.000Z" });
    expect(await remindOpenShifts(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });

  it("never ends a shift or files a request: nothing in the reminders writes to the clock", () => {
    // The reminder files only read the clock. No update, insert, delete or database function on it anywhere.
    for (const file of ["hr.ts", "supabaseStore.ts"]) {
      const code = readFileSync(join(process.cwd(), "api", "_reminders", file), "utf8");
      // The database functions that start, end or change a shift, or ask for a clock-out, are never called.
      expect(/rpc\("hr_(clock_in|clock_out|request_clock_out|decide_clock_out|fix_time_entry)"/.test(code), file).toBe(false);
      expect(/from\("time_entries"\)\s*\.(update|insert|upsert|delete)/.test(code), file).toBe(false);
      expect(/clocked_out_at:\s/.test(code), file).toBe(false);
    }
    const store = readFileSync(join(process.cwd(), "api", "_reminders", "supabaseStore.ts"), "utf8");
    // The only write of the whole store through a table is the bell row (the log row goes through claim_reminder).
    expect([...store.matchAll(/\.(insert|update|upsert|delete)\(/g)].length).toBe(1);
    expect(/from\("notifications"\)\.insert\(/.test(store)).toBe(true);
    expect([...store.matchAll(/sb\.rpc\("([a-z_]+)"/g)].map((m) => m[1]).sort()).toEqual(["claim_reminder", "phone_number_included", "reminder_people_to_serve", "reminder_time_zones"]);
  });
});

describe("an HR document that expires", () => {
  // Friday 11 December 2026, 09:00 in London.
  const NOW = "2026-12-11T09:00:00.000Z";

  it("is mentioned at 30 days, at 7 days and on the day: to the person, and to the people who decide in HR", async () => {
    const t = team(NOW);
    t.store.seedDocument({ title: "Work visa", userId: ADA, personName: "Ada", organizationId: ORG, expiresOn: "2027-01-10" });
    await runMorning(t.ctx());
    // Ada: her own document. Sam, the owner: Ada's document.
    expect(t.noticesOf(ADA)[0]).toMatchObject({
      type: "daily_summary", title: "Your day: 1 document expiring", message: "1 document expires soon.", link: "/hr?tab=me&me=documents", workspaceId: null,
      details: { groups: [{ title: "Documents that expire", items: [{ text: "Work visa", link: "/hr?tab=me&me=documents", note: "yours · expires in 30 days (10 Jan)" }] }] },
    });
    expect(t.noticesOf(SAM)[0].details?.groups?.[0].items).toEqual([{ text: "Work visa", link: "/hr?tab=documents", note: "Ada · expires in 30 days (10 Jan)" }]);
    expect(t.noticesOf(SAM)[0].link).toBe("/hr?tab=documents");
    // Nobody else.
    expect(t.store.notices()).toHaveLength(2);

    // The days between say nothing.
    for (const day of ["2026-12-12", "2026-12-20", "2027-01-02"]) {
      t.setNow(`${day}T09:00:00.000Z`);
      await runMorning(t.ctx());
    }
    expect(t.noticesOf(ADA)).toHaveLength(1);
    // 7 days before, and on the day.
    t.setNow("2027-01-03T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(ADA)[1].details?.groups?.[0].items[0].note).toBe("yours · expires in 7 days (10 Jan)");
    t.setNow("2027-01-09T09:00:00.000Z");
    await runMorning(t.ctx());
    t.setNow("2027-01-10T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(ADA)).toHaveLength(3);
    expect(t.noticesOf(ADA)[2].details?.groups?.[0].items[0].note).toBe("yours · expires today (10 Jan)");
    expect(t.noticesOf(SAM)).toHaveLength(3);
    // After that it is over.
    t.setNow("2027-01-11T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(ADA)).toHaveLength(3);
  });

  it("a document added late is mentioned for the step it is in, once", async () => {
    const t = team(NOW);
    t.store.seedDocument({ title: "First aid certificate", userId: SAM, organizationId: ORG, expiresOn: "2026-12-15" });
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0].details?.groups?.[0].items[0].note).toBe("yours · expires in 4 days (15 Dec)");
    t.setNow("2026-12-12T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)).toHaveLength(1);
  });

  it("knows its steps and its words", () => {
    expect([31, 30, 8, 7, 1, 0, -1].map(expiryStep)).toEqual([null, 30, 30, 7, 7, 0, null]);
    expect([0, 1, 12].map(expiresWords)).toEqual(["expires today", "expires tomorrow", "expires in 12 days"]);
  });

  it("uses each person's own date, and goes to somebody who was given HR, never to a member or a client without it", async () => {
    const t = team("2026-12-11T13:30:00.000Z"); // 08:30 in New York
    t.store.setAccess(ORG, DANA, "hr", "use");
    t.store.seedDocument({ title: "Contract", userId: VIC, personName: "Vic", organizationId: ORG, expiresOn: "2026-12-18" });
    t.store.seedDocument({ title: "Passport", userId: OLGA, organizationId: ORG_OTHER, expiresOn: "2026-12-18" });
    await runMorning(t.ctx());
    expect(t.noticesOf(DANA)[0].details?.groups?.[0].items).toEqual([{ text: "Contract", link: "/hr?tab=documents", note: "Vic · expires in 7 days (18 Dec)" }]);
    // Vic is a client (a viewer): no HR notices. Ada is an admin with no HR.
    expect(t.noticesOf(VIC)).toEqual([]);
    expect(t.noticesOf(ADA)).toEqual([]);
  });

  it("is one notice of its own under HR reminders when the summary is off, and then not again", async () => {
    const t = team(NOW);
    t.store.seedPerson({ userId: ADA, timeZone: "Europe/London", prefs: { dailySummary: false } });
    t.store.seedDocument({ title: "Work visa", userId: ADA, organizationId: ORG, expiresOn: "2026-12-11" });
    await runMorning(t.ctx());
    expect(t.noticesOf(ADA)).toEqual([{
      userId: ADA, type: "hr_reminder", title: "A document expires today: Work visa", message: "Your document “Work visa” expires today (11 Dec).", link: "/hr?tab=me&me=documents", workspaceId: null,
      details: { groups: [{ title: "Documents that expire", items: [{ text: "Work visa", link: "/hr?tab=me&me=documents", note: "yours · expires today (11 Dec)" }] }] },
    }]);
  });
});

describe("a pay day that is near", () => {
  it("is told to the owner once while the run is still a draft, 2 days before or less", async () => {
    const t = team("2026-12-10T09:00:00.000Z");
    const run = t.store.seedPayRun({ organizationId: ORG, payDate: "2026-12-13", periodStart: "2026-12-01", periodEnd: "2026-12-31" });
    await runMorning(t.ctx());
    expect(t.store.notices()).toEqual([]);
    t.setNow("2026-12-11T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({
      title: "Your day: 1 pay run to finish", message: "1 pay run is still a draft.", link: "/hr?tab=payroll",
      details: { groups: [{ title: "Pay day is near", items: [{ text: "Pay run 1 Dec to 31 Dec", link: "/hr?tab=payroll", note: "pay day in 2 days (13 Dec) · still a draft" }] }] },
    });
    // Only the owner, and only once for that run.
    expect(t.store.notices()).toHaveLength(1);
    t.setNow("2026-12-12T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.store.notices()).toHaveLength(1);
    // The run is exactly as it was: nothing is finished or paid by a reminder.
    expect(run.status).toBe("draft");
  });

  it("says nothing about a run that is finished, and is its own notice when the summary is off", async () => {
    const t = team("2026-12-12T09:00:00.000Z");
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false } });
    t.store.seedPayRun({ organizationId: ORG, payDate: "2026-12-13", status: "finalized" });
    await runMorning(t.ctx());
    expect(t.store.notices()).toEqual([]);
    t.store.seedPayRun({ organizationId: ORG, payDate: "2026-12-13", periodStart: "2026-12-01", periodEnd: "2026-12-31" });
    t.setNow("2026-12-13T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({
      type: "hr_reminder", title: "Pay day today: the pay run is still a draft",
      message: "The pay run for 1 Dec to 31 Dec has its pay day on 13 Dec and is still a draft. Nothing is paid until you finish it.", link: "/hr?tab=payroll", workspaceId: null,
    });
  });
});
