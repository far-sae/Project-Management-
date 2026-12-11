// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  cleanHours, dayKey, freeSlots, groupByDay, isTimeZone, rangeWords, slotIsFree, slotStep, wallToUtc, WORKDAY_HOURS, type Busy, type SlotRules,
} from "../../../api/_booking/shared/slots";

/**
 * The free times of a booking page: weekly hours in the person's own time
 * zone, less what is busy, the notice, the time between meetings and the last
 * day. Pure: nothing here reads a clock or a database.
 */

const iso = (ms: number): string => new Date(ms).toISOString();
const at = (text: string): number => Date.parse(text);

const rules = (over: Partial<SlotRules> = {}): SlotRules => ({
  timeZone: "Europe/London",
  hours: WORKDAY_HOURS,
  durationMinutes: 30,
  bufferMinutes: 0,
  noticeMinutes: 0,
  maxDays: 7,
  ...over,
});

/** Nine to five on one weekday only (0 is Sunday). */
const only = (weekday: number, from = "09:00", to = "17:00") => Array.from({ length: 7 }, (_, d) => (d === weekday ? [{ from, to }] : []));

describe("wallToUtc", () => {
  it("reads a clock time in its own zone, in winter and in summer", () => {
    expect(iso(wallToUtc(2026, 12, 14, 9, 0, "Europe/London")!)).toBe("2026-12-14T09:00:00.000Z");
    expect(iso(wallToUtc(2026, 7, 14, 9, 0, "Europe/London")!)).toBe("2026-07-14T08:00:00.000Z");
    expect(iso(wallToUtc(2026, 12, 14, 9, 0, "America/New_York")!)).toBe("2026-12-14T14:00:00.000Z");
    expect(iso(wallToUtc(2026, 12, 14, 9, 30, "Asia/Kolkata")!)).toBe("2026-12-14T04:00:00.000Z");
  });

  it("has no answer for a time the clocks jump over", () => {
    // 29 March 2026, London: 01:00 becomes 02:00.
    expect(wallToUtc(2026, 3, 29, 1, 30, "Europe/London")).toBeNull();
    expect(iso(wallToUtc(2026, 3, 29, 2, 0, "Europe/London")!)).toBe("2026-03-29T01:00:00.000Z");
  });

  it("gives one moment for a time the clocks show twice", () => {
    // 25 October 2026, London: 02:00 becomes 01:00.
    const twice = wallToUtc(2026, 10, 25, 1, 30, "Europe/London");
    expect(twice).not.toBeNull();
    expect(["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"]).toContain(iso(twice!));
  });
});

