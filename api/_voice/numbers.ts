import type { SupabaseClient } from "@supabase/supabase-js";
import { OUT_OF_CREDITS_MESSAGE } from "../_credits/shared/actions.js";
import { orgRoleOf, type OrgRole } from "../_signroom/context.js";
import { AppError, StoreError } from "../_signroom/errors.js";
import { isUuid } from "../_signroom/validate.js";
import { incomingAddress } from "./inbound.js";
import { ProviderRefusal, type Offered } from "./numbersProvider.js";
import { dialable, formatNumber, type CallCountry } from "./shared/numbers.js";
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
 * that is due, numbers that are to be given back, and purchases that were left
 * half way.
 *
 * Every number is bought on the site's one phone account and costs the site
 * money each month. So what decides about money is done in the database, one
 * owner at a time (232): holding a number and taking its first month before it
 * is bought, and the month of a number that is due. This file asks the
 * database, then the phone company, and never guesses: when either cannot be
 * asked, nothing is bought, nothing is paused and nothing is given back.
 */

export const NUMBERS_MAX = 10;
export const UNPAID_DAYS = 7;
/** A purchase that is still "being bought" after this long was left half way. */
export const STALE_PENDING_MS = 10 * 60_000;

export const MANAGE_ONLY_MESSAGE = "Only the owner and admins can manage phone numbers.";
export const ORG_NOT_ALLOWED_MESSAGE = "Calling is not switched on for this organisation.";
export const OWNER_RELEASE_MESSAGE = "Only the owner can give a phone number back.";
export const PLAN_NEEDED_MESSAGE = "Phone numbers cannot be bought for this team.";
export const TOO_MANY_NUMBERS_MESSAGE = `You can have ${NUMBERS_MAX} phone numbers. Give one back to buy another.`;
export const BAD_NUMBER_MESSAGE = "Choose a number from the list.";
export const BAD_COUNTRY_MESSAGE = "Choose the United States or the United Kingdom.";
export const ADDRESS_NEEDED_MESSAGE = "A United Kingdom number needs your business name and address first.";
export const ADDRESS_INCOMPLETE_MESSAGE = "Fill in the business name, street, town, county and a United Kingdom postcode.";
export const ADDRESS_REFUSED_MESSAGE = "This address could not be checked. Correct it, then try again.";
export const NUMBER_GONE_MESSAGE = "This number is no longer free. Choose another one.";
export const CANNOT_BUY_MESSAGE = "This number cannot be bought just now. Nothing was charged. Please contact support.";
export const UNCONFIRMED_MESSAGE = "We could not confirm the purchase. Look at your numbers again in a few minutes: it is either there, or nothing was charged.";
export const NOT_REACHED_MESSAGE = "Phone numbers cannot be looked up just now. Please try again in a moment.";
export const NOT_RELEASED_MESSAGE = "The number could not be given back. Please try again.";
export const NUMBER_NOT_FOUND_MESSAGE = "This phone number was not found.";
export const PLAN_UNREADABLE_MESSAGE = "Your plan could not be checked just now. Please try again in a moment.";
export const CALLING_OFF_MESSAGE = "Calling is not set up yet.";
export const NUMBERS_NOT_SET_UP_MESSAGE = "Phone numbers are not set up yet: run supabase/crm_setup.sql in the Supabase SQL editor.";

/** 'pending': held while it is being bought. 'releasing': to be given back at the phone company. */
export type NumberStatus = "pending" | "active" | "unpaid" | "releasing" | "released";
export type NumberRow = {
  id: string;
  organizationId: string;
  number: string;
  country: CallCountry;
  /** Its id at the phone company; null while it is being bought. */
  providerSid: string | null;
  status: NumberStatus;
  boughtBy: string | null;
  boughtAt: string;
  paidUntil: string;
  unpaidSince: string | null;
  releasedAt?: string | null;
};
export type NumbersPlan = { owner: string | null; tier: string; included: number; held: number; mayBuy: boolean };
/** What the database answered to "hold this number" (phone_number_reserve). */
export type Reserved = { ok: true; id: string; paid: boolean } | { ok: false; reason: "plan" | "max" | "taken" | "credits" | "number" };
/** What the database did about the month of a number (phone_number_settle). */
export type SettledState = { state: "none" | "included" | "charged" | "unpaid" | "waiting" | "releasing"; planGone?: boolean };
type StoredAddress = NumberAddress & { providerSid: string | null };

