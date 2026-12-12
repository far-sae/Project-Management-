// @vitest-environment node
// A sent invoice that is not paid may get a new due date (as in Xero): a new
// PDF with the new date, both dates in its history, the reminders and the
// client's page follow the new date, and the client can be emailed. And
// "Change and send again": void, then an editable copy.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { artifactBytes, billingAction, billingDueDate, billingSend, deleteInvoice } from "../../../../api/_signroom/billing";
import { AppError, StoreError } from "../../../../api/_signroom/errors";
import { invoiceReminders } from "../../../../api/_signroom/reminders";
import { actionOf, route } from "../../../../api/_signroom/router";
import { DUE_DATE_MISSING_MESSAGE } from "../../../../api/_signroom/setupMessages";
import type { Invoice } from "../../../../api/_signroom/shared/types";
import type { Store } from "../../../../api/_signroom/store";
import { runOps } from "../../../../api/_signroom/worker";
import { mailSetup, ORIGIN, OWNER } from "./agreementFixtures";
import { companyClient, inWorkspace, withMemberRole, WS } from "./helpers";

type Setup = ReturnType<typeof mailSetup>;
type Sent = { to: string[]; subject: string; text: string; attachments?: { filename: string; content: string }[] };

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-01T10:00:00Z");
});
afterEach(() => {
  logged.mockRestore();
  vi.useRealTimers();
});

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const emails = (t: Setup): Sent[] => t.resend.calls.map((c) => JSON.parse(String(c.init.body)) as Sent);
const TO = "tom@kestrelgym.example";

/** An issued invoice of £250 for Kestrel Gym, dated 1 Dec 2026 and due 20 Dec 2026. */
async function issued(t: Setup, email = TO): Promise<Invoice> {
  const client = await companyClient(t.store, OWNER, "Kestrel Gym", email);
  const d = (await billingAction(t.store, OWNER, "POST", undefined, undefined, { clientId: client.id })) as Invoice;
  const s = (await billingAction(t.store, OWNER, "POST", d.id, "save", {
    revision: d.revision,
    currency: "GBP",
    issueDate: "2026-12-01",
    dueDate: "2026-12-20",
    lines: [{ description: "Personal training, 10 sessions", quantity: "1", rate: "250.00" }],
    taxPercent: "0",
    notes: "Thank you, Tom.",
  })) as Invoice;
  return (await billingAction(t.store, OWNER, "POST", s.id, "issue", { revision: s.revision })) as Invoice;
}

const change = (t: Setup, i: Invoice, body: Record<string, unknown>, user = OWNER) => billingDueDate(t.deps, user, i.id, { revision: i.revision, ...body }, ORIGIN);

async function refusal(p: Promise<unknown>): Promise<AppError> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(AppError);
  return e as AppError;
}

