// @vitest-environment node
// The words of "Email this link": the addresses somebody types, the email it
// starts with, and how the fill-in words become one person's own email.
import { describe, expect, it } from "vitest";
import {
  SHARE_AT_ONCE_MAX, campaignBody, defaultShareEmail, fillShare, isAddress, readAddresses, shareProblem, unknownWords,
} from "../../../api/_booking/shared/share";
import { MAIL_MINUTE_LIMIT } from "../../../api/_signroom/mailLimits";

describe("the addresses somebody types", () => {
  it("reads them one a line, or with commas, semicolons and spaces between", () => {
    const got = readAddresses("elena@harbourdental.example, tom@okafor.example;dana@studio.example\nsam@carter.example  ");
    expect(got.emails).toEqual(["elena@harbourdental.example", "tom@okafor.example", "dana@studio.example", "sam@carter.example"]);
    expect(got.invalid).toEqual([]);
    expect(got.doubles).toBe(0);
  });

  it("takes the address out of “Name <address>” and makes it small letters", () => {
    expect(readAddresses("Elena Rossi <Elena@HarbourDental.example>").emails).toEqual(["elena@harbourdental.example"]);
  });

  it("keeps each address once, and says how many were doubles", () => {
    const got = readAddresses("tom@okafor.example\nTOM@okafor.example\ntom@okafor.example");
    expect(got.emails).toEqual(["tom@okafor.example"]);
    expect(got.doubles).toBe(2);
  });

  it("names what is not an address, and never keeps it", () => {
    const got = readAddresses("elena@harbourdental.example, not-an-address, <script>@x, a@b");
    expect(got.emails).toEqual(["elena@harbourdental.example"]);
    expect(got.invalid).toEqual(["not-an-address", "<script>@x", "a@b"]);
  });

  it("knows an address from something else", () => {
    expect(isAddress("dana@studio.example")).toBe(true);
    expect(isAddress("dana@studio")).toBe(false);
    expect(isAddress("dana @studio.example")).toBe(false);
    expect(isAddress(`${"a".repeat(250)}@studio.example`)).toBe(false);
    expect(isAddress(null)).toBe(false);
  });
});

describe("the email it starts with", () => {
  it("is short, has the link's word in it and greets by first name", () => {
    const start = defaultShareEmail("Intro call", "Sam Carter");
    expect(start.subject).toBe("Book a time: Intro call");
    expect(start.body).toContain("Hi {{first_name}},");
    expect(start.body).toContain("{{booking_link}}");
    expect(start.body.trim().endsWith("Sam Carter")).toBe(true);
    expect(shareProblem(start.subject, start.body)).toBeNull();
  });

  it("has a title also when the page has none", () => {
    expect(defaultShareEmail("  ", "").subject).toBe("Book a time: Meeting");
  });
});

describe("one person's own email", () => {
  const link = "https://taskcalendar.example/book/sam-carter";

  it("puts in the first name and the link", () => {
    expect(fillShare("Hi {{first_name}},\nPick a time: {{ booking_link }}", { firstName: "Elena", link })).toBe(`Hi Elena,\nPick a time: ${link}`);
  });

  it("reads well for somebody whose first name is not known", () => {
    expect(fillShare("Hi {{first_name}},\n{{booking_link}}", { firstName: "", link })).toBe(`Hi,\n${link}`);
    expect(fillShare("{{first_name}}, a quick one", { firstName: null, link })).toBe(", a quick one");
  });

  it("never lets a name bring in a fill-in word or a second line", () => {
    expect(fillShare("Hi {{first_name}}", { firstName: "{{booking_link}}\nBcc: x", link })).toBe("Hi {{booking_link}} Bcc: x");
  });
});

describe("what is checked before anything is sent", () => {
  it("needs a subject, some words and the link's word", () => {
    expect(shareProblem(" ", "Hi {{booking_link}}")).toBe("Give the email a subject.");
    expect(shareProblem("Hello", "  ")).toBe("Write the email first.");
    expect(shareProblem("Hello", "Pick a time soon.")).toMatch(/\{\{booking_link\}\}/);
    expect(shareProblem("Hello", `${"x".repeat(5001)} {{booking_link}}`)).toMatch(/5,000/);
  });

  it("names a fill-in word that is not known here", () => {
    expect(unknownWords("Hi {{first_name}} of {{company}}, {{booking_link}} {{ Pain_Point }}")).toEqual(["company", "pain_point"]);
    expect(shareProblem("Hello", "Hi {{company}}, {{booking_link}}")).toMatch(/\{\{company\}\}/);
  });
});

describe("the same email as a campaign", () => {
  it("is a page of paragraphs, with nothing of what was typed read as a page", () => {
    const html = campaignBody("Hi {{first_name}},\n\nPick a time <b>here</b>:\n{{booking_link}}");
    expect(html).toBe("<p>Hi {{first_name}},</p><p>Pick a time &lt;b&gt;here&lt;/b&gt;:<br>{{booking_link}}</p>");
  });
});

describe("how many go at once", () => {
  it("is never more than one workspace may send in a minute", () => {
    expect(SHARE_AT_ONCE_MAX).toBeLessThanOrEqual(MAIL_MINUTE_LIMIT);
  });
});