/** What is needed of the database. A method throws when the database could not be asked: not knowing is never an answer. */
export interface NumbersStore {
  /** False until the database part (232) is there. */
  ready(): Promise<boolean>;
  workspaceOrg(workspaceId: string): Promise<string | null>;
  orgRole(organizationId: string, userId: string): Promise<OrgRole | null>;
  orgName(organizationId: string): Promise<string>;
  /** The team's plan as far as numbers go. Null when it cannot be read. */
  plan(organizationId: string): Promise<NumbersPlan | null>;
  /** Whether a number is one of those its plan includes. */
  included(id: string): Promise<boolean>;
  /** What a month of a number costs, in credits. */
  cost(): Promise<Record<CallCountry, number>>;
  /** A team's numbers (in use, or paused), oldest first. */
  numbersOf(organizationId: string): Promise<NumberRow[]>;
  numberById(id: string): Promise<NumberRow | null>;
  /** Holds a number before it is bought, and takes its first month when it is not one of the plan's own. */
  reserve(organizationId: string, userId: string, number: string, country: CallCountry, max: number): Promise<Reserved>;
  /** The held number was bought. False when it was not held any more. */
  confirm(id: string, providerSid: string): Promise<boolean>;
  /** The held number was not bought: it is let go and what it took is given back. */
  cancel(id: string): Promise<void>;
  /** The month of one number that is due. */
  settle(id: string, unpaidDays: number): Promise<SettledState>;
  /** Changes a number's state only when it is still in the state it was read in. False when it was not. */
  setStatus(id: string, from: NumberStatus, to: NumberStatus, at?: string): Promise<boolean>;
  /** Every number, of any team, in use or paused, whose month is over. */
  due(nowIso: string): Promise<NumberRow[]>;
  /** Numbers that are to be given back at the phone company. */
  releasing(): Promise<NumberRow[]>;
  /** Numbers still "being bought" since before this moment. */
  stalePending(beforeIso: string): Promise<NumberRow[]>;
  address(organizationId: string): Promise<StoredAddress | null>;
  saveAddress(organizationId: string, address: NumberAddress, providerSid: string, userId: string): Promise<void>;
  orgAdmins(organizationId: string): Promise<string[]>;
  notify(userIds: string[], title: string, message: string, link: string): Promise<void>;
}

/** The phone company, already bound to the site's account. */
export type NumbersProvider = {
  search(q: { country: CallCountry; digits?: string; exact?: string }): Promise<Offered[]>;
  buy(n: { number: string; voiceUrl: string; label: string; addressSid?: string; bundleSid?: string }): Promise<{ sid: string; number: string }>;
  /** Whether the site has this number: its id, or null. Throws when it cannot be told. */
  find(number: string): Promise<string | null>;
  release(sid: string): Promise<void>;
  saveAddress(x: { name: string; street: string; city: string; region: string; postalCode: string }): Promise<string>;
};

export type NumbersDeps = {
  store: NumbersStore;
  /** Null while calling is not set up. */
  provider: NumbersProvider | null;
  now: () => Date;
  /** This site's own address: calls to a bought number are sent there. */
  site: () => string | null;
  /** The approved bundle the phone company asks for with a United Kingdom number, when the site has one. */
  ukBundleSid?: string | null;
  /** The organisations that may use the site's phone account. Empty: every organisation may. Not read when `mayCall` is given. */
  allowedOrgs?: string[];
  /** Whether this organisation may use the site's phone account: the calling rule (see `callingWallet`). */
  mayCall?: (organizationId: string) => Promise<boolean>;
  /** So many tries an hour for one person. Throws an AppError (429) when there were too many. Nothing is counted when left out. */
  limit?: (userId: string, what: "buy" | "search" | "address") => Promise<void>;
};

type NumbersRequest = { method: string; path: string[]; body: Record<string, unknown>; query?: Record<string, string>; user: { id: string } };
type NumbersResult = { status: number; json?: unknown };

const DAY_MS = 86_400_000;
/** The phone company's code for "this number is not available". */
const NOT_AVAILABLE_CODE = 21422;
/** An answer that says nothing about what happened: it could not be reached, or it failed on its side. */
const unclear = (e: ProviderRefusal): boolean => e.status === 0 || e.status >= 500;