describe("changing the due date of a sent invoice", () => {
  it("makes a new PDF with the new date and keeps the number, the lines and the amounts", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const oldPdf = await artifactBytes(t.store, i);
    const { invoice: out, emailed } = await change(t, i, { dueDate: "2027-01-10" });
    expect(emailed).toBe(false);
    expect(out.dueDate).toBe("2027-01-10");
    expect(out.status).toBe("Issued");
    expect(out.number).toBe(i.number);
    expect(out.lines).toEqual(i.lines);
    expect([out.subtotalMinor, out.taxMinor, out.totalMinor]).toEqual([i.subtotalMinor, i.taxMinor, i.totalMinor]);
    expect(out.issueDate).toBe(i.issueDate);
    expect(out.customer).toEqual(i.customer);
    expect(out.revision).toBe(i.revision + 1);
    // A new PDF, made and stored as issue makes it; the old one is kept.
    expect(out.invoiceHash).toBeTruthy();
    expect(out.invoiceHash).not.toBe(i.invoiceHash);
    const newPdf = await artifactBytes(t.store, out);
    expect(Buffer.from(newPdf).equals(Buffer.from(oldPdf))).toBe(false);
    expect(Buffer.from(await t.store.getBlob(WS, i.invoiceHash!)).equals(Buffer.from(oldPdf))).toBe(true);
    expect(t.resend.calls).toHaveLength(0);
  });

  it("writes both dates and who changed it in the history, with the earlier PDF kept", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const { invoice: out } = await change(t, i, { dueDate: "2027-01-10" });
    const added = out.events.slice(i.events.length);
    expect(added[0]).toMatchObject({ type: "Due date changed from 20 Dec 2026 to 10 Jan 2027", actor: OWNER.email });
    expect(added[1]).toMatchObject({ type: `Earlier PDF kept: ${i.invoiceHash}`, actor: OWNER.email });
  });

  it("can be changed again, and an earlier date is fine while it is not before the invoice date", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const once = (await change(t, i, { dueDate: "2027-01-10" })).invoice;
    const twice = (await change(t, once, { dueDate: "2026-12-01" })).invoice;
    expect(twice.dueDate).toBe("2026-12-01");
    expect(twice.events.at(-2)?.type).toBe("Due date changed from 10 Jan 2027 to 1 Dec 2026");
  });

  it("refuses a date before the invoice date, a date that is not real, and the same date", async () => {
    const t = mailSetup();
    const i = await issued(t);
    expect((await refusal(change(t, i, { dueDate: "2026-11-30" }))).message).toBe("The due date cannot be before the invoice date.");
    expect((await refusal(change(t, i, { dueDate: "2026-02-30" }))).message).toBe("Enter a valid date.");
    expect((await refusal(change(t, i, { dueDate: "10/01/2027" }))).message).toBe("Enter a valid date.");
    expect((await refusal(change(t, i, { dueDate: "2026-12-20" }))).message).toBe("That is already the due date.");
    expect((await t.store.getInvoice(WS, i.id))!.revision).toBe(i.revision);
  });

  it("is only for an issued invoice with no payment: not a draft, a part-paid, paid or voided one", async () => {
    const t = mailSetup();
    const draftClient = await companyClient(t.store, OWNER, "Pine and Co", "accounts@pineandco.example");
    const draft = (await billingAction(t.store, OWNER, "POST", undefined, undefined, { clientId: draftClient.id })) as Invoice;
    expect((await refusal(change(t, draft, { dueDate: "2027-01-10" }))).status).toBe(409);

    const part = await issued(t);
    const paid = (await billingAction(t.store, OWNER, "POST", part.id, "payment", { revision: part.revision, amount: "50.00", paidOn: "2026-12-01" })) as Invoice;
    expect((await refusal(change(t, paid, { dueDate: "2027-01-10" }))).message).toBe("Only a sent invoice with no payment can get a new due date.");

    const v = await issued(t);
    const voided = (await billingAction(t.store, OWNER, "POST", v.id, "void", { revision: v.revision })) as Invoice;
    expect((await refusal(change(t, voided, { dueDate: "2027-01-10" }))).status).toBe(409);
  });

  it("refuses when the invoice changed since it was read", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const e = await refusal(billingDueDate(t.deps, OWNER, i.id, { revision: i.revision - 1, dueDate: "2027-01-10" }, ORIGIN));
    expect(e.status).toBe(409);
  });

  it("is open to whoever may void it: a member for their own invoice, not for someone else's", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const member = inWorkspace({ id: "u2", email: "sam@example.com" });
    withMemberRole(t.store, member.id);
    expect((await refusal(change(t, i, { dueDate: "2027-01-10" }, member))).status).toBe(404);
  });

  it("before the database update (migration 290) says so and changes nothing", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const frozen: Store = {
      ...t.store,
      changeDueDate: async () => {
        throw new StoreError("An issued invoice cannot be changed.");
      },
    };
    const e = await refusal(billingDueDate({ ...t.deps, store: frozen }, OWNER, i.id, { revision: i.revision, dueDate: "2027-01-10" }, ORIGIN));
    expect(e.message).toBe(DUE_DATE_MISSING_MESSAGE);
    expect(e.status).toBe(503);
    expect((await t.store.getInvoice(WS, i.id))!.dueDate).toBe("2026-12-20");
  });

  it("the store still never changes anything else on an issued invoice", async () => {
    const t = mailSetup();
    const i = await issued(t);
    await expect(t.store.setInvoiceState(WS, i.id, i.revision, { invoiceHash: "f".repeat(64) }, { at: "", type: "x", actor: "" })).rejects.toThrow("An issued invoice cannot be changed.");
  });

  it("the client's page shows the new date and serves the new PDF", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const { invoice: out } = await change(t, i, { dueDate: "2027-01-10" });
    const now = (await t.store.getInvoice(WS, i.id))!;
    expect(now.dueDate).toBe("2027-01-10");
    expect(Buffer.from(await artifactBytes(t.store, now)).equals(Buffer.from(await t.store.getBlob(WS, out.invoiceHash!)))).toBe(true);
  });

  it("deleting the invoice later removes the earlier PDF too", async () => {
    const t = mailSetup();
    const i = await issued(t);
    await change(t, i, { dueDate: "2027-01-10" });
    await deleteInvoice(t.store, OWNER, i.id);
    await expect(t.store.getBlob(WS, i.invoiceHash!)).rejects.toThrow();
  });
});

