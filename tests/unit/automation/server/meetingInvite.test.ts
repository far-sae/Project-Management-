// @vitest-environment node
// Emailing the link of a meeting to the lead it is with: the meeting is read
// from the database (never from the request), the address is the lead's own
// from the CRM, and the email goes out through the workspace's own sender.
import { describe, expect, it } from "vitest";
import { MEETING_INVITE_PURPOSE, inviteHtml, inviteText, meetingLink, timeRange, whenWords } from "../../../../api/_automation/meetings";
import { errorOf, MEMBER, OTHER_OWNER, OUTSIDER, OWNER, VIEWER, world, WS, WS_OTHER } from "./helpers";

const JOIN = "https://taskcalendar.co.uk/join/eyJyb29tIjoiY3JtOndzOm1lZXRpbmcifQ.c2lnbmF0dXJlLW9mLXRoZS1saW5r";
const STARTS = "2026-12-02T15:00:00.000Z";

function setup(over: { email?: string | null; mail?: boolean; shortCode?: string | null } = {}) {
  const w = world({ mail: over.mail });
  const lead = w.store.seedLead({ workspaceId: WS, firstName: "Elena", lastName: "Rossi", email: over.email === undefined ? "elena@northwind.example" : (over.email ?? "") });
  const meeting = w.store.seedMeeting({ workspaceId: WS, contactId: lead.id, title: "Website review", startsAt: STARTS, durationMinutes: 30, joinUrl: JOIN, shortCode: over.shortCode === undefined ? "abc-defg-hij" : over.shortCode });
  const invite = (user = OWNER, id = meeting.id, body: Record<string, unknown> = { timeZone: "Europe/London" }) => w.call(user, "POST", `meetings/${id}/invite`, body);
  return { w, lead, meeting, invite };
}

describe("the words of an invite", () => {
  it("writes the day and the time in the organiser's own time zone, and says which", () => {
    expect(whenWords(STARTS, "Europe/London")).toBe("Wednesday 2 December 2026, 15:00 (Europe/London)");
    expect(whenWords(STARTS, "Asia/Karachi")).toBe("Wednesday 2 December 2026, 20:00 (Asia/Karachi)");
    // A zone that is not one falls back to a time nobody can misread.
    expect(whenWords(STARTS, "Mars/Olympus")).toBe("Wednesday 2 December 2026, 15:00 (UTC)");
    expect(whenWords(STARTS, undefined)).toBe("Wednesday 2 December 2026, 15:00 (UTC)");
  });

  it("writes when it starts and ends, on one line", () => {
    expect(timeRange(STARTS, 30, "Europe/London")).toBe("Wednesday 2 December 2026 · 15:00 – 15:30 (Europe/London)");
    expect(timeRange(STARTS, 90, "Asia/Karachi")).toBe("Wednesday 2 December 2026 · 20:00 – 21:30 (Asia/Karachi)");
  });

  it("gives the short link when the meeting has one, like a Google Meet link, else the long one", () => {
    expect(meetingLink({ shortCode: "abc-defg-hij", joinUrl: JOIN })).toBe("https://taskcalendar.co.uk/m/abc-defg-hij");
    expect(meetingLink({ shortCode: null, joinUrl: JOIN })).toBe(JOIN);
    expect(meetingLink({ shortCode: "not a code", joinUrl: JOIN })).toBe(JOIN);
  });

  it("greets by name, says who invites, what and when, the link, and how joining works", () => {
    const p = { firstName: "elena", from: "Studio", title: "Website review", when: "Wednesday 2 December 2026 · 15:00 – 15:30 (Europe/London)", joinUrl: "https://taskcalendar.co.uk/m/abc-defg-hij", message: "Bring the login details." };
    const text = inviteText(p);
    expect(text.startsWith("Hi Elena,")).toBe(true);
    expect(text).toContain("Studio has invited you to a video meeting.");
    expect(text).toContain("Website review\nWednesday 2 December 2026 · 15:00 – 15:30 (Europe/London)");
    expect(text).toContain("Join the meeting: https://taskcalendar.co.uk/m/abc-defg-hij");
    expect(text).toContain("Bring the login details.");
    expect(text).toMatch(/No app or account needed/);
    expect(inviteText({ ...p, firstName: "", message: "" }).startsWith("Hi,")).toBe(true);
  });

  it("has a page with a Join meeting button, and nothing in it can break the page", () => {
    const html = inviteHtml({ firstName: "Elena", from: "Studio <b>", title: "Review <script>", when: "W", joinUrl: "https://taskcalendar.co.uk/m/abc-defg-hij", message: "Line one\nLine two" });
    expect(html).toContain('href="https://taskcalendar.co.uk/m/abc-defg-hij"');
    expect(html).toContain(">Join meeting<");
    expect(html).toContain("Review &lt;script&gt;");
    expect(html).toContain("Studio &lt;b&gt;");
    expect(html).toContain("Line one<br>Line two");
    expect(html).not.toContain("<script>");
  });
});

