// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  clockOf,
  dayLabel,
  dueDay,
  hasTimeOfDay,
  inLocalHours,
  isoWeek,
  localTime,
  minuteSlot,
  safeTimeZone,
  workingHoursBetween,
  zonesInWindow,
} from "../../../api/_reminders/times";

/**
 * The time maths of the reminders: every "today", "8 in the morning" and
 * "Monday" is the person's own, in the time zone they chose. Fixed moments
 * only, in several zones, with the days the clocks change.
 */
describe("a person's own time", () => {
  it("reads the local day, hour and weekday of a moment", () => {
    const at = new Date("2026-12-11T07:30:00.000Z"); // a Friday
    expect(localTime(at, "Europe/London")).toEqual({ date: "2026-12-11", hour: 7, minute: 30, weekday: 5 });
    expect(localTime(at, "Asia/Kolkata")).toEqual({ date: "2026-12-11", hour: 13, minute: 0, weekday: 5 });
    // Already Friday evening in Auckland, still Thursday night in Los Angeles.
    expect(localTime(at, "Pacific/Auckland")).toEqual({ date: "2026-12-11", hour: 20, minute: 30, weekday: 5 });
    expect(localTime(at, "America/Los_Angeles")).toEqual({ date: "2026-12-10", hour: 23, minute: 30, weekday: 4 });
    // Midnight is hour 0, never 24.
    expect(localTime(new Date("2026-12-11T00:00:00.000Z"), "UTC")).toEqual({ date: "2026-12-11", hour: 0, minute: 0, weekday: 5 });
  });

  it("takes UTC for a zone that is missing or is not one", () => {
    expect(safeTimeZone("Europe/London")).toBe("Europe/London");
    for (const bad of [null, undefined, "", "  ", "Mars/Olympus", "not a zone", "<script>"]) expect(safeTimeZone(bad as string | null), String(bad)).toBe("UTC");
    expect(localTime(new Date("2026-12-11T07:30:00.000Z"), "Mars/Olympus").hour).toBe(7);
  });

  it("knows 8 in the morning on the day the clocks go forward", () => {
    // London, Sunday 29 March 2026: 01:00 becomes 02:00. 07:30 UTC is 08:30 there, the day before it was 07:30.
    expect(inLocalHours(new Date("2026-03-28T07:30:00.000Z"), "Europe/London", 8, 24)).toBe(false);
    expect(inLocalHours(new Date("2026-03-29T07:30:00.000Z"), "Europe/London", 8, 24)).toBe(true);
    expect(localTime(new Date("2026-03-29T00:30:00.000Z"), "Europe/London")).toMatchObject({ date: "2026-03-29", hour: 0, minute: 30 });
    expect(localTime(new Date("2026-03-29T01:30:00.000Z"), "Europe/London")).toMatchObject({ date: "2026-03-29", hour: 2, minute: 30 });
  });

  it("knows 8 in the morning on the day the clocks go back", () => {
    // New York, Sunday 1 November 2026: 02:00 becomes 01:00. 12:30 UTC was 08:30 the day before and is 07:30 now.
    expect(inLocalHours(new Date("2026-10-31T12:30:00.000Z"), "America/New_York", 8, 24)).toBe(true);
    expect(inLocalHours(new Date("2026-11-01T12:30:00.000Z"), "America/New_York", 8, 24)).toBe(false);
    expect(inLocalHours(new Date("2026-11-01T13:00:00.000Z"), "America/New_York", 8, 24)).toBe(true);
  });

  it("keeps a window of hours: from the first, before the last", () => {
    const zone = "Europe/London";
    expect(inLocalHours(new Date("2026-12-11T07:59:00.000Z"), zone, 8, 12)).toBe(false);
    expect(inLocalHours(new Date("2026-12-11T08:00:00.000Z"), zone, 8, 12)).toBe(true);
    expect(inLocalHours(new Date("2026-12-11T11:59:00.000Z"), zone, 8, 12)).toBe(true);
    expect(inLocalHours(new Date("2026-12-11T12:00:00.000Z"), zone, 8, 12)).toBe(false);
  });

  it("picks the zones where it is morning now, each with its own date", () => {
    // 21:30 UTC on Thursday: 08:30 on Friday in Sydney (UTC+11 in December), evening in London.
    const at = new Date("2026-12-10T21:30:00.000Z");
    const stored = ["Europe/London", "Australia/Sydney", "", "Mars/Olympus", "Australia/Sydney"];
    expect(zonesInWindow(stored, at, 8, 12)).toEqual([{ zone: "Australia/Sydney", date: "2026-12-11", weekday: 5 }]);
    // 08:30 UTC: London, and everybody whose zone is empty or broken (they count as UTC), under the words they stored.
    expect(zonesInWindow(stored, new Date("2026-12-11T08:30:00.000Z"), 8, 12).map((z) => z.zone)).toEqual(["Europe/London", "", "Mars/Olympus"]);
  });

  it("names the week of a date, Monday first", () => {
    expect(isoWeek("2026-12-07")).toBe("2026-W50"); // a Monday
    expect(isoWeek("2026-12-13")).toBe("2026-W50"); // the Sunday after
    expect(isoWeek("2026-12-14")).toBe("2026-W51");
    // The first days of January can belong to the last week of the year before.
    expect(isoWeek("2027-01-03")).toBe("2026-W53");
    expect(isoWeek("2027-01-04")).toBe("2027-W01");
  });
});

