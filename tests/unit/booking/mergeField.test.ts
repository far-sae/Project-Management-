// @vitest-environment node
import { describe, expect, it } from "vitest";
import { TEMPLATE_FIELDS, fillTemplate, leaveOut, unfillTemplate } from "@/lib/crmEmailTemplates";
import { BOOKING_LINK_FIELD, withBookingLink } from "@/lib/email/bookingLink";
import { buildMessage } from "@/lib/email/message";

/** {{booking_link}}: the sender's own booking link in an email, and nothing at all when they have no page. */

const LINK = "https://taskcalendar.co.uk/book/sam-carter";

describe("{{booking_link}} in a CRM email", () => {
  it("is one of the fill-in words of an email to a lead and of a meeting invite, and of nothing else", () => {
    expect(TEMPLATE_FIELDS.lead.map((f) => f.key)).toContain("booking_link");
    expect(TEMPLATE_FIELDS.meeting.map((f) => f.key)).toContain("booking_link");
    expect(TEMPLATE_FIELDS.invoice.map((f) => f.key)).not.toContain("booking_link");
    expect(TEMPLATE_FIELDS.agreement.map((f) => f.key)).not.toContain("booking_link");
  });

  it("becomes the sender's own link", () => {
    expect(fillTemplate("Hello {{first_name}},\n\nPick a time: {{booking_link}}", { first_name: "Elena", booking_link: LINK })).toBe(`Hello Elena,\n\nPick a time: ${LINK}`);
  });

  it("is left out cleanly when the sender has no page: the line goes, the rest stays", () => {
    const body = "Hello Elena,\n\nI would like to show you our plan.\n\nPick a time that suits you: {{booking_link}}\n\nKind regards,\nSam";
    expect(leaveOut(body, "booking_link")).toBe("Hello Elena,\n\nI would like to show you our plan.\n\nKind regards,\nSam");
  });

  it("leaves out every line that has it, with or without spaces in the braces, and keeps other words", () => {
    expect(leaveOut("{{ booking_link }}\nHello {{first_name}}\nBook: {{booking_link}}", "booking_link")).toBe("Hello {{first_name}}");
    expect(leaveOut("Nothing to leave out.", "booking_link")).toBe("Nothing to leave out.");
    // In a subject (one line) only the word goes.
    expect(leaveOut("A quick call? {{booking_link}}", "booking_link", { wholeLine: false })).toBe("A quick call?");
  });

  it("turns the link back into the word when what was written is saved as a template", () => {
    expect(unfillTemplate(`Pick a time: ${LINK}`, { booking_link: LINK })).toBe("Pick a time: {{booking_link}}");
  });
});

describe("{{booking_link}} in a campaign", () => {
  const people = [
    { email: "elena@harbourdental.example", mergeData: { first_name: "Elena" } },
    { email: "dana@example.com", mergeData: { first_name: "Dana" } },
  ];

  it("goes into every person's fill-in words when the sender has a page", () => {
    const out = withBookingLink(people, LINK);
    expect(out.map((p) => p.mergeData[BOOKING_LINK_FIELD])).toEqual([LINK, LINK]);
    expect(out[0].mergeData.first_name).toBe("Elena");
    // The list that came in is not changed.
    expect(people[0].mergeData).toEqual({ first_name: "Elena" });
  });

  it("changes nothing when the sender has no page", () => {
    expect(withBookingLink(people, null)).toBe(people);
  });

  it("resolves in the email, and leaves no braces behind without a page", () => {
    const send = (list: typeof people) =>
      // brand: false leaves out the "Sent with TaskCalendar" line, so only the field itself is looked at.
      buildMessage({ kind: "single", subject: "A quick call", bodyHtml: "<p>Hi {{first_name}}, pick a time: {{booking_link}}</p>", mergeData: list[0].mergeData, brand: false });
    expect(send(withBookingLink(people, LINK)).html).toBe(`<p>Hi Elena, pick a time: ${LINK}</p>`);
    expect(send(withBookingLink(people, null)).html).toBe("<p>Hi Elena, pick a time: </p>");
  });
});
