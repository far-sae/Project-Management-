import type { SupabaseClient } from "@supabase/supabase-js";
import type { Credits } from "../_credits/credits.js";
import { OUT_OF_CREDITS_MESSAGE, type CreditAction } from "../_credits/shared/actions.js";
import { orgRoleOf, type OrgRole } from "../_signroom/context.js";
import { AppError, StoreError } from "../_signroom/errors.js";
import { isUuid } from "../_signroom/validate.js";
import { incomingAddress } from "./inbound.js";
import { ProviderRefusal, type Offered } from "./numbersProvider.js";
import { COUNTRY_NAME, dialable, formatNumber, type CallCountry } from "./shared/numbers.js";
import type { NumberAddress, NumbersOverview, TeamNumber } from "./shared/types.js";

/**
 * A team's own phone numbers.
 *
 * From the Calls page (signed in, the owner and admins):
 *   GET    numbers             the team's numbers, what the plan includes, what one more costs
 *   GET    numbers/search      numbers that can be bought now (country, and the first digits)
 *   POST   numbers/address     the business name and address a United Kingdom number needs, once
 *   POST   numbers             buy one
 *   DELETE numbers/<id>        give one back (the owner only; it cannot be undone)
 * From the scheduler, once a day (settleNumbers): the month of every number
 * that is due. A number of the plan goes on for nothing; one beyond it is paid
 * with credits; one that cannot be paid is paused, and given back after a week.
 *
 * Every number is bought on the site's one phone account and costs the site
 * money each month, so this side fails closed: when the plan or the wallet
 * cannot be read, nothing is bought.
 */

export const NUMBERS_MAX = 10;
export const UNPAID_DAYS = 7;

export const MANAGE_ONLY_MESSAGE = "Only the owner and admins can manage phone numbers.";
export const OWNER_RELEASE_MESSAGE = "Only the owner can give a phone number back.";
export const PLAN_NEEDED_MESSAGE = "Phone numbers can be bought on the Advanced and Premium plans.";
export const TOO_MANY_NUMBERS_MESSAGE = `A team can have ${NUMBERS_MAX} phone numbers. Give one back to buy another.`;
export const BAD_NUMBER_MESSAGE = "Choose a number from the list.";
export const BAD_COUNTRY_MESSAGE = "Choose the United States or the United Kingdom.";
export const ADDRESS_NEEDED_MESSAGE = "A United Kingdom number needs your business name and address first.";
export const ADDRESS_INCOMPLETE_MESSAGE = "Fill in the business name, street, town, county and a United Kingdom postcode.";
export const ADDRESS_REFUSED_MESSAGE = "This address could not be checked. Correct it, then try again.";
export const NUMBER_GONE_MESSAGE = "This number could not be bought. It may have been taken: choose another one.";
export const NOT_BOUGHT_MESSAGE = "The number could not be bought. Nothing was charged. Please try again.";
export const NOT_REACHED_MESSAGE = "Phone numbers cannot be looked up just now. Please try again in a moment.";
export const NOT_RELEASED_MESSAGE = "The number could not be given back. Please try again.";
export const NUMBER_NOT_FOUND_MESSAGE = "This phone number was not found.";
export const PLAN_UNREADABLE_MESSAGE = "Your plan could not be checked just now. Please try again in a moment.";
export const CALLING_OFF_MESSAGE = "Calling is not set up yet.";
export const NUMBERS_NOT_SET_UP_MESSAGE = "Phone numbers are not set up yet: run supabase/crm_setup.sql in the Supabase SQL editor.";

export type NumberStatus = "active" | "unpaid" | "released";
export type NumberRow = {
  id: string;
  organizationId: string;
  number: string;
  country: CallCountry;
  providerSid: string;
  status: NumberStatus;
  boughtBy: string | null;
  boughtAt: string;
  paidUntil: string;
  unpaidSince: string | null;
  releasedAt?: string | null;
};
export type NumbersPlan = { owner: string | null; tier: string; included: number; held: number; mayBuy: boolean };
type StoredAddress = NumberAddress & { providerSid: string | null };

