// @vitest-environment node
// Only the client signs: their initials at the foot of every page, and their
// name, signature and date together on the last page. The PDF keeps the room
// for them, and says where, so the fields can be placed by themselves.
import { describe, expect, it } from "vitest";
import { authoredPdf } from "../../../../api/_signroom/agreementPdf";
import { clientFields, clientSigner, hasClientSlots } from "../../../../api/_signroom/shared/clientSigning";
import type { Branding, PageInfo } from "../../../../api/_signroom/shared/types";

async function textOfPage(bytes: Uint8Array, n: number): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
  const content = await (await doc.getPage(n)).getTextContent();
  return content.items.map((it) => ("str" in it ? it.str : "")).join(" ").replace(/\s+/g, " ");
}

const brand: Branding = {
  companyName: "Northwind Studio Ltd", address: "1 High Street\nLondon", companyNumber: "", taxNumber: "",
  color: "#24543b", fontSize: 12, fontFamily: "instrument", footer: "", layout: "letterhead", logoPosition: "left", paymentInstructions: "",
};

const long = Array.from({ length: 140 }, (_, i) => `Clause ${i + 1}. The supplier provides the services described here with care.`).join("\n");

const inside = (s: { x: number; y: number; width: number; height: number }) =>
  s.x >= 0 && s.y >= 0 && s.x + s.width <= 1 && s.y + s.height <= 1 && s.width > 0 && s.height > 0;

describe("the PDF keeps room for the client", () => {
  it("has a place for the client's initials on every page, and name, signature and date on the last", async () => {
    const out = await authoredPdf("Statement of work", long, brand);
    expect(out.pages.length).toBeGreaterThan(2);
    out.pages.forEach((p, i) => {
      const kinds = (p.slots ?? []).map((s) => s.kind).sort();
      expect(kinds).toEqual(i === out.pages.length - 1 ? ["date_signed", "full_name", "initials", "signature"] : ["initials"]);
      for (const s of p.slots ?? []) expect(inside(s)).toBe(true);
    });
    const last = await textOfPage(out.bytes, out.pages.length);
    expect(last).toContain("Client signature");
    expect(last).toContain("Date");
  }, 30000);

  it("keeps the client's signature box whole on one page, never split across two", async () => {
    // Enough text to nearly fill the first page: the box then starts a new page instead of breaking.
    const nearlyFull = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the terms.`).join("\n");
    const out = await authoredPdf("Terms", nearlyFull);
    const last = out.pages[out.pages.length - 1].slots ?? [];
    const box = last.filter((s) => s.kind !== "initials");
    expect(box).toHaveLength(3);
    // Name above signature above date, each below the one before.
    const [name, sign, date] = ["full_name", "signature", "date_signed"].map((k) => box.find((s) => s.kind === k)!);
    expect(name.y).toBeLessThan(sign.y);
    expect(sign.y).toBeLessThan(date.y);
    // The initials sit below the signature box, at the foot of the page.
    const initials = last.find((s) => s.kind === "initials")!;
    expect(initials.y).toBeGreaterThan(date.y + date.height);
  }, 30000);

  it("has no place for the supplier", async () => {
    const out = await authoredPdf("Terms", "Short terms.");
    expect(out.pages).toHaveLength(1);
    expect(await textOfPage(out.bytes, 1)).not.toMatch(/on behalf of the supplier|Supplier signature/i);
  }, 30000);
});

describe("clientFields", () => {
  const pages: PageInfo[] = [
    { width: 595, height: 842, slots: [{ kind: "initials", x: 0.7, y: 0.9, width: 0.15, height: 0.03 }] },
    { width: 595, height: 842, slots: [
      { kind: "full_name", x: 0.1, y: 0.5, width: 0.4, height: 0.03 },
      { kind: "signature", x: 0.1, y: 0.55, width: 0.4, height: 0.05 },
      { kind: "date_signed", x: 0.1, y: 0.62, width: 0.25, height: 0.03 },
      { kind: "initials", x: 0.7, y: 0.9, width: 0.15, height: 0.03 },
    ] },
  ];

  it("makes a required field for the client in every place the PDF kept", () => {
    let n = 0;
    const fields = clientFields(pages, "client-1", () => `f${++n}`);
    expect(fields.map((f) => [f.page, f.kind, f.participantId, f.required])).toEqual([
      [1, "initials", "client-1", true],
      [2, "full_name", "client-1", true],
      [2, "signature", "client-1", true],
      [2, "date_signed", "client-1", true],
      [2, "initials", "client-1", true],
    ]);
    expect(fields[2]).toMatchObject({ label: "Signature", x: 0.1, y: 0.55, width: 0.4, height: 0.05 });
    expect(fields[0].label).toBe("Initials");
  });

  it("knows when a PDF has no kept places (an uploaded PDF)", () => {
    expect(hasClientSlots(pages)).toBe(true);
    expect(hasClientSlots([{ width: 595, height: 842 }])).toBe(false);
  });
});

describe("clientSigner", () => {
  const p = (id: string, email: string, order: number, role: "signer" | "copy" = "signer") =>
    ({ id, name: id, email, role, order, progress: "waiting" as const, version: 0 });

  it("is the signer with the client's own email address, wherever they are in the list", () => {
    expect(clientSigner([p("me", "sam@studio.example", 1), p("cl", "elena@northwind.example", 2)], { clientEmail: "Elena@Northwind.example", senderEmail: "sam@studio.example" })?.id).toBe("cl");
  });

  it("otherwise the first signer in order who is not the sender, never a copy recipient", () => {
    const people = [p("copy", "dana@northwind.example", 1, "copy"), p("cl", "priya@harbour.example", 3), p("me", "sam@studio.example", 2)];
    expect(clientSigner(people, { senderEmail: "sam@studio.example" })?.id).toBe("cl");
  });

  it("is the first signer when the sender is the only one, and nobody when there is no signer", () => {
    expect(clientSigner([p("me", "sam@studio.example", 1)], { senderEmail: "sam@studio.example" })?.id).toBe("me");
    expect(clientSigner([p("copy", "dana@northwind.example", 1, "copy")], {})).toBeUndefined();
  });
});