describe("emailing the client the updated invoice", () => {
  it("with notify, sends the new PDF attached and says the new date", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const { invoice: out, emailed } = await change(t, i, { dueDate: "2027-01-10", notify: true });
    expect(emailed).toBe(true);
    const sent = emails(t);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual([TO]);
    expect(sent[0].subject).toBe(`Invoice ${i.number}: new due date`);
    expect(sent[0].text).toContain("The due date is now 10 Jan 2027.");
    expect(sent[0].text).toContain("The PDF is attached.");
    expect(sent[0].text).not.toContain("#billing=");
    expect(sent[0].attachments?.map((a) => a.filename)).toEqual([`${i.number}.pdf`]);
    const stored = await t.store.getBlob(WS, out.invoiceHash!);
    expect(Buffer.from(sent[0].attachments![0].content, "base64").equals(Buffer.from(stored))).toBe(true);
    expect(out.sentAt).toBeTruthy();
    expect(out.events.map((e) => e.type)).toContain("Invoice emailed");
  });

  it("with notify and no email address, refuses before anything changes", async () => {
    const t = mailSetup();
    const i = await issued(t, "");
    expect((await refusal(change(t, i, { dueDate: "2027-01-10", notify: true }))).message).toBe("This invoice has no customer email address, so it cannot be sent.");
    expect((await t.store.getInvoice(WS, i.id))!.dueDate).toBe("2026-12-20");
  });

  it("when the email cannot go, the date is still changed and the answer says the email was not sent", async () => {
    const t = mailSetup();
    const i = await issued(t);
    t.resend.status = 500;
    const out = await change(t, i, { dueDate: "2027-01-10", notify: true });
    expect(out.invoice.dueDate).toBe("2027-01-10");
    expect(out.emailed).toBe(false);
    expect(out.emailError).toBeTruthy();
  });

  it("needs the send permission only when it emails", () => {
    expect(actionOf("POST", ["billing", "x", "due-date"], {}, { notify: true })).toBe("action_send_invoice");
    expect(actionOf("POST", ["billing", "x", "due-date"], {}, { notify: false })).toBeNull();
  });

  it("goes through the invoice route", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const r = await route(
      { mail: t.deps } as never,
      { method: "POST", path: ["billing", i.id, "due-date"], query: {}, body: { revision: i.revision, dueDate: "2027-01-10" }, user: OWNER, origin: ORIGIN } as never,
    );
    expect(r.status).toBe(200);
    expect((r as { json: { invoice: Invoice } }).json.invoice.dueDate).toBe("2027-01-10");
  });
});

describe("the reminders follow the new date", () => {
  it("the old date's reminder does not stop the new date's", async () => {
    const t = mailSetup();
    const i = await issued(t);
    await billingSend(t.deps, OWNER, i.id, "send", { autoReminders: true }, ORIGIN);
    t.resend.calls.length = 0;

    // 18 Dec: the reminder 2 days before 20 Dec goes.
    at("2026-12-18T09:00:00Z");
    await runOps(t.deps);
    expect(emails(t).map((e) => e.subject)).toEqual([`Reminder: invoice ${i.number} is due on 20 December 2026`]);

    at("2026-12-19T10:00:00Z");
    const now = (await t.store.getInvoice(WS, i.id))!;
    await change(t, now, { dueDate: "2027-01-10" });
    expect(t.store.reminderPlans()[0]).toMatchObject({ invoiceId: i.id, active: true, dueDate: "2027-01-10" });
    expect((await invoiceReminders(t.deps, OWNER, i.id)).lines.map((l) => l.text)).toEqual(["Reminder planned for 8 Jan 2027", "Reminder planned for 10 Jan 2027"]);

    // Nothing on the old date.
    at("2026-12-20T09:00:00Z");
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(1);

    // Both reminders of the new date go.
    at("2027-01-08T09:00:00Z");
    await runOps(t.deps);
    at("2027-01-10T09:00:00Z");
    await runOps(t.deps);
    expect(emails(t).map((e) => e.subject)).toEqual([
      `Reminder: invoice ${i.number} is due on 20 December 2026`,
      `Reminder: invoice ${i.number} is due on 10 January 2027`,
      `Reminder: invoice ${i.number} is due today`,
    ]);
    expect(emails(t)[2].text).toContain("(10 January 2027)");
  });

  it("an invoice whose date never changed keeps its reminders as they were", async () => {
    const t = mailSetup();
    const i = await issued(t);
    await billingSend(t.deps, OWNER, i.id, "send", { autoReminders: true }, ORIGIN);
    t.resend.calls.length = 0;
    at("2026-12-18T09:00:00Z");
    await runOps(t.deps);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(1);
    expect(t.store.reminderRows().map((r) => r.recipientKey)).toEqual([TO]);
  });
});