export interface NumbersStore {
  /** False until the database part (232) is there. */
  ready(): Promise<boolean>;
  workspaceOrg(workspaceId: string): Promise<string | null>;
  orgRole(organizationId: string, userId: string): Promise<OrgRole | null>;
  orgName(organizationId: string): Promise<string>;
  /** The team's plan as far as numbers go. Null when it cannot be read. */
  plan(organizationId: string): Promise<NumbersPlan | null>;
  /** Whether the wallet really holds one month of a number. False when it cannot be read. */
  canPay(organizationId: string, country: CallCountry): Promise<boolean>;
  /** Whether a number is one of those its plan includes. */
  included(id: string): Promise<boolean>;
  /** What a month of a number costs, in credits. */
  cost(): Promise<Record<CallCountry, number>>;
  /** A team's numbers that were not given back, oldest first. */
  numbersOf(organizationId: string): Promise<NumberRow[]>;
  numberById(id: string): Promise<NumberRow | null>;
  insertNumber(n: Pick<NumberRow, "organizationId" | "number" | "country" | "providerSid" | "boughtBy" | "boughtAt" | "paidUntil">): Promise<NumberRow>;
  patchNumber(id: string, patch: Partial<Pick<NumberRow, "status" | "paidUntil" | "unpaidSince" | "releasedAt">>): Promise<void>;
  /** Every number, of any team, whose month is over. */
  due(nowIso: string): Promise<NumberRow[]>;
  address(organizationId: string): Promise<StoredAddress | null>;
  saveAddress(organizationId: string, address: NumberAddress, providerSid: string, userId: string): Promise<void>;
  orgAdmins(organizationId: string): Promise<string[]>;
  notify(userIds: string[], title: string, message: string, link: string): Promise<void>;
}

/** The phone company, already bound to the site's account. */
export type NumbersProvider = {
  search(q: { country: CallCountry; digits?: string }): Promise<Offered[]>;
  buy(n: { number: string; voiceUrl: string; label: string; addressSid?: string; bundleSid?: string }): Promise<{ sid: string; number: string }>;
  release(sid: string): Promise<void>;
  saveAddress(x: { name: string; street: string; city: string; region: string; postalCode: string }): Promise<string>;
};

export type NumbersDeps = {
  store: NumbersStore;
  /** Null while calling is not set up. */
  provider: NumbersProvider | null;
  credits: Credits;
  now: () => Date;
  /** This site's own address: calls to a bought number are sent there. */
  site: () => string | null;
  /** The approved bundle the phone company asks for with a United Kingdom number, when the site has one. */
  ukBundleSid?: string | null;
};

type NumbersRequest = { method: string; path: string[]; body: Record<string, unknown>; query?: Record<string, string>; user: { id: string } };
type NumbersResult = { status: number; json?: unknown };

const ACTION: Record<CallCountry, CreditAction> = { US: "phone_number_month_us", GB: "phone_number_month_uk" };
const DAY_MS = 86_400_000;
const day = (iso: string): string => iso.slice(0, 10);

/** The same moment a month later; the last day of that month when it is shorter. */
export function monthAfter(iso: string): string {
  const d = new Date(iso);
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(d.getUTCDate(), last));
  return next.toISOString();
}

/** The team a request is for, for somebody who may manage its numbers. Anybody else is refused the same way. */
async function manager(d: NumbersDeps, r: NumbersRequest): Promise<{ organizationId: string; role: "owner" | "admin" }> {
  const workspaceId = r.query?.workspaceId ?? r.body.workspaceId;
  const organizationId = isUuid(workspaceId) ? await d.store.workspaceOrg(workspaceId as string) : null;
  const role = organizationId ? await d.store.orgRole(organizationId, r.user.id) : null;
  if (!organizationId || (role !== "owner" && role !== "admin")) throw new AppError(MANAGE_ONLY_MESSAGE, 403);
  if (!(await d.store.ready())) throw new AppError(NUMBERS_NOT_SET_UP_MESSAGE, 503);
  return { organizationId, role };
}

