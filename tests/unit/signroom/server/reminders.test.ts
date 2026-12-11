// @vitest-environment node
// Automatic reminders: to a signer who has not signed and to a client whose
// invoice is not marked paid, 2 days before the deadline and on the day. Sent
// by the 5-minute run, once each, only for a document somebody ticked them for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agreementAction } from "../../../../api/_signroom/agreements";
import { cancelAgreement, resendInvitations, sendAgreement } from "../../../../api/_signroom/agreementSend";
import { billingAction, billingSend } from "../../../../api/_signroom/billing";
import { AUTO_REMINDER } from "../../../../api/_signroom/jobs";
import {
  agreementReminders,
  invoiceReminders,
  REMINDER_ATTEMPTS,
  sendDueReminders,
  setAgreementReminders,
  setInvoiceReminders,
} from "../../../../api/_signroom/reminders";
import { actionOf, route } from "../../../../api/_signroom/router";
import { REMINDERS_MISSING_MESSAGE, setupSentence } from "../../../../api/_signroom/setupMessages";
import { acceptSignature } from "../../../../api/_signroom/signing";
import { CONSENT, type Agreement, type Invoice } from "../../../../api/_signroom/shared/types";
import { runOps } from "../../../../api/_signroom/worker";
import type { SpendResult } from "../../../../api/_signroom/host/rateLimit";
import { MAIL_TOOL } from "../../../../api/_signroom/mail";
import { madeDraft, mailSetup, newClient, ORIGIN, OWNER } from "./agreementFixtures";
import { companyClient, WS } from "./helpers";

type Setup = ReturnType<typeof mailSetup>;
type Sent = { to: string[]; subject: string; text: string; html?: string; attachments?: { filename: string }[] };

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  // Only the clock is faked: the tests move through the days before a deadline.
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-01T10:00:00Z");
});
afterEach(() => {
  logged.mockRestore();
  vi.useRealTimers();
});

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const emails = (t: Setup): Sent[] => t.resend.calls.map((c) => JSON.parse(String(c.init.body)) as Sent);
const reminders = (t: Setup) => emails(t).filter((e) => e.subject.startsWith("Reminder:"));
const rows = (t: Setup) => t.store.reminderRows().map(({ kind, recipient, status, reason, attempts }) => ({ kind, recipient, status, reason, attempts }));
const lines = (v: { lines: { text: string }[] }) => v.lines.map((l) => l.text);

const DEADLINE = "2026-12-14";
const BEFORE_MORNING = "2026-12-12T09:00:00Z";
const DUE_MORNING = "2026-12-14T09:00:00Z";

// ------------------------------------------------------------------ agreements

/** An agreement for Harbour Dental, sent now with `body` (the tick is `autoReminders`). The repeat reminder is off unless `patch` sets it. */
async function sentAgreement(t: Setup, patch: Partial<Agreement> = {}, body: Record<string, unknown> = { autoReminders: true }, recipients = 1) {
  const client = await newClient(t.store, OWNER, "Harbour Dental");
  const draft = await madeDraft(t.deps, client.id, { recipients });
  const saved = (await agreementAction(t.store, OWNER, draft.id, "save", { ...draft, deadline: DEADLINE, reminderDays: 0, ...patch })) as Agreement;
  const a = await sendAgreement(t.deps, OWNER, saved.id, { revision: saved.revision, eligible: true, idempotencyKey: "send-" + saved.id, ...body }, ORIGIN);
  t.resend.calls.length = 0;
  const row = async () => (await t.store.getAgreement(a.workspaceId, a.id))!;
  return { a, row };
}

/** One signer signs, the way the guest page does it. */
async function sign(t: Setup, a: Agreement, n: number) {
  const row = (await t.store.getAgreement(a.workspaceId, a.id))!;
  const p = row.participants[n];
  const { participant } = acceptSignature(row, p.id, { consent: true, consentVersion: CONSENT.version, sourceHash: row.frozen!.sourceHash, signature: "Signed " + p.name, values: {} }, new Date().toISOString());
  await t.store.updateAgreement(row.workspaceId, row.id, row.rowVersion, { participants: row.participants.map((x) => (x.id === p.id ? participant : x)) });
}

