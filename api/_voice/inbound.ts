/**
 * When a lead calls back.
 *
 * The calling numbers used to call out only. Now an organisation says who
 * takes the calls that come in: a short list of people and their phone
 * numbers, anywhere in the world. They are rung one after the other. When one
 * does not answer within the ring time (12 seconds unless changed), the next
 * one is rung. A call nobody took is logged as missed, and the owner and
 * admins are told.
 *
 * Whose call it is: a number a team bought for itself is that team's, and
 * only that team's. The site owner's own numbers (TWILIO_NUMBER_US / _UK) are
 * for the site owner's own teams only: a call to one of them is never routed
 * to another team. Among those teams, the one that called the caller last gets
 * it; a caller none of them has called goes to the one of them that has
 * call-backs switched on, or hears that nobody is available.
 *
 * A team that has used up the day's minutes is not put through, and a call
 * lasts no longer than the minutes the team has left that day.
 *
 * Taking a call: a mobile's voicemail answers like a person does, and the call
 * would end there. So (unless switched off) the person who picks up hears who
 * is calling and presses any key. Only then are the two connected, and only
 * then does the call count as answered.
 *
 * The app rings first: while call-backs are on, the browsers of the team's
 * people who may take the call (the owner, admins and those given all calls;
 * a person given only their own calls for their own lead) ring on their own,
 * then the phones in their order. They never ring together: a phone that goes
 * straight to its voicemail would answer at once and stop the app ringing.
 * A browser has no voicemail, so answering there takes the call at once, as
 * that person. With nobody in the app, the phones are rung straight away.
 */
import { FREE, type Credits } from "../_credits/credits.js";
import { callAction, startedMinutes } from "../_credits/shared/actions.js";
import { AppError } from "../_signroom/errors.js";
import type { Call } from "./store.js";
import { formatNumber, type CallCountry } from "./shared/numbers.js";
import { identityOf } from "./token.js";
import { callSeconds, callbackUrl, emptyTwiml, hangupTwiml, xml } from "./twiml.js";

export type ForwardPerson = { name: string; number: string };
export type Forwarding = { enabled: boolean; people: ForwardPerson[]; ringSeconds: number; screen: boolean };

export const DEFAULT_FORWARDING: Forwarding = { enabled: false, people: [], ringSeconds: 12, screen: true };
export const PEOPLE_MAX = 5;
export const RING_MIN = 5;
export const RING_MAX = 60;
/**
 * Extra seconds for a phone in another country than the number we call from.
 * Such a call takes several seconds to reach the phone before it rings at all,
 * and the provider counts those seconds as ringing: with twelve seconds, a
 * phone in India rang for about three and then stopped.
 */
export const ABROAD_SECONDS = 10;
/** The least time the app is rung (before the phones): a browser in a tab at the back needs a moment to be noticed. */
export const APP_RING_SECONDS = 20;

/** The country code of a number in international form, as far as it tells our numbers (+1, +44) from others. */
const zoneOf = (number: string): string => (number.startsWith("+1") ? "+1" : number.startsWith("+44") ? "+44" : number.slice(0, 3));

/** How long the provider waits for one person to answer: the ring time, and the time to reach a phone abroad. */
export const dialSeconds = (ringSeconds: number, to: string, from: string): number =>
  ringSeconds + (zoneOf(to) === zoneOf(from) ? 0 : ABROAD_SECONDS);

/** A phone number in international form: +, country code, number. */
export const E164 = /^\+[1-9]\d{7,14}$/;

/** "+91 98123-45678" as it is kept: "+919812345678". "" when it is not a number in international form. */
export function cleanNumber(typed: unknown): string {
  const digits = typeof typed === "string" ? typed.replace(/[\s().-]/g, "") : "";
  return E164.test(digits) ? digits : "";
}