async function planOrRefuse(d: NumbersDeps, organizationId: string): Promise<NumbersPlan> {
  const plan = await d.store.plan(organizationId).catch(() => null);
  if (!plan) throw new AppError(PLAN_UNREADABLE_MESSAGE, 503);
  return plan;
}

async function overview(d: NumbersDeps, organizationId: string, role: "owner" | "admin"): Promise<NumbersOverview> {
  const [rows, plan, cost, address] = await Promise.all([
    d.store.numbersOf(organizationId),
    d.store.plan(organizationId).catch(() => null),
    d.store.cost(),
    d.store.address(organizationId),
  ]);
  const numbers: TeamNumber[] = [];
  for (const row of rows) {
    const included = plan?.mayBuy ? await d.store.included(row.id) : false;
    numbers.push({
      id: row.id,
      number: row.number,
      display: formatNumber(row.number),
      country: row.country,
      status: row.status === "unpaid" ? "unpaid" : "active",
      included,
      cost: included ? 0 : cost[row.country],
      paidUntil: row.paidUntil,
      keptUntil: row.status === "unpaid" && row.unpaidSince ? new Date(new Date(row.unpaidSince).getTime() + UNPAID_DAYS * DAY_MS).toISOString() : null,
    });
  }
  return {
    numbers,
    included: plan?.included ?? 0,
    held: plan?.held ?? rows.length,
    mayBuy: Boolean(plan?.mayBuy),
    canRelease: role === "owner",
    cost,
    max: NUMBERS_MAX,
    address: address ? { businessName: address.businessName, street: address.street, city: address.city, region: address.region, postalCode: address.postalCode } : null,
  };
}

async function list(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  const { organizationId, role } = await manager(d, r);
  // The team's own numbers are brought up to date first, so the list never shows a month that is over.
  const nowIso = d.now().toISOString();
  const due = (await d.store.numbersOf(organizationId)).filter((row) => row.paidUntil <= nowIso);
  if (due.length > 0) await settleRows(d, due).catch(() => undefined);
  return { status: 200, json: await overview(d, organizationId, role) };
}

async function search(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  const { organizationId } = await manager(d, r);
  const country = r.query?.country;
  if (country !== "US" && country !== "GB") throw new AppError(BAD_COUNTRY_MESSAGE, 400);
  if (!d.provider) throw new AppError(CALLING_OFF_MESSAGE, 503);
  if (!(await planOrRefuse(d, organizationId)).mayBuy) throw new AppError(PLAN_NEEDED_MESSAGE, 403);
  const digits = (r.query?.digits ?? "").replace(/\D/g, "").slice(0, 6);
  try {
    return { status: 200, json: { numbers: await d.provider.search({ country, ...(digits ? { digits } : {}) }) } };
  } catch (e) {
    if (e instanceof ProviderRefusal) {
      console.error("[numbers] search refused", e.code ?? e.status);
      throw new AppError(NOT_REACHED_MESSAGE, 502);
    }
    throw e;
  }
}

const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/;
const field = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");

