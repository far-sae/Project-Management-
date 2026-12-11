// @vitest-environment node
import { describe, expect, it } from "vitest";
import { creditsAt, numbersInLastDays, numbersShort, remindNumbers, remindPlans, type NumberDue } from "../../../api/_reminders/billing";
import { UNPAID_DAYS } from "../../../api/_voice/numbers";
import { ADA, DANA, ORG, SAM, team } from "./helpers";

/**
 * Phone numbers and the plan: a warning while there is still time. Nothing
 * is topped up, bought, paused, given back or changed by a reminder.
 */

// Friday 11 December 2026, 09:00 in London.
const NOW = "2026-12-11T09:00:00.000Z";
const wallet = (over: Partial<NonNullable<NumberDue["wallet"]>> = {}): NonNullable<NumberDue["wallet"]> => ({ ownerId: SAM, unlimited: false, planCredits: 120, topupCredits: 0, planGrant: 1000, periodEnd: "2026-12-31T00:00:00.000Z", ...over });

describe("a number whose month renews soon", () => {
  it("is warned about 3 days before, when the team will not have the credits: to the owner and the admins, once", async () => {
    const t = team(NOW);
    t.store.seedNumber({ number: "+442079460000", organizationId: ORG, paidUntil: "2026-12-14T05:00:00.000Z", cost: 500, wallet: wallet() });
    expect(await remindNumbers(t.ctx())).toBe(2);
    expect(t.noticesOf(SAM)).toEqual([{
      userId: SAM, type: "money_alert", title: "Not enough credits to keep a phone number",
      message: "+44 20 7946 0000 renews on 14 Dec and costs 500 credits. Your team will have 120 credits for it. Top up before then, or the number is paused.",
      link: "/settings?tab=subscription", workspaceId: null, details: null,
    }]);
    // Only the owner can top up: an admin is told to ask, and sent to the numbers.
    expect(t.noticesOf(ADA)[0]).toMatchObject({ message: "+44 20 7946 0000 renews on 14 Dec and costs 500 credits. Your team will have 120 credits for it. The owner can top up before then, or the number is paused.", link: "/calls" });
    // A member is never told.
    expect(t.noticesOf(DANA)).toEqual([]);
    // Not again for this renewal, also when the notice was deleted.
    t.store.deleteNotices();
    t.setNow("2026-12-12T09:00:00.000Z");
    expect(await remindNumbers(t.ctx())).toBe(0);
  });

  it("is not warned about earlier than 3 days before, or before 8 in the morning", async () => {
    const t = team("2026-12-10T09:00:00.000Z");
    t.store.seedNumber({ number: "+442079460000", organizationId: ORG, paidUntil: "2026-12-14T05:00:00.000Z", wallet: wallet() });
    expect(await remindNumbers(t.ctx())).toBe(0);
    t.setNow("2026-12-11T05:30:00.000Z");
    expect(await remindNumbers(t.ctx())).toBe(0);
    t.setNow("2026-12-11T08:00:00.000Z");
    expect(await remindNumbers(t.ctx())).toBe(2);
  });

  it("says nothing when the credits are enough, the number is free with the plan, the team has no limit, or nothing is known", async () => {
    const t = team(NOW);
    const soon = "2026-12-13T05:00:00.000Z";
    t.store.seedNumber({ number: "+442079460001", organizationId: ORG, paidUntil: soon, cost: 500, wallet: wallet({ planCredits: 500 }) });
    t.store.seedNumber({ number: "+442079460002", organizationId: ORG, paidUntil: soon, cost: 500, included: true, wallet: wallet({ planCredits: 0 }) });
    t.store.seedNumber({ number: "+442079460003", organizationId: ORG, paidUntil: soon, cost: 500, wallet: null });
    expect(await remindNumbers(t.ctx())).toBe(0);
    const free = team(NOW);
    free.store.seedNumber({ number: "+442079460004", organizationId: ORG, paidUntil: soon, cost: 500, wallet: wallet({ planCredits: 0, unlimited: true }) });
    free.store.seedNumber({ number: "+442079460005", organizationId: ORG, paidUntil: soon, cost: 0, wallet: wallet({ planCredits: 0 }) });
    expect(await remindNumbers(free.ctx())).toBe(0);
  });

  it("counts the new month of the plan when the number renews after it starts", () => {
    // 20 credits now, but the plan gives 1000 again on the 12th, before the number renews on the 14th.
    const w = wallet({ planCredits: 20, topupCredits: 30, periodEnd: "2026-12-12T00:00:00.000Z" });
    expect(creditsAt(w, "2026-12-14T05:00:00.000Z")).toBe(1030);
    expect(creditsAt(w, "2026-12-11T12:00:00.000Z")).toBe(50);
    expect(creditsAt(wallet({ periodEnd: null }), "2026-12-14T05:00:00.000Z")).toBe(120);
  });

  it("counts numbers paid from one wallet together: two numbers need the credits of both", () => {
    const now = new Date(NOW);
    const first: NumberDue = { id: "n1", number: "+14155550132", organizationId: ORG, status: "active", paidUntil: "2026-12-12T05:00:00.000Z", unpaidSince: null, included: false, cost: 300, wallet: wallet({ planCredits: 500 }) };
    const second: NumberDue = { ...first, id: "n2", number: "+442079460000", paidUntil: "2026-12-13T05:00:00.000Z", cost: 500 };
    // 500 credits pay the first (300); the second (500) finds 200 left.
    expect(numbersShort([second, first], now)).toEqual([{ number: second, have: 200 }]);
    expect(numbersShort([first], now)).toEqual([]);
    // One that is already past its day is the monthly run's business, not a warning.
    expect(numbersShort([{ ...first, paidUntil: "2026-12-11T05:00:00.000Z", wallet: wallet({ planCredits: 0 }) }], now)).toEqual([]);
  });

  it("is not told to an admin for whom the Calls page is closed", async () => {
    const t = team(NOW);
    t.store.setAccess(ORG, ADA, "calls", "off");
    t.store.seedNumber({ number: "+442079460000", organizationId: ORG, paidUntil: "2026-12-14T05:00:00.000Z", wallet: wallet() });
    expect(await remindNumbers(t.ctx())).toBe(1);
    expect(t.noticesOf(ADA)).toEqual([]);
  });

  it("obeys the switch Money alerts", async () => {
    const t = team(NOW);
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { moneyAlerts: false } });
    t.store.seedNumber({ number: "+442079460000", organizationId: ORG, paidUntil: "2026-12-14T05:00:00.000Z", wallet: wallet() });
    expect(await remindNumbers(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)).toEqual([]);
  });
});