describe("freeSlots", () => {
  // Monday 14 December 2026, 07:00 in London.
  const now = new Date("2026-12-14T07:00:00Z");

  it("offers the working hours of each day, in steps of the meeting", () => {
    const slots = freeSlots(rules({ hours: only(1), maxDays: 1 }), [], now).map(iso);
    expect(slots[0]).toBe("2026-12-14T09:00:00.000Z");
    expect(slots[1]).toBe("2026-12-14T09:30:00.000Z");
    expect(slots.at(-1)).toBe("2026-12-14T16:30:00.000Z");
    expect(slots).toHaveLength(16);
  });

  it("never offers a meeting that would end after the day does", () => {
    const slots = freeSlots(rules({ hours: only(1, "09:00", "10:15"), durationMinutes: 45, maxDays: 1 }), [], now).map(iso);
    expect(slots).toEqual(["2026-12-14T09:00:00.000Z", "2026-12-14T09:30:00.000Z"]);
  });

  it("keeps the person's own hours for a visitor anywhere: nine in New York is two in the afternoon in London", () => {
    const slots = freeSlots(rules({ timeZone: "America/New_York", hours: only(1), maxDays: 1 }), [], now).map(iso);
    expect(slots[0]).toBe("2026-12-14T14:00:00.000Z");
  });

  it("leaves out what is busy", () => {
    const busy: Busy[] = [{ start: at("2026-12-14T10:00:00Z"), end: at("2026-12-14T11:00:00Z") }];
    const slots = freeSlots(rules({ hours: only(1), maxDays: 1 }), busy, now).map(iso);
    expect(slots).toContain("2026-12-14T09:30:00.000Z");
    expect(slots).not.toContain("2026-12-14T10:00:00.000Z");
    expect(slots).not.toContain("2026-12-14T10:30:00.000Z");
    expect(slots).toContain("2026-12-14T11:00:00.000Z");
  });

  it("leaves out a time that only partly runs into something busy", () => {
    const busy: Busy[] = [{ start: at("2026-12-14T10:15:00Z"), end: at("2026-12-14T10:20:00Z") }];
    const slots = freeSlots(rules({ hours: only(1), maxDays: 1 }), busy, now).map(iso);
    expect(slots).not.toContain("2026-12-14T10:00:00.000Z");
    expect(slots).toContain("2026-12-14T10:30:00.000Z");
  });

  it("keeps the time between meetings free on both sides", () => {
    const busy: Busy[] = [{ start: at("2026-12-14T10:00:00Z"), end: at("2026-12-14T10:30:00Z") }];
    const slots = freeSlots(rules({ hours: only(1), bufferMinutes: 15, maxDays: 1 }), busy, now).map(iso);
    // 09:30 would end at 10:00, with no 15 minutes before the 10:00 meeting.
    expect(slots).not.toContain("2026-12-14T09:30:00.000Z");
    expect(slots).toContain("2026-12-14T09:00:00.000Z");
    // 10:30 would start the moment the meeting ends.
    expect(slots).not.toContain("2026-12-14T10:30:00.000Z");
    expect(slots).toContain("2026-12-14T11:00:00.000Z");
  });

  it("asks for the earliest notice", () => {
    const slots = freeSlots(rules({ hours: only(1), noticeMinutes: 240, maxDays: 1 }), [], now).map(iso);
    // Now is 07:00, so nothing before 11:00.
    expect(slots[0]).toBe("2026-12-14T11:00:00.000Z");
  });

  it("never offers a time that has passed", () => {
    const later = new Date("2026-12-14T09:10:00Z");
    const slots = freeSlots(rules({ hours: only(1), maxDays: 1 }), [], later).map(iso);
    expect(slots[0]).toBe("2026-12-14T09:30:00.000Z");
  });

  it("stops at the last day that may be booked", () => {
    // Today counts as day one: with 2 days, Monday and Tuesday.
    const everyDay = Array.from({ length: 7 }, () => [{ from: "09:00", to: "10:00" }]);
    const days = new Set(freeSlots(rules({ hours: everyDay, maxDays: 2 }), [], now).map((ms) => dayKey(ms, "Europe/London")));
    expect([...days]).toEqual(["2026-12-14", "2026-12-15"]);
  });

  it("counts the days in the person's zone, not in UTC", () => {
    // 23:30 on Sunday in UTC is already Monday morning in Auckland.
    const lateSunday = new Date("2026-12-13T23:30:00Z");
    const slots = freeSlots(rules({ timeZone: "Pacific/Auckland", hours: only(1, "13:00", "14:00"), maxDays: 1 }), [], lateSunday).map(iso);
    // 13:00 on Monday 14 December in Auckland (UTC+13) is midnight UTC.
    expect(slots).toEqual(["2026-12-14T00:00:00.000Z", "2026-12-14T00:30:00.000Z"]);
  });

  it("on the day the clocks go forward, skips the hour that does not exist", () => {
    const before = new Date("2026-03-28T12:00:00Z");
    const slots = freeSlots(rules({ hours: only(0, "00:00", "04:00"), maxDays: 2 }), [], before).map(iso);
    // 00:00 and 00:30 GMT, nothing between 01:00 and 02:00, then 02:00 BST (01:00 UTC) on.
    expect(slots).toEqual([
      "2026-03-29T00:00:00.000Z", "2026-03-29T00:30:00.000Z",
      "2026-03-29T01:00:00.000Z", "2026-03-29T01:30:00.000Z", "2026-03-29T02:00:00.000Z", "2026-03-29T02:30:00.000Z",
    ]);
  });

  it("on the day the clocks go back, offers each time once and in order", () => {
    const before = new Date("2026-10-24T12:00:00Z");
    const slots = freeSlots(rules({ hours: only(0, "00:00", "04:00"), maxDays: 2 }), [], before);
    expect(new Set(slots).size).toBe(slots.length);
    expect([...slots].sort((a, b) => a - b)).toEqual(slots);
    // 03:30 GMT is the last start; a meeting never overlaps the one before it.
    expect(iso(slots.at(-1)!)).toBe("2026-10-25T03:30:00.000Z");
    for (let i = 1; i < slots.length; i++) expect(slots[i] - slots[i - 1]).toBeGreaterThanOrEqual(30 * 60_000);
  });

  it("keeps nine o'clock at nine after the clocks change", () => {
    const winter = freeSlots(rules({ hours: only(1), maxDays: 1 }), [], new Date("2026-12-14T00:30:00Z"));
    const summer = freeSlots(rules({ hours: only(1), maxDays: 1 }), [], new Date("2026-07-13T00:30:00Z"));
    expect(iso(winter[0])).toBe("2026-12-14T09:00:00.000Z");
    expect(iso(summer[0])).toBe("2026-07-13T08:00:00.000Z");
  });

  it("offers nothing for hours that make no sense or a zone that is not one", () => {
    expect(freeSlots(rules({ hours: [] }), [], now)).toEqual([]);
    expect(freeSlots(rules({ timeZone: "Mars/Olympus" }), [], now)).toEqual([]);
  });
});