/** What was sent to be saved, as it will be kept, or the sentence that says what is wrong with it. */
export function readForwarding(input: Record<string, unknown>): { value: Forwarding; problem: string | null } {
  const raw = Array.isArray(input.people) ? input.people : [];
  const people: ForwardPerson[] = [];
  let problem: string | null = null;
  for (const item of raw.slice(0, PEOPLE_MAX + 1)) {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const name = typeof row.name === "string" ? row.name.trim().slice(0, 60) : "";
    const typed = typeof row.number === "string" ? row.number.trim() : "";
    if (!name && !typed) continue;
    const number = cleanNumber(typed);
    if (!number) problem = problem ?? `The number of ${name || "one person"} must be in international form, starting with + and the country code. For example +91 98123 45678.`;
    else if (people.some((p) => p.number === number)) problem = problem ?? "The same number is in the list twice.";
    else people.push({ name: name || "Team", number });
  }
  if (raw.length > PEOPLE_MAX) problem = problem ?? `At most ${PEOPLE_MAX} people can take call-backs.`;
  const seconds = Math.round(Number(input.ringSeconds));
  const ringSeconds = Number.isFinite(seconds) ? Math.min(RING_MAX, Math.max(RING_MIN, seconds)) : DEFAULT_FORWARDING.ringSeconds;
  // With nobody's phone on the list, the app alone rings.
  const enabled = input.enabled === true;
  return { value: { enabled, people, ringSeconds, screen: input.screen !== false }, problem };
}

/** A stored row as the app works with it. Anything odd falls back to the default. */
export function forwardingOf(row: Record<string, unknown> | null): Forwarding {
  if (!row) return { ...DEFAULT_FORWARDING };
  const people = (Array.isArray(row.people) ? row.people : []).map((item) => {
    const p = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    return { name: typeof p.name === "string" ? p.name : "", number: cleanNumber(p.number) };
  }).filter((p) => p.number).slice(0, PEOPLE_MAX);
  const seconds = Math.round(Number(row.ring_seconds));
  return {
    enabled: row.enabled === true, people,
    ringSeconds: Number.isFinite(seconds) ? Math.min(RING_MAX, Math.max(RING_MIN, seconds)) : DEFAULT_FORWARDING.ringSeconds,
    screen: row.screen !== false,
  };
}

// ── What the provider is told ────────────────────────────────────────────

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>';

export const RECORDED_NOTICE = "This call may be recorded.";
export const NOBODY_FREE = "Thank you for calling. Nobody can take your call right now. We will call you back.";

/** Ring one person's phone. The caller keeps hearing ringing until somebody has taken the call. */
export function ringTwiml(a: { base: string; callId: string; index: number; person: ForwardPerson; callerId: string; seconds: number; screen: boolean; notice: boolean; timeLimit?: number }): string {
  const at = `&i=${a.index}`;
  return (
    HEAD +
    "<Response>" +
    (a.notice ? `<Say>${xml(RECORDED_NOTICE)}</Say>` : "") +
    `<Dial callerId="${xml(a.callerId)}" answerOnBridge="true" timeout="${dialSeconds(a.seconds, a.person.number, a.callerId)}" timeLimit="${callSeconds(a.timeLimit)}"` +
    ` record="record-from-answer-dual" recordingStatusCallback="${xml(callbackUrl(a.base, "recording", a.callId))}" recordingStatusCallbackEvent="completed"` +
    ` action="${xml(callbackUrl(a.base, "next", a.callId, at))}" method="POST">` +
    (a.screen
      ? `<Number url="${xml(callbackUrl(a.base, "screen", a.callId, at))}" method="POST">${xml(a.person.number)}</Number>`
      : `<Number>${xml(a.person.number)}</Number>`) +
    "</Dial>" +
    "</Response>"
  );
}

/** The browsers to ring: whose they are, and what the window shows (the caller's name, or "" and their number). */
export type AppRing = { userIds: string[]; who: string; from: string };

/**
 * Ring the team's browsers, on their own and before any phone. The step's own
 * address (`app=1`) is what later tells that the call was taken in the app.
 */
