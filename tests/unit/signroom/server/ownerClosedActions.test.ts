// @vitest-environment node
// The risky actions the owner switched off for one person (Team page, "Pages"
// → Actions) are refused by the documents server too, not only hidden on the
// screen: sending an invoice or a receipt, recording a payment, sending an
// agreement, and downloading a PDF. The owner is never refused.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { billingAction } from "../../../../api/_signroom/billing";
import { route } from "../../../../api/_signroom/router";
import type { SignedInUser } from "../../../../api/_signroom/context";
import type { Invoice } from "../../../../api/_signroom/shared/types";
import type { Store } from "../../../../api/_signroom/store";
import { mailSetup as setup } from "./agreementFixtures";
import { companyClient, OWNER, WS, type FakeStore } from "./helpers";

const ORIGIN = "https://app.example.com";
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => { logged = vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => logged.mockRestore());

async function issued(store: Store, who: SignedInUser): Promise<Invoice> {
  const client = await companyClient(store, who);
  const d = (await billingAction(store, who, "POST", undefined, undefined, { clientId: client.id })) as Invoice;
  const s = (await billingAction(store, who, "POST", d.id, "save", {
    revision: d.revision, currency: "GBP", issueDate: d.issueDate, dueDate: day(30),
    lines: [{ description: "Consulting", quantity: "1", rate: "100.00" }], taxPercent: "0",
  })) as Invoice;
  return (await billingAction(store, who, "POST", s.id, "issue", { revision: s.revision })) as Invoice;
}

const call = (t: ReturnType<typeof setup>, user: SignedInUser, method: string, path: string, body: Record<string, unknown> = {}, query: Record<string, string> = {}) =>
  route({ mail: t.deps }, { method, path: path.split("/"), query, body, user, origin: ORIGIN });

describe("an action the owner closed for an admin", () => {
  it("is refused by the server, with plain words", async () => {
    const t = setup();
    const invoice = await issued(t.store, OWNER);
    (t.store as FakeStore).closeParts(WS, OWNER.id, ["action_send_invoice", "action_record_payment", "action_export"]);

    const send = await call(t, OWNER, "POST", `billing/${invoice.id}/send`);
    expect(send).toEqual({ status: 403, json: { error: "This is not open for you. Ask the owner of your organisation if you need it." } });
    expect((await call(t, OWNER, "POST", `billing/${invoice.id}/payment`, { revision: invoice.revision, amount: "10.00", paidOn: day(0) })).status).toBe(403);
    expect((await call(t, OWNER, "GET", `billing/${invoice.id}/artifact`)).status).toBe(403);
    expect(t.resend.calls).toHaveLength(0);
    // What was not closed still works.
    expect((await call(t, OWNER, "GET", `billing/${invoice.id}`)).status).toBe(200);
  });

  it("refuses issuing an invoice as paid when Record payment is closed, and lets a plain issue through", async () => {
    const t = setup();
    (t.store as FakeStore).closeParts(WS, OWNER.id, ["action_record_payment"]);
    const client = await companyClient(t.store, OWNER);
    const d = (await billingAction(t.store, OWNER, "POST", undefined, undefined, { clientId: client.id })) as Invoice;
    const s = (await billingAction(t.store, OWNER, "POST", d.id, "save", {
      revision: d.revision, currency: "GBP", issueDate: d.issueDate, dueDate: day(30),
      lines: [{ description: "Consulting", quantity: "1", rate: "100.00" }], taxPercent: "0",
    })) as Invoice;
    const paidNow = await call(t, OWNER, "POST", `billing/${s.id}/issue`, {
      revision: s.revision, createReceipt: true, payment: { amount: "100.00", paidOn: day(0), confirmed: true },
    });
    expect(paidNow.status).toBe(403);
    expect((await call(t, OWNER, "POST", `billing/${s.id}/issue`, { revision: s.revision })).status).toBe(200);
  });

  it("refuses sending an agreement", async () => {
    const t = setup();
    (t.store as FakeStore).closeParts(WS, OWNER.id, ["action_send_agreement"]);
    const out = await call(t, OWNER, "POST", "agreements/00000000-0000-4000-8000-000000000009/send");
    expect(out.status).toBe(403);
  });
});

describe("the owner of the organisation", () => {
  it("is never refused, whatever rows say", async () => {
    const t = setup();
    const boss: SignedInUser = { id: "u-owner", email: "boss@example.com", workspaceId: WS };
    (t.store as FakeStore).seedWorkspace({ id: WS, organizationId: "0b000000-0000-4000-8000-000000000001", ownerId: boss.id });
    const invoice = await issued(t.store, boss);
    (t.store as FakeStore).closeParts(WS, boss.id, ["action_send_invoice", "action_export"]);
    expect((await call(t, boss, "GET", `billing/${invoice.id}/artifact`)).status).toBe(200);
    expect((await call(t, boss, "POST", `billing/${invoice.id}/send`)).status).toBe(200);
  });
});
