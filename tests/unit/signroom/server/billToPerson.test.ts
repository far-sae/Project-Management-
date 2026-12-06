// @vitest-environment node
// An invoice can be for one person who is not in a company: their name and email are typed in.
// While the invoice is a draft, who it is made out to (name, contact, email, address) can be changed.
import { describe, expect, it } from "vitest";
import { billingAction, billingPreview } from "../../../../api/_signroom/billing";
import { clientFromPerson } from "../../../../api/_signroom/clients";
import type { Client, Invoice } from "../../../../api/_signroom/shared/types";
import { companyClient, OWNER, seededStore } from "./helpers";

const LINES = [{ description: "Consulting", quantity: "1", rate: "100.00" }];
const save = (store: ReturnType<typeof seededStore>, d: Invoice, extra: Record<string, unknown> = {}) =>
  billingAction(store, OWNER, "POST", d.id, "save", {
    revision: d.revision, currency: "GBP", issueDate: d.issueDate, dueDate: d.dueDate, lines: LINES, taxPercent: "0", ...extra,
  }) as Promise<Invoice>;

async function textOf(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
  let out = "";
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    out += content.items.map((it) => ("str" in it ? it.str : "")).join(" ") + "\n";
  }
  return out.replace(/\s+/g, " ");
}

describe("a person as the customer", () => {
  it("is made from a typed name and email, with no company", async () => {
    const store = seededStore();
    const c = await clientFromPerson(store, OWNER, { name: "  Elena Rossi ", email: "Elena@Example.com", billingAddress: "4 Mill Lane\nLeeds" });
    expect(c).toMatchObject({ name: "Elena Rossi", contactName: "Elena Rossi", email: "elena@example.com", billingAddress: "4 Mill Lane\nLeeds", archived: false });
    expect(c.crmCompanyId ?? null).toBeNull();
  });

  it("is found again by email, with the newer name, instead of a second one", async () => {
    const store = seededStore();
    const first = await clientFromPerson(store, OWNER, { name: "Elena Rossi", email: "elena@example.com" });
    const again = await clientFromPerson(store, OWNER, { name: "Elena M. Rossi", email: "ELENA@example.com" });
    expect(again.id).toBe(first.id);
    expect(again.name).toBe("Elena M. Rossi");
    expect((store.dump() as { clients: Client[] }).clients).toHaveLength(1);
  });

  it("needs a name and a real email", async () => {
    const store = seededStore();
    await expect(clientFromPerson(store, OWNER, { name: "", email: "elena@example.com" })).rejects.toThrow(/name/i);
    await expect(clientFromPerson(store, OWNER, { name: "Elena", email: "not an email" })).rejects.toThrow();
  });

  it("gets invoices, listed by the person's email", async () => {
    const store = seededStore();
    const person = await clientFromPerson(store, OWNER, { name: "Elena Rossi", email: "elena@example.com" });
    const company = await companyClient(store, OWNER);
    await billingAction(store, OWNER, "POST", undefined, undefined, { clientId: person.id });
    await billingAction(store, OWNER, "POST", undefined, undefined, { clientId: company.id });
    const listed = (await billingAction(store, OWNER, "GET", undefined, undefined, {}, { personEmail: "Elena@example.com" })) as Invoice[];
    expect(listed.map((i) => i.clientId)).toEqual([person.id]);
    const nobody = (await billingAction(store, OWNER, "GET", undefined, undefined, {}, { personEmail: "nobody@example.com" })) as Invoice[];
    expect(nobody).toEqual([]);
  });
});

describe("changing who a draft invoice is for", () => {
  it("keeps the new name and email on the draft, shows them on the PDF and issues with them", async () => {
    const store = seededStore();
    const company = await companyClient(store, OWNER);
    const draft = (await billingAction(store, OWNER, "POST", undefined, undefined, { clientId: company.id })) as Invoice;
    const saved = await save(store, draft, { customer: { name: "Priya Nair", contactName: "", email: "Priya@Example.com", billingAddress: "9 Quay Road" } });
    expect(saved.customer).toMatchObject({ name: "Priya Nair", email: "priya@example.com", billingAddress: "9 Quay Road" });
    expect(await textOf(await billingPreview(store, OWNER, saved.id))).toContain("Priya Nair");
    const issued = (await billingAction(store, OWNER, "POST", saved.id, "issue", { revision: saved.revision })) as Invoice;
    expect(issued.customer).toMatchObject({ name: "Priya Nair", email: "priya@example.com" });
  });

  it("goes back to the customer's own details when the change is cleared", async () => {
    const store = seededStore();
    const company = await companyClient(store, OWNER);
    const draft = (await billingAction(store, OWNER, "POST", undefined, undefined, { clientId: company.id })) as Invoice;
    const changed = await save(store, draft, { customer: { name: "Priya Nair", email: "priya@example.com" } });
    const cleared = await save(store, changed, { customer: null });
    expect(cleared.customer).toBeFalsy();
    const issued = (await billingAction(store, OWNER, "POST", cleared.id, "issue", { revision: cleared.revision })) as Invoice;
    expect(issued.customer?.name).toBe(company.name);
  });

  it("needs a name and a real email", async () => {
    const store = seededStore();
    const company = await companyClient(store, OWNER);
    const draft = (await billingAction(store, OWNER, "POST", undefined, undefined, { clientId: company.id })) as Invoice;
    await expect(save(store, draft, { customer: { name: " ", email: "priya@example.com" } })).rejects.toThrow(/name/i);
    await expect(save(store, draft, { customer: { name: "Priya", email: "nope" } })).rejects.toThrow();
  });
});
