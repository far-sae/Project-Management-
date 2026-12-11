import type { SupabaseClient } from "@supabase/supabase-js";
import { OUT_OF_CREDITS_MESSAGE } from "../_credits/shared/actions.js";
import { orgRoleOf, type OrgRole } from "../_signroom/context.js";
import { AppError, StoreError } from "../_signroom/errors.js";
import { isUuid } from "../_signroom/validate.js";
import { incomingAddress } from "./inbound.js";
import { ProviderRefusal, type Offered } from "./numbersProvider.js";
import { dialable, formatNumber, COUNTRY_NAME, UNPAID_DAYS, type CallCountry } from "./shared/numbers.js";
import {
  BUSINESS_TYPES, type NumberBuyAnswer, type NumberDetails, type NumberRequestView, type NumberReviewItem, type NumberReviewList, type NumbersOverview, type TeamNumber,
} from "./shared/types.js";

/**
 * A team's own phone numbers.
 *
 * From the Calls page (signed in, the owner and admins):
 *   GET    numbers             the team's numbers, what the plan includes, what one more costs
 *   GET    numbers/search      numbers that can be bought now (country, and the first digits)
 *   POST   numbers/address     the business details a number needs, once per country
 *   POST   numbers             buy one, or (most teams) ask for it: the site owner checks it first
 *   DELETE numbers/<id>        give one back (the owner only; it cannot be undone)
 * For the people who run the site only (APP_OWNER_USER_IDS / VITE_APP_OWNER_USER_IDS, by user id):
 *   GET    numbers/review                 every request, the open ones first
 *   POST   numbers/review/<id>/approve    buy it for the team (the usual purchase); { similar: true }
 *                                         buys another free number in the same area instead
 *   POST   numbers/review/<id>/refuse     with a short reason, which the team sees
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
/** How long a number that is not paid for is kept: shared with the reminder that warns before it is given back. */
export { UNPAID_DAYS };
/** A purchase that is still "being bought" after this long was left half way. */
export const STALE_PENDING_MS = 10 * 60_000;

export const MANAGE_ONLY_MESSAGE = "Only the owner and admins can manage phone numbers.";
export const ORG_NOT_ALLOWED_MESSAGE = "Calling is not switched on for this organisation.";
export const OWNER_RELEASE_MESSAGE = "Only the owner can give a phone number back.";
export const PLAN_NEEDED_MESSAGE = "Phone numbers cannot be bought for this team.";
export const TOO_MANY_NUMBERS_MESSAGE = `You can have ${NUMBERS_MAX} phone numbers. Give one back to buy another.`;
export const BAD_NUMBER_MESSAGE = "Choose a number from the list.";
export const BAD_COUNTRY_MESSAGE = "Choose the United States or the United Kingdom.";
export const DETAILS_NEEDED_MESSAGE = "Fill in your business details first.";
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

/** Requests one team may have waiting at the same time. */
export const REQUESTS_OPEN_MAX = 3;
export const ALREADY_ASKED_MESSAGE = "You have already asked for this number. Wait for the answer.";
export const TOO_MANY_REQUESTS_MESSAGE = `You have ${REQUESTS_OPEN_MAX} requests waiting. Wait for an answer first.`;
export const REVIEW_ONLY_MESSAGE = "Only the people who run TaskCalendar can do this.";
export const REQUEST_NOT_FOUND_MESSAGE = "This request was not found.";
export const ALREADY_ANSWERED_MESSAGE = "This request was answered already.";
export const REQUEST_GONE_MESSAGE = "Someone else took this exact number. Buy a similar number in the same area, or refuse.";
export const NO_SIMILAR_MESSAGE = "No number is free in this area just now. Try again later, or refuse.";
export const REASON_NEEDED_MESSAGE = "Write a short reason. The team will see it.";
export const REASON_MAX = 300;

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
/** The business details of a team for one country, with the address's id at the phone company (United Kingdom only). */
export type StoredDetails = NumberDetails & { providerSid: string | null };

