// @vitest-environment node
// The CRM's own mailboxes (CRM Settings -> Email): more than one per
// workspace, one of them the default ("Sends from"), and a "From" choice when
// an email is sent. Every CRM email carries the company's signature, and an
// email to a lead asks for its answer in the CRM mailbox it went from.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendMail } from "../../../../api/_signroom/mail";
import { currentWorkspace } from "../../../../api/_signroom/context";
import { DEFAULT_CRM_EMAIL_SETTINGS } from "../../../../api/_signroom/crmEmail";
import type { CrmMailboxRow } from "../../../../api/_signroom/crmEmailStore";
import type { Store } from "../../../../api/_signroom/store";
import { mailboxRow, mailSetup, withOAuth } from "./mailboxFixtures";
import { OWNER, WS } from "./helpers";

const EXTRA_ID = "5e000000-0000-4000-8000-000000000001";
const extraRow = (over: Partial<CrmMailboxRow> = {}): CrmMailboxRow => ({
  ...mailboxRow({ from_email: "sales@northwind.example", username: "sales@northwind.example" }, "app-password-2"),
  id: EXTRA_ID,
  created_at: "2026-11-01T09:00:00Z",
  ...over,
});

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => logged.mockRestore());

const wsOf = async (store: Store) => (await currentWorkspace(store, OWNER)).workspace;
const LEAD_MAIL = { to: "elena@northwind.example", subject: "Your website", text: "Hello Elena,\n\nThe plan.", purpose: "lead-email", lead: true };

function twoMailboxes() {
  const m = mailSetup({ mailbox: mailboxRow({ from_email: "sam@northwind.example", username: "sam@northwind.example" }) });
  m.store.seedCrmMailbox(extraRow());
  return m;
}

describe("more than one CRM mailbox", () => {
  it("sends from the mailbox the workspace already had while no default is chosen", async () => {
    const m = twoMailboxes();
    const out = await sendMail(m.deps, await wsOf(m.store), LEAD_MAIL);
    expect(out).toMatchObject({ route: "mailbox", mailbox: "main" });
    expect(m.transport.sent[0].from).toEqual(expect.objectContaining({ address: "sam@northwind.example" }));
  });

  it("sends from the default mailbox once one is chosen", async () => {
    const m = twoMailboxes();
    await m.store.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, defaultMailbox: EXTRA_ID });
    const out = await sendMail(m.deps, await wsOf(m.store), LEAD_MAIL);
    expect(out.mailbox).toBe(EXTRA_ID);
    expect(m.transport.sent[0].from).toEqual(expect.objectContaining({ address: "sales@northwind.example" }));
    expect(m.transport.connections[0].username).toBe("sales@northwind.example");
    expect(m.transport.connections[0].password).toBe("app-password-2");
  });

  it("sends from the mailbox chosen in From, over the default", async () => {
    const m = twoMailboxes();
    await m.store.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, defaultMailbox: EXTRA_ID });
    const out = await sendMail(m.deps, await wsOf(m.store), { ...LEAD_MAIL, fromMailbox: "main" });
    expect(out.mailbox).toBe("main");
    expect(m.transport.sent[0].from).toEqual(expect.objectContaining({ address: "sam@northwind.example" }));
  });

  it("refuses, sending nothing, when the mailbox chosen in From cannot send", async () => {
    const m = twoMailboxes();
    m.store.seedCrmMailbox(extraRow({ id: "5e000000-0000-4000-8000-000000000002", verified_at: null }));
    const ws = await wsOf(m.store);
    for (const fromMailbox of ["5e000000-0000-4000-8000-000000000002", "5e000000-0000-4000-8000-000000000009", "oauth"]) {
      await expect(sendMail(m.deps, ws, { ...LEAD_MAIL, fromMailbox })).rejects.toMatchObject({
        status: 409,
        message: "The mailbox chosen in From can't send right now. Choose another one, or check CRM Settings → Email.",
      });
    }
    expect(m.transport.sent).toHaveLength(0);
    expect(m.resend.calls).toHaveLength(0);
  });

  it("uses an extra mailbox when it is the only one that can send", async () => {
    const m = mailSetup();
    m.store.seedCrmMailbox(extraRow());
    const out = await sendMail(m.deps, await wsOf(m.store), LEAD_MAIL);
    expect(out).toMatchObject({ route: "mailbox", mailbox: EXTRA_ID });
  });

  it("goes from the Google or Microsoft connection when it is the default", async () => {
    const m = twoMailboxes();
    const p = await withOAuth(m);
    await m.store.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, defaultMailbox: "oauth" });
    const out = await sendMail(m.deps, await wsOf(m.store), LEAD_MAIL);
    expect(out.mailbox).toBe("oauth");
    expect(p.sends().map((c) => c.url)).toEqual(["https://gmail.googleapis.com/gmail/v1/users/me/messages/send"]);
    expect(m.transport.sent).toHaveLength(0);
  });
});

