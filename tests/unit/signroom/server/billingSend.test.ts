// @vitest-environment node
// Sending an invoice or a receipt: the person can write the subject and the
// message, attach the PDF, add a private link, or both.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { artifactBytes, billingAction, billingSend } from "../../../../api/_signroom/billing";
import type { Invoice } from "../../../../api/_signroom/shared/types";
import type { Store } from "../../../../api/_signroom/store";
import { mailSetup as setup } from "./agreementFixtures";
import { companyClient, OWNER, WS } from "./helpers";

const owner = OWNER;
const ORIGIN = "https://app.example.com";
let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => logged.mockRestore());

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
async function issued(store: Store): Promise<Invoice> {
  const client = await companyClient(store, owner);
  const d = (await billingAction(store, owner, "POST", undefined, undefined, { clientId: client.id })) as Invoice;
  const s = (await billingAction(store, owner, "POST", d.id, "save", {
    revision: d.revision,
    currency: "GBP",
    issueDate: d.issueDate,
    dueDate: day(30),
    lines: [{ description: "Consulting", quantity: "1", rate: "100.00" }],
    taxPercent: "0",
  })) as Invoice;
  return (await billingAction(store, owner, "POST", s.id, "issue", { revision: s.revision })) as Invoice;
}
const sentBody = (t: ReturnType<typeof setup>, n = 0) => JSON.parse(String(t.resend.calls[n].init.body));
const tokens = (t: ReturnType<typeof setup>) => (t.store.dump() as { tokens: { revoked: boolean }[] }).tokens;

describe("sending an invoice by default", () => {
  it("attaches the stored PDF, makes no private link and keeps today's subject", async () => {
    const t = setup();
    const invoice = await issued(t.store);
    const out = await billingSend(t.deps, owner, invoice.id, "send", {}, ORIGIN);
    expect(out.sentAt).toBeTruthy();
    const sent = sentBody(t);
    expect(sent.subject).toBe(`Invoice ${invoice.number}`);
    expect(sent.attachments).toHaveLength(1);
    expect(sent.attachments[0].filename).toBe(`${invoice.number}.pdf`);
    const stored = await artifactBytes(t.store, (await t.store.getInvoice(WS, invoice.id))!);
    expect(Buffer.from(sent.attachments[0].content, "base64").equals(Buffer.from(stored))).toBe(true);
    expect(tokens(t)).toHaveLength(0);
    expect(sent.text).not.toContain("#billing=");
    expect(sent.text).toContain("Your invoice from Acme Studio.");
    expect(sent.text).toContain("The PDF is attached.");
    expect(sent.text).not.toContain("private link");
  });

  it("sends a receipt with that payment's own receipt PDF", async () => {
    const t = setup();
    const invoice = await issued(t.store);
    const paid = (await billingAction(t.store, owner, "POST", invoice.id, "payment", { revision: invoice.revision, amount: "40.00", paidOn: day(0) })) as Invoice;
    const payment = paid.payments[0];
    await billingSend(t.deps, owner, paid.id, "send-receipt", { paymentId: payment.id }, ORIGIN);
    const sent = sentBody(t);
    expect(sent.subject).toBe(`Receipt ${payment.receiptNumber}`);
    expect(sent.attachments[0].filename).toBe(`${payment.receiptNumber}.pdf`);
    const stored = await t.store.getBlob(WS, payment.receiptHash);
    expect(Buffer.from(sent.attachments[0].content, "base64").equals(Buffer.from(stored))).toBe(true);
    expect(sent.text).toContain("Your payment receipt from Acme Studio.");
    expect(tokens(t)).toHaveLength(0);
  });
});

