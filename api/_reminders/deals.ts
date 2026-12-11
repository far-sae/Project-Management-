import { claimReminder, notifyPerson, plain, type Notice, type ReminderBase, type ReminderContext } from "./core.js";
import { dealLink, DEALS_PAGE } from "./crm.js";
import { dealHealth } from "./shared/dealHealth.js";
import { groupOf, type NoticeItem } from "./shared/types.js";
import { isoWeek, MORNING_HOUR, zonesInWindow } from "./times.js";

/**
 * Deals going cold: once a week, on Monday from 8 in the morning of the
 * person's own day, each deal owner gets one line that lists their open
 * deals that need attention, with a link to each.
 *
 * "Cold" is exactly what the Deals page marks (shared/dealHealth.ts): the
 * close date has passed, or nothing has happened on the deal for IDLE_DAYS.
 * The reminder only tells: it never moves a stage and never marks a deal
 * lost.
 *
 * Who: the deal's owner, for the deals of workspaces they open.
 * Switch: CRM reminders.
 */

export type OpenDeal = {
  id: string;
  name: string;
  organizationId: string;
  workspaceId: string | null;
  /** ISO moment of the deal's own last change. */
  updatedAt: string;
  /** "2026-12-01", or null. */
  expectedCloseDate: string | null;
};

export interface DealReads {
  /** The open deals this person owns. */
  openDealsOf(userId: string, limit: number): Promise<OpenDeal[]>;
  /** When something was last logged on each of these deals (a deal with nothing logged is absent). */
  lastDealActivity(dealIds: string[]): Promise<Record<string, string>>;
}

type Store = ReminderBase & DealReads;

export const DEALS_COLD = "crm_deals_cold";
/** People looked at in one run. */
export const DEALS_BATCH = 40;
const DEAL_LIMIT = 300;
const MONDAY = 1;

export type ColdDeal = { deal: OpenDeal; label: string; workspace: string };

/** "2 deals are going cold", with each deal and why. */
export function coldDealsNotice(userId: string, cold: ColdDeal[]): Notice {
  const workspaces = [...new Set(cold.map((c) => c.deal.workspaceId))];
  const named = cold.slice(0, 3).map((c) => `${plain(c.deal.name, 60)}: ${c.label.charAt(0).toLowerCase()}${c.label.slice(1)}`);
  const rest = cold.length - named.length;
  const items = cold.map((c): NoticeItem => ({ text: plain(c.deal.name, 120), link: dealLink(c.deal.id), note: [c.label, c.workspace].filter(Boolean).join(" · ") }));
  return {
    userId, type: "crm_deals_cold", prefKey: "crmReminders",
    title: cold.length === 1 ? `A deal is going cold: ${plain(cold[0].deal.name, 80)}` : `${cold.length} deals are going cold`,
    message: `${named.join(". ")}.${rest > 0 ? ` And ${rest} more.` : ""}`,
    link: cold.length === 1 ? dealLink(cold[0].deal.id) : DEALS_PAGE,
    workspaceId: workspaces.length === 1 ? workspaces[0] : null,
    details: { groups: [groupOf("Deals that need attention", items)] },
  };
}

/** The person's open deals that the Deals page would mark, in the workspaces they open. */
export async function coldDealsOf(ctx: ReminderContext<Store>, userId: string): Promise<ColdDeal[]> {
  const deals = await ctx.store.openDealsOf(userId, DEAL_LIMIT);
  if (deals.length === 0) return [];
  const reach = await ctx.reach(userId);
  const last = await ctx.store.lastDealActivity(deals.map((d) => d.id));
  const cold: ColdDeal[] = [];
  for (const deal of deals) {
    if (!(await ctx.canOpenCrm(userId, deal.organizationId, deal.workspaceId))) continue;
    const health = dealHealth({ status: "open", updatedAt: new Date(deal.updatedAt), expectedCloseDate: deal.expectedCloseDate }, last[deal.id] ? new Date(last[deal.id]) : null, ctx.now);
    if (!health.attention || !health.label) continue;
    cold.push({ deal, label: health.label, workspace: reach.workspaces.find((w) => w.workspaceId === deal.workspaceId)?.name ?? "" });
  }
  return cold;
}

/** Monday's line about cold deals, for the people whose Monday morning has come. Returns how many went out. */
export async function remindColdDeals(ctx: ReminderContext<Store>): Promise<number> {
  const { store, now } = ctx;
  const zones = zonesInWindow(await store.timeZones(), now, MORNING_HOUR, 24).filter((z) => z.weekday === MONDAY);
  if (zones.length === 0) return 0;
  const people = await store.peopleToServe(DEALS_COLD, zones.map((z) => ({ zone: z.zone, slot: isoWeek(z.date) })), DEALS_BATCH);
  const weekOf = new Map(zones.map((z) => [z.zone, isoWeek(z.date)]));
  let sent = 0;
  for (const p of people) {
    if (ctx.outOfTime()) break;
    try {
      const week = weekOf.get(p.timeZone);
      if (!week) continue;
      // Read first, then take this week's turn: a failure while reading leaves the turn for the next run.
      const cold = await coldDealsOf(ctx, p.userId);
      if (!(await claimReminder(store, DEALS_COLD, p.userId, p.userId, week))) continue;
      if (cold.length > 0 && (await notifyPerson(store, coldDealsNotice(p.userId, cold)))) sent += 1;
    } catch (e) {
      console.error("[reminders] the line about cold deals was not made", e instanceof Error ? e.name : "unknown");
    }
  }
  return sent;
}