describe("the signature", () => {
  it("goes under the words of every CRM email, in the text and in the page version", async () => {
    const m = twoMailboxes();
    await m.store.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, signature: "Sam\nNorthwind Studio" });
    const ws = await wsOf(m.store);
    await sendMail(m.deps, ws, { ...LEAD_MAIL, html: "<html><body><p>Hello Elena</p></body></html>" });
    // After the signature comes only TaskCalendar's own line (mailBrand.test.ts).
    expect(m.transport.sent[0].text).toBe("Hello Elena,\n\nThe plan.\n\nSam\nNorthwind Studio\n\nSent with TaskCalendar: https://taskcalendar.co.uk");
    expect(m.transport.sent[0].html).toMatch(/<p>Hello Elena<\/p><p [^>]*>Sam<br>Northwind Studio<\/p><table [^]*Sent with [^]*<\/table>\n<\/body>/);
    await sendMail(m.deps, ws, { to: "pay@bloom.co", subject: "Invoice", text: "Your invoice.", purpose: "invoice" });
    expect(m.transport.sent[1].text).toBe("Your invoice.\n\nSam\nNorthwind Studio\n\nSent with TaskCalendar: https://taskcalendar.co.uk");
    expect(m.transport.sent[1].html).toContain("Sam<br>Northwind Studio");
  });

  it("comes before an agent email's opt-out lines", async () => {
    const m = twoMailboxes();
    await m.store.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, signature: "Sam" });
    await sendMail(m.deps, await wsOf(m.store), { ...LEAD_MAIL, purpose: "automation", footer: "\n\n--\nReply to stop." });
    expect(m.transport.sent[0].text).toBe("Hello Elena,\n\nThe plan.\n\nSam\n\nSent with TaskCalendar: https://taskcalendar.co.uk\n\n--\nReply to stop.");
  });

  it("is never put on a code", async () => {
    const m = twoMailboxes();
    await m.store.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, signature: "Sam" });
    await sendMail(m.deps, await wsOf(m.store), { to: "pay@bloom.co", subject: "Your code", text: "Your code is 123456.", purpose: "otp" });
    expect(m.transport.sent[0].text).toBe("Your code is 123456.\n\nSent with TaskCalendar: https://taskcalendar.co.uk");
    expect(m.transport.sent[0].text).not.toContain("Sam");
  });
});

describe("where the answer to an email to a lead goes", () => {
  it("to the CRM mailbox it went from, never to the workspace's other reply-to address", async () => {
    const m = twoMailboxes();
    await wsOf(m.store);
    const ws = await m.store.updateWorkspace(WS, { replyTo: "accounts@northwind.example" });
    await m.store.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, defaultMailbox: EXTRA_ID });
    await sendMail(m.deps, ws, LEAD_MAIL);
    expect(m.transport.sent[0].replyTo).toBe("sales@northwind.example");
  });

  it("through the Google or Microsoft connection, to that address", async () => {
    const m = mailSetup();
    await wsOf(m.store);
    const ws = await m.store.updateWorkspace(WS, { replyTo: "accounts@northwind.example" });
    const p = await withOAuth(m);
    await sendMail(m.deps, ws, LEAD_MAIL);
    const raw = Buffer.from(JSON.parse(String(p.sends()[0].init.body)).raw, "base64url").toString("utf8");
    expect(raw).toMatch(/Reply-To: sender@example\.test/i);
  });
});

describe("From on an invoice and an agreement", () => {
  it("sends the invoice from the mailbox chosen in From", async () => {
    const { billingAction, billingSend } = await import("../../../../api/_signroom/billing");
    const { companyClient } = await import("./helpers");
    const m = twoMailboxes();
    const client = await companyClient(m.store, OWNER);
    const d = (await billingAction(m.store, OWNER, "POST", undefined, undefined, { clientId: client.id })) as { id: string; revision: number; issueDate: string };
    const due = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const s = (await billingAction(m.store, OWNER, "POST", d.id, "save", { revision: d.revision, currency: "GBP", issueDate: d.issueDate, dueDate: due, lines: [{ description: "Design", quantity: "1", rate: "100.00" }], taxPercent: "0" })) as { id: string; revision: number };
    const issued = (await billingAction(m.store, OWNER, "POST", s.id, "issue", { revision: s.revision })) as { id: string };
    await billingSend(m.deps, OWNER, issued.id, "send", { fromMailbox: EXTRA_ID }, "https://app.example.com");
    expect(m.transport.sent[0].from).toEqual(expect.objectContaining({ address: "sales@northwind.example" }));
  });

  it("sends an agreement's invitations from the mailbox chosen in From", async () => {
    const { madeDraft, newClient, ORIGIN } = await import("./agreementFixtures");
    const { sendAgreement } = await import("../../../../api/_signroom/agreementSend");
    const { runJobs } = await import("../../../../api/_signroom/worker");
    const m = twoMailboxes();
    const client = await newClient(m.store);
    const a = await madeDraft(m.deps, client.id);
    await sendAgreement(m.deps, OWNER, a.id, { revision: a.revision, eligible: true, idempotencyKey: "send-" + a.id, fromMailbox: EXTRA_ID }, ORIGIN);
    await runJobs(m.deps, {});
    expect(m.transport.sent.length).toBeGreaterThan(0);
    expect(m.transport.sent[0].from).toEqual(expect.objectContaining({ address: "sales@northwind.example" }));
  });
});
