// @vitest-environment node
// Every email that leaves through sendMail carries TaskCalendar's mark, on each
// of the three ways out (the app's own sender, the workspace's SMTP mailbox,
// its Google or Microsoft connection). What the mark is depends on whose email
// it is: a small line under a customer's own words, the whole layout around an
// email of the app itself.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codeEmail, LEGAL_CODE_LINE } from "../../../../api/_signroom/codeEmail";
import { completedEmail, inviteEmail, senderNoticeEmail } from "../../../../api/_signroom/agreementEmails";
import { currentWorkspace } from "../../../../api/_signroom/context";
import { DEFAULT_CRM_EMAIL_SETTINGS } from "../../../../api/_signroom/crmEmail";
import { brandKindOf, sendMail } from "../../../../api/_signroom/mail";
import { buildTestEmail } from "../../../../api/_signroom/mailbox/content";
import type { Store } from "../../../../api/_signroom/store";
import { optOutFooter } from "../../../../api/_automation/email";
import { inviteHtml, inviteText } from "../../../../api/_automation/meetings";
import { bookerHtml, bookerText, hostText, type BookingWords } from "../../../../api/_booking/email";
import { mailboxRow, mailSetup, withOAuth } from "./mailboxFixtures";
import { OWNER, WS } from "./helpers";

const LINE = "Sent with TaskCalendar: https://taskcalendar.co.uk";
const LOGO = 'src="https://taskcalendar.co.uk/logo.png"';
const count = (whole: string, part: string): number => whole.split(part).length - 1;

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => logged.mockRestore());

const wsOf = async (store: Store) => (await currentWorkspace(store, OWNER)).workspace;

/** What the app's own sender (Resend) was asked to send. */
async function throughResend(mail: Parameters<typeof sendMail>[2]) {
  const t = mailSetup();
  await sendMail(t.deps, await wsOf(t.store), mail);
  return JSON.parse(String(t.resend.calls[0].init.body)) as { text: string; html: string; subject: string; from: string };
}

/** What the workspace's own SMTP mailbox was handed. */
async function throughMailbox(mail: Parameters<typeof sendMail>[2], signature = "") {
  const t = mailSetup({ mailbox: mailboxRow({ from_email: "sam@harbour.example", username: "sam@harbour.example" }) });
  if (signature) await t.store.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, signature });
  await sendMail(t.deps, await wsOf(t.store), mail);
  return t.transport.sent[0];
}

const LEAD = { to: "elena@rossi.example", subject: "Your website", text: "Hello Elena,\n\nThe plan.", purpose: "lead-email", lead: true };
const INVOICE = { to: "elena@rossi.example", subject: "Invoice INV-1", text: "Your invoice from Harbour Dental.", purpose: "invoice" };

describe("whose email it is", () => {
  it("an email to a lead is outreach, a code or a booking is the app's own, anything else is a document", () => {
    for (const purpose of ["lead-email", "meeting-invite", "automation"]) expect(brandKindOf(purpose), purpose).toBe("outreach");
    for (const purpose of ["otp", "billing-otp", "test", "booking-note", "booking-confirmation", "booking-reminder", "notice"]) expect(brandKindOf(purpose), purpose).toBe("service");
    for (const purpose of ["invite", "reminder", "completion", "invoice", "receipt", "something-new"]) expect(brandKindOf(purpose), purpose).toBe("document");
  });
});