export type RequestStatus = "waiting" | "buying" | "approved" | "refused" | "cancelled";
/** A team's request for a number (257). */
export type RequestRow = {
  id: string;
  organizationId: string;
  requestedBy: string | null;
  number: string;
  country: CallCountry;
  /** What to look for a similar number by: a US area code ("415"), the first digits of a UK number ("020"). */
  area: string;
  place: string;
  /** The business details as they were when the team asked. */
  details: NumberDetails;
  status: RequestStatus;
  reason: string | null;
  /** When the site owner said yes and buying began. */
  claimedAt: string | null;
  /** The number held or bought for it (org_phone_numbers). */
  phoneNumberId: string | null;
  boughtNumber: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
};
export type NewRequest = Pick<RequestRow, "organizationId" | "requestedBy" | "number" | "country" | "area" | "place" | "details">;
export type RequestPatch = Partial<Pick<RequestRow, "status" | "reason" | "claimedAt" | "phoneNumberId" | "boughtNumber" | "decidedBy" | "decidedAt">>;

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
  /** The business details a team gave for numbers of one country. */
  details(organizationId: string, country: CallCountry): Promise<StoredDetails | null>;
  saveDetails(organizationId: string, country: CallCountry, details: NumberDetails, providerSid: string | null, userId: string): Promise<void>;
  /** Saves a request as waiting. Null when the team has an open request for this number already. */
  createRequest(r: NewRequest): Promise<string | null>;
  /** A team's requests (not the cancelled ones), newest first. */
  requestsOf(organizationId: string): Promise<RequestRow[]>;
  requestById(id: string): Promise<RequestRow | null>;
  /** For the site owner: the open requests of every team, then the latest answered ones, newest first. */
  reviewList(): Promise<RequestRow[]>;
  /** Changes a request only while it is in one of the states it was read in. False when it was not. */
  updateRequest(id: string, from: RequestStatus[], patch: RequestPatch): Promise<boolean>;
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
  /**
   * The site owner checks every number before a team gets it. When left out, every team buys at once
   * and nobody can answer requests.
   */
  approval?: {
    /** The people who run the site, by user id: only they answer requests, and they buy at once. */
    appOwners: string[];
    /** The site owner's own teams buy at once. Asked for approval when it cannot be told. */
    house: (organizationId: string) => Promise<boolean>;
    /** Emails the people who run the site. A failure is not the team's problem. */
    mail?: (subject: string, text: string) => Promise<void>;
  };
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

const COUNTRIES: CallCountry[] = ["US", "GB"];

/** Every detail a number needs is there (a United Kingdom one also needs its address at the phone company). */
function detailsDone(details: StoredDetails | null, country: CallCountry): boolean {
  if (!details) return false;
  try {
    readDetails(details as unknown as Record<string, unknown>, country);
  } catch {
    return false;
  }
  return country === "US" || Boolean(details.providerSid);
}

const plainDetails = (x: StoredDetails): NumberDetails => ({
  businessName: x.businessName, contactName: x.contactName, email: x.email, phone: x.phone, website: x.website, businessType: x.businessType,
  street: x.street, city: x.city, region: x.region, postalCode: x.postalCode, country: x.country, useCase: x.useCase,
});

/** A request as its team sees it: never who answered. */
const requestView = (r: RequestRow): NumberRequestView => ({
  id: r.id,
  number: r.number,
  display: formatNumber(r.number),
  country: r.country,
  place: r.place,
  status: r.status === "approved" || r.status === "refused" ? r.status : "waiting",
  reason: r.status === "refused" ? r.reason : null,
  boughtDisplay: r.status === "approved" && r.boughtNumber && r.boughtNumber !== r.number ? formatNumber(r.boughtNumber) : null,
  askedAt: r.createdAt,
  decidedAt: r.status === "approved" || r.status === "refused" ? r.decidedAt : null,
});

/** Whether this team asks for a number rather than buying it at once. Asked for approval when it cannot be told. */
async function needsApproval(d: NumbersDeps, organizationId: string, userId: string): Promise<boolean> {
  const a = d.approval;
  if (!a) return false;
  if (a.appOwners.includes(userId.toLowerCase())) return false;
  try {
    return !(await a.house(organizationId));
  } catch {
    return true;
  }
}