async function saveAddress(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  const { organizationId, role } = await manager(d, r);
  if (!d.provider) throw new AppError(CALLING_OFF_MESSAGE, 503);
  const address: NumberAddress = {
    businessName: field(r.body.businessName, 100),
    street: field(r.body.street, 120),
    city: field(r.body.city, 80),
    region: field(r.body.region, 80),
    postalCode: field(r.body.postalCode, 10).toUpperCase(),
  };
  if (!address.businessName || !address.street || !address.city || !address.region || !POSTCODE.test(address.postalCode)) {
    throw new AppError(ADDRESS_INCOMPLETE_MESSAGE, 400);
  }
  let sid: string;
  try {
    sid = await d.provider.saveAddress({ name: address.businessName, street: address.street, city: address.city, region: address.region, postalCode: address.postalCode });
  } catch (e) {
    if (e instanceof ProviderRefusal) {
      console.error("[numbers] address refused", e.code ?? e.status);
      throw new AppError(e.status === 0 || e.status >= 500 ? NOT_REACHED_MESSAGE : ADDRESS_REFUSED_MESSAGE, e.status === 0 || e.status >= 500 ? 502 : 400);
    }
    throw e;
  }
  await d.store.saveAddress(organizationId, address, sid, r.user.id);
  return { status: 200, json: await overview(d, organizationId, role) };
}

async function buy(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  const { organizationId, role } = await manager(d, r);
  const site = d.site();
  if (!d.provider || !site) throw new AppError(CALLING_OFF_MESSAGE, 503);
  const country = r.body.country;
  if (country !== "US" && country !== "GB") throw new AppError(BAD_COUNTRY_MESSAGE, 400);
  const typed = typeof r.body.number === "string" ? r.body.number.trim() : "";
  const number = typed.startsWith("+") ? dialable(typed) : null;
  if (!number || !number.ok || number.country !== country) throw new AppError(BAD_NUMBER_MESSAGE, 400);

  const plan = await planOrRefuse(d, organizationId);
  if (!plan.mayBuy) throw new AppError(PLAN_NEEDED_MESSAGE, 403);
  if (plan.held >= NUMBERS_MAX) throw new AppError(TOO_MANY_NUMBERS_MESSAGE, 409);

  const address = country === "GB" ? await d.store.address(organizationId) : null;
  if (country === "GB" && !address?.providerSid) throw new AppError(ADDRESS_NEEDED_MESSAGE, 409);

  // A number beyond the plan's own costs a month of credits now. The site pays the phone company
  // for it either way, so the wallet must really hold the cost, also while nothing is refused yet.
  const nowIso = d.now().toISOString();
  const paid = plan.held >= plan.included;
  const ref = `number:${number.e164}:${day(nowIso)}`;
  if (paid) {
    if (!(await d.store.canPay(organizationId, country).catch(() => false))) throw new AppError(OUT_OF_CREDITS_MESSAGE, 402);
    await d.credits.charge({ organizationId, userId: r.user.id, action: ACTION[country], units: 1, ref, note: `Phone number ${formatNumber(number.e164)}` });
  }
  const giveBack = async (): Promise<void> => {
    if (paid) await d.credits.refund(ref);
  };

  let bought: { sid: string; number: string };
  try {
    bought = await d.provider.buy({
      number: number.e164,
      voiceUrl: incomingAddress(site),
      label: (await d.store.orgName(organizationId).catch(() => "")) || "Team number",
      ...(address?.providerSid ? { addressSid: address.providerSid } : {}),
      ...(country === "GB" && d.ukBundleSid ? { bundleSid: d.ukBundleSid } : {}),
    });
  } catch (e) {
    await giveBack();
    if (e instanceof ProviderRefusal) {
      console.error("[numbers] buying refused", e.code ?? e.status);
      if (e.status === 0 || e.status >= 500) throw new AppError(NOT_REACHED_MESSAGE, 502);
      throw new AppError(NUMBER_GONE_MESSAGE, 409);
    }
    throw e;
  }

  try {
    await d.store.insertNumber({
      organizationId, number: number.e164, country, providerSid: bought.sid, boughtBy: r.user.id, boughtAt: nowIso, paidUntil: monthAfter(nowIso),
    });
  } catch {
    // Bought, but not written down: nobody could use it or give it back. It goes back at once.
    await d.provider.release(bought.sid).catch(() => console.error("[numbers] a number that was not written down could not be given back"));
    await giveBack();
    throw new AppError(NOT_BOUGHT_MESSAGE, 500);
  }
  return { status: 200, json: await overview(d, organizationId, role) };
}