describe("an email a person wrote to a lead", () => {
  it("keeps the words as written and gets one short line under them, in the text and in the page version", async () => {
    const sent = await throughMailbox(LEAD);
    expect(sent.subject).toBe("Your website");
    expect(sent.text).toBe(`Hello Elena,\n\nThe plan.\n\n${LINE}`);
    expect(sent.html).toContain("Hello Elena,<br><br>The plan.");
    expect(count(sent.html, "Sent with")).toBe(1);
    expect(sent.html).toContain('href="https://taskcalendar.co.uk"');
    expect(sent.html).not.toContain("<img");
    expect(sent.html.indexOf("Sent with")).toBeGreaterThan(sent.html.indexOf("The plan."));
  });

  it("has the line after the company's signature", async () => {
    const sent = await throughMailbox(LEAD, "Sam\nHarbour Dental");
    expect(sent.text).toBe(`Hello Elena,\n\nThe plan.\n\nSam\nHarbour Dental\n\n${LINE}`);
    expect(sent.html.indexOf("Sent with")).toBeGreaterThan(sent.html.indexOf("Sam<br>Harbour Dental"));
  });

  it("is the same through the app's own sender", async () => {
    const body = await throughResend(LEAD);
    expect(body.text).toBe(`Hello Elena,\n\nThe plan.\n\n${LINE}`);
    expect(count(body.html, "Sent with")).toBe(1);
    expect(body.html).not.toContain("<img");
  });

  it("stays a plain-text email through Gmail, with the line as its last one", async () => {
    const t = mailSetup();
    const p = await withOAuth(t);
    await sendMail(t.deps, await wsOf(t.store), LEAD);
    const raw = Buffer.from(JSON.parse(String(p.sends()[0].init.body)).raw, "base64url").toString("utf8");
    expect(raw).not.toContain("text/html");
    const text = Buffer.from(raw.split("\r\n\r\n").slice(1).join("\r\n\r\n").replace(/\r\n/g, ""), "base64").toString("utf8");
    expect(text).toBe(`Hello Elena,\n\nThe plan.\n\n${LINE}`);
  });

  it("carries the line in the page version through Microsoft when the email has one", async () => {
    const t = mailSetup();
    const p = await withOAuth(t, { provider: "microsoft" });
    await sendMail(t.deps, await wsOf(t.store), { ...LEAD, html: "<html><body><p>Hello Elena</p></body></html>" });
    const message = JSON.parse(String(p.sends()[0].init.body)).message;
    expect(message.body.contentType).toBe("HTML");
    expect(count(message.body.content, "Sent with")).toBe(1);
    expect(message.body.content.indexOf("Sent with")).toBeLessThan(message.body.content.indexOf("</body>"));
  });

  it("is never there twice: an answer that quotes our earlier email gets no second line", async () => {
    const quoted = `Thanks Elena.\n\n> The plan.\n> ${LINE}`;
    const sent = await throughMailbox({ ...LEAD, text: quoted });
    expect(sent.text).toBe(quoted);
    expect(count(sent.html, "Sent with TaskCalendar")).toBe(1);
  });

  it("what a lead's record holds stays escaped", async () => {
    const sent = await throughMailbox({ ...LEAD, text: "Hello <b>Elena</b> & co" });
    expect(sent.html).toContain("Hello &lt;b&gt;Elena&lt;/b&gt; &amp; co");
  });
});

describe("an email an agent sends to a lead", () => {
  it("has the line after the signature and before the lines that say how to stop the emails", async () => {
    const stop = "https://app.example.com/api/email/unsubscribe?c=lead-1&t=tok";
    const sent = await throughMailbox({ ...LEAD, purpose: "automation", footer: optOutFooter(stop) }, "Sam");
    expect(sent.text).toBe(`Hello Elena,\n\nThe plan.\n\nSam\n\n${LINE}\n\n--\nIf you would rather not get emails from us, unsubscribe here: ${stop}`);
    const line = sent.html.indexOf("Sent with");
    expect(line).toBeGreaterThan(sent.html.indexOf("Sam"));
    expect(sent.html.indexOf("unsubscribe here")).toBeGreaterThan(line);
    expect(sent.html).toContain(stop.replace(/&/g, "&amp;"));
    expect(count(sent.html, "Sent with")).toBe(1);
  });
});

describe("a meeting invitation to a lead", () => {
  it("keeps its own page and button, with the small line under it and no logo of ours", async () => {
    const words = { firstName: "Elena", from: "Harbour Dental", title: "Intro call", when: "Mon 14 Dec, 10:00 to 10:30 (Europe/London)", joinUrl: "https://app.example.com/meet/abc", message: "", body: "" };
    const sent = await throughMailbox({ ...LEAD, purpose: "meeting-invite", text: inviteText(words), html: inviteHtml(words) });
    expect(sent.html).toContain("Join meeting");
    expect(sent.html).not.toContain(LOGO);
    expect(count(sent.html, "Sent with")).toBe(1);
    expect(sent.html.indexOf("Sent with")).toBeGreaterThan(sent.html.indexOf("Join meeting"));
    expect(sent.text.endsWith(LINE)).toBe(true);
  });
});

describe("a document email: an invoice, a receipt, an agreement", () => {
  it("leaves the customer's words first and adds only the small line", async () => {
    const body = await throughResend(INVOICE);
    expect(body.text).toBe(`Your invoice from Harbour Dental.\n\n${LINE}`);
    expect(body.html.indexOf("Your invoice from Harbour Dental.")).toBeLessThan(body.html.indexOf("Sent with"));
    expect(body.html).not.toContain(LOGO);
    expect(count(body.html, "Sent with")).toBe(1);
  });

  it("an invitation to sign keeps its button and Signroom's words exactly, with the line under the card", async () => {
    const invite = inviteEmail({ name: "elena", company: "Harbour Dental", title: "Care plan", message: "", link: "https://app.example.com/sign#t=abc" });
    const sent = await throughMailbox({ to: "elena@rossi.example", subject: "Please sign", ...invite, purpose: "invite", agreementId: "a1", participantId: "p1" });
    expect(sent.html.startsWith(invite.html.slice(0, invite.html.lastIndexOf("</body>")))).toBe(true);
    expect(sent.html).toContain("You confirm your email with a short code first. Signing takes about a minute.");
    expect(sent.text.startsWith(invite.text)).toBe(true);
    expect(sent.text.endsWith(LINE)).toBe(true);
    expect(sent.html).not.toContain(LOGO);
    expect(count(sent.html, "Sent with")).toBe(1);
  });

  it("the copy for someone who signed gets the same small line", async () => {
    const done = completedEmail({ name: "Elena", company: "Harbour Dental", title: "Care plan", link: "https://app.example.com/sign#t=abc" });
    const sent = await throughMailbox({ to: "elena@rossi.example", subject: "Signed", ...done, purpose: "completion", agreementId: "a1", participantId: "p1" });
    expect(sent.html).toContain("Download the signed copy");
    expect(count(sent.html, "Sent with")).toBe(1);
    expect(sent.html).not.toContain(LOGO);
  });
});