describe("a number that is paused for not being paid", () => {
  const paused = (since: string): Partial<NumberDue> & { number: string; organizationId: string; paidUntil: string } =>
    ({ number: "+14155550132", organizationId: ORG, status: "unpaid", paidUntil: since, unpaidSince: since, cost: 300, wallet: wallet({ planCredits: 0 }) });

  it("is warned about on day 5 of the 7, once, with the day it is given back", async () => {
    const t = team(NOW);
    t.store.seedNumber(paused("2026-12-06T05:20:00.000Z"));
    expect(await remindNumbers(t.ctx())).toBe(2);
    expect(t.noticesOf(SAM)[0]).toMatchObject({
      type: "money_alert", title: "A phone number is given back soon",
      message: "+1 (415) 555-0132 is paused because it is not paid for. It is given back on 13 Dec and cannot be got back after that. Top up to keep it.",
      link: "/settings?tab=subscription",
    });
    t.setNow("2026-12-12T09:00:00.000Z");
    expect(await remindNumbers(t.ctx())).toBe(0);
  });

  it("is not warned about in its first days, or once the 7 days are over", () => {
    const n = (since: string): NumberDue => ({ id: "n", number: "+14155550132", organizationId: ORG, status: "unpaid", paidUntil: since, unpaidSince: since, included: false, cost: 300, wallet: null });
    const now = new Date(NOW);
    expect(numbersInLastDays([n("2026-12-08T09:00:00.000Z")], now)).toEqual([]);
    expect(numbersInLastDays([n("2026-12-06T09:00:00.000Z")], now)).toHaveLength(1);
    expect(numbersInLastDays([n("2026-12-04T09:00:00.000Z")], now)).toEqual([]);
    // The days are the ones the monthly run keeps a number for.
    expect(UNPAID_DAYS).toBe(7);
    expect(numbersInLastDays([n("2026-12-06T09:00:00.000Z")], now)[0].givenBackOn).toBe("2026-12-13T09:00:00.000Z");
  });

  it("changes nothing about the number", async () => {
    const t = team(NOW);
    const n = t.store.seedNumber(paused("2026-12-06T05:20:00.000Z"));
    await remindNumbers(t.ctx());
    expect(n).toMatchObject({ status: "unpaid", unpaidSince: "2026-12-06T05:20:00.000Z" });
  });
});