describe("agreement not signed", () => {
  it("sends one reminder 2 days before the deadline and one on the day, each once", async () => {
    const t = mailSetup();
    const { a, row } = await sentAgreement(t);
    const eventsBefore = (await row()).events.length;
    const firstLink = (await t.store.listSignTokens(a.id)).find((x) => !x.revoked)!;

    at("2026-12-12T08:55:00Z");
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(0);

    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(1);
    const first = reminders(t)[0];
    expect(first.to).toEqual(["signer-1@example.test"]);
    expect(first.subject).toBe(`Reminder: please sign ${a.title} by 14 December 2026`);
    expect(first.text).toContain("This is a short reminder from Acme Studio.");
    expect(first.text).toContain("Please sign it by 14 December 2026.");
    expect(first.text).toContain(ORIGIN + "/sign#access=");
    expect(rows(t)).toEqual([{ kind: "before", recipient: "signer-1@example.test", status: "sent", reason: undefined, attempts: 1 }]);

    // The link they were first sent still works, and nothing is written into the signing record.
    expect((await t.store.getSignToken(firstLink.id))!.revoked).toBe(false);
    expect((await row()).events).toHaveLength(eventsBefore);
    expect((await row()).participants[0].version).toBe(a.participants[0].version);
    expect((await t.store.listAgreementDeliveries(a.id)).filter((d) => d.purpose === AUTO_REMINDER)).toHaveLength(1);

    // Later runs the same day, and the day between, send nothing more.
    at("2026-12-12T09:05:00Z");
    await runOps(t.deps);
    at("2026-12-13T09:00:00Z");
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(1);

    at(DUE_MORNING);
    await runOps(t.deps);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(2);
    expect(reminders(t)[1].text).toContain("Today (14 December 2026) is the last day to sign");
    expect(rows(t).map((r) => [r.kind, r.status])).toEqual([["before", "sent"], ["due", "sent"]]);
    expect((await row()).events).toHaveLength(eventsBefore);
  });

  it("two runs at the same moment send it once", async () => {
    const t = mailSetup();
    await sentAgreement(t);
    at(BEFORE_MORNING);
    await Promise.all([sendDueReminders(t.deps), sendDueReminders(t.deps), sendDueReminders(t.deps)]);
    expect(t.store.reminderRows()).toHaveLength(1);
    expect(t.store.jobs().filter((j) => j.purpose === AUTO_REMINDER)).toHaveLength(1);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(1);
  });

  it("sends nothing when the tick was off, or left out", async () => {
    for (const body of [{ autoReminders: false }, {}]) {
      const t = mailSetup();
      await sentAgreement(t, {}, body);
      expect(t.store.reminderPlans()).toHaveLength(0);
      at(BEFORE_MORNING);
      await runOps(t.deps);
      at(DUE_MORNING);
      await runOps(t.deps);
      expect(emails(t)).toHaveLength(0);
    }
  });

  it("refuses a tick that is not yes or no", async () => {
    const t = mailSetup();
    await expect(sentAgreement(t, {}, { autoReminders: "yes" })).rejects.toThrow();
  });

  it("plans nothing for an agreement with no deadline", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t, { deadline: "" });
    expect(t.store.reminderPlans()).toHaveLength(0);
    const view = await agreementReminders(t.deps, OWNER, a.id);
    expect(view).toMatchObject({ on: false, lines: [], canStart: false });
    expect(view.note).toBe("This agreement has no deadline, so no deadline reminders are sent.");
  });

  it("plans nothing for a document that needs no signature: it goes as a PDF only", async () => {
    const t = mailSetup();
    const client = await newClient(t.store, OWNER, "Northwind Studio");
    const draft = await madeDraft(t.deps, client.id);
    const saved = (await agreementAction(t.store, OWNER, draft.id, "save", { ...draft, needsSignature: false, clearFields: true })) as Agreement;
    const ready = (await import("../../../../api/_signroom/agreementDocument")).prepareAgreement;
    const prepared = await ready(t.store, OWNER, saved.id, { revision: saved.revision });
    const a = await sendAgreement(t.deps, OWNER, prepared.id, { revision: prepared.revision, idempotencyKey: "read-" + prepared.id, autoReminders: true }, ORIGIN);
    expect(a.needsSignature).toBe(false);
    expect(t.store.reminderPlans()).toHaveLength(0);
    await expect(setAgreementReminders(t.deps, OWNER, a.id, { on: true })).rejects.toThrow("Reminders are only for an agreement that is waiting for signatures.");
    const view = await agreementReminders(t.deps, OWNER, a.id);
    expect(view.note).toBe("No signature is needed, so no reminders are sent.");
    expect(view.canStart).toBe(false);
  });

  it("only writes to signers who have not signed, and not to one still waiting for their turn", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t, {}, { autoReminders: true }, 3);
    await sign(t, a, 0);
    // The third signer was never invited (as in a signing order).
    const row = (await t.store.getAgreement(a.workspaceId, a.id))!;
    await t.store.updateAgreement(row.workspaceId, row.id, row.rowVersion, { participants: row.participants.map((p, n) => (n === 2 ? { ...p, progress: "waiting" as const } : p)) });
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(reminders(t).map((e) => e.to[0])).toEqual(["signer-2@example.test"]);
  });

  it("does not send to someone who signs between the queue and the send", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t, {}, { autoReminders: true }, 2);
    at(BEFORE_MORNING);
    await sendDueReminders(t.deps);
    await sign(t, a, 0);
    await runOps(t.deps);
    expect(reminders(t).map((e) => e.to[0])).toEqual(["signer-2@example.test"]);
    expect(rows(t).find((r) => r.recipient === "signer-1@example.test")).toMatchObject({ status: "skipped", reason: "stopped" });
  });

  it("sends nothing once the agreement is cancelled or expired", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    await cancelAgreement(t.deps, OWNER, a.id, { reason: "No longer needed" });
    t.resend.calls.length = 0;
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(0);
    expect((await agreementReminders(t.deps, OWNER, a.id)).note).toBe("The agreement is cancelled, so no more reminders are sent.");

    const u = mailSetup();
    await sentAgreement(u);
    at("2026-12-15T09:00:00Z");
    await runOps(u.deps);
    expect(reminders(u)).toHaveLength(0);
  });

  it("leaves out the first reminder when the deadline is less than 2 days away at the send", async () => {
    const t = mailSetup();
    at("2026-12-13T08:00:00Z");
    const { a } = await sentAgreement(t);
    expect(lines(await agreementReminders(t.deps, OWNER, a.id))).toEqual([
      "No reminder 2 days before: it was sent too close to the deadline",
      "Reminder planned for 14 Dec",
    ]);
    at("2026-12-13T20:00:00Z");
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(0);
    at(DUE_MORNING);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(1);
    expect(rows(t).map((r) => r.kind)).toEqual(["due"]);
  });

  it("never sends a reminder within 12 hours of the send", async () => {
    const t = mailSetup();
    at("2026-12-13T23:00:00Z");
    await sentAgreement(t);
    at("2026-12-14T10:55:00Z");
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(0);
    at("2026-12-14T11:00:00Z");
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(1);
  });

  it("goes by the workspace's time zone when one is stored, otherwise UTC", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    expect((await agreementReminders(t.deps, OWNER, a.id)).note).toContain("(time zone: UTC)");
    await t.store.saveCrmEmailSettings(WS, { defaultMailbox: null, signature: "", dailyLimit: 200, hoursOn: false, timeZone: "America/New_York", days: [1, 2, 3, 4, 5], startHour: 9, endHour: 17 });
    expect((await agreementReminders(t.deps, OWNER, a.id)).note).toContain("(time zone: America/New_York)");
    at("2026-12-12T13:55:00Z");
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(0);
    at("2026-12-12T14:00:00Z");
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(1);
    expect(lines(await agreementReminders(t.deps, OWNER, a.id))[0]).toBe("Reminder sent 12 Dec, 09:00 to signer-1@example.test");
  });

  it("leaves out an address on the do-not-email list, and a person who asked to be deleted, and says why", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t, {}, { autoReminders: true }, 2);
    t.store.suppressEmail(WS, "Signer-1@example.test");
    t.store.eraseEmail(WS, "signer-2@example.test");
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(0);
    expect(rows(t).map((r) => [r.status, r.reason])).toEqual([["skipped", "list"], ["skipped", "erased"]]);
    expect(lines(await agreementReminders(t.deps, OWNER, a.id)).slice(0, 2)).toEqual([
      "Reminder not sent to signer-1@example.test: the address is on the do-not-email list",
      "Reminder not sent to signer-2@example.test: this person asked to be deleted (do-not-contact)",
    ]);
    // Left out is final for that reminder: taking the address off the list later does not send it late.
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(0);
  });

  it("is skipped when a reminder was sent by hand in the last 24 hours; the manual one does not cancel the next", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    at("2026-12-11T15:00:00Z");
    await resendInvitations(t.deps, OWNER, a.id, ORIGIN);
    t.resend.calls.length = 0;
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(0);
    expect(rows(t)).toMatchObject([{ kind: "before", status: "skipped", reason: "manual" }]);
    expect(lines(await agreementReminders(t.deps, OWNER, a.id))[0]).toBe("Reminder not sent to signer-1@example.test: a reminder was sent by hand less than 24 hours before");
    at(DUE_MORNING);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(1);
  });

  it("a send that is cut off is shown as failed and never sent again", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    t.resend.status = 500;
    at(BEFORE_MORNING);
    await runOps(t.deps);
    t.resend.status = 200;
    const tried = t.resend.calls.length;
    at("2026-12-12T09:05:00Z");
    await runOps(t.deps);
    at("2026-12-12T12:00:00Z");
    await runOps(t.deps);
    expect(t.resend.calls).toHaveLength(tried);
    expect(rows(t)).toMatchObject([{ kind: "before", status: "failed", reason: "unclear" }]);
    expect(lines(await agreementReminders(t.deps, OWNER, a.id))[0]).toContain("may not have arrived");
  });

  it("a send refused by a limit is tried again by the job runner, then goes", async () => {
    const t = mailSetup();
    await sentAgreement(t);
    const spend = t.deps.spend!;
    t.deps.spend = async (sb, tool, key, limit, window): Promise<SpendResult> => (tool === MAIL_TOOL ? { ok: false, minutesLeft: 1 } : spend(sb, tool, key, limit, window));
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(0);
    expect(rows(t)).toMatchObject([{ status: "queued" }]);
    t.deps.spend = spend;
    at("2026-12-12T09:05:00Z");
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(1);
    expect(rows(t)).toMatchObject([{ status: "sent" }]);
  });

  it("'Stop reminders' on the agreement's page stops them, and they can be switched on again", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    const before = await agreementReminders(t.deps, OWNER, a.id);
    expect(before).toMatchObject({ ready: true, on: true, canStop: true, canStart: false, hasDeadline: true });
    expect(lines(before)).toEqual(["Reminder planned for 12 Dec", "Reminder planned for 14 Dec"]);

    const stopped = await setAgreementReminders(t.deps, OWNER, a.id, { on: false });
    expect(stopped).toMatchObject({ on: false, canStop: false, canStart: true, lines: [], note: "Reminders are stopped for this agreement." });
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(0);

    const again = await setAgreementReminders(t.deps, OWNER, a.id, { on: true });
    expect(again.on).toBe(true);
    expect(lines(again)).toEqual(["Reminder planned for today", "Reminder planned for 14 Dec"]);
    await runOps(t.deps);
    expect(reminders(t)).toHaveLength(1);
  });

  it("an agreement sent before this was built gets none until somebody switches them on", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t, {}, {});
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(0);
    const view = await agreementReminders(t.deps, OWNER, a.id);
    expect(view).toMatchObject({ on: false, canStart: true, canStop: false, note: "Automatic reminders are off for this agreement." });
  });

  it("the older repeat reminder keeps a day away from a deadline reminder, and stops with 'Stop reminders'", async () => {
    const t = mailSetup();
    const { a, row } = await sentAgreement(t, { reminderDays: 3 });
    expect((await agreementReminders(t.deps, OWNER, a.id)).repeatDays).toBe(3);
    // Well before the deadline it goes as it always did.
    at("2026-12-05T10:00:00Z");
    await runOps(t.deps);
    expect(emails(t).map((e) => e.subject)).toEqual(["Please sign: " + a.title]);
    // Due again on the 8th and the 11th; on the 12th only the deadline reminder goes.
    at("2026-12-08T10:01:00Z");
    await runOps(t.deps);
    at("2026-12-11T10:02:00Z");
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(2);
    at("2026-12-12T09:00:00Z");
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(3);
    expect(reminders(t)).toHaveLength(1);
    at("2026-12-13T12:00:00Z");
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(3);

    // Stopped on the page: no repeat reminder either.
    const u = mailSetup();
    at("2026-12-01T10:00:00Z");
    const other = await sentAgreement(u, { reminderDays: 1, deadline: "" }, {});
    expect(await agreementReminders(u.deps, OWNER, other.a.id)).toMatchObject({ repeatDays: 1, canStop: true, hasDeadline: false });
    expect(await setAgreementReminders(u.deps, OWNER, other.a.id, { on: false })).toMatchObject({ repeatDays: 0, canStop: false, canStart: true });
    at("2026-12-03T10:00:00Z");
    await runOps(u.deps);
    expect(emails(u)).toHaveLength(0);
    expect((await other.row()).events.some((e) => e.type === "Automatic reminders queued")).toBe(false);
    void row;
  });

  it("before the database file is run: the send works, nothing is sent, and the page says it is not ready", async () => {
    const t = mailSetup();
    t.store.setRemindersMissing(true);
    const { a } = await sentAgreement(t);
    expect(a.status).toBe("Awaiting signatures");
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(0);
    expect(logged).not.toHaveBeenCalled();
    expect(await agreementReminders(t.deps, OWNER, a.id)).toMatchObject({ ready: false, on: false, lines: [], canStart: false, canStop: false, note: "" });
    const out = await route({ mail: t.deps }, { method: "POST", path: ["agreements", a.id, "reminders"], query: {}, body: { on: true }, user: OWNER, origin: ORIGIN });
    expect(out).toEqual({ status: 503, json: { error: REMINDERS_MISSING_MESSAGE } });
    expect(setupSentence("Could not find the 'auto_reminders' column of 'sr_workspaces' in the schema cache")).toBe(REMINDERS_MISSING_MESSAGE);
  });
});

