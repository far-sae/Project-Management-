// @vitest-environment node
// The fixed words of the automatic reminders: short, polite, plain English.
// No AI writes them, and nothing the sender typed is repeated.
import { describe, expect, it } from "vitest";
import { signReminderEmail } from "../../../../api/_signroom/agreementEmails";
import { invoiceReminderEmail } from "../../../../api/_signroom/reminders";
import { longDay } from "../../../../api/_signroom/shared/reminderTimes";

const LINK = "https://app.example.com/sign#access=RAW";

describe("the reminder to sign", () => {
  const base = { name: "elena rossi", company: "Northwind Studio", title: "Website care agreement", deadline: longDay("2026-12-14"), link: LINK };

  it("2 days before: who it is from, what to sign and by when, and the link", () => {
    const mail = signReminderEmail({ ...base, lastDay: false });
    expect(mail.subject).toBe("Reminder: please sign Website care agreement by 14 December 2026");
    expect(mail.text).toBe(
      [
        "Hi Elena,",
        "This is a short reminder from Northwind Studio.",
        "“Website care agreement” is waiting for your signature. Please sign it by 14 December 2026.",
        `Review and sign: ${LINK}`,
        "You confirm your email with a short code first. Signing takes about a minute. If you have already signed, please ignore this email.",
      ].join("\n\n"),
    );
    expect(mail.html).toContain(`href="${LINK}"`);
    expect(mail.html).toContain("Review and sign");
  });

  it("on the day: says it is the last day", () => {
    const mail = signReminderEmail({ ...base, lastDay: true });
    expect(mail.subject).toBe("Reminder: please sign Website care agreement by 14 December 2026");
    expect(mail.text).toContain("Today (14 December 2026) is the last day to sign “Website care agreement”.");
  });

  it("escapes a title on the page version", () => {
    const mail = signReminderEmail({ ...base, title: "Plan <b>A</b> & B", lastDay: false });
    expect(mail.html).toContain("Plan &lt;b&gt;A&lt;/b&gt; &amp; B");
    expect(mail.html).not.toContain("<b>A</b>");
  });
});

describe("the reminder to pay", () => {
  const base = { name: "Tom Okafor", company: "Harbour Dental", number: "INV-2026-00007", due: longDay("2026-12-14"), open: "GBP 60.00" };

  it("2 days before: the invoice, its due date and the amount still to pay, with the PDF", () => {
    const mail = invoiceReminderEmail({ ...base, lastDay: false, attached: true });
    expect(mail.subject).toBe("Reminder: invoice INV-2026-00007 is due on 14 December 2026");
    expect(mail.text).toBe(
      [
        "Hi Tom,",
        "This is a short reminder from Harbour Dental.",
        "Invoice INV-2026-00007 is due on 14 December 2026.",
        "Amount still to pay: GBP 60.00.",
        "The invoice is attached as a PDF.",
        "If you have already paid, please ignore this email. Thank you.",
      ].join("\n\n"),
    );
  });

  it("on the day: says it is due today; with a link instead of the PDF when the invoice went that way", () => {
    const mail = invoiceReminderEmail({ ...base, name: "", lastDay: true, attached: false, link: "https://app.example.com/invoice#billing=RAW" });
    expect(mail.subject).toBe("Reminder: invoice INV-2026-00007 is due today");
    expect(mail.text.startsWith("Hi,\n\n")).toBe(true);
    expect(mail.text).toContain("Invoice INV-2026-00007 is due today (14 December 2026).");
    expect(mail.text).not.toContain("attached");
    expect(mail.text.endsWith("View it online (you confirm your email first):\nhttps://app.example.com/invoice#billing=RAW")).toBe(true);
  });
});
