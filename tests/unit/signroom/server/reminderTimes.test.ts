// @vitest-environment node
// When the two automatic reminders of a document go: 2 days before its
// deadline and on the day, in the morning of the workspace's time zone.
import { describe, expect, it } from "vitest";
import { dayWords, momentWords, reminderSlots, slotState, zonedTime } from "../../../../api/_signroom/shared/reminderTimes";

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const slots = (dueDate: string, sentAt: string, zone = "UTC", lastMoment?: string) =>
  reminderSlots({ dueDate, sentAt, zone, ...(lastMoment ? { lastMoment } : {}) });

describe("zonedTime", () => {
  it("is the hour of a day in UTC", () => {
    expect(iso(zonedTime("2026-12-14", 9, "UTC"))).toBe("2026-12-14T09:00:00.000Z");
  });

  it("follows the zone, in winter and in summer", () => {
    expect(iso(zonedTime("2026-12-14", 9, "Europe/London"))).toBe("2026-12-14T09:00:00.000Z");
    expect(iso(zonedTime("2026-07-14", 9, "Europe/London"))).toBe("2026-07-14T08:00:00.000Z");
    expect(iso(zonedTime("2026-12-14", 9, "America/New_York"))).toBe("2026-12-14T14:00:00.000Z");
    expect(iso(zonedTime("2026-12-14", 9, "Asia/Karachi"))).toBe("2026-12-14T04:00:00.000Z");
    // A zone a quarter of an hour off, and one ahead of the date line.
    expect(iso(zonedTime("2026-12-14", 9, "Asia/Kathmandu"))).toBe("2026-12-14T03:15:00.000Z");
    expect(iso(zonedTime("2026-12-14", 9, "Pacific/Kiritimati"))).toBe("2026-12-13T19:00:00.000Z");
  });

  it("counts a zone it does not know as UTC", () => {
    expect(iso(zonedTime("2026-12-14", 9, "Mars/Olympus"))).toBe("2026-12-14T09:00:00.000Z");
  });
});

describe("reminderSlots", () => {
  it("plans one 2 days before and one on the day, at 09:00, each until 20:00", () => {
    const [before, due] = slots("2026-12-14", "2026-12-01T10:00:00Z");
    expect(before).toMatchObject({ kind: "before", date: "2026-12-12", skip: null });
    expect(iso(before.from)).toBe("2026-12-12T09:00:00.000Z");
    expect(iso(before.until)).toBe("2026-12-12T20:00:00.000Z");
    expect(due).toMatchObject({ kind: "due", date: "2026-12-14", skip: null });
    expect(iso(due.from)).toBe("2026-12-14T09:00:00.000Z");
    expect(iso(due.until)).toBe("2026-12-14T20:00:00.000Z");
  });

  it("uses the workspace's own morning", () => {
    const [before, due] = slots("2026-12-14", "2026-12-01T10:00:00Z", "America/New_York");
    expect(iso(before.from)).toBe("2026-12-12T14:00:00.000Z");
    expect(iso(due.from)).toBe("2026-12-14T14:00:00.000Z");
  });

  it("crosses a month and a year", () => {
    expect(slots("2027-01-01", "2026-12-01T10:00:00Z")[0].date).toBe("2026-12-30");
    expect(slots("2026-03-01", "2026-02-01T10:00:00Z")[0].date).toBe("2026-02-27");
  });

  it("leaves out the first one when the document is sent less than 2 days before the deadline", () => {
    // Sent the evening before the first reminder's morning: it would come within 12 hours of the send.
    const [before, due] = slots("2026-12-14", "2026-12-11T22:00:00Z");
    expect(before.skip).toBe("sent-late");
    expect(due.skip).toBeNull();
    // Sent after the first reminder's day.
    expect(slots("2026-12-14", "2026-12-13T08:00:00Z")[0].skip).toBe("sent-late");
  });

  it("keeps the first one when it is more than 12 hours after the send", () => {
    expect(slots("2026-12-14", "2026-12-11T20:59:00Z")[0].skip).toBeNull();
  });

  it("moves the deadline-day one to 12 hours after a late send", () => {
    const due = slots("2026-12-14", "2026-12-13T23:00:00Z")[1];
    expect(due.skip).toBeNull();
    expect(iso(due.from)).toBe("2026-12-14T11:00:00.000Z");
  });

  it("sends none on the day when 12 hours after the send is past 20:00", () => {
    expect(slots("2026-12-14", "2026-12-14T08:30:00Z")[1].skip).toBe("sent-late");
    expect(slots("2026-12-14", "2026-12-14T08:00:00Z")[1].skip).toBe("sent-late");
    expect(slots("2026-12-14", "2026-12-14T07:59:00Z")[1].skip).toBeNull();
  });

  it("never plans two for the same day", () => {
    for (const sentAt of ["2026-12-01T10:00:00Z", "2026-12-11T22:00:00Z", "2026-12-13T23:00:00Z", "2026-12-14T03:00:00Z"]) {
      const open = slots("2026-12-14", sentAt, "Asia/Karachi").filter((s) => !s.skip);
      expect(new Set(open.map((s) => s.date)).size).toBe(open.length);
    }
  });

  it("stops at the last moment given (an agreement's links end at 23:59 UTC of the deadline)", () => {
    // Honolulu's 09:00 to 20:00 is 19:00 UTC to 06:00 UTC the next day.
    const due = slots("2026-12-14", "2026-12-01T10:00:00Z", "Pacific/Honolulu", "2026-12-14T23:59:59.999Z")[1];
    expect(iso(due.from)).toBe("2026-12-14T19:00:00.000Z");
    expect(iso(due.until)).toBe("2026-12-14T23:59:59.999Z");
  });

  it("plans nothing for a date that is not one", () => {
    expect(slots("", "2026-12-01T10:00:00Z")).toEqual([]);
    expect(slots("14/12/2026", "2026-12-01T10:00:00Z")).toEqual([]);
  });
});

describe("slotState", () => {
  const [before] = slots("2026-12-14", "2026-12-01T10:00:00Z");
  it("waits, opens at 09:00 and is over at 20:00", () => {
    expect(slotState(before, new Date("2026-12-12T08:59:59Z"))).toBe("waiting");
    expect(slotState(before, new Date("2026-12-12T09:00:00Z"))).toBe("open");
    expect(slotState(before, new Date("2026-12-12T19:59:59Z"))).toBe("open");
    expect(slotState(before, new Date("2026-12-12T20:00:00Z"))).toBe("over");
  });
  it("is skipped when the slot is", () => {
    expect(slotState(slots("2026-12-14", "2026-12-13T08:00:00Z")[0], new Date("2026-12-12T10:00:00Z"))).toBe("skipped");
  });
});

describe("words for a day and a moment", () => {
  it("says the day, and the time in the workspace's zone", () => {
    expect(dayWords("2026-12-14")).toBe("14 Dec");
    expect(dayWords("2027-01-02", "2026-12-20")).toBe("2 Jan 2027");
    expect(momentWords("2026-12-14T09:02:11Z", "UTC")).toBe("14 Dec, 09:02");
    expect(momentWords("2026-12-14T09:02:11Z", "America/New_York")).toBe("14 Dec, 04:02");
  });
});