export function appTwiml(a: { base: string; callId: string; callerId: string; seconds: number; notice: boolean; app: AppRing; timeLimit?: number }): string {
  const browsers = a.app.userIds.map((userId) =>
    // A browser has no voicemail: answering takes the call, and the provider asks "take" who did.
    `<Client url="${xml(callbackUrl(a.base, "take", a.callId, `&u=${encodeURIComponent(userId)}`))}" method="POST">` +
    `<Identity>${xml(identityOf(userId))}</Identity>` +
    `<Parameter name="callId" value="${xml(a.callId)}"/>` +
    `<Parameter name="who" value="${xml(a.app.who)}"/>` +
    `<Parameter name="from" value="${xml(a.app.from)}"/>` +
    "</Client>").join("");
  return (
    HEAD +
    "<Response>" +
    (a.notice ? `<Say>${xml(RECORDED_NOTICE)}</Say>` : "") +
    `<Dial callerId="${xml(a.callerId)}" answerOnBridge="true" timeout="${Math.max(a.seconds, APP_RING_SECONDS)}" timeLimit="${callSeconds(a.timeLimit)}"` +
    ` record="record-from-answer-dual" recordingStatusCallback="${xml(callbackUrl(a.base, "recording", a.callId))}" recordingStatusCallbackEvent="completed"` +
    ` action="${xml(callbackUrl(a.base, "next", a.callId, "&app=1"))}" method="POST">` +
    browsers +
    "</Dial>" +
    "</Response>"
  );
}

/**
 * What the person who picked up hears: who is calling, and to press a key.
 * First a second of quiet, because a line abroad can take a moment to carry
 * sound after it is picked up. The words come three times; a key can be pressed
 * while they are said. No key ten seconds after the last time: the phone is put
 * down again (and the next person is rung).
 */
export function screenTwiml(a: { base: string; callId: string; index: number; who: string }): string {
  return (
    HEAD +
    "<Response>" +
    `<Gather numDigits="1" timeout="10" action="${xml(callbackUrl(a.base, "accept", a.callId, `&i=${a.index}`))}" method="POST">` +
    '<Pause length="1"/>' +
    `<Say loop="3">Call back from ${xml(a.who)}. Press any key to answer.</Say>` +
    "</Gather>" +
    "<Hangup/>" +
    "</Response>"
  );
}

// ── The provider's requests ──────────────────────────────────────────────

export const INBOUND_WEBHOOKS = ["incoming", "next", "screen", "accept", "take"] as const;
export type InboundWebhook = (typeof INBOUND_WEBHOOKS)[number];

/**
 * A person of the team the app may ring: "all" takes every call-back (the
 * owner, admins, a person given all calls), "own" only those filed under them.
 */
export type AppPerson = { userId: string; name: string; reach: "all" | "own" };

export type IncomingCall = Pick<Call, "organizationId" | "workspaceId" | "userId" | "contactId" | "companyId" | "fromNumber" | "toNumber" | "country"> & { callSid: string | null };

/** What the call-backs need from the database. */
export interface InboundStore {
  forwarding(organizationId: string): Promise<Forwarding>;
  /** The organisations that have call-backs switched on. */
  forwardingOrgs(): Promise<string[]>;
  /** The last call we placed to this number: whose lead it is. With an organisation: the last one that team placed. */
  lastCallTo(number: string, organizationId?: string): Promise<Pick<Call, "organizationId" | "workspaceId" | "userId" | "contactId" | "companyId"> | null>;
  /** The team that bought this number for itself (232), or null when it is nobody's. Absent on an older store. */
  numberTeam?(number: string): Promise<{ organizationId: string; country: CallCountry } | null>;
  orgOwner(organizationId: string): Promise<string | null>;
  /** The owner and the admins of an organisation. */
  orgAdmins(organizationId: string): Promise<string[]>;
  insertIncoming(call: IncomingCall): Promise<Call>;
  getCall(id: string): Promise<Call | null>;
  patchCall(id: string, patch: { status?: Call["status"]; seconds?: number; endedAt?: string; answeredBy?: string }): Promise<Call | null>;
  /** The name of the lead or company a call belongs to, or "". */
  nameOf(call: Pick<Call, "contactId" | "companyId">): Promise<string>;
  /** A notice in the bell of each person. */
  notify(userIds: string[], title: string, message: string, link: string): Promise<void>;
  /** The people of the organisation who may call, with their names. Absent on an older store: no browser is rung. */
  appPeople?(organizationId: string): Promise<AppPerson[]>;
}

