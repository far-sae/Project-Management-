// @vitest-environment node
import { describe, expect, it } from "vitest";
import { amountWords, feeOwed, planUnbilled, type ClientAccount } from "../../../api/_reminders/money";
import { runMorning } from "../../../api/_reminders/morning";
import { collectionRowOf } from "../../../api/_reminders/shared/collections";
import { collectionRow } from "../../../src/lib/crmCollections";
import type { CrmClientAccount } from "../../../src/types/crmHub";
import { ADA, DANA, ORG, SAM, SHOP, STUDIO, team, VIC, type Team } from "./helpers";

/**
 * Money not received from a client: told to the organisation's owner and to
 * the owner of the lead, once per service per month, in the morning summary
 * (or on its own under "Money alerts"). Never to the client, and nothing is
 * invoiced or recorded by it.
 */

// Friday 11 December 2026, 09:00 in London.
const NOW = "2026-12-11T09:00:00.000Z";

function withFee(t: Team, over: Partial<ClientAccount> = {}) {
  const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Elena Rossi", ownerId: DANA });
  const account = t.store.seedAccount({ serviceName: "Website care", organizationId: ORG, workspaceId: STUDIO, contactId: lead.id, agreedAmount: 450, billingType: "monthly", serviceStart: "2026-12-01", dueDay: 5, currency: "USD", ...over });
  return { lead, account };
}

describe("what is owed and past its day", () => {
  const account = (over: Partial<ClientAccount> = {}): ClientAccount => ({
    id: "a1", serviceName: "Website care", organizationId: ORG, workspaceId: STUDIO, contactId: "c1", leadName: "Elena Rossi", leadOwnerId: DANA, currency: "USD",
    billingType: "monthly", agreedAmount: 450, openingPaid: 0, serviceStart: "2026-12-01", serviceEnd: null, dueDay: 5, dueDate: null, ...over,
  });

  it("a monthly fee: nothing until its due day has passed, then the month's fee", () => {
    expect(feeOwed(account(), [], "2026-12-04")).toBeNull();
    expect(feeOwed(account(), [], "2026-12-05")).toBeNull();
    expect(feeOwed(account(), [], "2026-12-06")).toMatchObject({ owed: 450, dueOn: "2026-12-05" });
    // A due day the month does not have is its last day.
    expect(feeOwed(account({ dueDay: 31, serviceStart: "2027-02-01" }), [], "2027-02-28")).toBeNull();
    expect(feeOwed(account({ dueDay: 31, serviceStart: "2027-02-01" }), [], "2027-03-01")).toMatchObject({ owed: 450, dueOn: null });
  });

  it("a payment for the month settles it, whenever it arrived; a part payment leaves the rest", () => {
    expect(feeOwed(account(), [{ accountId: "a1", amount: 450, paidOn: "2026-11-28", billingMonth: "2026-12" }], "2026-12-20")).toBeNull();
    expect(feeOwed(account(), [{ accountId: "a1", amount: 200, paidOn: "2026-12-02", billingMonth: null }], "2026-12-20")).toMatchObject({ owed: 250 });
    // A payment of another service changes nothing.
    expect(feeOwed(account(), [{ accountId: "other", amount: 450, paidOn: "2026-12-02", billingMonth: null }], "2026-12-20")).toMatchObject({ owed: 450 });
  });

  it("a monthly fee with no due day is owed once its month is over", () => {
    expect(feeOwed(account({ dueDay: null }), [], "2026-12-31")).toBeNull();
    expect(feeOwed(account({ dueDay: null }), [], "2027-01-01")).toMatchObject({ owed: 450, dueOn: null });
  });

  it("earlier months that were not paid are owed from the first day, with this month's fee once its day has passed", () => {
    const a = account({ serviceStart: "2026-10-01" });
    const paid = [{ accountId: "a1", amount: 450, paidOn: "2026-10-03", billingMonth: null }];
    expect(feeOwed(a, paid, "2026-12-01")).toMatchObject({ owed: 450, dueOn: null });
    expect(feeOwed(a, paid, "2026-12-06")).toMatchObject({ owed: 900, dueOn: "2026-12-05" });
  });

  it("a one-time fee: owed once its due date has passed, less what was paid", () => {
    const fee = account({ billingType: "one_time", agreedAmount: 3000, dueDay: null, dueDate: "2026-12-10", serviceStart: null });
    expect(feeOwed(fee, [], "2026-12-10")).toBeNull();
    expect(feeOwed(fee, [], "2026-12-11")).toMatchObject({ owed: 3000, dueOn: "2026-12-10" });
    expect(feeOwed(fee, [{ accountId: "a1", amount: 1000, paidOn: "2026-12-01", billingMonth: null }], "2027-01-15")).toMatchObject({ owed: 2000, dueOn: null });
    expect(feeOwed({ ...fee, openingPaid: 3000 }, [], "2027-01-15")).toBeNull();
    // With no date at all nobody can say it is late.
    expect(feeOwed(account({ billingType: "one_time", dueDay: null, dueDate: null, serviceStart: null }), [], "2027-01-15")).toBeNull();
  });

  it("uses the Accounts page's own sums", () => {
    const a = account({ serviceStart: "2026-10-01" });
    const page = collectionRow({ ...a, projectId: null, notes: null, createdAt: new Date(0), updatedAt: new Date(0) } as CrmClientAccount, [], "2026-12");
    const server = collectionRowOf(a, [], "2026-12");
    expect({ ...server, account: null }).toEqual({ ...page, account: null });
    expect(server).toMatchObject({ charges: 450, monthUnpaid: 450, earlierUnpaid: 900, collect: 1350, status: "overdue", dueOn: "2026-12-05" });
  });

  it("writes an amount plainly, with the currency of the service when it has one", () => {
    expect(amountWords(450, "USD")).toBe("450 USD");
    expect(amountWords(1250.5, "")).toBe("1,250.50");
  });
});