/** The team a request is for, for somebody who may manage its numbers. Anybody else is refused the same way. */
async function manager(d: NumbersDeps, r: NumbersRequest): Promise<{ organizationId: string; role: "owner" | "admin" }> {
  const workspaceId = r.query?.workspaceId ?? r.body.workspaceId;
  const organizationId = isUuid(workspaceId) ? await d.store.workspaceOrg(workspaceId as string) : null;
  const role = organizationId ? await d.store.orgRole(organizationId, r.user.id) : null;
  if (!organizationId || (role !== "owner" && role !== "admin")) throw new AppError(MANAGE_ONLY_MESSAGE, 403);
  // The phone account is one for the whole site: only the teams that may call may use it.
  if (d.mayCall) {
    if (!(await d.mayCall(organizationId))) throw new AppError(ORG_NOT_ALLOWED_MESSAGE, 403);
  } else {
    const allowed = d.allowedOrgs ?? [];
    if (allowed.length > 0 && !allowed.includes(organizationId.toLowerCase())) throw new AppError(ORG_NOT_ALLOWED_MESSAGE, 403);
  }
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
    // For the page only: when it cannot be told, the number is shown at its price.
    const included = plan?.mayBuy ? await d.store.included(row.id).catch(() => false) : false;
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
  if (due.length > 0) await settleDue(d, due).catch(() => undefined);
  return { status: 200, json: await overview(d, organizationId, role) };
}

async function search(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  const { organizationId } = await manager(d, r);
  const country = r.query?.country;
  if (country !== "US" && country !== "GB") throw new AppError(BAD_COUNTRY_MESSAGE, 400);
  if (!d.provider) throw new AppError(CALLING_OFF_MESSAGE, 503);
  if (!(await planOrRefuse(d, organizationId)).mayBuy) throw new AppError(PLAN_NEEDED_MESSAGE, 403);
  await d.limit?.(r.user.id, "search");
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
  // An address is written at the phone company on the site's account: only for a team that can buy a number with it.
  if (!(await planOrRefuse(d, organizationId)).mayBuy) throw new AppError(PLAN_NEEDED_MESSAGE, 403);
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
  await d.limit?.(r.user.id, "address");
  let sid: string;
  try {
    sid = await d.provider.saveAddress({ name: address.businessName, street: address.street, city: address.city, region: address.region, postalCode: address.postalCode });
  } catch (e) {
    if (e instanceof ProviderRefusal) {
      console.error("[numbers] address refused", e.code ?? e.status);
      throw new AppError(unclear(e) ? NOT_REACHED_MESSAGE : ADDRESS_REFUSED_MESSAGE, unclear(e) ? 502 : 400);
    }
    throw e;
  }
  await d.store.saveAddress(organizationId, address, sid, r.user.id);
  return { status: 200, json: await overview(d, organizationId, role) };
}

const REFUSED: Record<Exclude<Reserved, { ok: true }>["reason"], [string, number]> = {
  plan: [PLAN_NEEDED_MESSAGE, 403],
  max: [TOO_MANY_NUMBERS_MESSAGE, 409],
  taken: [NUMBER_GONE_MESSAGE, 409],
  credits: [OUT_OF_CREDITS_MESSAGE, 402],
  number: [BAD_NUMBER_MESSAGE, 400],
};

