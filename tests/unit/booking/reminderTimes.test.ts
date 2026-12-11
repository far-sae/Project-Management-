// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  MAX_REMINDER_ATTEMPTS, REMINDER_RULES, STALE_CLAIM_MS, reminderDue, reminderJobs, remindersDue, soonWords, type ReminderRow,
} from "../../../api/_booking/shared/reminders";

/**
 * When the reminders of a booked meeting go: one a day before and one an hour
 * before. Pure time sums, with fixed moments.
 */

const at = (iso: string): number => Date.parse(iso);
// A meeting on Wednesday 16 December 2026 at 10:00 in London (UTC in winter).
const START = at("2026-12-16T10:00:00Z");
const BOOKED_EARLY = at("2026-12-10T09:00:00Z");

describe("the reminder a day before", () => {
  it("is due from a day before the meeting, and not earlier", () => {
    expect(reminderDue("day", START, BOOKED_EARLY, at("2026-12-15T09:59:00Z"))).toBe(false);
    expect(reminderDue("day", START, BOOKED_EARLY, at("2026-12-15T10:00:00Z"))).toBe(true);
    expect(reminderDue("day", START, BOOKED_EARLY, at("2026-12-15T10:04:00Z"))).toBe(true);
  });

  it("still goes when the timer was late by some hours, and not once it is no longer about a day", () => {
    expect(reminderDue("day", START, BOOKED_EARLY, at("2026-12-15T15:59:00Z"))).toBe(true);
    expect(reminderDue("day", START, BOOKED_EARLY, at("2026-12-15T16:00:00Z"))).toBe(false);
  });

  it("is skipped for a meeting booked less than about a day ahead", () => {
    // Booked 23 hours ahead, and 24 and a half hours ahead: the reminder would come straight after the booking.
    expect(reminderDue("day", START, at("2026-12-15T11:00:00Z"), at("2026-12-15T11:05:00Z"))).toBe(false);
    expect(reminderDue("day", START, at("2026-12-15T09:30:00Z"), at("2026-12-15T10:00:00Z"))).toBe(false);
    // Booked 25 hours ahead: it goes.
    expect(reminderDue("day", START, at("2026-12-15T09:00:00Z"), at("2026-12-15T10:00:00Z"))).toBe(true);
  });
});

describe("the reminder an hour before", () => {
  it("is due from an hour before the meeting, until a quarter of an hour before it", () => {
    expect(reminderDue("hour", START, BOOKED_EARLY, at("2026-12-16T08:59:00Z"))).toBe(false);
    expect(reminderDue("hour", START, BOOKED_EARLY, at("2026-12-16T09:00:00Z"))).toBe(true);
    expect(reminderDue("hour", START, BOOKED_EARLY, at("2026-12-16T09:44:00Z"))).toBe(true);
    expect(reminderDue("hour", START, BOOKED_EARLY, at("2026-12-16T09:45:00Z"))).toBe(false);
    expect(reminderDue("hour", START, BOOKED_EARLY, at("2026-12-16T10:01:00Z"))).toBe(false);
  });

  it("is skipped for a meeting booked less than about an hour ahead", () => {
    // Booked 50 minutes ahead, and 70 minutes ahead.
    expect(reminderDue("hour", START, at("2026-12-16T09:10:00Z"), at("2026-12-16T09:12:00Z"))).toBe(false);
    expect(reminderDue("hour", START, at("2026-12-16T08:50:00Z"), at("2026-12-16T09:00:00Z"))).toBe(false);
    // Booked an hour and a half ahead: it goes.
    expect(reminderDue("hour", START, at("2026-12-16T08:30:00Z"), at("2026-12-16T09:00:00Z"))).toBe(true);
  });

  it("is the only one for a meeting booked a few hours ahead", () => {
    const booked = at("2026-12-16T06:00:00Z");
    expect(remindersDue(START, booked, at("2026-12-16T06:05:00Z"))).toEqual([]);
    expect(remindersDue(START, booked, at("2026-12-16T09:00:00Z"))).toEqual(["hour"]);
  });
});