describe("the choices", () => {
  it("includeLink adds the private link at the end, after a blank line", async () => {
    const t = setup();
    const invoice = await issued(t.store);
    await billingSend(t.deps, owner, invoice.id, "send", { includeLink: true, attachPdf: false }, ORIGIN);
    const sent = sentBody(t);
    expect(sent).not.toHaveProperty("attachments");
    expect(tokens(t)).toHaveLength(1);
    expect(sent.text).toMatch(/\n\nView it online \(you confirm your email first\):\nhttps:\/\/app\.example\.com\/invoice#billing=[A-Za-z0-9_-]+\n\nSent with TaskCalendar: https:\/\/taskcalendar\.co\.uk$/);
    expect(sent.text).not.toContain("The PDF is attached.");
  });

  it("both together: the PDF and the link", async () => {
    const t = setup();
    const invoice = await issued(t.store);
    await billingSend(t.deps, owner, invoice.id, "send", { includeLink: true, attachPdf: true }, ORIGIN);
    const sent = sentBody(t);
    expect(sent.attachments).toHaveLength(1);
    expect(sent.text).toContain("The PDF is attached.");
    expect(sent.text).toContain("#billing=");
  });

  it("uses the person's own subject and message, cleaned", async () => {
    const t = setup();
    const invoice = await issued(t.store);
    await billingSend(
      t.deps, owner, invoice.id, "send",
      { subject: "  Your invoice\r\nfor November  ", message: "\r\n  Hi Bea,\r\n\r\nHere is November's invoice.\r\n\r\nThanks, Sam  \n", includeLink: true },
      ORIGIN,
    );
    const sent = sentBody(t);
    expect(sent.subject).toBe("Your invoice for November");
    expect(sent.text.startsWith("Hi Bea,\n\nHere is November's invoice.\n\nThanks, Sam\n\nView it online (you confirm your email first):\nhttps://app.example.com/invoice#billing=")).toBe(true);
    expect(sent.text).not.toContain("Recorded outstanding balance");
  });

  it("an empty subject or message falls back to the defaults; a long subject is cut to 200", async () => {
    const t = setup();
    const invoice = await issued(t.store);
    await billingSend(t.deps, owner, invoice.id, "send", { subject: "   ", message: "  \n " }, ORIGIN);
    expect(sentBody(t).subject).toBe(`Invoice ${invoice.number}`);
    expect(sentBody(t).text).toContain("Your invoice from Acme Studio.");
    await billingSend(t.deps, owner, invoice.id, "send", { subject: "x".repeat(500) }, ORIGIN);
    expect(sentBody(t, 1).subject).toHaveLength(200);
  });

  it("refuses a message over 20,000 characters, and wrong kinds of values, before anything is sent or spent", async () => {
    const t = setup();
    const invoice = await issued(t.store);
    const spend = vi.fn(t.deps.spend!);
    t.deps.spend = spend;
    await expect(billingSend(t.deps, owner, invoice.id, "send", { message: "x".repeat(20001) }, ORIGIN)).rejects.toThrow("Keep the message to 20,000 characters.");
    await expect(billingSend(t.deps, owner, invoice.id, "send", { attachPdf: false, includeLink: false }, ORIGIN)).rejects.toThrow(
      "Choose to attach the PDF, add a link, or both.",
    );
    await expect(billingSend(t.deps, owner, invoice.id, "send", { attachPdf: "yes" }, ORIGIN)).rejects.toThrow("Choose how to send the document.");
    await expect(billingSend(t.deps, owner, invoice.id, "send", { includeLink: 1 }, ORIGIN)).rejects.toThrow("Choose how to send the document.");
    expect(spend).not.toHaveBeenCalled();
    expect(t.resend.calls).toHaveLength(0);
    expect(tokens(t)).toHaveLength(0);
    expect((await t.store.getInvoice(WS, invoice.id))!.sentAt).toBeUndefined();
  });

  it("a failed send with no link revokes nothing and leaves the invoice unsent", async () => {
    const t = setup({ resendKey: undefined });
    const invoice = await issued(t.store);
    await expect(billingSend(t.deps, owner, invoice.id, "send", {}, ORIGIN)).rejects.toMatchObject({ status: 503 });
    expect(tokens(t)).toHaveLength(0);
    expect((await t.store.getInvoice(WS, invoice.id))!.sentAt).toBeUndefined();
  });
});
