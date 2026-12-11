// @vitest-environment node
import { describe, expect, it } from "vitest";
import { dealLink } from "../../../api/_reminders/crm";
import { remindColdDeals } from "../../../api/_reminders/deals";
import { dealHealth, IDLE_DAYS } from "../../../api/_reminders/shared/dealHealth";
import * as page from "../../../src/lib/crmDealHealth";
import { ADA, DANA, ORG, SAM, SHOP, STUDIO, team } from "./helpers";

/**
 * Deals going cold: on Monday morning each deal owner gets one line that
 * lists the open deals the Deals page marks. It tells; it changes nothing.
 */

/** Monday 14 December 2026, 08:00 in London. */
const MONDAY = "2026-12-14T08:00:00.000Z";

describe("the weekly line about cold deals", () => {
  it("lists the person's cold deals with why and a link to each, once a week", async () => {
    const t = team(MONDAY);
    const idle = t.store.seedDeal({ name: "Website for Harbour Dental", ownerId: SAM, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-11-28T08:00:00.000Z" });
    const late = t.store.seedDeal({ name: "Northwind retainer", ownerId: SAM, organizationId: ORG, workspaceId: SHOP, updatedAt: "2026-12-12T10:00:00.000Z", expectedCloseDate: "2026-12-01" });
    // Fine: changed last week, closes next month.
    t.store.seedDeal({ name: "New shop front", ownerId: SAM, organizationId: ORG, workspaceId: SHOP, updatedAt: "2026-12-10T10:00:00.000Z", expectedCloseDate: "2027-01-20" });
    // Old by its own date, but a call was logged on it on Friday.
    const called = t.store.seedDeal({ name: "Logo refresh", ownerId: SAM, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-11-01T10:00:00.000Z" });
    t.store.setDealActivity(called.id, "2026-12-11T15:00:00.000Z");
    // Won and lost deals are finished.
    t.store.seedDeal({ name: "Won long ago", ownerId: SAM, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-10-01T10:00:00.000Z", status: "won" });

    expect(await remindColdDeals(t.ctx())).toBe(1);
    const [n] = t.noticesOf(SAM);
    expect(n).toMatchObject({
      type: "crm_deals_cold",
      title: "2 deals are going cold",
      message: "Website for Harbour Dental: no activity for 16 days. Northwind retainer: close date passed.",
      link: "/crm/deals",
      // Deals of two workspaces: the line belongs to neither, and each deal says where it is.
      workspaceId: null,
    });
    expect(n.details?.groups).toEqual([
      {
        title: "Deals that need attention",
        items: [
          { text: "Website for Harbour Dental", link: dealLink(idle.id), note: "No activity for 16 days · Studio" },
          { text: "Northwind retainer", link: dealLink(late.id), note: "Close date passed · Shop" },
        ],
      },
    ]);

    // Not again this week, whatever the number of runs; deleting the notice changes nothing.
    t.store.deleteNotices();
    t.setNow("2026-12-14T08:05:00.000Z");
    expect(await remindColdDeals(t.ctx())).toBe(0);
    t.setNow("2026-12-14T16:00:00.000Z");
    expect(await remindColdDeals(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
    // Next Monday it comes again, because they are still cold.
    t.setNow("2026-12-21T08:00:00.000Z");
    expect(await remindColdDeals(t.ctx())).toBe(1);
  });

  it("names one deal by itself and opens it", async () => {
    const t = team(MONDAY);
    const deal = t.store.seedDeal({ name: "Website for Harbour Dental", ownerId: SAM, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-11-20T08:00:00.000Z", expectedCloseDate: "2026-12-01" });
    await remindColdDeals(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({
      title: "A deal is going cold: Website for Harbour Dental",
      message: "Website for Harbour Dental: close date passed, no activity for 24 days.",
      link: dealLink(deal.id),
      workspaceId: STUDIO,
    });
  });

  it("is for Monday from 8 in the morning of the person's own day, and no other day", async () => {
    const t = team("2026-12-14T07:55:00.000Z");
    for (const who of [SAM, DANA]) t.store.seedDeal({ name: "Old deal", ownerId: who, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-11-01T08:00:00.000Z" });
    expect(await remindColdDeals(t.ctx())).toBe(0);
    t.setNow("2026-12-14T08:00:00.000Z"); // Monday 08:00 in London, 03:00 in New York
    expect(await remindColdDeals(t.ctx())).toBe(1);
    expect(t.store.notices().map((n) => n.userId)).toEqual([SAM]);
    t.setNow("2026-12-14T13:00:00.000Z"); // Monday 08:00 in New York
    expect(await remindColdDeals(t.ctx())).toBe(1);
    expect(t.store.notices().map((n) => n.userId)).toEqual([SAM, DANA]);

    const tuesday = team("2026-12-15T09:00:00.000Z");
    tuesday.store.seedDeal({ name: "Old deal", ownerId: SAM, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-11-01T08:00:00.000Z" });
    expect(await remindColdDeals(tuesday.ctx())).toBe(0);
    // 23:30 UTC on Sunday is not Monday in London either.
    tuesday.setNow("2026-12-13T23:30:00.000Z");
    expect(await remindColdDeals(tuesday.ctx())).toBe(0);
    expect(tuesday.store.log()).toEqual([]);
  });

  it("says nothing to a person with no cold deal, and does not look again that week", async () => {
    const t = team(MONDAY);
    t.store.seedDeal({ name: "Fresh", ownerId: SAM, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-12-12T08:00:00.000Z" });
    expect(await remindColdDeals(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
    expect(t.store.log().filter((l) => l.userId === SAM)).toEqual([{ kind: "crm_deals_cold", subjectId: SAM, userId: SAM, slot: "2026-W51" }]);
  });

  it("leaves out the deals of a workspace the person cannot open, and obeys the switch", async () => {
    const t = team(MONDAY);
    // Ada runs the Shop only: her old Studio deal is not hers to hear about.
    t.store.seedDeal({ name: "Studio deal", ownerId: ADA, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-11-01T08:00:00.000Z" });
    t.store.seedDeal({ name: "Shop deal", ownerId: ADA, organizationId: ORG, workspaceId: SHOP, updatedAt: "2026-11-01T08:00:00.000Z" });
    t.store.seedDeal({ name: "Old deal", ownerId: SAM, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-11-01T08:00:00.000Z" });
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { crmReminders: false } });
    expect(await remindColdDeals(t.ctx())).toBe(1);
    expect(t.store.notices().map((n) => [n.userId, n.title])).toEqual([[ADA, "A deal is going cold: Shop deal"]]);
  });

  it("names three deals and counts the rest", async () => {
    const t = team(MONDAY);
    for (let i = 1; i <= 5; i++) t.store.seedDeal({ name: `Deal ${i}`, ownerId: SAM, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-11-30T08:00:00.000Z" });
    await remindColdDeals(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({
      title: "5 deals are going cold",
      message: "Deal 1: no activity for 14 days. Deal 2: no activity for 14 days. Deal 3: no activity for 14 days. And 2 more.",
    });
  });
});

describe("one rule for the page and the reminder", () => {
  it("the Deals page reads the very same function and number", () => {
    expect(page.dealHealth).toBe(dealHealth);
    expect(page.IDLE_DAYS).toBe(IDLE_DAYS);
  });

  it("flags a deal with nothing on it for IDLE_DAYS, or one past its close date", () => {
    const now = new Date("2026-12-14T08:00:00.000Z");
    const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
    expect(dealHealth({ status: "open", updatedAt: days(IDLE_DAYS - 1), expectedCloseDate: null }, null, now).attention).toBe(false);
    expect(dealHealth({ status: "open", updatedAt: days(IDLE_DAYS), expectedCloseDate: null }, null, now)).toMatchObject({ attention: true, label: `No activity for ${IDLE_DAYS} days` });
    expect(dealHealth({ status: "open", updatedAt: days(40), expectedCloseDate: null }, days(2), now).attention).toBe(false);
    expect(dealHealth({ status: "open", updatedAt: days(1), expectedCloseDate: "2026-12-01" }, null, now)).toMatchObject({ attention: true, label: "Close date passed" });
    expect(dealHealth({ status: "won", updatedAt: days(90), expectedCloseDate: "2026-01-01" }, null, now).attention).toBe(false);
  });
});