async function buy(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  const { organizationId, role } = await manager(d, r);
  const site = d.site();
  const provider = d.provider;
  if (!provider || !site) throw new AppError(CALLING_OFF_MESSAGE, 503);
  const country = r.body.country;
  if (country !== "US" && country !== "GB") throw new AppError(BAD_COUNTRY_MESSAGE, 400);
  const typed = typeof r.body.number === "string" ? r.body.number.trim() : "";
  const number = typed.startsWith("+") ? dialable(typed) : null;
  if (!number || !number.ok || number.country !== country) throw new AppError(BAD_NUMBER_MESSAGE, 400);

  const address = country === "GB" ? await d.store.address(organizationId) : null;
  if (country === "GB" && !address?.providerSid) throw new AppError(ADDRESS_NEEDED_MESSAGE, 409);
  await d.limit?.(r.user.id, "buy");

  // Only a number that is offered here: a local one of that country, free now. Whatever was typed
  // into the request, a freephone, mobile or Canadian number is never bought at this price.
  let offered: Offered[];
  try {
    offered = await provider.search({ country, exact: number.e164 });
  } catch (e) {
    if (e instanceof ProviderRefusal) {
      console.error("[numbers] the check before buying was refused", e.code ?? e.status);
      throw new AppError(NOT_REACHED_MESSAGE, 502);
    }
    throw e;
  }
  if (!offered.some((n) => n.number === number.e164)) throw new AppError(NUMBER_GONE_MESSAGE, 409);

  // Held in the database first, one owner at a time: whether it is the plan's own or paid for, the
  // most an owner may hold, and the credits. From here it is counted, bought or not.
  let held: Reserved;
  try {
    held = await d.store.reserve(organizationId, r.user.id, number.e164, country, NUMBERS_MAX);
  } catch {
    throw new AppError(PLAN_UNREADABLE_MESSAGE, 503);
  }
  if (!held.ok) throw new AppError(...REFUSED[held.reason]);

  const keep = async (sid: string): Promise<NumbersResult> => {
    let written = false;
    try {
      written = await d.store.confirm(held.id, sid);
    } catch {
      written = false;
    }
    if (!written) {
      // Bought, and still only held here: the daily run finds it at the phone company and finishes.
      console.error("[numbers] a bought number could not be written down", sid);
      throw new AppError(UNCONFIRMED_MESSAGE, 502);
    }
    return { status: 200, json: await overview(d, organizationId, role) };
  };

  let bought: { sid: string; number: string };
  try {
    bought = await provider.buy({
      number: number.e164,
      voiceUrl: incomingAddress(site),
      label: (await d.store.orgName(organizationId).catch(() => "")) || "Team number",
      ...(address?.providerSid ? { addressSid: address.providerSid } : {}),
      ...(country === "GB" && d.ukBundleSid ? { bundleSid: d.ukBundleSid } : {}),
    });
  } catch (e) {
    if (!(e instanceof ProviderRefusal)) {
      await d.store.cancel(held.id).catch(() => undefined);
      throw e;
    }
    console.error("[numbers] buying refused", e.code ?? e.status);
    if (!unclear(e)) {
      // A clear no: nothing was bought. The number is let go with what it took.
      await d.store.cancel(held.id);
      throw new AppError(e.code === NOT_AVAILABLE_CODE ? NUMBER_GONE_MESSAGE : CANNOT_BUY_MESSAGE, 409);
    }
    // No answer, or a failure on their side: it may have been bought all the same. Look.
    let sid: string | null;
    try {
      sid = await provider.find(number.e164);
    } catch {
      // It cannot be told now. The number stays held; the daily run looks again.
      throw new AppError(UNCONFIRMED_MESSAGE, 502);
    }
    if (sid) return keep(sid);
    await d.store.cancel(held.id);
    throw new AppError(NOT_REACHED_MESSAGE, 502);
  }
  return keep(bought.sid);
}