export type InboundDeps = {
  store: InboundStore;
  /** Our own numbers, by the country they belong to. */
  numbers: Partial<Record<CallCountry, string>>;
  now: () => Date;
  /** Writes (or rewrites) the call's timeline entry. */
  writeEntry: (call: Call) => Promise<void>;
  /** The team's credits: the minutes of an answered call-back are charged to them. Nothing is charged when left out. */
  credits?: Credits;
  /** Whether this organisation may call at all (the site's list of organisations): only then is the app rung. No browser when left out. */
  inApp?: (organizationId: string) => boolean | Promise<boolean>;
  /** Whether this is one of the site owner's own teams (`usesHouseNumbers`): the only teams a call to the site's own numbers may reach. */
  house: (organizationId: string) => Promise<boolean>;
  /** The minutes the team has left today. Null when they cannot be counted: the call is then not held back. No cap when left out. */
  minutesLeft?: (organizationId: string) => Promise<number | null>;
};

export type InboundRequest = { what: InboundWebhook; base: string; query: Record<string, string>; params: Record<string, string> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const indexOf = (value: string | undefined): number => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n < PEOPLE_MAX ? n : 0;
};

/** What the provider says about the caller's own line once it is closed. */
const CALLER_GONE = ["completed", "canceled", "failed", "busy", "no-answer"];

/** A caller's number as the provider sends it, when it is a real one. "anonymous" and the like give "". */
const callerOf = (from: string | undefined): string => (typeof from === "string" && E164.test(from) ? from : "");

/** Which of our numbers was called, and the country it belongs to. Null for a number that is not ours. */
function ourNumber(numbers: InboundDeps["numbers"], to: string | undefined): { number: string; country: CallCountry } | null {
  for (const country of ["US", "GB"] as CallCountry[]) if (numbers[country] && numbers[country] === to) return { number: numbers[country] as string, country };
  return null;
}

async function missed(d: InboundDeps, call: Call): Promise<string> {
  const saved = (await d.store.patchCall(call.id, { status: "no_answer", seconds: 0, endedAt: d.now().toISOString() })) ?? call;
  await d.writeEntry(saved).catch(() => undefined);
  try {
    const who = (await d.store.nameOf(saved)) || saved.fromNumber;
    const link = saved.contactId ? `/crm/contacts/${saved.contactId}` : saved.companyId ? `/crm/companies/${saved.companyId}` : "/calls";
    await d.store.notify(await d.store.orgAdmins(saved.organizationId), "Missed call", `${who} called back and nobody answered.`, link);
  } catch {
    /* the call is logged; a notice that could not be written is not worth failing for */
  }
  return hangupTwiml(NOBODY_FREE);
}

/**
 * An answered call is over: how long it was, who took it (`taker` when nobody
 * was named yet), its timeline entry, and its minutes at `action`'s price. In
 * the app there is no phone to pay for: the home price, as for a call to our
 * own number's country. A call that comes in is never refused for credits: a
 * lead is not turned away. It is settled afterwards.
 */
async function settled(d: InboundDeps, call: Call, params: Record<string, string>, action: ReturnType<typeof callAction>, taker = "Team"): Promise<string> {
  const seconds = Math.max(0, Math.round(Number(params.DialCallDuration) || 0));
  const saved = (await d.store.patchCall(call.id, {
    status: "completed", seconds, endedAt: d.now().toISOString(), ...(call.answeredBy ? {} : { answeredBy: taker }),
  })) ?? call;
  await d.writeEntry(saved).catch(() => undefined);
  const minutes = startedMinutes(seconds);
  if (minutes > 0) {
    await (d.credits ?? FREE).settle({
      organizationId: saved.organizationId, workspaceId: saved.workspaceId, userId: saved.userId,
      action, units: minutes, ref: `call:${saved.id}`,
    });
  }
  return hangupTwiml();
}