describe("both reminders of one meeting", () => {
  it("are never due at the same moment", () => {
    for (let now = START - 30 * 3_600_000; now <= START + 3_600_000; now += 5 * 60_000) {
      expect(remindersDue(START, BOOKED_EARLY, now).length).toBeLessThanOrEqual(1);
    }
  });

  it("follow the meeting's own moment, whatever zone the people are in: a meeting on the day the clocks change is still a day and an hour before", () => {
    // Sunday 28 March 2027, 09:00 in London (the clocks went forward that night): 08:00 UTC.
    const start = at("2027-03-28T08:00:00Z");
    const booked = at("2027-03-20T12:00:00Z");
    expect(remindersDue(start, booked, at("2027-03-27T08:00:00Z"))).toEqual(["day"]);
    expect(remindersDue(start, booked, at("2027-03-28T07:00:00Z"))).toEqual(["hour"]);
  });

  it("the rules are a day and an hour", () => {
    expect(REMINDER_RULES.day.before).toBe(24 * 3_600_000);
    expect(REMINDER_RULES.hour.before).toBe(3_600_000);
  });
});

describe("what is still to send for one reminder", () => {
  const ISO = new Date(START).toISOString();
  const NOW = at("2026-12-16T09:05:00Z");
  const row = (over: Partial<ReminderRow>): ReminderRow => ({
    id: "r1", bookingId: "b1", kind: "hour", to: "booker", startsAt: ISO, status: "sent", attempts: 1, claimedAt: new Date(NOW - 60_000).toISOString(), ...over,
  });

  it("is everybody when nothing was sent yet: the booker, the person in the app, and the person by email", () => {
    expect(reminderJobs("hour", "b1", ISO, [], NOW).map((j) => j.to)).toEqual(["booker", "host", "host_email"]);
  });

  it("is nobody who already has it, or was left out", () => {
    const rows = [row({ to: "booker", status: "sent" }), row({ id: "r2", to: "host", status: "sent" }), row({ id: "r3", to: "host_email", status: "skipped" })];
    expect(reminderJobs("hour", "b1", ISO, rows, NOW)).toEqual([]);
  });

  it("tries one that failed again, up to three times in all", () => {
    const failed = row({ status: "failed", attempts: 1 });
    expect(reminderJobs("hour", "b1", ISO, [failed], NOW)[0]).toEqual({ to: "booker", again: failed });
    const spent = row({ status: "failed", attempts: MAX_REMINDER_ATTEMPTS });
    expect(reminderJobs("hour", "b1", ISO, [spent], NOW).map((j) => j.to)).toEqual(["host", "host_email"]);
  });

  it("leaves one alone that another run is sending right now, and takes it over when that run died", () => {
    const fresh = row({ status: "claimed", claimedAt: new Date(NOW - 60_000).toISOString() });
    expect(reminderJobs("hour", "b1", ISO, [fresh], NOW).map((j) => j.to)).toEqual(["host", "host_email"]);
    const stale = row({ status: "claimed", claimedAt: new Date(NOW - STALE_CLAIM_MS - 1000).toISOString() });
    expect(reminderJobs("hour", "b1", ISO, [stale], NOW)[0]).toEqual({ to: "booker", again: stale });
  });

  it("plans again for a meeting that was moved: what was sent for the old time does not count", () => {
    const old = row({ startsAt: "2026-12-15T10:00:00.000Z" });
    expect(reminderJobs("hour", "b1", ISO, [old], NOW).map((j) => j.to)).toEqual(["booker", "host", "host_email"]);
  });

  it("does not mix the two reminders, or two meetings", () => {
    const rows = [row({ kind: "day" }), row({ id: "r2", bookingId: "b2" })];
    expect(reminderJobs("hour", "b1", ISO, rows, NOW).map((j) => j.to)).toEqual(["booker", "host", "host_email"]);
  });
});

describe("how soon the meeting is, in words", () => {
  it("says a day, an hour, or the minutes that are left", () => {
    expect(soonWords(24 * 3_600_000)).toBe("is in about a day");
    expect(soonWords(21 * 3_600_000)).toBe("is in about a day");
    expect(soonWords(18.4 * 3_600_000)).toBe("is in about 18 hours");
    expect(soonWords(60 * 60_000)).toBe("starts in about an hour");
    expect(soonWords(52 * 60_000)).toBe("starts in about an hour");
    expect(soonWords(31 * 60_000)).toBe("starts in about 30 minutes");
    expect(soonWords(16 * 60_000)).toBe("starts in about 15 minutes");
    expect(soonWords(4 * 60_000)).toBe("starts soon");
  });
});