async function release(d: NumbersDeps, r: NumbersRequest, id: string): Promise<NumbersResult> {
  const { organizationId, role } = await manager(d, r);
  if (role !== "owner") throw new AppError(OWNER_RELEASE_MESSAGE, 403);
  if (!d.provider) throw new AppError(CALLING_OFF_MESSAGE, 503);
  const row = isUuid(id) ? await d.store.numberById(id) : null;
  if (!row || row.organizationId !== organizationId || (row.status !== "active" && row.status !== "unpaid") || !row.providerSid) {
    throw new AppError(NUMBER_NOT_FOUND_MESSAGE, 404);
  }
  const was = row.status;
  // Marked first, so that nothing else (the daily run, a second press) acts on it meanwhile.
  if (!(await d.store.setStatus(row.id, was, "releasing"))) throw new AppError(NUMBER_NOT_FOUND_MESSAGE, 404);
  try {
    await d.provider.release(row.providerSid);
  } catch (e) {
    await d.store.setStatus(row.id, "releasing", was).catch(() => undefined);
    if (e instanceof ProviderRefusal) {
      console.error("[numbers] giving back refused", e.code ?? e.status);
      throw new AppError(NOT_RELEASED_MESSAGE, 502);
    }
    throw e;
  }
  await d.store.setStatus(row.id, "releasing", "released", d.now().toISOString());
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

// ── The daily run ───────────────────────────────────────────────────────────

type Settled = { charged: number; unpaid: number; released: number };
const nothing = (): Settled => ({ charged: 0, unpaid: 0, released: 0 });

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

/** The month of each of these numbers, as the database settles it. One that could not be asked about is left as it is. */
async function settleDue(d: NumbersDeps, rows: NumberRow[]): Promise<Settled> {
  const out = nothing();
  for (const row of rows) {
    try {
      const done = await d.store.settle(row.id, UNPAID_DAYS);
      if (done.state === "charged") out.charged += 1;
      if (done.state === "unpaid") {
        out.unpaid += 1;
        await tell(d, row, "A phone number is paused", pausedNotice(row, done.planGone === true));
      }
    } catch {
      // Not knowing is never "cannot pay": nothing is paused or given back on a failure.
      console.error("[numbers] a number could not be settled");
    }
  }
  return out;
}

/** Gives back at the phone company every number that is marked for it. One that fails stays marked, for the next run. */
async function giveBack(d: NumbersDeps): Promise<number> {
  if (!d.provider) return 0;
  let released = 0;
  for (const row of await d.store.releasing()) {
    try {
      if (row.providerSid) await d.provider.release(row.providerSid);
      if (!(await d.store.setStatus(row.id, "releasing", "released", d.now().toISOString()))) continue;
      released += 1;
      await tell(d, row, "A phone number was given back", `${formatNumber(row.number)} is no longer yours.`);
    } catch {
      console.error("[numbers] a number could not be given back", row.providerSid ?? "");
    }
  }
  return released;
}

/** Finishes purchases that were left half way: kept when the site has the number, let go (with what it took) when it has not. */
async function finishPending(d: NumbersDeps): Promise<void> {
  if (!d.provider) return;
  const before = new Date(d.now().getTime() - STALE_PENDING_MS).toISOString();
  for (const row of await d.store.stalePending(before)) {
    try {
      const sid = await d.provider.find(row.number);
      if (sid) await d.store.confirm(row.id, sid);
      else await d.store.cancel(row.id);
    } catch {
      // It cannot be told now: left held, and looked at again at the next run.
      console.error("[numbers] a purchase left half way could not be looked up");
    }
  }
}

/** The daily run: every number, of any team, whose month is over; then what is to be given back; then what was left half way. */
export async function settleNumbers(d: NumbersDeps): Promise<Settled> {
  if (!(await d.store.ready())) return nothing();
  const out = await settleDue(d, await d.store.due(d.now().toISOString()));
  out.released = await giveBack(d).catch(() => 0);
  await finishPending(d).catch(() => undefined);
  return out;
}

// ── The database ────────────────────────────────────────────────────────────

type Row = Record<string, any>;

const rowOf = (r: Row): NumberRow => ({
  id: r.id,
  organizationId: r.organization_id,
  number: r.number,
  country: r.country === "GB" ? "GB" : "US",
  providerSid: typeof r.provider_sid === "string" && r.provider_sid ? r.provider_sid : null,
  status: ["pending", "unpaid", "releasing", "released"].includes(r.status) ? r.status : "active",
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
    async included(id) {
      return must(await sb.rpc("phone_number_included", { p_id: id })) === true;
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
      const rows = must(await sb.from(TABLE).select("*").eq("organization_id", organizationId).in("status", ["active", "unpaid"]).order("bought_at", { ascending: true })) as Row[] | null;
      return (rows ?? []).map(rowOf);
    },
    async numberById(id) {
      const r = must(await sb.from(TABLE).select("*").eq("id", id).maybeSingle()) as Row | null;
      return r ? rowOf(r) : null;
    },
    async reserve(organizationId, userId, number, country, max) {
      const got = must(await sb.rpc("phone_number_reserve", { p_org: organizationId, p_user: userId, p_number: number, p_country: country, p_max: max })) as Row | null;
      if (!got || typeof got.ok !== "boolean") throw new StoreError("phone numbers");
      if (got.ok) {
        if (typeof got.id !== "string") throw new StoreError("phone numbers");
        return { ok: true, id: got.id, paid: got.paid === true };
      }
      const reason = ["plan", "max", "taken", "credits", "number"].includes(got.reason) ? got.reason : "plan";
      return { ok: false, reason };
    },
    async confirm(id, providerSid) {
      return must(await sb.rpc("phone_number_confirm", { p_id: id, p_sid: providerSid })) === true;
    },
    async cancel(id) {
      must(await sb.rpc("phone_number_cancel", { p_id: id }));
    },
    async settle(id, unpaidDays) {
      const got = must(await sb.rpc("phone_number_settle", { p_id: id, p_unpaid_days: unpaidDays })) as Row | null;
      const state = got && ["none", "included", "charged", "unpaid", "waiting", "releasing"].includes(got.state) ? got.state : null;
      if (!state) throw new StoreError("phone numbers");
      return { state, planGone: got?.plan_gone === true };
    },
    async setStatus(id, from, to, at) {
      const patch: Row = { status: to };
      if (to === "released") patch.released_at = at ?? new Date().toISOString();
      const rows = must(await sb.from(TABLE).update(patch).eq("id", id).eq("status", from).select("id")) as Row[] | null;
      return (rows ?? []).length > 0;
    },
    async due(nowIso) {
      const rows = must(await sb.from(TABLE).select("*").in("status", ["active", "unpaid"]).lte("paid_until", nowIso).order("paid_until", { ascending: true }).limit(500)) as Row[] | null;
      return (rows ?? []).map(rowOf);
    },
    async releasing() {
      const rows = must(await sb.from(TABLE).select("*").eq("status", "releasing").limit(200)) as Row[] | null;
      return (rows ?? []).map(rowOf);
    },
    async stalePending(beforeIso) {
      const rows = must(await sb.from(TABLE).select("*").eq("status", "pending").lt("bought_at", beforeIso).limit(200)) as Row[] | null;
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