/**
 * Whether the team could pay for the first minute of a call-back. Only a clear
 * "this team cannot pay" (refusing for credits is switched on, and the wallet
 * is empty) says no; a wallet that cannot be asked lets the call through.
 */
async function teamCanPay(d: InboundDeps, organizationId: string, workspaceId: string | null, userId: string | null): Promise<boolean> {
  try {
    await (d.credits ?? FREE).check({ organizationId, workspaceId, userId, action: "call_minute_home", units: 1 });
    return true;
  } catch (e) {
    return !(e instanceof AppError && e.status === 402);
  }
}

/** The people whose browsers may take this call. Nobody when the team may not call, or they cannot be read. */
async function appTakers(d: InboundDeps, call: Pick<Call, "organizationId" | "userId">): Promise<AppPerson[]> {
  if (!d.store.appPeople || !d.inApp || !(await d.inApp(call.organizationId))) return [];
  try {
    const people = await d.store.appPeople(call.organizationId);
    return people.filter((p) => p.reach === "all" || p.userId === call.userId);
  } catch {
    return [];
  }
}

/** What the browsers ring with for this call: who, and the window's words. Undefined when there are none. */
async function appRing(d: InboundDeps, call: Call): Promise<AppRing | undefined> {
  const takers = await appTakers(d, call);
  if (takers.length === 0) return undefined;
  const who = await d.store.nameOf(call).catch(() => "");
  return { userIds: takers.map((p) => p.userId), who, from: formatNumber(call.fromNumber) };
}

/** Whether this is one of the site owner's own teams. When it cannot be told: no. */
const isHouse = async (d: InboundDeps, organizationId: string): Promise<boolean> => {
  try {
    return (await d.house(organizationId)) === true;
  } catch {
    return false;
  }
};

/**
 * How long a call of this team may last, in seconds: the minutes it has left
 * today, and never more than the longest call. Zero once they are used up.
 * Not held back when they cannot be counted (a lead is not turned away for that).
 */
async function secondsLeft(d: InboundDeps, organizationId: string): Promise<number | undefined> {
  if (!d.minutesLeft) return undefined;
  try {
    const left = await d.minutesLeft(organizationId);
    return typeof left === "number" && Number.isFinite(left) ? Math.max(0, left) * 60 : undefined;
  } catch {
    return undefined;
  }
}

type Last = Pick<Call, "organizationId" | "workspaceId" | "userId" | "contactId" | "companyId">;

/**
 * Whose call it is, and the lead it is about. A number a team bought goes to
 * that team. A call to the site owner's own numbers goes only to the site
 * owner's own teams: the one that rang this person last, or else the one of
 * them that takes call-backs. Null: nobody's.
 */
async function whoseCall(d: InboundDeps, team: { organizationId: string } | null, from: string): Promise<{ organizationId: string; last: Last | null } | null> {
  if (team) {
    const found = from ? await d.store.lastCallTo(from, team.organizationId) : null;
    // Another team's lead and workspace are never handed to the team that was called.
    return { organizationId: team.organizationId, last: found && found.organizationId === team.organizationId ? found : null };
  }
  const found = from ? await d.store.lastCallTo(from) : null;
  if (found && (await isHouse(d, found.organizationId))) return { organizationId: found.organizationId, last: found };
  // Nobody of the site owner's teams rang this person last. With one of them taking call-backs, it is theirs.
  const house: string[] = [];
  for (const organizationId of await d.store.forwardingOrgs()) if (await isHouse(d, organizationId)) house.push(organizationId);
  if (house.length !== 1) return null;
  const organizationId = house[0];
  const theirs = from ? await d.store.lastCallTo(from, organizationId) : null;
  return { organizationId, last: theirs && theirs.organizationId === organizationId ? theirs : null };
}

