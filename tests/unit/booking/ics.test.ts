// @vitest-environment node
import { describe, expect, it } from "vitest";
import { calendarFile, calendarFileName, icsText } from "../../../api/_booking/shared/ics";

/** The calendar file of a booking: what a calendar needs, and nothing a stranger typed can break it. */

const event = (over: Partial<Parameters<typeof calendarFile>[0]> = {}) =>
  calendarFile({
    uid: "booking-1@taskcalendar.co.uk",
    sequence: 0,
    start: Date.parse("2026-12-16T10:00:00Z"),
    durationMinutes: 30,
    title: "Intro call with Sam",
    description: "A phone call. Sam will ring you.",
    location: "Phone call",
    now: new Date("2026-12-14T07:00:00Z"),
    ...over,
  });

const lines = (file: string): string[] => file.split("\r\n");

describe("calendarFile", () => {
  it("is one event with its start and end in UTC", () => {
    const file = event();
    expect(lines(file)[0]).toBe("BEGIN:VCALENDAR");
    expect(file).toContain("METHOD:PUBLISH");
    expect(file).toContain("UID:booking-1@taskcalendar.co.uk");
    expect(file).toContain("DTSTAMP:20261214T070000Z");
    expect(file).toContain("DTSTART:20261216T100000Z");
    expect(file).toContain("DTEND:20261216T103000Z");
    expect(file).toContain("SUMMARY:Intro call with Sam");
    expect(file).toContain("STATUS:CONFIRMED");
    expect(file.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it("uses only the line ends a calendar file may have", () => {
    expect(event().replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("a moved meeting keeps its id and counts up, so the calendar replaces the old one", () => {
    expect(event({ sequence: 2 })).toContain("SEQUENCE:2");
  });

  it("a cancelled meeting says so", () => {
    const file = event({ cancelled: true, sequence: 1 });
    expect(file).toContain("METHOD:CANCEL");
    expect(file).toContain("STATUS:CANCELLED");
  });

  it("keeps what a stranger typed as words: no new line, no new field", () => {
    const file = event({ title: "Elena\r\nATTENDEE:mailto:all@example.com", description: "one; two, three\\four\nnext line" });
    expect(file).not.toMatch(/^ATTENDEE/m);
    expect(file).toContain("SUMMARY:Elena ATTENDEE:mailto:all@example.com");
    expect(file).toContain("DESCRIPTION:one\\; two\\, three\\\\four\\nnext line");
  });

  it("folds long lines, and they read the same once unfolded", () => {
    const long = "Harbour Dental ".repeat(20).trim();
    const file = event({ description: long });
    for (const line of lines(file)) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    expect(file.replace(/\r\n /g, "")).toContain(`DESCRIPTION:${long}`);
  });

  it("never cuts a letter in two when it folds", () => {
    const file = event({ description: "é".repeat(120) });
    expect(file.replace(/\r\n /g, "")).toContain(`DESCRIPTION:${"é".repeat(120)}`);
    expect(file).not.toContain("�");
  });
});

describe("icsText", () => {
  it("drops what is not text", () => {
    expect(icsText("a\u0000b\u0007c")).toBe("abc");
  });
});

describe("calendarFileName", () => {
  it("is a plain name that ends in .ics", () => {
    expect(calendarFileName("Intro call: Sam / Elena")).toBe("Intro call Sam Elena.ics");
    expect(calendarFileName("../../etc")).toBe("etc.ics");
    expect(calendarFileName("")).toBe("meeting.ics");
  });
});