async function release(d: NumbersDeps, r: NumbersRequest, id: string): Promise<NumbersResult> {
  const { organizationId, role } = await manager(d, r);
  if (role !== "owner") throw new AppError(OWNER_RELEASE_MESSAGE, 403);
  if (!d.provider) throw new AppError(CALLING_OFF_MESSAGE, 503);
  const row = isUuid(id) ? await d.store.numberById(id) : null;
  if (!row || row.organizationId !== organizationId || row.status === "released") throw new AppError(NUMBER_NOT_FOUND_MESSAGE, 404);
  try {
    await d.provider.release(row.providerSid);
  } catch (e) {
    if (e instanceof ProviderRefusal) {
      console.error("[numbers] giving back refused", e.code ?? e.status);
      throw new AppError(NOT_RELEASED_MESSAGE, 502);
    }
    throw e;
  }
  await d.store.patchNumber(row.id, { status: "released", releasedAt: d.now().toISOString() });
  return { status: 200, json: await overview(d, organizationId, role) };
}

export async function numbersRoute(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  try {
    const [, a] = r.path;
    if (r.path[0] !== "numbers") return { status: 404, json: { error: "not found" } };
    if (r.path.length === 1 && r.method === "GET") return await list(d, r);
    if (r.path.length === 1 && r.method === "POST") return await buy(d, r);
    if (r.path.length === 2 && a === "search" && r.method === "GET") return await search(d, r);
    if (r.path.length === 2 && a === "address" && r.method === "POST") return await saveAddress(d, r);
    if (r.path.length === 2 && r.method === "DELETE") return await release(d, r, a);
    return { status: 404, json: { error: "not found" } };
  } catch (e) {
    if (e instanceof AppError) return { status: e.status, json: { error: e.message } };
    throw e;
  }
}

// ── The month of each number ────────────────────────────────────────────────

type Settled = { charged: number; unpaid: number; released: number };

const pausedNotice = (row: NumberRow, planGone: boolean): string =>
  planGone
    ? `${formatNumber(row.number)} is paused: your plan no longer includes phone numbers. Move to Advanced or Premium within ${UNPAID_DAYS} days to keep it.`
    : `${formatNumber(row.number)} is paused: your team is out of credits. Top up within ${UNPAID_DAYS} days to keep it.`;

async function tell(d: NumbersDeps, row: NumberRow, title: string, message: string): Promise<void> {
  try {
    await d.store.notify(await d.store.orgAdmins(row.organizationId), title, message, "/calls");
  } catch {
    /* the number's state is written; a notice that could not be is not worth failing for */
  }
}