// ------------------------------------------------------------------ invoices

/** An issued invoice of £100 for Harbour Dental, due on the deadline. */
async function issuedInvoice(t: Setup): Promise<Invoice> {
  const client = await companyClient(t.store, OWNER, "Harbour Dental", "elena.rossi@harbourdental.example");
  const d = (await billingAction(t.store, OWNER, "POST", undefined, undefined, { clientId: client.id })) as Invoice;
  const s = (await billingAction(t.store, OWNER, "POST", d.id, "save", {
    revision: d.revision,
    currency: "GBP",
    issueDate: d.issueDate,
    dueDate: DEADLINE,
    lines: [{ description: "Website care plan", quantity: "1", rate: "100.00" }],
    taxPercent: "0",
  })) as Invoice;
  return (await billingAction(t.store, OWNER, "POST", s.id, "issue", { revision: s.revision })) as Invoice;
}

/** The invoice, emailed to the client now with `body`. */
async function sentInvoice(t: Setup, body: Record<string, unknown> = { autoReminders: true }): Promise<Invoice> {
  const i = await issuedInvoice(t);
  const out = await billingSend(t.deps, OWNER, i.id, "send", body, ORIGIN);
  t.resend.calls.length = 0;
  return out;
}

const TO = "elena.rossi@harbourdental.example";