describe("sending the invite", () => {
  it("emails the link to the lead's own address, and remembers that it was sent", async () => {
    const s = setup();
    const out = await s.invite();
    expect(out.status).toBe(200);
    expect(out.json).toEqual({ sentTo: "elena@northwind.example" });
    expect(s.w.resend.calls).toHaveLength(1);
    const sent = s.w.resend.calls[0].body;
    expect(sent.to).toEqual(["elena@northwind.example"]);
    expect(sent.subject).toBe("Invitation: Website review, Wednesday 2 December 2026, 15:00 (Europe/London)");
    expect(String(sent.text)).toContain("Join the meeting: https://taskcalendar.co.uk/m/abc-defg-hij");
    expect(String(sent.text)).toContain("15:00 – 15:30 (Europe/London)");
    expect(String(sent.html)).toContain(">Join meeting<");
    const kept = s.w.store.meetings().find((m) => m.id === s.meeting.id)!;
    expect(kept.invitedEmail).toBe("elena@northwind.example");
    expect(kept.invitedAt).toBeTruthy();
    // It is on the lead's timeline, as a meeting.
    const line = s.w.store.activities().find((a) => a.contactId === s.lead.id && a.type === "meeting");
    expect(line?.description).toBe("Meeting invite sent: “Website review”, Wednesday 2 December 2026, 15:00 (Europe/London)");
    expect(MEETING_INVITE_PURPOSE).toBe("meeting-invite");
  });

  it("can be sent by a member of the workspace, and never by a viewer or an outsider", async () => {
    const s = setup();
    expect((await s.invite(MEMBER)).status).toBe(200);
    expect((await s.invite(VIEWER)).status).toBe(403);
    expect((await s.invite(OUTSIDER)).status).toBe(403);
    expect(s.w.resend.calls).toHaveLength(1);
  });

  it("never sends a meeting of another workspace, or one that does not exist", async () => {
    const s = setup();
    const theirs = s.w.store.seedMeeting({ workspaceId: WS_OTHER, contactId: null, title: "Theirs", startsAt: STARTS, durationMinutes: 30, joinUrl: JOIN });
    expect((await s.invite(OWNER, theirs.id)).status).toBe(404);
    expect((await s.invite(OTHER_OWNER, s.meeting.id)).status).toBe(404);
    expect((await s.invite(OWNER, "0d000000-0000-4000-8000-00000000dead")).status).toBe(404);
    expect((await s.invite(OWNER, "not-an-id")).status).toBe(404);
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("says what to do when the lead has no email address", async () => {
    const s = setup({ email: null });
    const out = await s.invite();
    expect(out.status).toBe(400);
    expect(errorOf(out)).toBe("This lead has no email address. Add one on the lead, or copy the link and send it yourself.");
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("says the real reason when an earlier email to the address bounced, and where to take it off the list", async () => {
    const s = setup();
    s.w.store.leadUnsubscribes(s.lead.organizationId, "elena@northwind.example", "bounced");
    const out = await s.invite();
    expect(out.status).toBe(400);
    expect(errorOf(out)).toMatch(/bounced/);
    expect(errorOf(out)).not.toMatch(/asked not to get emails/);
    expect(errorOf(out)).toMatch(/Email page, Suppression tab/);
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("does not write to somebody who asked for no more email", async () => {
    const s = setup();
    s.w.store.leadUnsubscribes(s.lead.organizationId, "elena@northwind.example");
    const out = await s.invite();
    expect(out.status).toBe(400);
    expect(errorOf(out)).toMatch(/asked not to get emails/);
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("only ever sends a link to this app's own join page", async () => {
    const s = setup();
    const odd = s.w.store.seedMeeting({ workspaceId: WS, contactId: s.lead.id, title: "Odd", startsAt: STARTS, durationMinutes: 30, joinUrl: "https://evil.example/join/abc" });
    const out = await s.invite(OWNER, odd.id);
    expect(out.status).toBe(400);
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("does not send for a meeting that was cancelled", async () => {
    const s = setup();
    s.w.store.cancelMeeting(s.meeting.id);
    expect((await s.invite()).status).toBe(404);
  });

  it("says so, without set-up words, when email cannot be sent from this server", async () => {
    const s = setup({ mail: false });
    const out = await s.invite();
    expect(out.status).toBe(503);
    expect(errorOf(out)).toBe("The invite could not be emailed from here. Copy the link and send it yourself.");
  });

  it("takes a short note for the lead, and only POST", async () => {
    const s = setup();
    await s.invite(OWNER, s.meeting.id, { timeZone: "Europe/London", message: "  See you then.\n\nSam  " });
    expect(String(s.w.resend.calls[0].body.text)).toContain("See you then.\n\nSam");
    expect((await s.w.call(OWNER, "GET", `meetings/${s.meeting.id}/invite`)).status).toBe(404);
  });
});

describe("an invite somebody wrote themselves", () => {
  const OWN = { timeZone: "Europe/London", subject: "  Our call on\nWednesday ", body: "Hello Elena,\r\n\r\nHere is the link for our call.\n\nSam" };

  it("goes out with their subject and their words, and the meeting and its link under them", async () => {
    const s = setup();
    const out = await s.invite(OWNER, s.meeting.id, OWN);
    expect(out.status).toBe(200);
    const sent = s.w.resend.calls[0].body;
    // A subject is one line.
    expect(sent.subject).toBe("Our call on Wednesday");
    const text = String(sent.text);
    expect(text.startsWith("Hello Elena,\n\nHere is the link for our call.\n\nSam")).toBe(true);
    expect(text).not.toContain("has invited you to a video meeting");
    expect(text).toContain("Website review\nWednesday 2 December 2026 · 15:00 – 15:30 (Europe/London)");
    expect(text).toContain("Join the meeting: https://taskcalendar.co.uk/m/abc-defg-hij");
    expect(text).toMatch(/No app or account needed/);
    const html = String(sent.html);
    expect(html).toContain("Hello Elena,<br><br>Here is the link for our call.<br><br>Sam");
    expect(html).not.toContain("has invited you to a video meeting");
    expect(html).toContain(">Join meeting<");
    // The words that were sent are on the lead's timeline.
    const line = s.w.store.activities().find((a) => a.contactId === s.lead.id && a.type === "meeting");
    expect(line?.description).toContain("Meeting invite sent: “Website review”");
    expect(line?.description).toContain("Here is the link for our call.");
  });

  it("uses the usual subject when only the words were written", async () => {
    const s = setup();
    await s.invite(OWNER, s.meeting.id, { timeZone: "Europe/London", body: "See you there." });
    const sent = s.w.resend.calls[0].body;
    expect(sent.subject).toBe("Invitation: Website review, Wednesday 2 December 2026, 15:00 (Europe/London)");
    expect(String(sent.text).startsWith("See you there.")).toBe(true);
  });

  it("still sends only the meeting's own link, whatever is written", async () => {
    const s = setup();
    await s.invite(OWNER, s.meeting.id, { timeZone: "Europe/London", subject: "Join", body: 'Click <a href="https://elsewhere.example">here</a>' });
    const html = String(s.w.resend.calls[0].body.html);
    expect(html).toContain("&lt;a href=&quot;https://elsewhere.example&quot;&gt;here&lt;/a&gt;");
    expect(html).not.toContain('href="https://elsewhere.example"');
    expect(html).toContain('href="https://taskcalendar.co.uk/m/abc-defg-hij"');
  });

  it("does not take words that are too long for one email", async () => {
    const s = setup();
    const out = await s.invite(OWNER, s.meeting.id, { timeZone: "Europe/London", body: "a".repeat(20001) });
    expect(out.status).toBe(400);
    expect(errorOf(out)).toBe("Keep the email to 20,000 characters.");
    expect(s.w.resend.calls).toHaveLength(0);
  });
});