/** Answers one request of the provider about a call that came in. The caller has already checked the signature. */
export async function inboundWebhook(d: InboundDeps, r: InboundRequest): Promise<string> {
  if (r.what === "incoming") {
    const called = typeof r.params.To === "string" && E164.test(r.params.To) ? r.params.To : "";
    const team = called && d.store.numberTeam ? await d.store.numberTeam(called).catch(() => null) : null;
    const ours = team ? { number: called, country: team.country } : ourNumber(d.numbers, r.params.To);
    if (!ours) return hangupTwiml();
    const from = callerOf(r.params.From);
    const whose = await whoseCall(d, team, from);
    if (!whose) return hangupTwiml(NOBODY_FREE);
    const { organizationId, last } = whose;
    const forwarding = await d.store.forwarding(organizationId);
    const userId = last?.userId ?? (await d.store.orgOwner(organizationId));
    const sid = typeof r.params.CallSid === "string" && /^CA[0-9a-fA-F]{32}$/.test(r.params.CallSid) ? r.params.CallSid : null;

    // Written down first, so a call that is missed is still on record.
    let call: Call | null = null;
    if (userId && from) {
      try {
        call = await d.store.insertIncoming({
          organizationId, workspaceId: last?.workspaceId ?? null, userId, contactId: last?.contactId ?? null, companyId: last?.companyId ?? null,
          fromNumber: from, toNumber: ours.number, country: ours.country, callSid: sid,
        });
      } catch {
        call = null;
      }
    }
    if (!forwarding.enabled) return call ? missed(d, call) : hangupTwiml(NOBODY_FREE);
    // A team that cannot pay for a minute is not put through: the call is missed, and the team is told.
    if (!(await teamCanPay(d, organizationId, last?.workspaceId ?? null, userId))) return call ? missed(d, call) : hangupTwiml(NOBODY_FREE);
    // Nor is a team that has used up the day's minutes; otherwise the call lasts no longer than what is left.
    const timeLimit = await secondsLeft(d, organizationId);
    if (timeLimit === 0) return call ? missed(d, call) : hangupTwiml(NOBODY_FREE);
    // Without a row there is nothing for the later steps to hold on to: the first person is rung, with no second try.
    if (!call) {
      if (forwarding.people.length === 0) return hangupTwiml(NOBODY_FREE);
      return `${HEAD}<Response><Dial callerId="${xml(ours.number)}" answerOnBridge="true" timeout="${dialSeconds(forwarding.ringSeconds, forwarding.people[0].number, ours.number)}" timeLimit="${callSeconds(timeLimit)}"><Number>${xml(forwarding.people[0].number)}</Number></Dial></Response>`;
    }
    // The app first, on its own; with nobody there, the phones straight away.
    const app = await appRing(d, call);
    if (app) return appTwiml({ base: r.base, callId: call.id, callerId: ours.number, seconds: forwarding.ringSeconds, notice: true, app, timeLimit });
    if (forwarding.people.length === 0) return missed(d, call);
    return ringTwiml({ base: r.base, callId: call.id, index: 0, person: forwarding.people[0], callerId: ours.number, seconds: forwarding.ringSeconds, screen: forwarding.screen, notice: true, timeLimit });
  }

  const call = UUID.test(r.query.call ?? "") ? await d.store.getCall(r.query.call) : null;
  if (!call || call.direction !== "in") return r.what === "screen" ? hangupTwiml() : emptyTwiml();
  const forwarding = await d.store.forwarding(call.organizationId);
  const index = indexOf(r.query.i);
  const person = forwarding.people[index];

  if (r.what === "screen") {
    return screenTwiml({ base: r.base, callId: call.id, index, who: (await d.store.nameOf(call)) || "a customer" });
  }

  if (r.what === "take") {
    // A browser answered. The first answer takes the call; a person who may no longer take it is put down.
    const now = (await d.store.getCall(call.id)) ?? call;
    const taker = now.answeredBy ? undefined : (await appTakers(d, now)).find((p) => p.userId === r.query.u);
    if (!taker) return hangupTwiml();
    await d.store.patchCall(call.id, { status: "completed", answeredBy: taker.name || "Team" });
    return emptyTwiml();
  }

  if (r.what === "accept") {
    // A key was pressed: this person takes the call. An empty answer lets the two be connected.
    await d.store.patchCall(call.id, { status: "completed", answeredBy: person?.name ?? "Team" });
    return emptyTwiml();
  }

  // next: the ringing of the app, or of one person's phone, is over.
  const again = (await d.store.getCall(call.id)) ?? call;
  if (r.query.app === "1") {
    // Only "take" names somebody while the app rings: a name means it was answered there.
    if (again.answeredBy) return settled(d, again, r.params, callAction(again.toNumber));
    if (CALLER_GONE.includes(r.params.CallStatus)) return missed(d, again);
    // Nobody answered in the app: the phones, in their order.
    const first = forwarding.enabled ? forwarding.people[0] : undefined;
    if (!first) return missed(d, again);
    const timeLimit = await secondsLeft(d, call.organizationId);
    if (timeLimit === 0) return missed(d, again);
    return ringTwiml({ base: r.base, callId: call.id, index: 0, person: first, callerId: call.toNumber, seconds: forwarding.ringSeconds, screen: forwarding.screen, notice: false, timeLimit });
  }
  const answered = forwarding.screen ? Boolean(again.answeredBy) : ["completed", "answered"].includes(r.params.DialCallStatus);
  // A phone took it: the price of where that phone is (the leg we pay the most for).
  if (answered) return settled(d, again, r.params, callAction(person?.number ?? ""), person?.name ?? "Team");
  // The caller put the phone down while it rang: there is nobody left to connect.
  if (CALLER_GONE.includes(r.params.CallStatus)) return missed(d, again);
  const next = forwarding.people[index + 1];
  if (forwarding.enabled && next) {
    const timeLimit = await secondsLeft(d, call.organizationId);
    if (timeLimit === 0) return missed(d, again);
    return ringTwiml({ base: r.base, callId: call.id, index: index + 1, person: next, callerId: call.toNumber, seconds: forwarding.ringSeconds, screen: forwarding.screen, notice: false, timeLimit });
  }
  return missed(d, again);
}

