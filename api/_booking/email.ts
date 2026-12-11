/**
 * The words of the emails a booking sends. Pure: text in, text out.
 *
 * Two readers: the person who booked (a confirmation with the calendar file,
 * and the private link to move or cancel) and the person the meeting is with
 * (a short note). The booker's name and answers come from a stranger, so in
 * the page version every word is escaped, and the only links are our own.
 */

export type BookingWords = {
  /** booked: a new meeting. moved: another time. cancelled: called off. */
  kind: "booked" | "moved" | "cancelled";
  hostName: string;
  bookerName: string;
  title: string;
  /** The day and time, in the reader's own time zone, with the zone named. */
  when: string;
  /** Where the meeting happens, as one sentence. */
  where: string;
  /** The join link of a video call in TaskCalendar: our own link, so the page version may make a button of it. */
  joinUrl?: string;
};

const esc = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** One line of plain words: a line break could start a header of its own. */
export const oneLine = (value: string, max: number): string => value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

const firstName = (name: string): string => {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : "";
};

const withHost = (p: Pick<BookingWords, "hostName">): string => (p.hostName ? ` with ${p.hostName}` : "");

const OPENING: Record<BookingWords["kind"], (p: BookingWords) => string> = {
  booked: (p) => `Your meeting${withHost(p)} is booked.`,
  moved: (p) => `Your meeting${withHost(p)} has a new time.`,
  cancelled: (p) => `Your meeting${withHost(p)} was cancelled.`,
};

export function bookerSubject(p: BookingWords): string {
  const what = p.kind === "booked" ? "Booked" : p.kind === "moved" ? "New time" : "Cancelled";
  return oneLine(`${what}: ${p.title}${withHost(p)}, ${p.when}`, 200);
}

/** The confirmation for the person who booked, as plain text. `manageUrl` is left out once nothing can be changed. */
export function bookerText(p: BookingWords, manageUrl: string | null): string {
  const name = firstName(p.bookerName);
  const lines = [name ? `Hi ${name},` : "Hi,", "", OPENING[p.kind](p), "", p.title, p.when];
  if (p.kind !== "cancelled") {
    lines.push(p.where);
    if (manageUrl) lines.push("", `Need another time? Change or cancel here: ${manageUrl}`);
    lines.push("", "The calendar file with this email adds the meeting to your calendar.");
  } else {
    lines.push("", "The calendar file with this email takes the meeting out of your calendar.");
  }
  return lines.join("\n");
}

const MAIN_BUTTON = "display:inline-block;background:#1a73e8;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:12px 26px;border-radius:8px";
const SECOND_BUTTON = "display:inline-block;color:#1a73e8;text-decoration:underline;font-size:14px;padding:12px 0";