describe("a fee that was not received", () => {
  it("is in the morning summary of the organisation's owner and of the lead's owner, with the service, the amount, the lead and the day", async () => {
    const t = team("2026-12-11T14:00:00.000Z"); // 09:00 in New York, 14:00 in London
    withFee(t);
    await runMorning(t.ctx());
    expect(t.noticesOf(DANA)).toHaveLength(1);
    expect(t.noticesOf(DANA)[0]).toMatchObject({
      type: "daily_summary", title: "Your day: 1 fee not received", message: "1 fee not received.", link: "/crm/accounts",
      details: { groups: [{ title: "Fees not received", items: [{ text: "Website care: 450 USD", link: "/crm/accounts", note: "Elena Rossi · due 5 Dec · Studio" }] }] },
    });
    // Sam's morning has passed in London: he is looked at the next morning.
    expect(t.noticesOf(SAM)).toEqual([]);
    t.setNow("2026-12-12T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0].title).toBe("Your day: 1 fee not received");
  });

  it("is said once per service per month to each person, and again the next month while it is still owed", async () => {
    const t = team(NOW);
    withFee(t);
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)).toHaveLength(1);
    for (const day of ["2026-12-12", "2026-12-13", "2026-12-31"]) {
      t.setNow(`${day}T09:00:00.000Z`);
      await runMorning(t.ctx());
    }
    expect(t.noticesOf(SAM)).toHaveLength(1);
    // January: December is still owed. From the 6th January's own fee is late too: that is still one line that month.
    t.setNow("2027-01-02T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)).toHaveLength(2);
    expect(t.noticesOf(SAM)[1].details?.groups?.[0].items[0]).toEqual({ text: "Website care: 450 USD", link: "/crm/accounts", note: "Elena Rossi · from earlier months · Studio" });
    t.setNow("2027-01-08T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)).toHaveLength(2);
  });

  it("is not said before the due day has passed, or once the payment is recorded", async () => {
    const t = team("2026-12-05T09:00:00.000Z");
    const { account } = withFee(t);
    await runMorning(t.ctx());
    expect(t.store.notices()).toEqual([]);
    t.store.seedPayment({ accountId: account.id, amount: 450, paidOn: "2026-12-06", billingMonth: null });
    t.setNow("2026-12-07T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.store.notices()).toEqual([]);
  });

  it("goes only to people who use that workspace's CRM: not a client, not somebody whose CRM is off, not an admin who does not own the lead", async () => {
    const t = team("2026-12-11T14:00:00.000Z");
    t.store.setAccess(ORG, DANA, "crm", "off");
    withFee(t);
    // A service in the Shop, whose lead nobody owns: only the owner hears about it.
    const shopLead = t.store.seedLead({ organizationId: ORG, workspaceId: SHOP, name: "Tom Okafor", ownerId: null });
    t.store.seedAccount({ serviceName: "Hosting", organizationId: ORG, workspaceId: SHOP, contactId: shopLead.id, agreedAmount: 20, billingType: "monthly", serviceStart: "2026-12-01", dueDay: 1 });
    await runMorning(t.ctx());
    expect(t.noticesOf(DANA)).toEqual([]);
    expect(t.noticesOf(VIC)).toEqual([]);
    t.setNow("2026-12-12T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(ADA)).toEqual([]);
    expect(t.noticesOf(SAM)[0].title).toBe("Your day: 2 fees not received");
    expect(t.noticesOf(SAM)[0].details?.groups?.[0].items[1]).toEqual({ text: "Hosting: 20", link: "/crm/accounts", note: "Tom Okafor · due 1 Dec · Shop" });
  });

  it("is one notice of its own under Money alerts for somebody who switched the summary off, and not again that month", async () => {
    const t = team(NOW);
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false } });
    withFee(t);
    expect(await runMorning(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)).toEqual([{
      userId: SAM, type: "money_alert", title: "Fee not received: Website care", message: "450 USD from Elena Rossi is not recorded as received. It was due on 5 Dec.", link: "/crm/accounts", workspaceId: STUDIO,
      details: { groups: [{ title: "Fees not received", items: [{ text: "Website care: 450 USD", link: "/crm/accounts", note: "Elena Rossi · due 5 Dec · Studio" }] }] },
    }]);
    t.setNow("2026-12-12T09:00:00.000Z");
    expect(await runMorning(t.ctx())).toBe(0);
  });

  it("is not said to somebody who switched Money alerts and the summary off, and not saved up for later", async () => {
    const t = team(NOW);
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false, moneyAlerts: false } });
    withFee(t);
    expect(await runMorning(t.ctx())).toBe(0);
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: {} });
    t.setNow("2026-12-12T09:00:00.000Z");
    expect(await runMorning(t.ctx())).toBe(0);
  });

  it("writes nothing but the notice: no payment, no invoice, nothing to the client", async () => {
    const t = team(NOW);
    const { account } = withFee(t);
    await runMorning(t.ctx());
    expect(await t.store.accountPayments([account.id])).toEqual([]);
    expect(t.store.notices().map((n) => n.userId)).toEqual([SAM]);
  });
});