describe("invoice not paid", () => {
  it("sends one reminder 2 days before the due date and one on the day, with the amount still open and the PDF", async () => {
    const t = mailSetup();
    const i = await sentInvoice(t);
    expect(lines(await invoiceReminders(t.deps, OWNER, i.id))).toEqual(["Reminder planned for 12 Dec", "Reminder planned for 14 Dec"]);

    at("2026-12-12T08:59:00Z");
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(0);

    at(BEFORE_MORNING);
    await runOps(t.deps);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(1);
    const first = emails(t)[0];
    expect(first.to).toEqual([TO]);
    expect(first.subject).toBe(`Reminder: invoice ${i.number} is due on 14 December 2026`);
    expect(first.text).toContain("This is a short reminder from Acme Studio.");
    expect(first.text).toContain(`Invoice ${i.number} is due on 14 December 2026.`);
    expect(first.text).toMatch(/Amount still to pay: GBP\s100\.00\./);
    expect(first.text).toContain("The invoice is attached as a PDF.");
    expect(first.attachments?.map((x) => x.filename)).toEqual([`${i.number}.pdf`]);
    expect(first.text).not.toContain("#billing=");

    // A part payment in between: the second reminder shows what is still open.
    const now = (await t.store.getInvoice(WS, i.id))!;
    await billingAction(t.store, OWNER, "POST", i.id, "payment", { revision: now.revision, amount: "40.00", paidOn: "2026-12-12" });
    at(DUE_MORNING);
    await runOps(t.deps);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(2);
    expect(emails(t)[1].subject).toBe(`Reminder: invoice ${i.number} is due today`);
    expect(emails(t)[1].text).toMatch(/Amount still to pay: GBP\s60\.00\./);
    expect(lines(await invoiceReminders(t.deps, OWNER, i.id))).toEqual([`Reminder sent 12 Dec, 09:00 to ${TO}`, `Reminder sent 14 Dec, 09:00 to ${TO}`]);
    // The invoice itself is not touched: no new line in its history, the same revision as after the payment.
    const after = (await t.store.getInvoice(WS, i.id))!;
    expect(after.events.map((e) => e.type).filter((type) => /remind/i.test(type))).toEqual([]);
    expect((await t.store.listDocumentDeliveries(WS, { invoiceId: i.id }, 10)).filter((d) => d.purpose === AUTO_REMINDER)).toHaveLength(2);
  });

  it("goes with a private link when the invoice went with one", async () => {
    const t = mailSetup();
    const i = await sentInvoice(t, { autoReminders: true, attachPdf: false, includeLink: true });
    expect(t.store.reminderPlans()[0]).toMatchObject({ invoiceId: i.id, attachPdf: false, includeLink: true, linkOrigin: ORIGIN });
    at(BEFORE_MORNING);
    await runOps(t.deps);
    const sent = emails(t)[0];
    expect(sent.attachments).toBeUndefined();
    expect(sent.text).toContain(ORIGIN + "/invoice#billing=");
    expect(sent.text).not.toContain("attached");
  });

  it("two runs at the same moment send it once", async () => {
    const t = mailSetup();
    await sentInvoice(t);
    at(BEFORE_MORNING);
    await Promise.all([sendDueReminders(t.deps), sendDueReminders(t.deps), sendDueReminders(t.deps)]);
    expect(emails(t)).toHaveLength(1);
    expect(t.store.reminderRows()).toHaveLength(1);
  });

  it("sends nothing for an invoice that is paid, voided, or was sent without the tick", async () => {
    const paid = mailSetup();
    const i = await sentInvoice(paid);
    await billingAction(paid.store, OWNER, "POST", i.id, "payment", { revision: (await paid.store.getInvoice(WS, i.id))!.revision, amount: "100.00", paidOn: "2026-12-01" });
    at(BEFORE_MORNING);
    await runOps(paid.deps);
    expect(emails(paid)).toHaveLength(0);
    expect(await invoiceReminders(paid.deps, OWNER, i.id)).toMatchObject({ lines: [], canStop: false, canStart: false, note: "The invoice is paid, so no more reminders are sent." });

    at("2026-12-01T10:00:00Z");
    const voided = mailSetup();
    const v = await sentInvoice(voided);
    await billingAction(voided.store, OWNER, "POST", v.id, "void", { revision: (await voided.store.getInvoice(WS, v.id))!.revision });
    at(BEFORE_MORNING);
    await runOps(voided.deps);
    expect(emails(voided)).toHaveLength(0);

    for (const body of [{ autoReminders: false }, {}]) {
      at("2026-12-01T10:00:00Z");
      const off = mailSetup();
      const o = await sentInvoice(off, body);
      expect(off.store.reminderPlans()).toHaveLength(0);
      at(BEFORE_MORNING);
      await runOps(off.deps);
      at(DUE_MORNING);
      await runOps(off.deps);
      expect(emails(off)).toHaveLength(0);
      expect((await invoiceReminders(off.deps, OWNER, o.id)).note).toBe("Automatic reminders are off for this invoice.");
    }
  });

  it("an issued invoice that was never sent to the client gets none, and they cannot be switched on", async () => {
    const t = mailSetup();
    const i = await issuedInvoice(t);
    await expect(setInvoiceReminders(t.deps, OWNER, i.id, { on: true }, ORIGIN)).rejects.toThrow("Reminders are only for an invoice that was sent and is not paid yet.");
    expect(await invoiceReminders(t.deps, OWNER, i.id)).toMatchObject({ canStart: false, note: "Reminders start once the invoice is sent to the client." });
  });

  it("sending it again without a choice keeps the reminders; unticking stops them", async () => {
    const t = mailSetup();
    const i = await sentInvoice(t);
    at("2026-12-03T10:00:00Z");
    await billingSend(t.deps, OWNER, i.id, "send", {}, ORIGIN);
    expect(t.store.reminderPlans()).toMatchObject([{ active: true }]);
    at("2026-12-04T10:00:00Z");
    await billingSend(t.deps, OWNER, i.id, "send", { autoReminders: false }, ORIGIN);
    expect(t.store.reminderPlans()).toMatchObject([{ active: false }]);
    await expect(billingSend(t.deps, OWNER, i.id, "send", { autoReminders: "on" }, ORIGIN)).rejects.toThrow();
  });

  it("a send refused before it started is tried again on later runs, a few times, then given up and shown", async () => {
    const t = mailSetup();
    const i = await sentInvoice(t);
    const spend = t.deps.spend!;
    const refuse = async (): Promise<SpendResult> => ({ ok: false, minutesLeft: 1 });
    t.deps.spend = refuse;
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(0);
    expect(rows(t)).toMatchObject([{ status: "failed", reason: "refused", attempts: 1 }]);
    expect(lines(await invoiceReminders(t.deps, OWNER, i.id))[0]).toBe(`Reminder to ${TO} not sent yet: we will try again`);

    // The next run gets through: one email, not two.
    t.deps.spend = spend;
    at("2026-12-12T09:05:00Z");
    await runOps(t.deps);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(1);
    expect(rows(t)).toMatchObject([{ status: "sent", attempts: 2 }]);

    // Refused every time: given up after the limit.
    t.deps.spend = refuse;
    at(DUE_MORNING);
    for (let n = 0; n < REMINDER_ATTEMPTS + 2; n++) await runOps(t.deps);
    expect(emails(t)).toHaveLength(1);
    expect(rows(t)[1]).toMatchObject({ kind: "due", status: "failed", attempts: REMINDER_ATTEMPTS });
    expect(lines(await invoiceReminders(t.deps, OWNER, i.id))[1]).toBe(`Reminder not sent: the email to ${TO} could not be sent`);
  });

  it("a send that is cut off is never sent again", async () => {
    const t = mailSetup();
    await sentInvoice(t);
    t.resend.status = 500;
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(t.resend.calls).toHaveLength(1);
    t.resend.status = 200;
    at("2026-12-12T09:05:00Z");
    await runOps(t.deps);
    expect(t.resend.calls).toHaveLength(1);
    expect(rows(t)).toMatchObject([{ status: "failed", reason: "unclear", attempts: 1 }]);
  });

  it("leaves out an address on the do-not-email list", async () => {
    const t = mailSetup();
    const i = await sentInvoice(t);
    t.store.suppressEmail(WS, TO);
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(0);
    expect(lines(await invoiceReminders(t.deps, OWNER, i.id))[0]).toBe(`Reminder not sent to ${TO}: the address is on the do-not-email list`);
  });

  it("is skipped when the invoice was sent again by hand in the last 24 hours", async () => {
    const t = mailSetup();
    const i = await sentInvoice(t);
    at("2026-12-11T12:00:00Z");
    await billingSend(t.deps, OWNER, i.id, "send", {}, ORIGIN);
    t.resend.calls.length = 0;
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(0);
    expect(rows(t)).toMatchObject([{ kind: "before", status: "skipped", reason: "manual" }]);
    at(DUE_MORNING);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(1);
  });

  it("the switch on the invoice's page: stop, and start again", async () => {
    const t = mailSetup();
    const i = await sentInvoice(t, {});
    expect(await invoiceReminders(t.deps, OWNER, i.id)).toMatchObject({ on: false, canStart: true, canStop: false });
    const on = await setInvoiceReminders(t.deps, OWNER, i.id, { on: true }, ORIGIN);
    expect(on).toMatchObject({ on: true, canStop: true, canStart: false });
    expect(on.note).toBe("One reminder goes 2 days before the due date and one on the day, in the morning (time zone: UTC), unless it is marked paid first.");
    expect(t.store.reminderPlans()[0]).toMatchObject({ attachPdf: true, includeLink: false });
    const off = await setInvoiceReminders(t.deps, OWNER, i.id, { on: false }, ORIGIN);
    expect(off).toMatchObject({ on: false, canStart: true, note: "Reminders are stopped for this invoice." });
    at(BEFORE_MORNING);
    await runOps(t.deps);
    expect(emails(t)).toHaveLength(0);
    await expect(setInvoiceReminders(t.deps, OWNER, i.id, { on: "yes" }, ORIGIN)).rejects.toThrow("Choose on or off.");
  });

  it("starts at most a small batch in one run; the rest go on the next", async () => {
    const t = mailSetup();
    const first = await sentInvoice(t);
    // Many invoices due the same day, switched on straight in the store.
    for (let n = 0; n < 24; n++) {
      const copy = await issuedInvoice(t);
      await t.store.setInvoiceState(WS, copy.id, copy.revision, { sentAt: new Date().toISOString() }, { at: new Date().toISOString(), type: "Invoice emailed", actor: OWNER.email });
      await t.store.saveReminderPlan({ workspaceId: WS, invoiceId: copy.id, active: true, dueDate: DEADLINE, attachPdf: true, includeLink: false, changedBy: OWNER.email });
    }
    void first;
    at(BEFORE_MORNING);
    expect((await sendDueReminders(t.deps)).started).toBe(20);
    expect(emails(t)).toHaveLength(20);
    expect((await sendDueReminders(t.deps)).started).toBe(5);
    expect((await sendDueReminders(t.deps)).started).toBe(0);
    expect(emails(t)).toHaveLength(25);
  }, 60_000);
});

