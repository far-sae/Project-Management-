/**
 * The calendar file (.ics) of a booking: one event, in UTC, that every
 * calendar opens. The title and the words in it come from strangers, so each
 * is written as text only: no line of theirs can start a field of its own.
 */

export type CalendarEvent = {
  /** The same for a booking for ever, so a moved meeting replaces the old one. */
  uid: string;
  /** Counts up each time the meeting moves or is cancelled. */
  sequence: number;
  start: number;
  durationMinutes: number;
  title: string;
  description?: string;
  location?: string;
  cancelled?: boolean;
  now: Date;
};

const stamp = (ms: number): string => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

/** Words as a calendar file holds them: control characters gone, its own marks escaped, a line break written as \n. */
export function icsText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    // Everything below a space except the line break, and the delete character.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

/** One line of words: a line break becomes a space. */
const oneLine = (value: string): string => value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();

/** How many bytes one letter takes in UTF-8 (this file also runs in the browser, which has no Buffer). */
function utf8Bytes(letter: string): number {
  const code = letter.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

/** A line of at most 75 bytes, continued on the next line after a space, never cutting a letter in two. */
function fold(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const letter of line) {
    const bytes = utf8Bytes(letter);
    // A continued line starts with a space, which counts.
    if (size + bytes > 75) {
      out.push(current);
      current = " ";
      size = 1;
    }
    current += letter;
    size += bytes;
  }
  out.push(current);
  return out;
}

export function calendarFile(e: CalendarEvent): string {
  const end = e.start + Math.max(1, e.durationMinutes) * 60_000;
  const fields = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TaskCalendar//Booking//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${e.cancelled ? "CANCEL" : "PUBLISH"}`,
    "BEGIN:VEVENT",
    `UID:${icsText(oneLine(e.uid))}`,
    `SEQUENCE:${Math.max(0, Math.floor(e.sequence))}`,
    `DTSTAMP:${stamp(e.now.getTime())}`,
    `DTSTART:${stamp(e.start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${icsText(oneLine(e.title))}`,
    ...(e.description ? [`DESCRIPTION:${icsText(e.description.trim())}`] : []),
    ...(e.location ? [`LOCATION:${icsText(oneLine(e.location))}`] : []),
    `STATUS:${e.cancelled ? "CANCELLED" : "CONFIRMED"}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return fields.flatMap(fold).join("\r\n") + "\r\n";
}

/** A plain file name for the calendar file: letters, digits, spaces, dots, dashes and underscores only. */
export function calendarFileName(title: string): string {
  const base = title
    .replace(/[^A-Za-z0-9 ._-]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "")
    .slice(0, 80)
    .trim();
  return `${base || "meeting"}.ics`;
}