describe("change and send again: a copy of the invoice", () => {
  it("makes a new draft with the same client, person, lines and amounts, and its own number", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const voided = (await billingAction(t.store, OWNER, "POST", i.id, "void", { revision: i.revision })) as Invoice;
    const copy = (await billingAction(t.store, OWNER, "POST", voided.id, "copy", {})) as Invoice;
    expect(copy.id).not.toBe(i.id);
    expect(copy.status).toBe("Draft");
    expect(copy.number).not.toBe(i.number);
    expect(copy.clientId).toBe(i.clientId);
    expect(copy.customer).toEqual(i.customer);
    expect(copy.lines).toEqual(i.lines);
    expect([copy.currency, copy.taxBps, copy.subtotalMinor, copy.taxMinor, copy.totalMinor]).toEqual([i.currency, i.taxBps, i.subtotalMinor, i.taxMinor, i.totalMinor]);
    expect(copy.notes).toBe(i.notes);
    expect(copy.issueDate).toBe("2026-12-01");
    expect(copy.dueDate).toBe("2026-12-20");
    expect(copy.invoiceHash).toBeFalsy();
    expect(copy.payments).toEqual([]);
    expect(copy.events.map((e) => e.type)).toEqual([`Draft created from ${i.number}`]);
    // The first invoice stays as it was: voided, its record kept.
    expect((await t.store.getInvoice(WS, i.id))!.status).toBe("Voided");
  });

  it("a due date already past moves to the client's payment terms from today", async () => {
    const t = mailSetup();
    const i = await issued(t);
    at("2027-01-05T10:00:00Z");
    const copy = (await billingAction(t.store, OWNER, "POST", i.id, "copy", {})) as Invoice;
    expect(copy.issueDate).toBe("2027-01-05");
    expect(copy.dueDate).toBe("2027-02-04");
  });

  it("can then be edited and sent like any draft", async () => {
    const t = mailSetup();
    const i = await issued(t);
    const copy = (await billingAction(t.store, OWNER, "POST", i.id, "copy", {})) as Invoice;
    const saved = (await billingAction(t.store, OWNER, "POST", copy.id, "save", {
      revision: copy.revision,
      currency: "GBP",
      issueDate: copy.issueDate,
      dueDate: copy.dueDate,
      lines: [{ description: "Personal training, 12 sessions", quantity: "1", rate: "300.00" }],
      taxPercent: "0",
    })) as Invoice;
    expect(saved.totalMinor).toBe(30000);
  });
});

describe("migration 290", () => {
  const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/290_invoice_due_date.sql"), "utf8");
  const code = sql.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");

  it("can be run twice and does nothing before 184", () => {
    expect(code).toContain("create or replace function public.sr_invoices_freeze()");
    expect(code).toContain("drop trigger if exists sr_invoices_freeze on public.sr_invoices");
    expect(code).toContain("to_regclass('public.sr_invoices') is null");
  });

  it("frees the due date only on an issued invoice with no payment, with a new PDF, not before the invoice date", () => {
    const rule = code.slice(code.indexOf("v_new_due := "), code.indexOf("if v_new_due then"));
    expect(rule).toContain("old.status = 'Issued' and new.status = 'Issued'");
    expect(rule).toContain("not exists (select 1 from public.sr_payments p where p.invoice_id = old.id)");
    expect(rule).toContain("new.due_date >= old.issue_date");
    expect(rule).toContain("new.invoice_hash is not null");
    expect(code).toContain("v_free := array_append(v_free, 'due_date');");
    // Everything else stays as 184 has it.
    expect(code).toContain("raise exception 'The linked deal cannot change.'");
    expect(code.match(/raise exception 'An issued invoice cannot be changed\.'/g)).toHaveLength(2);
    expect(code).toContain("and not v_new_due then");
    expect(code).not.toMatch(/'(lines|total_minor|number|customer|tax_bps)'/);
  });
});