describe("an email of the app itself", () => {
  it("a code is in TaskCalendar's layout: the name on top, the code as it was, the footer under it", async () => {
    const code = codeEmail({ code: "136963", what: "the agreement “Care plan”", from: "Harbour Dental", legal: true });
    const body = await throughResend({ to: "elena@rossi.example", ...code, purpose: "otp" });
    expect(body.subject).toBe("136963 is your verification code");
    const logo = body.html.indexOf(LOGO);
    const digits = body.html.indexOf(">136963<");
    const footer = body.html.indexOf("Sent with");
    expect(logo).toBeGreaterThan(-1);
    expect(digits).toBeGreaterThan(logo);
    expect(footer).toBeGreaterThan(digits);
    expect(body.html).toContain('alt="TaskCalendar"');
    expect(count(body.html, "Sent with")).toBe(1);
    // Signroom's own sentence is kept word for word, in both parts.
    expect(body.html).toContain(LEGAL_CODE_LINE);
    expect(body.text).toBe(`${code.text}\n\n${LINE}`);
  });

  it("a booking confirmation is in the layout too, through the workspace's own mailbox", async () => {
    const words: BookingWords = { kind: "booked", hostName: "Sam", bookerName: "Elena Rossi", title: "Intro call", when: "Mon 14 Dec, 10:00 (Europe/London)", where: "A video call in TaskCalendar." };
    const manage = "https://app.example.com/book/manage/abc";
    const sent = await throughMailbox({ to: "elena@rossi.example", subject: "Booked", text: bookerText(words, manage), html: bookerHtml(words, manage), purpose: "booking-confirmation", lead: true });
    expect(sent.html.indexOf(LOGO)).toBeLessThan(sent.html.indexOf("Your meeting with Sam is booked."));
    expect(sent.html.indexOf("Sent with")).toBeGreaterThan(sent.html.indexOf("Change or cancel"));
    expect(count(sent.html, "Sent with")).toBe(1);
    expect(sent.text.endsWith(LINE)).toBe(true);
  });

  it("a note that is only text is put in the layout, with a stranger's words still escaped", async () => {
    const note = hostText({
      kind: "booked", hostName: "Sam", bookerName: "Elena <b>Rossi</b>", title: "Intro call", when: "Mon 14 Dec, 10:00", where: "By phone.",
      bookerEmail: "elena@rossi.example", bookerPhone: null, answers: [{ question: "Anything to add?", answer: "<script>alert(1)</script>" }], leadUrl: null,
    });
    const body = await throughResend({ to: "sam@harbour.example", subject: "New booking", text: note, purpose: "booking-note" });
    expect(body.html).toContain(LOGO);
    expect(body.html).toContain("Elena &lt;b&gt;Rossi&lt;/b&gt; booked a meeting with you.");
    expect(body.html).not.toContain("<script>alert(1)</script>");
    expect(count(body.html, "Sent with")).toBe(1);
    expect(body.text).toBe(`${note}\n\n${LINE}`);
  });

  it("the note to the sender that everybody signed is in the layout", async () => {
    const notice = senderNoticeEmail({ title: "Care plan", link: "https://app.example.com/crm/agreements/a1" });
    const body = await throughResend({ to: "sam@harbour.example", subject: "Signed by everyone", ...notice, purpose: "notice", agreementId: "a1" });
    expect(body.html).toContain(LOGO);
    expect(body.html).toContain("Open the agreement");
    expect(count(body.html, "Sent with")).toBe(1);
  });

  it("goes through Gmail with its page version, even when it was written as text only", async () => {
    const t = mailSetup();
    const p = await withOAuth(t);
    await sendMail(t.deps, await wsOf(t.store), { to: "sam@harbour.example", subject: "New booking", text: "Elena booked a meeting with you.", purpose: "booking-note" });
    const raw = Buffer.from(JSON.parse(String(p.sends()[0].init.body)).raw, "base64url").toString("utf8");
    expect(raw).toContain("Content-Type: text/html; charset=UTF-8");
  });
});

describe("the test email of a workspace's own mailbox", () => {
  it("is in TaskCalendar's layout, with the footer in the text too", () => {
    const mail = buildTestEmail("Harbour Dental", "sam@harbour.example");
    expect(mail.html).toContain(LOGO);
    expect(mail.html).toContain("Your agreements, invoices and receipts will now be sent from sam@harbour.example.");
    expect(count(mail.html, "Sent with")).toBe(1);
    expect(mail.text.endsWith(LINE)).toBe(true);
  });
});