async function settleRows(d: NumbersDeps, rows: NumberRow[]): Promise<Settled> {
  const out: Settled = { charged: 0, unpaid: 0, released: 0 };
  const now = d.now();
  const nowIso = now.toISOString();
  for (const row of rows) {
    try {
      if (row.status === "released") continue;
      // A team whose plan cannot be read is left exactly as it is.
      const plan = await d.store.plan(row.organizationId).catch(() => null);
      if (!plan) continue;
      const next = monthAfter(row.status === "unpaid" ? nowIso : row.paidUntil);

      if (plan.mayBuy && (await d.store.included(row.id))) {
        await d.store.patchNumber(row.id, { status: "active", paidUntil: next, unpaidSince: null });
        continue;
      }

      let paid = false;
      if (plan.mayBuy && (await d.store.canPay(row.organizationId, row.country).catch(() => false))) {
        try {
          // Named by the number and the month, so the same month is never taken twice.
          await d.credits.charge({
            organizationId: row.organizationId, action: ACTION[row.country], units: 1,
            ref: `number:${row.id}:${day(row.paidUntil)}`, note: `Phone number ${formatNumber(row.number)}, ${COUNTRY_NAME[row.country]}`,
          });
          paid = true;
        } catch (e) {
          if (!(e instanceof AppError)) throw e;
        }
      }
      if (paid) {
        await d.store.patchNumber(row.id, { status: "active", paidUntil: next, unpaidSince: null });
        out.charged += 1;
        continue;
      }

      if (row.status !== "unpaid") {
        await d.store.patchNumber(row.id, { status: "unpaid", unpaidSince: nowIso });
        out.unpaid += 1;
        await tell(d, row, "A phone number is paused", pausedNotice(row, !plan.mayBuy));
        continue;
      }
      const since = row.unpaidSince ? new Date(row.unpaidSince).getTime() : now.getTime();
      if (now.getTime() - since < UNPAID_DAYS * DAY_MS || !d.provider) continue;
      try {
        await d.provider.release(row.providerSid);
      } catch {
        // Kept as it is, and tried again at the next run.
        console.error("[numbers] an unpaid number could not be given back");
        continue;
      }
      await d.store.patchNumber(row.id, { status: "released", releasedAt: nowIso });
      out.released += 1;
      await tell(d, row, "A phone number was given back", `${formatNumber(row.number)} was not paid for and is no longer yours.`);
    } catch {
      // One number that fails does not stop the others.
      console.error("[numbers] a number could not be settled");
    }
  }
  return out;
}

/** The daily run: every number, of any team, whose month is over. */
export async function settleNumbers(d: NumbersDeps): Promise<Settled> {
  if (!(await d.store.ready())) return { charged: 0, unpaid: 0, released: 0 };
  return settleRows(d, await d.store.due(d.now().toISOString()));
}

// ── The database ────────────────────────────────────────────────────────────

type Row = Record<string, any>;

const rowOf = (r: Row): NumberRow => ({
  id: r.id,
  organizationId: r.organization_id,
  number: r.number,
  country: r.country === "GB" ? "GB" : "US",
  providerSid: r.provider_sid,
  status: r.status === "unpaid" || r.status === "released" ? r.status : "active",
  boughtBy: r.bought_by ?? null,
  boughtAt: new Date(r.bought_at).toISOString(),
  paidUntil: new Date(r.paid_until).toISOString(),
  unpaidSince: r.unpaid_since ? new Date(r.unpaid_since).toISOString() : null,
  releasedAt: r.released_at ? new Date(r.released_at).toISOString() : null,
});