describe("a billing plan with no invoice this month", () => {
  it("is told to the owner from the 5th, once that month, with the plan and its client", async () => {
    const t = team("2026-12-04T09:00:00.000Z");
    t.store.seedPlan({ name: "Retainer", clientName: "Harbour Dental", workspaceId: STUDIO, expectedMinor: 120000 });
    await runMorning(t.ctx());
    expect(t.store.notices()).toEqual([]);
    t.setNow("2026-12-05T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({
      title: "Your day: 1 plan not invoiced", message: "1 billing plan not invoiced this month.", link: "/crm/accounts-overview",
      details: { groups: [{ title: "Not invoiced this month", items: [{ text: "Retainer: 1,200 GBP", link: "/crm/accounts-overview", note: "Harbour Dental · Studio" }] }] },
    });
    // Only the owner: not the admin who runs the Shop, and not again this month.
    expect(t.store.notices()).toHaveLength(1);
    t.setNow("2026-12-06T09:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.store.notices()).toHaveLength(1);
  });

  it("is not mentioned when an invoice was issued, when the month was recorded by hand, or when nothing is expected", () => {
    const plan = { id: "p", name: "Retainer", clientName: "", workspaceId: STUDIO, currency: "GBP", expectedMinor: 120000, recordedMinor: 0, invoiced: false };
    expect(planUnbilled(plan)).toBe(true);
    expect(planUnbilled({ ...plan, invoiced: true })).toBe(false);
    expect(planUnbilled({ ...plan, recordedMinor: 120000 })).toBe(false);
    expect(planUnbilled({ ...plan, recordedMinor: 50000 })).toBe(true);
    expect(planUnbilled({ ...plan, expectedMinor: 0 })).toBe(false);
  });

  it("is its own notice under Money alerts when the summary is off", async () => {
    const t = team("2026-12-07T09:00:00.000Z");
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false } });
    t.store.seedPlan({ name: "Retainer", clientName: "Harbour Dental", workspaceId: STUDIO, expectedMinor: 120000 });
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({ type: "money_alert", title: "Not invoiced this month: Retainer", message: "No invoice was issued this month for Retainer (Harbour Dental).", link: "/crm/accounts-overview", workspaceId: STUDIO });
  });
});