describe("slotIsFree", () => {
  const now = new Date("2026-12-14T07:00:00Z");
  const r = rules({ hours: only(1), maxDays: 1 });

  it("says yes only to a time the page really offers", () => {
    expect(slotIsFree(r, [], now, at("2026-12-14T09:00:00Z"))).toBe(true);
    // Not on the step, outside the hours, on a day off, in the past.
    expect(slotIsFree(r, [], now, at("2026-12-14T09:10:00Z"))).toBe(false);
    expect(slotIsFree(r, [], now, at("2026-12-14T18:00:00Z"))).toBe(false);
    expect(slotIsFree(r, [], now, at("2026-12-15T09:00:00Z"))).toBe(false);
    expect(slotIsFree(r, [], now, at("2026-12-07T09:00:00Z"))).toBe(false);
    expect(slotIsFree(r, [], now, Number.NaN)).toBe(false);
  });

  it("says no to a time that is busy", () => {
    const busy: Busy[] = [{ start: at("2026-12-14T09:00:00Z"), end: at("2026-12-14T09:30:00Z") }];
    expect(slotIsFree(r, busy, now, at("2026-12-14T09:00:00Z"))).toBe(false);
  });
});

describe("slotStep", () => {
  it("is the meeting's own length up to half an hour, and half an hour after that", () => {
    expect([15, 30, 45, 60].map(slotStep)).toEqual([15, 30, 30, 30]);
  });
});

describe("cleanHours", () => {
  it("keeps good hours, in order, and joins the ones that touch or overlap", () => {
    const week = cleanHours([[], [{ from: "13:00", to: "17:00" }, { from: "09:00", to: "12:00" }, { from: "11:30", to: "13:00" }]]);
    expect(week).toHaveLength(7);
    expect(week[1]).toEqual([{ from: "09:00", to: "17:00" }]);
    expect(week[0]).toEqual([]);
    expect(week[6]).toEqual([]);
  });

  it("drops what is not a stretch of a day", () => {
    const week = cleanHours([[{ from: "17:00", to: "09:00" }, { from: "9am", to: "5pm" }, { from: "25:00", to: "26:00" }, null, "x", { from: "10:00", to: "10:00" }]]);
    expect(week[0]).toEqual([]);
    expect(cleanHours("nonsense")).toEqual([[], [], [], [], [], [], []]);
    expect(cleanHours(null)).toEqual([[], [], [], [], [], [], []]);
  });

  it("keeps at most three stretches a day", () => {
    const many = [{ from: "08:00", to: "09:00" }, { from: "10:00", to: "11:00" }, { from: "12:00", to: "13:00" }, { from: "14:00", to: "15:00" }];
    expect(cleanHours([many])[0]).toHaveLength(3);
  });

  it("takes the end of the day as 24:00", () => {
    expect(cleanHours([[{ from: "22:00", to: "24:00" }]])[0]).toEqual([{ from: "22:00", to: "24:00" }]);
  });
});

describe("words and days for the visitor", () => {
  it("puts the times under the visitor's own days", () => {
    const slots = [at("2026-12-14T23:30:00Z"), at("2026-12-15T00:30:00Z")];
    expect([...groupByDay(slots, "Europe/London").keys()]).toEqual(["2026-12-14", "2026-12-15"]);
    // In Tokyo both are on the morning of the 15th.
    expect([...groupByDay(slots, "Asia/Tokyo").keys()]).toEqual(["2026-12-15"]);
    expect(groupByDay(slots, "Asia/Tokyo").get("2026-12-15")).toEqual(slots);
  });

  it("says when a meeting is, with the zone named", () => {
    expect(rangeWords(at("2026-12-16T10:00:00Z"), 30, "Europe/London")).toBe("Wednesday 16 December 2026 · 10:00 – 10:30 (Europe/London)");
    expect(rangeWords(at("2026-12-16T10:00:00Z"), 30, "America/New_York")).toBe("Wednesday 16 December 2026 · 05:00 – 05:30 (America/New_York)");
    expect(rangeWords(at("2026-12-16T10:00:00Z"), 30, "Not/AZone")).toBe("Wednesday 16 December 2026 · 10:00 – 10:30 (UTC)");
  });

  it("knows a time zone from a made-up one", () => {
    expect(isTimeZone("Europe/London")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);
    expect(isTimeZone(42)).toBe(false);
  });
});