/** The page of an email to the person who booked: a greeting, one sentence, the meeting in a card, the buttons, a small last line. Every word is escaped. */
function htmlPage(p: { bookerName: string; opening: string; title: string; when: string; where: string | null; buttons: string[]; foot: string }): string {
  const name = firstName(p.bookerName);
  const line = (words: string, style = "margin:0 0 16px;font-size:15px;line-height:1.6;color:#1f2937"): string => `<p style="${style}">${esc(words)}</p>`;
  const button = p.buttons.length
    ? `<tr><td style="padding:20px 28px 8px">
${p.buttons.join("\n&nbsp;&nbsp;\n")}
</td></tr>`
    : "";
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;font-family:Arial,Helvetica,sans-serif">
<tr><td style="padding:28px 28px 8px">
${line(name ? `Hi ${name},` : "Hi,")}
${line(p.opening, "margin:0 0 20px;font-size:15px;line-height:1.6;color:#1f2937")}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:10px;background:#f9fafb">
<tr><td style="padding:16px 18px">
${line(p.title, "margin:0 0 6px;font-size:17px;font-weight:bold;color:#111827")}
${line(p.when, "margin:0;font-size:14px;color:#4b5563")}
${p.where !== null ? line(p.where, "margin:6px 0 0;font-size:14px;color:#4b5563") : ""}
</td></tr></table>
</td></tr>
${button}
<tr><td style="padding:18px 28px 26px">
${line(p.foot, "margin:0;font-size:12px;line-height:1.5;color:#6b7280")}
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

/** The buttons of an email to the person who booked: joining a video call is the main thing to do; changing the meeting is the second. */
const htmlButtons = (join: string | null, manageUrl: string | null): string[] => [
  ...(join ? [`<a href="${esc(join)}" style="${MAIN_BUTTON}">Join the video call</a>`] : []),
  ...(manageUrl ? [`<a href="${esc(manageUrl)}" style="${join ? SECOND_BUTTON : MAIN_BUTTON}">Change or cancel</a>`] : []),
];

/** The same email as a page: the meeting in a card, and one button. Every word is escaped. */
export function bookerHtml(p: BookingWords, manageUrl: string | null): string {
  const on = p.kind !== "cancelled";
  const foot = on ? "The calendar file with this email adds the meeting to your calendar." : "The calendar file with this email takes the meeting out of your calendar.";
  return htmlPage({
    bookerName: p.bookerName, opening: OPENING[p.kind](p), title: p.title, when: p.when, where: on ? p.where : null,
    buttons: htmlButtons(on && p.joinUrl ? p.joinUrl : null, on ? manageUrl : null), foot,
  });
}

// ── Reminders before the meeting ────────────────────────────────────────────

/** What a reminder says. `soon` is how soon the meeting is: "is in about a day", "starts in about an hour". */
export type ReminderWords = Omit<BookingWords, "kind"> & { soon: string };

export const REMINDER_FOOT = "You get this reminder because you booked this meeting.";

const reminderOpening = (p: ReminderWords): string => `A reminder: your meeting${withHost(p)} ${p.soon}.`;

export function reminderSubject(p: ReminderWords): string {
  return oneLine(`Reminder: ${p.title}${withHost(p)}, ${p.when}`, 200);
}

/** The reminder for the person who booked, as plain text: the time in their own zone, the way in, and their private link. */
export function reminderText(p: ReminderWords, manageUrl: string | null): string {
  const name = firstName(p.bookerName);
  const lines = [name ? `Hi ${name},` : "Hi,", "", reminderOpening(p), "", p.title, p.when, p.where];
  if (manageUrl) lines.push("", `Need another time? Change or cancel here: ${manageUrl}`);
  lines.push("", REMINDER_FOOT);
  return lines.join("\n");
}

/** The same reminder as a page. Every word is escaped; the only links are our own. */
export function reminderHtml(p: ReminderWords, manageUrl: string | null): string {
  return htmlPage({
    bookerName: p.bookerName, opening: reminderOpening(p), title: p.title, when: p.when, where: p.where,
    buttons: htmlButtons(p.joinUrl ?? null, manageUrl), foot: REMINDER_FOOT,
  });
}

export type HostNote = BookingWords & {
  bookerEmail: string;
  bookerPhone: string | null;
  answers: Array<{ question: string; answer: string }>;
  /** The lead's page in the CRM, or null when there is none. */
  leadUrl: string | null;
  /** Where the person joins the video call themself (the booking in their calendar), or null. */
  hostJoinUrl?: string | null;
  /** Who cancelled, for a cancelled meeting. */
  cancelledBy?: "booker" | "host";
};

export function hostSubject(p: HostNote): string {
  const what = p.kind === "booked" ? "New booking" : p.kind === "moved" ? "Booking moved" : "Booking cancelled";
  return oneLine(`${what}: ${p.bookerName}, ${p.when}`, 200);
}

/** The note for the person the meeting is with. Plain text only: a stranger's words are never made into a page here. */
export function hostText(p: HostNote): string {
  const opening =
    p.kind === "booked"
      ? `${p.bookerName} booked a meeting with you.`
      : p.kind === "moved"
        ? `${p.bookerName} moved their meeting with you to another time.`
        : p.cancelledBy === "host"
          ? `The meeting with ${p.bookerName} was cancelled from the CRM.`
          : `${p.bookerName} cancelled their meeting with you.`;
  const lines = [opening, "", p.title, p.when];
  if (p.kind !== "cancelled") {
    // The guest's own link is theirs: the person joins from the app, signed in.
    lines.push(p.hostJoinUrl ? "Where: a video call in TaskCalendar." : p.where);
    if (p.hostJoinUrl) lines.push(`Join the video call: ${p.hostJoinUrl}`);
  }
  lines.push("", `Email: ${p.bookerEmail}`);
  if (p.bookerPhone) lines.push(`Phone: ${p.bookerPhone}`);
  if (p.kind === "booked" && p.answers.length) {
    lines.push("", "Their answers");
    for (const a of p.answers) lines.push("", a.question, a.answer);
  }
  if (p.leadUrl) lines.push("", `Open the lead: ${p.leadUrl}`);
  return lines.join("\n");
}

/** The reminder for the person the meeting is with: the same facts as their note, and how soon it is. */
export type HostReminder = Omit<HostNote, "kind" | "cancelledBy"> & { soon: string };

export function hostReminderSubject(p: HostReminder): string {
  return oneLine(`Reminder: ${p.bookerName}, ${p.when}`, 200);
}

/** Plain text only, like the note: a stranger's words are never made into a page here. */
export function hostReminderText(p: HostReminder): string {
  const lines = [`A reminder: your meeting with ${p.bookerName} ${p.soon}.`, "", p.title, p.when];
  lines.push(p.hostJoinUrl ? "Where: a video call in TaskCalendar." : p.where);
  if (p.hostJoinUrl) lines.push(`Join the video call: ${p.hostJoinUrl}`);
  lines.push("", `Email: ${p.bookerEmail}`);
  if (p.bookerPhone) lines.push(`Phone: ${p.bookerPhone}`);
  if (p.answers.length) {
    lines.push("", "Their answers");
    for (const a of p.answers) lines.push("", a.question, a.answer);
  }
  if (p.leadUrl) lines.push("", `Open the lead: ${p.leadUrl}`);
  return lines.join("\n");
}