describe("the plan", () => {
  it("that is set to end: the owner is told 3 days before, once, from 8 in the morning", async () => {
    const t = team("2026-12-11T07:00:00.000Z");
    t.store.seedSubscription({ userId: SAM, status: "active", plan: "advanced", cancelAtPeriodEnd: true, periodEnd: "2026-12-14T00:00:00.000Z" });
    expect(await remindPlans(t.ctx())).toBe(0);
    t.setNow(NOW);
    expect(await remindPlans(t.ctx())).toBe(1);
    expect(t.store.notices()).toEqual([{
      userId: SAM, type: "money_alert", title: "Your Advanced plan ends on 14 Dec",
      message: "It was set to stop at the end of this period. After that your team is on the free plan. You can keep the plan in Settings.",
      link: "/settings?tab=subscription", workspaceId: null, details: null,
    }]);
    t.setNow("2026-12-13T09:00:00.000Z");
    expect(await remindPlans(t.ctx())).toBe(0);
  });

  it("that renews as usual, or ends later than in 3 days, says nothing", async () => {
    const t = team(NOW);
    t.store.seedSubscription({ userId: SAM, status: "active", cancelAtPeriodEnd: false, periodEnd: "2026-12-12T00:00:00.000Z" });
    t.store.seedSubscription({ userId: DANA, status: "active", cancelAtPeriodEnd: true, periodEnd: "2026-12-20T00:00:00.000Z" });
    expect(await remindPlans(t.ctx())).toBe(0);
  });

  it("that stopped: the owner is told at once, whatever the hour, and once", async () => {
    const t = team("2026-12-11T02:00:00.000Z");
    const s = t.store.seedSubscription({ userId: SAM, status: "expired", plan: "starter", periodEnd: "2026-12-11T00:00:00.000Z", updatedAt: "2026-12-11T01:58:00.000Z" });
    expect(await remindPlans(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)[0]).toMatchObject({ type: "money_alert", title: "Your plan is no longer active", link: "/settings?tab=subscription" });
    // The row is touched again later: still one notice.
    s.updatedAt = "2026-12-12T08:00:00.000Z";
    t.setNow("2026-12-12T09:00:00.000Z");
    expect(await remindPlans(t.ctx())).toBe(0);
  });

  it("that stopped long ago is not brought up when the reminders are switched on", async () => {
    const t = team(NOW);
    t.store.seedSubscription({ userId: SAM, status: "expired", updatedAt: "2026-11-01T09:00:00.000Z" });
    t.store.seedSubscription({ userId: DANA, status: "starter", updatedAt: "2026-12-11T08:00:00.000Z" });
    expect(await remindPlans(t.ctx())).toBe(0);
  });

  it("changes nothing about the plan", async () => {
    const t = team(NOW);
    const s = t.store.seedSubscription({ userId: SAM, status: "active", plan: "advanced", cancelAtPeriodEnd: true, periodEnd: "2026-12-14T00:00:00.000Z" });
    await remindPlans(t.ctx());
    expect(s).toMatchObject({ status: "active", plan: "advanced", cancelAtPeriodEnd: true });
  });
});