describe("who may switch reminders on", () => {
  it("switching on counts as sending; switching off and reading do not", () => {
    expect(actionOf("POST", ["agreements", "x", "reminders"], {}, { on: true })).toBe("action_send_agreement");
    expect(actionOf("POST", ["agreements", "x", "reminders"], {}, { on: false })).toBeNull();
    expect(actionOf("GET", ["agreements", "x", "reminders"], {}, {})).toBeNull();
    expect(actionOf("POST", ["billing", "x", "reminders"], {}, { on: true })).toBe("action_send_invoice");
    expect(actionOf("POST", ["billing", "x", "reminders"], {}, { on: false })).toBeNull();
  });

  it("is refused for a person the owner closed sending for", async () => {
    const t = mailSetup();
    const i = await sentInvoice(t, {});
    t.store.closeParts(WS, OWNER.id, ["action_send_invoice"]);
    const refused = await route({ mail: t.deps }, { method: "POST", path: ["billing", i.id, "reminders"], query: {}, body: { on: true }, user: OWNER, origin: ORIGIN });
    expect(refused.status).toBe(403);
    const read = await route({ mail: t.deps }, { method: "GET", path: ["billing", i.id, "reminders"], query: {}, body: {}, user: OWNER, origin: ORIGIN });
    expect(read.status).toBe(200);
    expect(read.json).toMatchObject({ ready: true, on: false });
  });

  it("is not there for someone outside the workspace", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    const stranger = { id: "u9", email: "tom.okafor@northwind.example", workspaceId: WS };
    const out = await route({ mail: t.deps }, { method: "GET", path: ["agreements", a.id, "reminders"], query: {}, body: {}, user: stranger, origin: ORIGIN });
    expect(out.status).toBe(403);
  });
});

describe("the workspace's choice for new documents", () => {
  it("is on unless switched off in the document settings, and the session says whether reminders are set up", async () => {
    const t = mailSetup();
    const session = async () => (await route({ mail: t.deps }, { method: "GET", path: ["session"], query: {}, body: {}, user: OWNER, origin: ORIGIN })).json as { workspace: { autoReminders?: boolean; name: string }; remindersReady: boolean };
    const first = await session();
    expect(first.remindersReady).toBe(true);
    expect(first.workspace.autoReminders).toBeUndefined();
    const saved = await route({ mail: t.deps }, { method: "POST", path: ["workspaces", "settings"], query: {}, body: { name: first.workspace.name, autoReminders: false }, user: OWNER, origin: ORIGIN });
    expect(saved.status).toBe(200);
    expect((await session()).workspace.autoReminders).toBe(false);
    const bad = await route({ mail: t.deps }, { method: "POST", path: ["workspaces", "settings"], query: {}, body: { name: first.workspace.name, autoReminders: "no" }, user: OWNER, origin: ORIGIN });
    expect(bad).toEqual({ status: 400, json: { error: "Choose on or off for automatic reminders." } });
    t.store.setRemindersMissing(true);
    expect((await session()).remindersReady).toBe(false);
  });
});
