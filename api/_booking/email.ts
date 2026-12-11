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

const withHost = (p: BookingWords): string => (p.hostName ? ` with ${p.hostName}` : "");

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

/** The same email as a page: the meeting in a card, and one button. Every word is escaped. */
export function bookerHtml(p: BookingWords, manageUrl: string | null): string {
  const name = firstName(p.bookerName);
  const line = (words: string, style = "margin:0 0 16px;font-size:15px;line-height:1.6;color:#1f2937"): string => `<p style="${style}">${esc(words)}</p>`;
  // With a video call, joining is the main thing to do; changing the meeting is the second.
  const join = p.kind !== "cancelled" && p.joinUrl ? p.joinUrl : null;
  const main = "display:inline-block;background:#1a73e8;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:12px 26px;border-radius:8px";
  const second = "display:inline-block;color:#1a73e8;text-decoration:underline;font-size:14px;padding:12px 0";
  const buttons = [
    ...(join ? [`<a href="${esc(join)}" style="${main}">Join the video call</a>`] : []),
    ...(p.kind !== "cancelled" && manageUrl ? [`<a href="${esc(manageUrl)}" style="${join ? second : main}">Change or cancel</a>`] : []),
  ];
  const button = buttons.length
    ? `<tr><td style="padding:20px 28px 8px">
${buttons.join("\n&nbsp;&nbsp;\n")}
</td></tr>`
    : "";
  const foot = p.kind === "cancelled" ? "The calendar file with this email takes the meeting out of your calendar." : "The calendar file with this email adds the meeting to your calendar.";
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;font-family:Arial,Helvetica,sans-serif">
<tr><td style="padding:28px 28px 8px">
${line(name ? `Hi ${name},` : "Hi,")}
${line(OPENING[p.kind](p), "margin:0 0 20px;font-size:15px;line-height:1.6;color:#1f2937")}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:10px;background:#f9fafb">
<tr><td style="padding:16px 18px">
${line(p.title, "margin:0 0 6px;font-size:17px;font-weight:bold;color:#111827")}
${line(p.when, "margin:0;font-size:14px;color:#4b5563")}
${p.kind !== "cancelled" ? line(p.where, "margin:6px 0 0;font-size:14px;color:#4b5563") : ""}
</td></tr></table>
</td></tr>
${button}
<tr><td style="padding:18px 28px 26px">
${line(foot, "margin:0;font-size:12px;line-height:1.5;color:#6b7280")}
</td></tr>
</table>
</td></tr></table>
</body></html>`;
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