export function supabaseNumbersStore(sb: SupabaseClient): NumbersStore {
  const must = <T,>(res: { data: T; error: { message?: string } | null }): T => {
    if (res.error) throw new StoreError("phone numbers");
    return res.data;
  };
  const TABLE = "org_phone_numbers";
  return {
    async ready() {
      const got = await sb.from(TABLE).select("id").limit(1);
      return !got.error;
    },
    async workspaceOrg(workspaceId) {
      const w = must(await sb.from("workspaces").select("organization_id").eq("workspace_id", workspaceId).maybeSingle()) as Row | null;
      return w && typeof w.organization_id === "string" ? w.organization_id : null;
    },
    async orgRole(organizationId, userId) {
      const o = must(await sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle()) as Row | null;
      return o ? orgRoleOf(o, userId) : null;
    },
    async orgName(organizationId) {
      const o = must(await sb.from("organizations").select("name").eq("organization_id", organizationId).maybeSingle()) as Row | null;
      return o && typeof o.name === "string" ? o.name : "";
    },
    async plan(organizationId) {
      const got = await sb.rpc("phone_numbers_plan", { p_org: organizationId });
      const p = got.error ? null : (got.data as Row | null);
      if (!p || typeof p.tier !== "string") return null;
      return { owner: typeof p.owner === "string" ? p.owner : null, tier: p.tier, included: Number(p.included) || 0, held: Number(p.held) || 0, mayBuy: p.may_buy === true };
    },
    async canPay(organizationId, country) {
      const got = await sb.rpc("phone_number_can_pay", { p_org: organizationId, p_country: country });
      return !got.error && got.data === true;
    },
    async included(id) {
      const got = await sb.rpc("phone_number_included", { p_id: id });
      return !got.error && got.data === true;
    },
    async cost() {
      const got = await sb.from("credit_costs").select("action, credits").in("action", ["phone_number_month_us", "phone_number_month_uk"]);
      const out: Record<CallCountry, number> = { US: 300, GB: 500 };
      for (const r of (got.error ? [] : ((got.data as Row[] | null) ?? []))) {
        const n = Number(r.credits);
        if (Number.isFinite(n) && n >= 0) out[r.action === "phone_number_month_uk" ? "GB" : "US"] = n;
      }
      return out;
    },
    async numbersOf(organizationId) {
      const rows = must(await sb.from(TABLE).select("*").eq("organization_id", organizationId).neq("status", "released").order("bought_at", { ascending: true })) as Row[] | null;
      return (rows ?? []).map(rowOf);
    },
    async numberById(id) {
      const r = must(await sb.from(TABLE).select("*").eq("id", id).maybeSingle()) as Row | null;
      return r ? rowOf(r) : null;
    },
    async insertNumber(n) {
      const r = must(
        await sb.from(TABLE).insert({
          organization_id: n.organizationId, number: n.number, country: n.country, provider_sid: n.providerSid,
          bought_by: n.boughtBy, bought_at: n.boughtAt, paid_until: n.paidUntil, status: "active",
        }).select("*").single(),
      ) as Row;
      return rowOf(r);
    },
    async patchNumber(id, patch) {
      const row: Row = {};
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.paidUntil !== undefined) row.paid_until = patch.paidUntil;
      if (patch.unpaidSince !== undefined) row.unpaid_since = patch.unpaidSince;
      if (patch.releasedAt !== undefined) row.released_at = patch.releasedAt;
      must(await sb.from(TABLE).update(row).eq("id", id));
    },
    async due(nowIso) {
      const rows = must(await sb.from(TABLE).select("*").neq("status", "released").lte("paid_until", nowIso).order("paid_until", { ascending: true }).limit(500)) as Row[] | null;
      return (rows ?? []).map(rowOf);
    },
    async address(organizationId) {
      const got = await sb.from("org_phone_addresses").select("*").eq("organization_id", organizationId).maybeSingle();
      const r = got.error ? null : (got.data as Row | null);
      if (!r) return null;
      return {
        businessName: r.business_name ?? "", street: r.street ?? "", city: r.city ?? "", region: r.region ?? "", postalCode: r.postal_code ?? "",
        providerSid: typeof r.provider_sid === "string" && r.provider_sid ? r.provider_sid : null,
      };
    },
    async saveAddress(organizationId, a, providerSid, userId) {
      must(
        await sb.from("org_phone_addresses").upsert(
          {
            organization_id: organizationId, business_name: a.businessName, street: a.street, city: a.city, region: a.region, postal_code: a.postalCode,
            provider_sid: providerSid, updated_by: userId, updated_at: new Date().toISOString(),
          },
          { onConflict: "organization_id" },
        ),
      );
    },
    async orgAdmins(organizationId) {
      const o = must(await sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle()) as Row | null;
      if (!o) return [];
      const members = Array.isArray(o.members) ? (o.members as Row[]) : [];
      const admins = members.filter((m) => ["owner", "admin"].includes(String(m.role))).map((m) => String(m.userId ?? m.user_id ?? "")).filter(Boolean);
      return [...new Set([...(typeof o.owner_id === "string" ? [o.owner_id] : []), ...admins])];
    },
    async notify(userIds, title, message, link) {
      if (userIds.length === 0) return;
      must(await sb.from("notifications").insert(userIds.map((user_id) => ({ user_id, type: "crm_call", title, message: message.slice(0, 300), read: false, link }))));
    },
  };
}
