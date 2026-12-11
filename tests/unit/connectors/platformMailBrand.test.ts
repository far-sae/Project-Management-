// @vitest-environment node
// The plain emails the app sends from its own address (the "Contact us" form,
// the note that a phone number waits for a check) carry TaskCalendar's layout.
// Nothing here sends real mail: the one request is caught.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendPlatformMail } from "../../../api/_connectors/store";

const saved = { key: process.env.RESEND_API_KEY, from: process.env.SIGNROOM_MAIL_FROM };
const fetchMock = vi.fn();

beforeEach(() => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.SIGNROOM_MAIL_FROM = "documents@mail.example.com";
  fetchMock.mockReset().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const [name, value] of [["RESEND_API_KEY", saved.key], ["SIGNROOM_MAIL_FROM", saved.from]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("an email from the app's own address", () => {
  it("goes out in TaskCalendar's layout, with the words escaped and the footer in the text too", async () => {
    const text = "From: Elena Rossi <elena@rossi.example>\n\nThe <Add> button does nothing.";
    expect(await sendPlatformMail({ to: ["help@mail.example.com"], subject: "[Support] Add button", text, replyTo: "elena@rossi.example" })).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    const body = JSON.parse(String(init.body)) as { text: string; html: string; subject: string; reply_to: string };
    expect(body.subject).toBe("[Support] Add button");
    expect(body.reply_to).toBe("elena@rossi.example");
    expect(body.text).toBe(`${text}\n\nSent with TaskCalendar: https://taskcalendar.co.uk`);
    expect(body.html).toContain('src="https://taskcalendar.co.uk/logo.png"');
    expect(body.html).toContain("The &lt;Add&gt; button does nothing.");
    expect(body.html).not.toContain("<Add>");
    expect(body.html.split("Sent with").length - 1).toBe(1);
  });
});