async function overview(d: NumbersDeps, organizationId: string, role: "owner" | "admin", userId: string): Promise<NumbersOverview> {
  const [rows, plan, cost, us, gb, requests, approval] = await Promise.all([
    d.store.numbersOf(organizationId),
    d.store.plan(organizationId).catch(() => null),
    d.store.cost(),
    d.store.details(organizationId, "US"),
    d.store.details(organizationId, "GB"),
    d.store.requestsOf(organizationId),
    needsApproval(d, organizationId, userId),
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
    details: { US: us ? plainDetails(us) : null, GB: gb ? plainDetails(gb) : null },
    detailsDone: { US: detailsDone(us, "US"), GB: detailsDone(gb, "GB") },
    needsApproval: approval,
    requests: requests.slice(0, 20).map(requestView),
  };
}

async function list(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  const { organizationId, role } = await manager(d, r);
  // The team's own numbers are brought up to date first, so the list never shows a month that is over.
  const nowIso = d.now().toISOString();
  const due = (await d.store.numbersOf(organizationId)).filter((row) => row.paidUntil <= nowIso);
  if (due.length > 0) await settleDue(d, due).catch(() => undefined);
  return { status: 200, json: await overview(d, organizationId, role, r.user.id) };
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

// ── The business details ────────────────────────────────────────────────────

const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/;
const ZIP = /^\d{5}(-\d{4})?$/;
const OTHER_POSTAL = /^[A-Z0-9][A-Z0-9 -]{1,11}$/;
const EMAIL = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/;
const WEBSITE = /^(https?:\/\/)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?(\/\S*)?$/i;
/** The countries a business may be in, by their two letters. */
export const BUSINESS_COUNTRIES = ["US", "GB", "CA", "IE", "AU", "NZ", "DE", "FR", "ES", "IT", "NL", "BE", "SE", "DK", "NO", "FI", "CH", "AT", "PT", "PL", "IN", "PK", "AE", "SG", "ZA"] as const;
const field = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");

/** The details from a request's body, cleaned, or the first thing that is wrong in plain words (400). */
export function readDetails(body: Record<string, unknown>, numberCountry: CallCountry): NumberDetails {
  const bad = (message: string): never => { throw new AppError(message, 400); };
  const country = field(body.country, 2).toUpperCase();
  const x: NumberDetails = {
    businessName: field(body.businessName, 100),
    contactName: field(body.contactName, 100),
    email: field(body.email, 254).toLowerCase(),
    phone: field(body.phone, 30),
    website: field(body.website, 200),
    businessType: (BUSINESS_TYPES as readonly string[]).includes(String(body.businessType)) ? (body.businessType as NumberDetails["businessType"]) : "",
    street: field(body.street, 120),
    city: field(body.city, 80),
    region: field(body.region, 80),
    postalCode: field(body.postalCode, 12).toUpperCase(),
    country,
    useCase: field(body.useCase, 300),
  };
  if (!x.businessName) bad("Write the legal name of the business.");
  if (!x.contactName) bad("Write the name of the person we can contact.");
  if (!EMAIL.test(x.email)) bad("Write a valid email address.");
  const digits = x.phone.replace(/\D/g, "").length;
  if (!/^[+\d\s().-]+$/.test(x.phone) || digits < 7 || digits > 15) bad("Write a valid phone number.");
  if (x.website && !WEBSITE.test(x.website)) bad("Write a valid website, or leave it empty.");
  if (!x.businessType) bad("Choose the type of business.");
  if (!x.street) bad("Write the street.");
  if (!x.city) bad("Write the town or city.");
  if (!x.region) bad("Write the state, county or region.");
  if (!(BUSINESS_COUNTRIES as readonly string[]).includes(x.country)) bad("Choose the country of the business.");
  // The phone company asks a United Kingdom number for an address in the United Kingdom.
  if (numberCountry === "GB" && x.country !== "GB") bad("A United Kingdom number needs a business address in the United Kingdom.");
  if (x.country === "GB" && !POSTCODE.test(x.postalCode)) bad("Write a valid United Kingdom postcode.");
  if (x.country === "US" && !ZIP.test(x.postalCode)) bad("Write a valid ZIP code.");
  if (!OTHER_POSTAL.test(x.postalCode)) bad("Write a valid postcode.");
  if (x.useCase.length < 3) bad("Say in a few words what the number is for.");
  return x;
}

async function saveDetails(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  const { organizationId, role } = await manager(d, r);
  if (!d.provider) throw new AppError(CALLING_OFF_MESSAGE, 503);
  // Details are kept (and a United Kingdom address written at the phone company) only for a team that can have a number.
  if (!(await planOrRefuse(d, organizationId)).mayBuy) throw new AppError(PLAN_NEEDED_MESSAGE, 403);
  // Given before for a United Kingdom number only, so that is what a body without a country is for.
  const numberCountry: CallCountry = r.body.numberCountry === "US" ? "US" : "GB";
  const details = readDetails(r.body, numberCountry);
  await d.limit?.(r.user.id, "address");
  let sid: string | null = null;
  if (numberCountry === "GB") {
    try {
      sid = await d.provider.saveAddress({ name: details.businessName, street: details.street, city: details.city, region: details.region, postalCode: details.postalCode });
    } catch (e) {
      if (e instanceof ProviderRefusal) {
        console.error("[numbers] address refused", e.code ?? e.status);
        throw new AppError(unclear(e) ? NOT_REACHED_MESSAGE : ADDRESS_REFUSED_MESSAGE, unclear(e) ? 502 : 400);
      }
      throw e;
    }
  }
  await d.store.saveDetails(organizationId, numberCountry, details, sid, r.user.id);
  return { status: 200, json: await overview(d, organizationId, role, r.user.id) };
}

// ── Buying ──────────────────────────────────────────────────────────────────

const REFUSED: Record<Exclude<Reserved, { ok: true }>["reason"], [string, number]> = {
  plan: [PLAN_NEEDED_MESSAGE, 403],
  max: [TOO_MANY_NUMBERS_MESSAGE, 409],
  taken: [NUMBER_GONE_MESSAGE, 409],
  credits: [OUT_OF_CREDITS_MESSAGE, 402],
  number: [BAD_NUMBER_MESSAGE, 400],
};

/** Is this number one that is sold here: a local one of that country, free now? Where it is, or null. */
async function offeredNow(provider: NumbersProvider, country: CallCountry, number: string): Promise<Offered | null> {
  try {
    return (await provider.search({ country, exact: number })).find((n) => n.number === number) ?? null;
  } catch (e) {
    if (e instanceof ProviderRefusal) {
      console.error("[numbers] the check before buying was refused", e.code ?? e.status);
      throw new AppError(NOT_REACHED_MESSAGE, 502);
    }
    throw e;
  }
}

type Purchase = { organizationId: string; userId: string; number: string; country: CallCountry };

/**
 * Buys a number for a team: checked to be sold here, held in the database (the plan's own, or a month of
 * credits), bought at the phone company, written down. `held` hears the id it was held under.
 * Throws an AppError when it was not bought, or when that cannot be told yet (UNCONFIRMED_MESSAGE).
 */
async function purchase(d: NumbersDeps, p: Purchase, held?: (id: string) => Promise<void>): Promise<void> {
  const site = d.site();
  const provider = d.provider;
  if (!provider || !site) throw new AppError(CALLING_OFF_MESSAGE, 503);
  const address = p.country === "GB" ? await d.store.details(p.organizationId, "GB") : null;
  if (p.country === "GB" && !address?.providerSid) throw new AppError(DETAILS_NEEDED_MESSAGE, 409);

  // Only a number that is offered here: a local one of that country, free now. Whatever was typed
  // into the request, a freephone, mobile or Canadian number is never bought at this price.
  if (!(await offeredNow(provider, p.country, p.number))) throw new AppError(NUMBER_GONE_MESSAGE, 409);

  // Held in the database first, one owner at a time: whether it is the plan's own or paid for, the
  // most an owner may hold, and the credits. From here it is counted, bought or not.
  let hold: Reserved;
  try {
    hold = await d.store.reserve(p.organizationId, p.userId, p.number, p.country, NUMBERS_MAX);
  } catch {
    throw new AppError(PLAN_UNREADABLE_MESSAGE, 503);
  }
  if (!hold.ok) throw new AppError(...REFUSED[hold.reason]);
  const heldId = hold.id;
  await held?.(heldId).catch(() => undefined);

  const keep = async (sid: string): Promise<void> => {
    let written = false;
    try {
      written = await d.store.confirm(heldId, sid);
    } catch {
      written = false;
    }
    if (!written) {
      // Bought, and still only held here: the daily run finds it at the phone company and finishes.
      console.error("[numbers] a bought number could not be written down", sid);
      throw new AppError(UNCONFIRMED_MESSAGE, 502);
    }
  };

  let bought: { sid: string; number: string };
  try {
    bought = await provider.buy({
      number: p.number,
      voiceUrl: incomingAddress(site),
      label: (await d.store.orgName(p.organizationId).catch(() => "")) || "Team number",
      ...(address?.providerSid ? { addressSid: address.providerSid } : {}),
      ...(p.country === "GB" && d.ukBundleSid ? { bundleSid: d.ukBundleSid } : {}),
    });
  } catch (e) {
    if (!(e instanceof ProviderRefusal)) {
      await d.store.cancel(heldId).catch(() => undefined);
      throw e;
    }
    console.error("[numbers] buying refused", e.code ?? e.status);
    if (!unclear(e)) {
      // A clear no: nothing was bought. The number is let go with what it took.
      await d.store.cancel(heldId);
      throw new AppError(e.code === NOT_AVAILABLE_CODE ? NUMBER_GONE_MESSAGE : CANNOT_BUY_MESSAGE, 409);
    }
    // No answer, or a failure on their side: it may have been bought all the same. Look.
    let sid: string | null;
    try {
      sid = await provider.find(p.number);
    } catch {
      // It cannot be told now. The number stays held; the daily run looks again.
      throw new AppError(UNCONFIRMED_MESSAGE, 502);
    }
    if (sid) return keep(sid);
    await d.store.cancel(heldId);
    throw new AppError(NOT_REACHED_MESSAGE, 502);
  }
  return keep(bought.sid);
}

/** What to look for a similar number by: a US area code, or the first digits of a UK number as written there. */
export function areaOf(number: string, country: CallCountry): string {
  if (country === "US") return number.slice(2, 5);
  const national = number.slice(3);
  return "0" + national.slice(0, national.startsWith("2") ? 2 : 3);
}

async function buy(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  const { organizationId, role } = await manager(d, r);
  if (!d.provider || !d.site()) throw new AppError(CALLING_OFF_MESSAGE, 503);
  const country = r.body.country;
  if (country !== "US" && country !== "GB") throw new AppError(BAD_COUNTRY_MESSAGE, 400);
  const typed = typeof r.body.number === "string" ? r.body.number.trim() : "";
  const number = typed.startsWith("+") ? dialable(typed) : null;
  if (!number || !number.ok || number.country !== country) throw new AppError(BAD_NUMBER_MESSAGE, 400);

  const details = await d.store.details(organizationId, country);
  if (!detailsDone(details, country)) throw new AppError(DETAILS_NEEDED_MESSAGE, 409);
  await d.limit?.(r.user.id, "buy");

  if (await needsApproval(d, organizationId, r.user.id)) {
    await ask(d, { organizationId, userId: r.user.id, number: number.e164, country }, plainDetails(details as StoredDetails));
    const answer: NumberBuyAnswer = { ...(await overview(d, organizationId, role, r.user.id)), outcome: "requested" };
    return { status: 200, json: answer };
  }
  await purchase(d, { organizationId, userId: r.user.id, number: number.e164, country });
  const answer: NumberBuyAnswer = { ...(await overview(d, organizationId, role, r.user.id)), outcome: "bought" };
  return { status: 200, json: answer };
}

// ── Asking for a number, and the site owner's answer ────────────────────────

const REVIEW_LINK = "/admin?tab=numbers";

/** Saves a request: nothing is held or bought, and no credits are taken. Then the site owner is told. */
async function ask(d: NumbersDeps, p: Purchase, details: NumberDetails): Promise<void> {
  const provider = d.provider as NumbersProvider;
  const plan = await planOrRefuse(d, p.organizationId);
  if (!plan.mayBuy) throw new AppError(PLAN_NEEDED_MESSAGE, 403);
  const open = (await d.store.requestsOf(p.organizationId)).filter((q) => q.status === "waiting" || q.status === "buying");
  if (open.some((q) => q.number === p.number)) throw new AppError(ALREADY_ASKED_MESSAGE, 409);
  if (open.length >= REQUESTS_OPEN_MAX) throw new AppError(TOO_MANY_REQUESTS_MESSAGE, 409);
  if (plan.held + open.length >= NUMBERS_MAX) throw new AppError(TOO_MANY_NUMBERS_MESSAGE, 409);
  const offered = await offeredNow(provider, p.country, p.number);
  if (!offered) throw new AppError(NUMBER_GONE_MESSAGE, 409);

  const id = await d.store.createRequest({
    organizationId: p.organizationId, requestedBy: p.userId, number: p.number, country: p.country,
    area: areaOf(p.number, p.country), place: offered.place, details,
  });
  if (!id) throw new AppError(ALREADY_ASKED_MESSAGE, 409);

  // A team's name is its own words: one line, so it cannot add lines to the email's subject.
  // eslint-disable-next-line no-control-regex
  const team = (await d.store.orgName(p.organizationId).catch(() => "")).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 100) || "A team";
  const what = `${formatNumber(p.number)} (${COUNTRY_NAME[p.country]})`;
  try {
    await d.store.notify(d.approval?.appOwners ?? [], "A phone number is waiting for approval", `${team} asks for ${what}.`, REVIEW_LINK);
  } catch {
    /* the request is saved; the notice is not worth failing for */
  }
  try {
    const site = d.site() ?? "";
    await d.approval?.mail?.(`Phone number request: ${team}`, [
      `${team} asks for ${what}.`,
      `What it is for: ${details.useCase}`,
      "",
      `Approve or refuse it here: ${site}${REVIEW_LINK}`,
    ].join("\n"));
  } catch {
    console.error("[numbers] the email about a request could not be sent");
  }
}

/** The request is for somebody who runs the site, checked by their user id. Anybody else is refused the same way. */
async function reviewer(d: NumbersDeps, r: NumbersRequest): Promise<void> {
  if (!d.approval || !d.approval.appOwners.includes(r.user.id.toLowerCase())) throw new AppError(REVIEW_ONLY_MESSAGE, 403);
  if (!(await d.store.ready())) throw new AppError(NUMBERS_NOT_SET_UP_MESSAGE, 503);
}

/** The team's owner, admins and the person who asked. */
async function teamOf(d: NumbersDeps, row: RequestRow): Promise<string[]> {
  const admins = await d.store.orgAdmins(row.organizationId).catch(() => [] as string[]);
  return [...new Set([...(row.requestedBy ? [row.requestedBy] : []), ...admins])];
}

async function tellTeam(d: NumbersDeps, row: RequestRow, title: string, message: string): Promise<void> {
  try {
    await d.store.notify(await teamOf(d, row), title, message, "/calls");
  } catch {
    /* the answer is written; a notice that could not be is not worth failing for */
  }
}

const tellApproved = (d: NumbersDeps, row: RequestRow, number: string) =>
  tellTeam(d, row, "Your phone number is ready", `${formatNumber(number)} is now your team's number.`);

/**
 * A request that is being bought: approved once its number is the team's, back to waiting when the
 * number was let go (or nothing was held for a while). Left as it is while that cannot be told.
 */
async function settleBuying(d: NumbersDeps, row: RequestRow): Promise<RequestRow> {
  if (row.status !== "buying") return row;
  const stale = !row.claimedAt || new Date(row.claimedAt).getTime() < d.now().getTime() - STALE_PENDING_MS;
  const back: RequestPatch = { status: "waiting", claimedAt: null, phoneNumberId: null, boughtNumber: null };
  try {
    if (!row.phoneNumberId) {
      if (stale && (await d.store.updateRequest(row.id, ["buying"], back))) return { ...row, ...back };
      return row;
    }
    const held = await d.store.numberById(row.phoneNumberId);
    if (held && (held.status === "active" || held.status === "unpaid")) {
      const done: RequestPatch = { status: "approved", boughtNumber: held.number, decidedAt: d.now().toISOString() };
      if (await d.store.updateRequest(row.id, ["buying"], done)) {
        await tellApproved(d, row, held.number);
        return { ...row, ...done };
      }
      return row;
    }
    if (!held || held.status === "released") {
      if (await d.store.updateRequest(row.id, ["buying"], back)) return { ...row, ...back };
    }
  } catch {
    /* not known now: looked at again next time */
  }
  return row;
}

async function reviewList(d: NumbersDeps): Promise<NumberReviewList> {
  const rows = await d.store.reviewList();
  const names = new Map<string, string>();
  const out: NumberReviewItem[] = [];
  for (const raw of rows) {
    if (raw.status === "cancelled") continue;
    const row = await settleBuying(d, raw);
    if (!names.has(row.organizationId)) names.set(row.organizationId, (await d.store.orgName(row.organizationId).catch(() => "")) || "A team");
    const view = requestView(row);
    out.push({ ...view, status: row.status === "buying" ? "buying" : view.status, organizationName: names.get(row.organizationId) as string, details: row.details });
  }
  // The open ones first.
  const open = (x: NumberReviewItem) => (x.status === "waiting" || x.status === "buying" ? 0 : 1);
  return { requests: out.sort((a, b) => open(a) - open(b)) };
}

async function requestToAnswer(d: NumbersDeps, id: string): Promise<RequestRow> {
  const row = isUuid(id) ? await d.store.requestById(id) : null;
  if (!row || row.status === "cancelled") throw new AppError(REQUEST_NOT_FOUND_MESSAGE, 404);
  if (row.status !== "waiting") throw new AppError(ALREADY_ANSWERED_MESSAGE, 409);
  return row;
}

async function approve(d: NumbersDeps, r: NumbersRequest, id: string): Promise<NumbersResult> {
  await reviewer(d, r);
  const row = await requestToAnswer(d, id);
  const provider = d.provider;
  if (!provider || !d.site()) throw new AppError(CALLING_OFF_MESSAGE, 503);
  if (d.mayCall && !(await d.mayCall(row.organizationId))) throw new AppError(ORG_NOT_ALLOWED_MESSAGE, 403);

  // "Buy a similar number in the same area": the first free one there, other than the one asked for.
  let number = row.number;
  if (r.body.similar === true) {
    let found: Offered[];
    try {
      found = await provider.search({ country: row.country, ...(row.area ? { digits: row.area } : {}) });
    } catch (e) {
      if (e instanceof ProviderRefusal) throw new AppError(NOT_REACHED_MESSAGE, 502);
      throw e;
    }
    const other = found.find((n) => n.number !== row.number);
    if (!other) throw new AppError(NO_SIMILAR_MESSAGE, 409);
    number = other.number;
  }

  // Taken once: a second press, or a second person who runs the site, finds it answered.
  if (!(await d.store.updateRequest(row.id, ["waiting"], { status: "buying", claimedAt: d.now().toISOString() }))) {
    throw new AppError(ALREADY_ANSWERED_MESSAGE, 409);
  }
  try {
    await purchase(d, { organizationId: row.organizationId, userId: row.requestedBy ?? r.user.id, number, country: row.country }, async (heldId) => {
      await d.store.updateRequest(row.id, ["buying"], { phoneNumberId: heldId, boughtNumber: number });
    });
  } catch (e) {
    // Not known yet whether it was bought: the request stays "being bought" until the daily run knows.
    if (e instanceof AppError && e.message === UNCONFIRMED_MESSAGE) throw e;
    await d.store.updateRequest(row.id, ["buying"], { status: "waiting", claimedAt: null, phoneNumberId: null, boughtNumber: null }).catch(() => false);
    if (e instanceof AppError && e.message === NUMBER_GONE_MESSAGE) return { status: 409, json: { error: REQUEST_GONE_MESSAGE, gone: true } };
    throw e;
  }
  await d.store.updateRequest(row.id, ["buying"], { status: "approved", boughtNumber: number, decidedBy: r.user.id, decidedAt: d.now().toISOString() });
  await tellApproved(d, row, number);
  return { status: 200, json: await reviewList(d) };
}

async function refuse(d: NumbersDeps, r: NumbersRequest, id: string): Promise<NumbersResult> {
  await reviewer(d, r);
  const row = await requestToAnswer(d, id);
  const reason = field(r.body.reason, REASON_MAX);
  if (reason.length < 2) throw new AppError(REASON_NEEDED_MESSAGE, 400);
  if (!(await d.store.updateRequest(row.id, ["waiting"], { status: "refused", reason, decidedBy: r.user.id, decidedAt: d.now().toISOString() }))) {
    throw new AppError(ALREADY_ANSWERED_MESSAGE, 409);
  }
  await tellTeam(d, row, "Your phone number request was refused", `${formatNumber(row.number)}: ${reason}`);
  return { status: 200, json: await reviewList(d) };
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
  return { status: 200, json: await overview(d, organizationId, role, r.user.id) };
}

export async function numbersRoute(d: NumbersDeps, r: NumbersRequest): Promise<NumbersResult> {
  try {
    const [, a] = r.path;
    if (r.path[0] !== "numbers") return { status: 404, json: { error: "not found" } };
    if (r.path.length === 1 && r.method === "GET") return await list(d, r);
    if (r.path.length === 1 && r.method === "POST") return await buy(d, r);
    if (r.path.length === 2 && a === "search" && r.method === "GET") return await search(d, r);
    if (r.path.length === 2 && a === "address" && r.method === "POST") return await saveDetails(d, r);
    if (a === "review") {
      if (r.path.length === 2 && r.method === "GET") {
        await reviewer(d, r);
        return { status: 200, json: await reviewList(d) };
      }
      if (r.path.length === 4 && r.path[3] === "approve" && r.method === "POST") return await approve(d, r, r.path[2]);
      if (r.path.length === 4 && r.path[3] === "refuse" && r.method === "POST") return await refuse(d, r, r.path[2]);
      return { status: 404, json: { error: "not found" } };
    }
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

/** Requests that were being bought when the answer did not come: finished once their number is known. */
async function finishRequests(d: NumbersDeps): Promise<void> {
  for (const row of await d.store.reviewList()) if (row.status === "buying") await settleBuying(d, row);
}

/**
 * The daily run: every number, of any team, whose month is over; then what is to be given back; then
 * what was left half way, and the requests that waited on it.
 */
export async function settleNumbers(d: NumbersDeps): Promise<Settled> {
  if (!(await d.store.ready())) return nothing();
  const out = await settleDue(d, await d.store.due(d.now().toISOString()));
  out.released = await giveBack(d).catch(() => 0);
  await finishPending(d).catch(() => undefined);
  await finishRequests(d).catch(() => undefined);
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

const text = (v: unknown): string => (typeof v === "string" ? v : "");

const detailsOf = (r: Row): StoredDetails => ({
  businessName: text(r.business_name), contactName: text(r.contact_name), email: text(r.email), phone: text(r.phone), website: text(r.website),
  businessType: (BUSINESS_TYPES as readonly string[]).includes(r.business_type) ? r.business_type : "",
  street: text(r.street), city: text(r.city), region: text(r.region), postalCode: text(r.postal_code), country: text(r.country), useCase: text(r.use_case),
  providerSid: typeof r.provider_sid === "string" && r.provider_sid ? r.provider_sid : null,
});

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

const requestOf = (r: Row): RequestRow => {
  const x = (r.details && typeof r.details === "object" ? r.details : {}) as Row;
  return {
    id: r.id,
    organizationId: r.organization_id,
    requestedBy: r.requested_by ?? null,
    number: r.number,
    country: r.country === "GB" ? "GB" : "US",
    area: text(r.area),
    place: text(r.place),
    details: {
      businessName: text(x.businessName), contactName: text(x.contactName), email: text(x.email), phone: text(x.phone), website: text(x.website),
      businessType: (BUSINESS_TYPES as readonly string[]).includes(x.businessType) ? x.businessType : "",
      street: text(x.street), city: text(x.city), region: text(x.region), postalCode: text(x.postalCode), country: text(x.country), useCase: text(x.useCase),
    },
    status: ["waiting", "buying", "approved", "refused", "cancelled"].includes(r.status) ? r.status : "waiting",
    reason: r.reason ?? null,
    claimedAt: iso(r.claimed_at),
    phoneNumberId: r.phone_number_id ?? null,
    boughtNumber: r.bought_number ?? null,
    decidedBy: r.decided_by ?? null,
    decidedAt: iso(r.decided_at),
    createdAt: iso(r.created_at) ?? new Date(0).toISOString(),
  };
};

export function supabaseNumbersStore(sb: SupabaseClient): NumbersStore {
  const must = <T,>(res: { data: T; error: { message?: string } | null }): T => {
    if (res.error) throw new StoreError("phone numbers");
    return res.data;
  };
  const TABLE = "org_phone_numbers";
  const REQUESTS = "org_number_requests";
  return {
    async ready() {
      // 232 and 257 both: numbers, and the requests and business details.
      const [numbers, requests] = await Promise.all([sb.from(TABLE).select("id").limit(1), sb.from(REQUESTS).select("id").limit(1)]);
      return !numbers.error && !requests.error;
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
    async details(organizationId, country) {
      const got = await sb.from("org_phone_addresses").select("*").eq("organization_id", organizationId).eq("number_country", country).maybeSingle();
      const r = got.error ? null : (got.data as Row | null);
      return r ? detailsOf(r) : null;
    },
    async saveDetails(organizationId, country, x, providerSid, userId) {
      must(
        await sb.from("org_phone_addresses").upsert(
          {
            organization_id: organizationId, number_country: country,
            business_name: x.businessName, contact_name: x.contactName, email: x.email, phone: x.phone, website: x.website || null,
            business_type: x.businessType || null, street: x.street, city: x.city, region: x.region, postal_code: x.postalCode, country: x.country,
            use_case: x.useCase, provider_sid: providerSid, updated_by: userId, updated_at: new Date().toISOString(),
          },
          { onConflict: "organization_id,number_country" },
        ),
      );
    },
    async createRequest(q) {
      const got = await sb.from(REQUESTS).insert({
        organization_id: q.organizationId, requested_by: q.requestedBy, number: q.number, country: q.country, area: q.area, place: q.place, details: q.details, status: "waiting",
      }).select("id").single();
      // The same number is open already for this team (the one open request a number may have).
      if (got.error && got.error.code === "23505") return null;
      const r = must(got) as Row | null;
      if (!r || typeof r.id !== "string") throw new StoreError("number requests");
      return r.id;
    },
    async requestsOf(organizationId) {
      const rows = must(await sb.from(REQUESTS).select("*").eq("organization_id", organizationId).neq("status", "cancelled").order("created_at", { ascending: false }).limit(50)) as Row[] | null;
      return (rows ?? []).map(requestOf);
    },
    async requestById(id) {
      const r = must(await sb.from(REQUESTS).select("*").eq("id", id).maybeSingle()) as Row | null;
      return r ? requestOf(r) : null;
    },
    async reviewList() {
      const open = must(await sb.from(REQUESTS).select("*").in("status", ["waiting", "buying"]).order("created_at", { ascending: false }).limit(200)) as Row[] | null;
      const done = must(await sb.from(REQUESTS).select("*").in("status", ["approved", "refused"]).order("created_at", { ascending: false }).limit(50)) as Row[] | null;
      return [...(open ?? []), ...(done ?? [])].map(requestOf);
    },
    async updateRequest(id, from, patch) {
      const row: Row = {};
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.reason !== undefined) row.reason = patch.reason;
      if (patch.claimedAt !== undefined) row.claimed_at = patch.claimedAt;
      if (patch.phoneNumberId !== undefined) row.phone_number_id = patch.phoneNumberId;
      if (patch.boughtNumber !== undefined) row.bought_number = patch.boughtNumber;
      if (patch.decidedBy !== undefined) row.decided_by = patch.decidedBy;
      if (patch.decidedAt !== undefined) row.decided_at = patch.decidedAt;
      const rows = must(await sb.from(REQUESTS).update(row).eq("id", id).in("status", from).select("id")) as Row[] | null;
      return (rows ?? []).length > 0;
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