// ── Pointing the numbers at this server ──────────────────────────────────

/**
 * Tells the provider to ask this server what to do when a number is called.
 * `numbers`: numbers looked up by the number itself (the site owner's own, for
 * the site owner's team only). `sids`: numbers a team bought, by the
 * provider's own id for each. Nothing else is touched. True when every number
 * given was set. The owner can also do this by hand in the provider's console
 * (the screen says how when this fails).
 */
export async function linkNumbers(a: { fetch: typeof fetch; accountSid: string; authToken: string; numbers: Partial<Record<CallCountry, string>>; sids?: string[]; base: string }): Promise<boolean> {
  const auth = { Authorization: "Basic " + Buffer.from(`${a.accountSid}:${a.authToken}`).toString("base64") };
  const root = `https://api.twilio.com/2010-04-01/Accounts/${a.accountSid}/IncomingPhoneNumbers`;
  const numbers = [...new Set(Object.values(a.numbers).filter((n): n is string => Boolean(n)))];
  const sids = [...new Set(a.sids ?? [])];
  if (numbers.length === 0 && sids.length === 0) return false;
  let all = true;
  const point = async (sid: string | undefined): Promise<void> => {
    if (!sid || !/^PN[0-9a-fA-F]{32}$/.test(sid)) { all = false; return; }
    const body = new URLSearchParams({ VoiceUrl: incomingAddress(a.base), VoiceMethod: "POST", VoiceApplicationSid: "" });
    const set = await a.fetch(`${root}/${sid}.json`, { method: "POST", headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString() });
    if (!set.ok) all = false;
  };
  for (const sid of sids) {
    try {
      await point(sid);
    } catch {
      all = false;
    }
  }
  for (const number of numbers) {
    try {
      const found = await a.fetch(`${root}.json?PhoneNumber=${encodeURIComponent(number)}`, { headers: { ...auth, Accept: "application/json" } });
      const list = found.ok ? ((await found.json()) as { incoming_phone_numbers?: Array<{ sid?: string }> }) : {};
      await point(list.incoming_phone_numbers?.[0]?.sid);
    } catch {
      all = false;
    }
  }
  return all;
}

/** The address the owner puts in the provider's console, when it could not be set from here. */
export const incomingAddress = (base: string): string => `${base}/api/voice?path=incoming`;
