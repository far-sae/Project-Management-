// @vitest-environment node
// The email with the code that opens an agreement or an invoice link.
import { describe, expect, it } from "vitest";
import { codeEmail, LEGAL_CODE_LINE } from "../../../../api/_signroom/codeEmail";

describe("the code email", () => {
  it("puts the code in the subject, says what it opens and from whom, and how long it works", () => {
    const m = codeEmail({ code: "136963", what: "the agreement “Website care”", from: "Sam Studio" });
    expect(m.subject).toBe("136963 is your verification code");
    expect(m.text).toContain("Here is your code to open the agreement “Website care” from Sam Studio:");
    expect(m.text).toMatch(/^136963$/m);
    expect(m.text).toContain("It works for 10 minutes. If you did not ask for it, you can ignore this email.");
    expect(m.text).not.toContain(LEGAL_CODE_LINE);
  });

  it("keeps the legal sentence word for word when it is asked for", () => {
    expect(LEGAL_CODE_LINE).toBe("This verifies email access, not legal identity.");
    const m = codeEmail({ code: "136963", what: "the agreement “Website care”", from: "Sam Studio", legal: true });
    expect(m.text.endsWith(LEGAL_CODE_LINE)).toBe(true);
    expect(m.html).toContain(LEGAL_CODE_LINE);
  });

  it("has a page version with the code large, and nothing in it can break the page", () => {
    const m = codeEmail({ code: "136963", what: "invoice <b>INV-1</b>", from: "Sam & Co" });
    expect(m.html).toContain(">136963<");
    expect(m.html).toContain("invoice &lt;b&gt;INV-1&lt;/b&gt;");
    expect(m.html).toContain("Sam &amp; Co");
  });
});