describe("the day and the time of a follow-up", () => {
  it("is the person's own day when it has a time", () => {
    // 23:30 UTC on the 20th is half past midnight on the 21st in Berlin, and still the 20th in New York.
    const due = "2026-11-20T23:30:00.000Z";
    expect(hasTimeOfDay(due)).toBe(true);
    expect(dueDay(due, "Europe/Berlin")).toBe("2026-11-21");
    expect(dueDay(due, "America/New_York")).toBe("2026-11-20");
    expect(clockOf(due, "Europe/Berlin")).toBe("00:30");
    expect(clockOf("2026-11-21T15:00:00.000Z", "Europe/London")).toBe("15:00");
  });

  it("is the written day when only a day was chosen (kept as midnight UTC)", () => {
    const due = "2026-11-21T00:00:00.000Z";
    expect(hasTimeOfDay(due)).toBe(false);
    // Not the 20th, which is what midnight UTC is on a clock in Los Angeles.
    expect(dueDay(due, "America/Los_Angeles")).toBe("2026-11-21");
    expect(dueDay(due, "Pacific/Auckland")).toBe("2026-11-21");
    expect(dueDay("2026-11-21T00:00:00+00:00", "America/Los_Angeles")).toBe("2026-11-21");
  });

  it("says a day in short words and a moment to the minute", () => {
    expect(dayLabel("2026-11-12")).toBe("12 Nov");
    expect(dayLabel("2026-03-01")).toBe("1 Mar");
    expect(minuteSlot("2026-11-21T15:00:42.123Z")).toBe("2026-11-21T15:00");
    expect(minuteSlot("2026-11-21T15:00:00+00:00")).toBe("2026-11-21T15:00");
  });
});

describe("working hours between two moments", () => {
  const zone = "Europe/London";
  it("counts Monday to Friday only", () => {
    // Wednesday 10:00 to Thursday 10:00: a whole working day.
    expect(workingHoursBetween(new Date("2026-12-09T10:00:00.000Z"), new Date("2026-12-10T10:00:00.000Z"), zone)).toBe(24);
    // Friday 15:00 to Monday 15:00: nine hours of Friday and fifteen of Monday.
    expect(workingHoursBetween(new Date("2026-12-11T15:00:00.000Z"), new Date("2026-12-14T15:00:00.000Z"), zone)).toBe(24);
    // Saturday to Monday 08:00: only Monday's eight hours.
    expect(workingHoursBetween(new Date("2026-12-12T09:00:00.000Z"), new Date("2026-12-14T08:00:00.000Z"), zone)).toBe(8);
    expect(workingHoursBetween(new Date("2026-12-12T09:00:00.000Z"), new Date("2026-12-13T09:00:00.000Z"), zone)).toBe(0);
  });

  it("is nought for a moment that has not come, and stops counting after two weeks", () => {
    expect(workingHoursBetween(new Date("2026-12-10T10:00:00.000Z"), new Date("2026-12-09T10:00:00.000Z"), zone)).toBe(0);
    expect(workingHoursBetween(new Date("2026-01-05T00:00:00.000Z"), new Date("2026-12-09T10:00:00.000Z"), zone)).toBe(240);
  });

  it("uses the person's own weekend", () => {
    // Friday 20:00 UTC is already Saturday morning in Auckland: nothing counts until their Monday.
    const from = new Date("2026-12-11T20:00:00.000Z");
    expect(workingHoursBetween(from, new Date("2026-12-12T20:00:00.000Z"), "Pacific/Auckland")).toBe(0);
    expect(workingHoursBetween(from, new Date("2026-12-12T20:00:00.000Z"), "America/New_York")).toBe(9);
  });
});
