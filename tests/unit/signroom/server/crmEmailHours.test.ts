// @vitest-environment node
// CRM Settings -> Email: the company's sending hours and the daily limit of
// emails to leads. Outside the hours, or over the limit, an email to a lead
// waits, and the person is told when it goes.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CRM_EMAIL_SETTINGS,
  goesWords,
  hoursOpen,
  nextAllowed,
  parseCrmEmailSettings,
  planSentence,
  sendPlan,
  type CrmEmailSettings,
} from "../../../../api/_signroom/crmEmail";
import { mailSetup } from "./mailboxFixtures";
import { WS } from "./helpers";

const LONDON: CrmEmailSettings = { ...DEFAULT_CRM_EMAIL_SETTINGS, hoursOn: true, timeZone: "Europe/London", days: [1, 2, 3, 4, 5], startHour: 9, endHour: 17 };
// 2026-12-04 is a Friday; London is on GMT in December.
const FRIDAY_6PM = new Date("2026-12-04T18:00:00Z");
const MONDAY_9AM = new Date("2026-12-07T09:00:00Z");

describe("the sending hours", () => {
  it("are open on the chosen days between the hours, in the company's own time zone", () => {
    expect(hoursOpen(LONDON, new Date("2026-12-04T10:30:00Z"))).toBe(true);
    expect(hoursOpen(LONDON, FRIDAY_6PM)).toBe(false);
    expect(hoursOpen(LONDON, new Date("2026-12-05T10:00:00Z"))).toBe(false); // Saturday
    // New York is five hours behind: 10:00 there is 15:00 in London.
    const ny = { ...LONDON, timeZone: "America/New_York" };
    expect(hoursOpen(ny, new Date("2026-12-04T13:00:00Z"))).toBe(false); // 08:00 in New York
    expect(hoursOpen(ny, new Date("2026-12-04T15:00:00Z"))).toBe(true);
  });

  it("are always open when they are switched off", () => {
    expect(hoursOpen({ ...LONDON, hoursOn: false }, new Date("2026-12-05T03:00:00Z"))).toBe(true);
  });

  it("give the next allowed time: Friday evening waits for Monday morning", () => {
    expect(nextAllowed(LONDON, FRIDAY_6PM).toISOString()).toBe(MONDAY_9AM.toISOString());
    expect(nextAllowed(LONDON, new Date("2026-12-04T10:00:00Z")).toISOString()).toBe("2026-12-04T10:00:00.000Z");
  });

  it("say when, in plain words, with the time zone", () => {
    expect(goesWords(MONDAY_9AM, "Europe/London")).toBe("Monday at 09:00 (Europe/London)");
    expect(planSentence({ now: false, at: MONDAY_9AM.toISOString(), why: "hours", words: goesWords(MONDAY_9AM, "Europe/London") })).toBe(
      "It goes on Monday at 09:00 (Europe/London).",
    );
    expect(planSentence({ now: true })).toBe("It goes now.");
  });
});

describe("the settings a save may hold", () => {
  it("keeps what is sensible and refuses the rest with a plain sentence", () => {
    const ok = parseCrmEmailSettings({ signature: "Sam\nNorthwind Studio", dailyLimit: 150, hoursOn: true, timeZone: "Europe/Berlin", days: [1, 3, 5], startHour: 8, endHour: 18 }, DEFAULT_CRM_EMAIL_SETTINGS);
    expect(ok).toMatchObject({ signature: "Sam\nNorthwind Studio", dailyLimit: 150, hoursOn: true, timeZone: "Europe/Berlin", days: [1, 3, 5], startHour: 8, endHour: 18 });
    expect(() => parseCrmEmailSettings({ timeZone: "Mars/Base" }, DEFAULT_CRM_EMAIL_SETTINGS)).toThrow("Choose a time zone from the list.");
    expect(() => parseCrmEmailSettings({ startHour: 18, endHour: 9 }, DEFAULT_CRM_EMAIL_SETTINGS)).toThrow("The sending hours must end after they start.");
    expect(() => parseCrmEmailSettings({ days: [] }, DEFAULT_CRM_EMAIL_SETTINGS)).toThrow("Choose at least one day.");
    expect(() => parseCrmEmailSettings({ dailyLimit: 0 }, DEFAULT_CRM_EMAIL_SETTINGS)).toThrow("The daily limit must be between 1 and 2,000.");
    expect(() => parseCrmEmailSettings({ signature: "x".repeat(2001) }, DEFAULT_CRM_EMAIL_SETTINGS)).toThrow("Keep the signature to 2,000 characters.");
  });
});

describe("when an email to a lead goes", () => {
  it("goes now inside the hours and under the limit", async () => {
    const m = mailSetup();
    await m.store.saveCrmEmailSettings(WS, LONDON);
    expect(await sendPlan(m.deps, WS, new Date("2026-12-04T10:00:00Z"))).toEqual({ now: true });
  });

  it("waits for the next opening outside the hours", async () => {
    const m = mailSetup();
    await m.store.saveCrmEmailSettings(WS, LONDON);
    expect(await sendPlan(m.deps, WS, FRIDAY_6PM)).toEqual({ now: false, why: "hours", at: MONDAY_9AM.toISOString(), words: "Monday at 09:00 (Europe/London)" });
  });

  it("waits for tomorrow once today's limit of emails to leads is reached; documents do not count", async () => {
    const m = mailSetup();
    await m.store.saveCrmEmailSettings(WS, { ...LONDON, dailyLimit: 2 });
    const at = new Date("2026-12-03T11:00:00Z"); // Thursday
    m.deps.now = () => at;
    for (const purpose of ["lead-email", "invoice", "automation"])
      await m.store.insertDelivery({ workspaceId: WS, recipient: "x@northwind.example", subject: "s", purpose, route: "securovix", status: "sent" });
    const plan = await sendPlan(m.deps, WS, at);
    expect(plan).toEqual({ now: false, why: "limit", at: "2026-12-04T09:00:00.000Z", words: "Friday at 09:00 (Europe/London)" });
    expect(planSentence(plan)).toBe("Today's limit of emails to leads is reached. It goes on Friday at 09:00 (Europe/London).");
  });

  it("goes at once, as before, for a workspace that never set anything", async () => {
    const m = mailSetup();
    expect(await sendPlan(m.deps, WS, new Date("2026-12-05T03:00:00Z"))).toEqual({ now: true });
  });
});
