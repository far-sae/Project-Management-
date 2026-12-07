// @vitest-environment node
// When a lead calls one of our numbers back: who is rung, in which order, how
// long each phone rings, what counts as answered, and what is kept of a call
// nobody took.
import { describe, expect, it } from "vitest";
import {
  APP_RING_SECONDS, DEFAULT_FORWARDING, NOBODY_FREE, cleanNumber, forwardingOf, inboundWebhook, incomingAddress, linkNumbers, readForwarding,
  type AppPerson, type Forwarding, type InboundDeps, type InboundStore, type InboundWebhook,
} from "../../../api/_voice/inbound";
import { CALL_BACKS_NEED_NUMBER_MESSAGE, CALL_BACKS_NOT_SET_UP_MESSAGE, CALL_BACKS_OWNER_ONLY_MESSAGE, ORG_NOT_ALLOWED_MESSAGE, describeCall, route, webhook, type VoiceDeps } from "../../../api/_voice/router";
import type { TeamLine, VoiceStore } from "../../../api/_voice/store";
import type { Call } from "../../../api/_voice/store";
import type { Credits } from "../../../api/_credits/credits";
import { fakeCredits } from "../credits/fakeCredits";

const BASE = "https://app.example.com";
const US = "+14155550100";
const CALLER = "+14155550132";
const ORG = "22222222-2222-4222-8222-222222222222";
const PRIYA = { name: "Priya", number: "+919812345678" };
const SAM = { name: "Sam", number: "+447700900123" };
const NOW = new Date("2026-11-25T15:00:00Z");

/** The team's people who may call: the owner and an admin take every call-back, a member given only their own calls takes theirs. */
const DANA = { userId: "u-owner", name: "Dana", reach: "all" as const };
const KIT = { userId: "u-admin", name: "Kit", reach: "all" as const };
const OWN_CALLER = { userId: "u-caller", name: "Sam Lee", reach: "own" as const };
const OWN_OTHER = { userId: "u-other", name: "Rob", reach: "own" as const };

function setUp(over: {
  forwarding?: Partial<Forwarding>; called?: boolean; orgs?: string[]; insertFails?: boolean; credits?: Credits; bought?: { number: string; organizationId: string };
  /** The people the app rings. Left out: a store that cannot tell (an older one). */
  app?: AppPerson[] | "fails";
  /** Whether this team may call at all (the site's list of organisations). */
  inApp?: boolean;
  /** The site owner's own teams, which alone take calls to the site's own numbers. ORG unless said. */
  house?: string[];
  /** Minutes the team has left today; unknown when left out. */
  minutesLeft?: number | null;
  /** The last team that called the caller, when not ORG. */
  lastTeam?: string;
} = {}) {
  const forwarding: Forwarding = { enabled: true, people: [PRIYA, SAM], ringSeconds: 12, screen: true, ...over.forwarding };
  const calls = new Map<string, Call>();
  const entries: Call[] = [];
  const notices: Array<{ users: string[]; title: string; message: string; link: string }> = [];
  const lastAsked: Array<[string, string | undefined]> = [];
  let n = 0;
  const store: InboundStore = {
    forwarding: async () => forwarding,
    forwardingOrgs: async () => over.orgs ?? [ORG],
    lastCallTo: async (number, organizationId) => {
      lastAsked.push([number, organizationId]);
      if (over.called === false || number !== CALLER) return null;
      // Newest first: the other team (when said) rang this person last, ORG before it.
      const team = (over.lastTeam ? [over.lastTeam, ORG] : [ORG]).find((t) => !organizationId || t === organizationId);
      if (!team) return null;
      return team === ORG ? { organizationId: ORG, workspaceId: "ws-1", userId: "u-caller", contactId: "lead-1", companyId: null } : { organizationId: team, workspaceId: "ws-their", userId: "u-their", contactId: "lead-their", companyId: null };
    },
    // A number a team bought for itself.
    ...(over.bought ? { numberTeam: async (number: string) => (number === over.bought!.number ? { organizationId: over.bought!.organizationId, country: "US" as const } : null) } : {}),
    orgOwner: async () => "u-owner",
    orgAdmins: async () => ["u-owner", "u-admin"],
    insertIncoming: async (c) => {
      if (over.insertFails) throw new Error("column direction does not exist");
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      const call: Call = {
        id, organizationId: c.organizationId, workspaceId: c.workspaceId, userId: c.userId, contactId: c.contactId, companyId: c.companyId,
        toNumber: c.toNumber, fromNumber: c.fromNumber, country: c.country, status: "ringing", callSid: c.callSid, seconds: 0, recordingSid: null, recordingSeconds: 0,
        outcome: null, note: "", createdAt: NOW.toISOString(), endedAt: null, updatedAt: NOW.toISOString(), direction: "in", answeredBy: null,
      };
      calls.set(id, call);
      return call;
    },
    getCall: async (id) => calls.get(id) ?? null,
    patchCall: async (id, patch) => {
      const call = calls.get(id);
      if (!call) return null;
      Object.assign(call, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
      return call;
    },
    nameOf: async (call) => (call.contactId === "lead-1" ? "Elena Rossi" : ""),
    notify: async (users, title, message, link) => { notices.push({ users, title, message, link }); },
    ...(over.app ? { appPeople: async () => { if (over.app === "fails") throw new Error("relation org_member_access does not exist"); return over.app as AppPerson[]; } } : {}),
  };
  const deps: InboundDeps = {
    store, numbers: { US, GB: "+442079460958" }, now: () => NOW, writeEntry: async (call) => { entries.push({ ...call }); }, ...(over.credits ? { credits: over.credits } : {}),
    ...(over.app ? { inApp: () => over.inApp ?? true } : {}),
    house: async (organizationId) => (over.house ?? [ORG]).includes(organizationId),
    ...(over.minutesLeft !== undefined ? { minutesLeft: async () => over.minutesLeft as number | null } : {}),
  };
  const ask = (what: InboundWebhook, query: Record<string, string> = {}, params: Record<string, string> = {}) => inboundWebhook(deps, { what, base: BASE, query, params });
  const ring = () => ask("incoming", {}, { From: CALLER, To: US, CallSid: `CA${"a".repeat(32)}` });
  const only = () => [...calls.values()][0];
  return { ask, ring, calls, entries, notices, only, lastAsked, store, deps };
}
/** The browsers rung, by the identity each signed-in person's app listens as. */
const appsRung = (twiml: string) => [...twiml.matchAll(/<Client[^>]*><Identity>([^<]+)<\/Identity>/g)].map((m) => m[1]);
const numbersRung = (twiml: string) => [...twiml.matchAll(/<Number[^>]*>([^<]+)<\/Number>/g)].map((m) => m[1]);
const attr = (twiml: string, name: string) => (twiml.match(new RegExp(`${name}="([^"]*)"`)) ?? [])[1]?.replace(/&amp;/g, "&");

describe("who takes call-backs, as it is saved", () => {
  it("keeps numbers in international form, with a name for each", () => {
    expect(cleanNumber("+91 98123-45678")).toBe("+919812345678");
    expect(cleanNumber("09812345678")).toBe("");
    const read = readForwarding({ enabled: true, people: [{ name: " Priya ", number: "+91 98123 45678" }, { name: "", number: "" }, { name: "Sam", number: "+44 7700 900123" }], ringSeconds: 12, screen: true });
    expect(read).toEqual({ value: { enabled: true, people: [PRIYA, SAM], ringSeconds: 12, screen: true }, problem: null });
  });

  it("says what is wrong, in words for the person", () => {
    expect(readForwarding({ enabled: true, people: [{ name: "Priya", number: "98123 45678" }] }).problem).toBe("The number of Priya must be in international form, starting with + and the country code. For example +91 98123 45678.");
    // Nobody's phone on the list is fine now: the app rings the team (see "the app rings too").
    expect(readForwarding({ enabled: true, people: [] })).toEqual({ value: { enabled: true, people: [], ringSeconds: 12, screen: true }, problem: null });
    expect(readForwarding({ enabled: false, people: [PRIYA, { name: "Again", number: PRIYA.number }] }).problem).toBe("The same number is in the list twice.");
    expect(readForwarding({ enabled: false, people: Array.from({ length: 6 }, (_, i) => ({ name: `P${i}`, number: `+9198123456${i}0` })) }).problem).toBe("At most 5 people can take call-backs.");
  });

  it("keeps the ring time between five seconds and a minute, twelve unless said", () => {
    expect(readForwarding({ people: [PRIYA] }).value.ringSeconds).toBe(12);
    expect(readForwarding({ people: [PRIYA], ringSeconds: 2 }).value.ringSeconds).toBe(5);
    expect(readForwarding({ people: [PRIYA], ringSeconds: 500 }).value.ringSeconds).toBe(60);
  });

  it("reads a stored row, and is off when there is none", () => {
    expect(forwardingOf(null)).toEqual(DEFAULT_FORWARDING);
    // Switched on with nobody's phone: only the app rings.
    expect(forwardingOf({ enabled: true, people: [], ring_seconds: 12, screen: true }).enabled).toBe(true);
    expect(forwardingOf({ enabled: true, people: [PRIYA, { name: "Bad", number: "12" }], ring_seconds: 20, screen: false })).toEqual({ enabled: true, people: [PRIYA], ringSeconds: 20, screen: false });
  });
});

describe("a call comes in", () => {
  it("rings the first person, shows our own number, and writes the call down", async () => {
    const s = setUp();
    const twiml = await s.ring();
    expect(numbersRung(twiml)).toEqual([PRIYA.number]);
    // Twelve seconds of ringing, and ten more for a phone in another country to start ringing at all.
    expect(attr(twiml, "timeout")).toBe("22");
    expect(attr(twiml, "callerId")).toBe(US);
    expect(attr(twiml, "answerOnBridge")).toBe("true");
    expect(twiml).toContain("This call may be recorded.");
    const call = s.only();
    expect(call).toMatchObject({ direction: "in", status: "ringing", organizationId: ORG, workspaceId: "ws-1", contactId: "lead-1", userId: "u-caller", fromNumber: CALLER, toNumber: US, country: "US" });
    // The provider comes back here when the ringing is over, and asks here what the person who picks up should hear.
    expect(attr(twiml, "action")).toBe(`${BASE}/api/voice?path=next&call=${call.id}&i=0`);
    expect(twiml).toContain(`path=screen&amp;call=${call.id}&amp;i=0`);
  });

  it("hands over to the next person when the first does not take it", async () => {
    const s = setUp();
    await s.ring();
    const id = s.only().id;
    const twiml = await s.ask("next", { call: id, i: "0" }, { DialCallStatus: "no-answer" });
    expect(numbersRung(twiml)).toEqual([SAM.number]);
    expect(attr(twiml, "timeout")).toBe("22");
    expect(attr(twiml, "action")).toBe(`${BASE}/api/voice?path=next&call=${id}&i=1`);
    // The notice is spoken once, not before every person.
    expect(twiml).not.toContain("This call may be recorded.");
  });

  it("rings them the other way round when the list is the other way round", async () => {
    const s = setUp({ forwarding: { people: [SAM, PRIYA] } });
    expect(numbersRung(await s.ring())).toEqual([SAM.number]);
    expect(numbersRung(await s.ask("next", { call: s.only().id, i: "0" }, { DialCallStatus: "no-answer" }))).toEqual([PRIYA.number]);
  });

  it("uses the ring time that was set", async () => {
    const s = setUp({ forwarding: { ringSeconds: 20 } });
    expect(attr(await s.ring(), "timeout")).toBe("30");
  });

  it("gives a phone in another country time to start ringing, and one in the same country none", async () => {
    // A call from our US number to India takes several seconds before the phone even rings.
    // Without the extra time, the phone rang for about three seconds and stopped.
    const abroad = setUp({ forwarding: { people: [PRIYA] } });
    expect(attr(await abroad.ring(), "timeout")).toBe("22");
    const home = setUp({ forwarding: { people: [{ name: "Dana", number: "+14155550177" }] } });
    expect(attr(await home.ring(), "timeout")).toBe("12");
    // Also when the call could not be written down and only the first person is rung.
    const unsaved = setUp({ forwarding: { people: [PRIYA] }, insertFails: true });
    expect(attr(await unsaved.ring(), "timeout")).toBe("22");
  });
});

describe("taking the call", () => {
  it("tells the person who picks up who is calling, and connects only after a key", async () => {
    const s = setUp();
    await s.ring();
    const id = s.only().id;
    const whisper = await s.ask("screen", { call: id, i: "0" });
    expect(whisper).toContain("Call back from Elena Rossi. Press any key to answer.");
    expect(whisper).toContain("<Hangup/>");
    // A phone line abroad can take a moment to carry sound after it is picked up, and the
    // person may not catch the words the first time: a short pause, the words three times,
    // and time to press a key. Before, it was said once and the phone went down ten seconds later.
    expect(whisper).toMatch(/<Gather[^>]*><Pause length="1"\/><Say loop="3">/);
    expect(attr(whisper, "timeout")).toBe("10");
    expect(attr(whisper, "action")).toBe(`${BASE}/api/voice?path=accept&call=${id}&i=0`);
    expect(s.only().answeredBy).toBeNull();
    expect(await s.ask("accept", { call: id, i: "0" })).toContain("<Response/>");
    expect(s.only()).toMatchObject({ answeredBy: "Priya", status: "completed" });
  });

  it("logs an answered call with who took it and how long it was", async () => {
    const s = setUp();
    await s.ring();
    const id = s.only().id;
    await s.ask("accept", { call: id, i: "0" });
    const end = await s.ask("next", { call: id, i: "0" }, { DialCallStatus: "completed", DialCallDuration: "184" });
    expect(end).toContain("<Hangup/>");
    expect(s.only()).toMatchObject({ status: "completed", seconds: 184, answeredBy: "Priya", endedAt: NOW.toISOString() });
    expect(s.entries).toHaveLength(1);
    expect(describeCall(s.entries[0])).toBe("Call back from +1 (415) 555-0132. Answered by Priya. 3 min 4 s.");
    expect(s.notices).toEqual([]);
  });

  it("does not count a phone's voicemail as a person: no key, so the next one is rung", async () => {
    const s = setUp();
    await s.ring();
    // The voicemail picked up, so the provider says "completed", but nobody pressed a key.
    const twiml = await s.ask("next", { call: s.only().id, i: "0" }, { DialCallStatus: "completed", DialCallDuration: "9" });
    expect(numbersRung(twiml)).toEqual([SAM.number]);
    expect(s.only().status).toBe("ringing");
  });

  it("with the key switched off, connects as soon as somebody picks up", async () => {
    const s = setUp({ forwarding: { screen: false } });
    const twiml = await s.ring();
    expect(twiml).not.toContain("path=screen");
    await s.ask("next", { call: s.only().id, i: "0" }, { DialCallStatus: "completed", DialCallDuration: "60" });
    expect(s.only()).toMatchObject({ status: "completed", seconds: 60, answeredBy: "Priya" });
  });
});

describe("a call nobody took", () => {
  it("is logged as missed, the caller is told, and the owner and admins get a notice", async () => {
    const s = setUp();
    await s.ring();
    const id = s.only().id;
    await s.ask("next", { call: id, i: "0" }, { DialCallStatus: "no-answer" });
    const end = await s.ask("next", { call: id, i: "1" }, { DialCallStatus: "busy" });
    expect(end).toContain(NOBODY_FREE);
    expect(end).toContain("<Hangup/>");
    expect(s.only()).toMatchObject({ status: "no_answer", seconds: 0, answeredBy: null });
    expect(describeCall(s.entries[0])).toBe("Missed call back from +1 (415) 555-0132.");
    expect(s.notices).toEqual([{ users: ["u-owner", "u-admin"], title: "Missed call", message: "Elena Rossi called back and nobody answered.", link: "/crm/contacts/lead-1" }]);
  });

  it("stops ringing people when the caller has put the phone down, and logs the call as missed", async () => {
    const s = setUp();
    await s.ring();
    // The provider reports the end of the ringing, and that the caller's own line is closed.
    const end = await s.ask("next", { call: s.only().id, i: "0" }, { DialCallStatus: "no-answer", CallStatus: "completed" });
    expect(numbersRung(end)).toEqual([]);
    expect(s.only()).toMatchObject({ status: "no_answer", answeredBy: null });
    expect(s.notices).toHaveLength(1);
  });

  it("keeps ringing the next person while the caller is still on the line", async () => {
    const s = setUp();
    await s.ring();
    const twiml = await s.ask("next", { call: s.only().id, i: "0" }, { DialCallStatus: "no-answer", CallStatus: "in-progress" });
    expect(numbersRung(twiml)).toEqual([SAM.number]);
    expect(s.notices).toEqual([]);
  });

  it("is still written down while call-backs are switched off", async () => {
    const s = setUp({ forwarding: { enabled: false } });
    const twiml = await s.ring();
    expect(numbersRung(twiml)).toEqual([]);
    expect(twiml).toContain(NOBODY_FREE);
    expect(s.only().status).toBe("no_answer");
    expect(s.notices).toHaveLength(1);
  });
});

describe("whose call it is", () => {
  it("goes to the one organisation that takes call-backs when the caller was never called", async () => {
    const s = setUp({ called: false });
    expect(numbersRung(await s.ring())).toEqual([PRIYA.number]);
    // Nobody called this number, so the call belongs to the owner and to no lead.
    expect(s.only()).toMatchObject({ userId: "u-owner", contactId: null, workspaceId: null });
  });

  it("rings nobody when several organisations could be meant, or none", async () => {
    for (const orgs of [[ORG, "33333333-3333-4333-8333-333333333333"], []]) {
      const s = setUp({ called: false, orgs, house: [ORG, "33333333-3333-4333-8333-333333333333"] });
      const twiml = await s.ring();
      expect(numbersRung(twiml)).toEqual([]);
      expect(twiml).toContain(NOBODY_FREE);
      expect(s.calls.size).toBe(0);
    }
  });

  it("goes to the team that bought the number that was called, also when another team rang this person last", async () => {
    const BOUGHT = "+14155550177";
    const THEIRS = "33333333-3333-4333-8333-333333333333";
    const s = setUp({ bought: { number: BOUGHT, organizationId: THEIRS }, orgs: [ORG, THEIRS] });
    const twiml = await s.ask("incoming", {}, { From: CALLER, To: BOUGHT, CallSid: `CA${"a".repeat(32)}` });
    expect(numbersRung(twiml)).toEqual([PRIYA.number]);
    // The person who picks up sees the number that was called.
    expect(attr(twiml, "callerId")).toBe(BOUGHT);
    // The other team's lead and workspace are not theirs to have.
    expect(s.only()).toMatchObject({ organizationId: THEIRS, toNumber: BOUGHT, country: "US", userId: "u-owner", contactId: null, workspaceId: null });
    expect(s.lastAsked).toEqual([[CALLER, THEIRS]]);
  });

  it("keeps the lead when it was the number's own team that rang them", async () => {
    const BOUGHT = "+14155550177";
    const s = setUp({ bought: { number: BOUGHT, organizationId: ORG } });
    await s.ask("incoming", {}, { From: CALLER, To: BOUGHT, CallSid: `CA${"a".repeat(32)}` });
    expect(s.only()).toMatchObject({ organizationId: ORG, toNumber: BOUGHT, userId: "u-caller", contactId: "lead-1", workspaceId: "ws-1" });
  });

  it("answers nothing for a number that is not ours", async () => {
    const s = setUp();
    const twiml = await s.ask("incoming", {}, { From: CALLER, To: "+12025550199" });
    expect(numbersRung(twiml)).toEqual([]);
    expect(s.calls.size).toBe(0);
  });

  it("still rings the first person when the call could not be written down", async () => {
    const s = setUp({ insertFails: true });
    expect(numbersRung(await s.ring())).toEqual([PRIYA.number]);
  });

  it("does nothing for a call it does not know, or one we placed ourselves", async () => {
    const s = setUp();
    expect(numbersRung(await s.ask("next", { call: "99999999-9999-4999-8999-999999999999", i: "0" }, { DialCallStatus: "no-answer" }))).toEqual([]);
    expect(numbersRung(await s.ask("next", { call: "1 or 1=1", i: "0" }, {}))).toEqual([]);
    await s.ring();
    s.only().direction = "out";
    expect(numbersRung(await s.ask("next", { call: s.only().id, i: "0" }, { DialCallStatus: "no-answer" }))).toEqual([]);
  });
});

describe("pointing our numbers at this server", () => {
  const twilio = (reply: (url: string, init?: { method?: string; body?: string }) => { status?: number; json?: unknown }) => {
    const calls: Array<{ url: string; method: string; body: string; auth: string }> = [];
    const fetchFn = (async (url: unknown, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
      calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ?? "", auth: init?.headers?.Authorization ?? "" });
      const r = reply(String(url), init);
      return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
    }) as unknown as typeof fetch;
    return { calls, fetchFn };
  };
  const SID = `PN${"b".repeat(32)}`;

  it("finds each number at the provider and gives it this server's address for incoming calls", async () => {
    const t = twilio((url) => (url.includes("PhoneNumber=") ? { json: { incoming_phone_numbers: [{ sid: SID }] } } : { json: {} }));
    expect(await linkNumbers({ fetch: t.fetchFn, accountSid: "AC1", authToken: "tok", numbers: { US }, base: BASE })).toBe(true);
    expect(t.calls[0].url).toBe(`https://api.twilio.com/2010-04-01/Accounts/AC1/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(US)}`);
    expect(t.calls[1]).toMatchObject({ url: `https://api.twilio.com/2010-04-01/Accounts/AC1/IncomingPhoneNumbers/${SID}.json`, method: "POST" });
    expect(new URLSearchParams(t.calls[1].body).get("VoiceUrl")).toBe(incomingAddress(BASE));
    expect(new URLSearchParams(t.calls[1].body).get("VoiceMethod")).toBe("POST");
    expect(t.calls[0].auth).toBe("Basic " + Buffer.from("AC1:tok").toString("base64"));
  });

  it("says so when a number was not found or the provider refused", async () => {
    expect(await linkNumbers({ fetch: twilio(() => ({ json: { incoming_phone_numbers: [] } })).fetchFn, accountSid: "AC1", authToken: "tok", numbers: { US }, base: BASE })).toBe(false);
    expect(await linkNumbers({ fetch: twilio((url) => (url.includes("PhoneNumber=") ? { json: { incoming_phone_numbers: [{ sid: SID }] } } : { status: 401 })).fetchFn, accountSid: "AC1", authToken: "tok", numbers: { US }, base: BASE })).toBe(false);
    expect(await linkNumbers({ fetch: twilio(() => ({})).fetchFn, accountSid: "AC1", authToken: "tok", numbers: {}, base: BASE })).toBe(false);
  });
});

describe("the settings, for the owner and admins", () => {
  const WS = "11111111-1111-4111-8111-111111111111";
  const SID = `PN${"b".repeat(32)}`;
  function settings(over: { role?: string | null; ready?: boolean; site?: string | null } = {}) {
    let stored: Forwarding = { ...DEFAULT_FORWARDING };
    const asked: string[] = [];
    const store = {
      workspaceOrg: async (id: string) => (id === WS ? ORG : null),
      orgRole: async () => (over.role === undefined ? "owner" : over.role),
      forwardingReady: async () => over.ready ?? true,
      forwarding: async () => stored,
      saveForwarding: async (_org: string, value: Forwarding) => { stored = value; },
    } as unknown as VoiceStore;
    const deps: VoiceDeps = {
      store,
      config: () => ({ configured: true, problem: null, config: { accountSid: "AC1", authToken: "tok", apiKeySid: "SK", apiKeySecret: "s", appSid: "AP", numbers: { US }, allowedOrgs: [ORG] } }) as never,
      token: () => "t",
      fetch: (async (url: unknown) => {
        asked.push(String(url));
        return new Response(JSON.stringify({ incoming_phone_numbers: [{ sid: SID }] }), { status: 200 });
      }) as unknown as typeof fetch,
      site: () => (over.site === undefined ? BASE : over.site),
    };
    const get = () => route(deps, { method: "GET", path: ["callbacks"], body: {}, query: { workspaceId: WS }, user: { id: "u1" } });
    const save = (body: Record<string, unknown>) => route(deps, { method: "POST", path: ["callbacks"], body: { workspaceId: WS, ...body }, query: {}, user: { id: "u1" } });
    return { get, save, asked, stored: () => stored, store };
  }

  it("names the team's own numbers first among the numbers people can call back", async () => {
    const s = settings();
    (s.store as VoiceStore).orgNumber = async (_org, country) => (country === "GB" ? "+442079460958" : null);
    expect((await s.get()).json).toMatchObject({ numbers: ["+44 20 7946 0958", "+1 (415) 555-0100"] });
  });

  it("starts switched off, with twelve seconds and our own numbers named", async () => {
    const out = await settings().get();
    expect(out).toEqual({ status: 200, json: { ready: true, enabled: false, people: [], ringSeconds: 12, screen: true, numbers: ["+1 (415) 555-0100"], linked: null } });
  });

  it("saves who is rung, and tells the provider to send incoming calls here", async () => {
    const s = settings();
    const out = await s.save({ enabled: true, people: [{ name: "Priya", number: "+91 98123 45678" }, SAM], ringSeconds: 12, screen: true });
    expect(out.status).toBe(200);
    expect(out.json).toMatchObject({ enabled: true, people: [PRIYA, SAM], linked: true, address: `${BASE}/api/voice?path=incoming` });
    expect(s.stored()).toEqual({ enabled: true, people: [PRIYA, SAM], ringSeconds: 12, screen: true });
    expect(s.asked.some((url) => url.includes("IncomingPhoneNumbers"))).toBe(true);
  });

  it("leaves the provider alone when call-backs are saved switched off", async () => {
    const s = settings();
    const out = await s.save({ enabled: false, people: [PRIYA] });
    expect(out.json).toMatchObject({ enabled: false, linked: null });
    expect(s.asked).toEqual([]);
  });

  it("saves nothing that is wrong, and says what", async () => {
    const s = settings();
    const out = await s.save({ enabled: true, people: [{ name: "Priya", number: "98123" }] });
    expect(out.status).toBe(400);
    expect((out.json as { error: string }).error).toContain("international form");
    expect(s.stored()).toEqual(DEFAULT_FORWARDING);
  });

  it("is for the owner and admins only, and says so when the database is not ready", async () => {
    expect(await settings({ role: "member" }).get()).toEqual({ status: 403, json: { error: CALL_BACKS_OWNER_ONLY_MESSAGE } });
    expect(await settings({ role: null }).save({ enabled: false, people: [] })).toMatchObject({ status: 403 });
    expect(await settings({ ready: false }).save({ enabled: false, people: [] })).toEqual({ status: 503, json: { error: CALL_BACKS_NOT_SET_UP_MESSAGE } });
    expect((await settings({ ready: false }).get()).json).toMatchObject({ ready: false, enabled: false });
  });
});

describe("what a call-back costs the team", () => {
  it("charges the started minutes at the price of where the phone that took it is", async () => {
    const wallet = fakeCredits();
    const s = setUp({ credits: wallet.credits });
    await s.ring();
    const id = s.only().id;
    // Priya's phone is in India.
    await s.ask("accept", { call: id, i: "0" });
    await s.ask("next", { call: id, i: "0" }, { DialCallStatus: "completed", DialCallDuration: "61" });
    expect(wallet.of("settle")).toEqual([
      expect.objectContaining({ verb: "settle", action: "call_minute_abroad", units: 2, ref: `call:${id}`, organizationId: ORG, workspaceId: "ws-1", userId: "u-caller" }),
    ]);
  });

  it("is the home price when a phone in the UK or US took it", async () => {
    const wallet = fakeCredits();
    const s = setUp({ credits: wallet.credits });
    await s.ring();
    const id = s.only().id;
    await s.ask("next", { call: id, i: "0" }, { DialCallStatus: "no-answer" });
    // Sam's phone is in the UK.
    await s.ask("accept", { call: id, i: "1" });
    await s.ask("next", { call: id, i: "1" }, { DialCallStatus: "completed", DialCallDuration: "184" });
    expect(wallet.of("settle")).toEqual([expect.objectContaining({ action: "call_minute_home", units: 4, ref: `call:${id}` })]);
  });

  it("with the key switched off, charges whoever picked up", async () => {
    const wallet = fakeCredits();
    const s = setUp({ credits: wallet.credits, forwarding: { screen: false } });
    await s.ring();
    await s.ask("next", { call: s.only().id, i: "0" }, { DialCallStatus: "completed", DialCallDuration: "60" });
    expect(wallet.of("settle")).toEqual([expect.objectContaining({ action: "call_minute_abroad", units: 1 })]);
  });

  it("charges nothing for a missed one", async () => {
    const wallet = fakeCredits();
    const s = setUp({ credits: wallet.credits });
    const twiml = await s.ring();
    expect(numbersRung(twiml)).toEqual([PRIYA.number]);
    const id = s.only().id;
    await s.ask("next", { call: id, i: "0" }, { DialCallStatus: "no-answer" });
    await s.ask("next", { call: id, i: "1" }, { DialCallStatus: "busy" });
    // A voicemail that picked up (no key pressed) is not a conversation either.
    expect(wallet.of("settle")).toEqual([]);
  });
});

describe("the app rings too", () => {
  const TEAM = [DANA, KIT, OWN_CALLER, OWN_OTHER];
  /** The address the provider asks when this person's browser answers. */
  const take = (twiml: string, identity: string) => {
    const at = twiml.indexOf(`<Identity>${identity}</Identity>`);
    return at < 0 ? undefined : attr(twiml.slice(twiml.lastIndexOf("<Client", at), at), "url");
  };
  const params = (twiml: string, identity: string) => {
    const at = twiml.indexOf(`<Identity>${identity}</Identity>`);
    const client = twiml.slice(at, twiml.indexOf("</Client>", at));
    return Object.fromEntries([...client.matchAll(/<Parameter name="([^"]+)" value="([^"]*)"\/>/g)].map((m) => [m[1], m[2]]));
  };
  /** The app rang and nobody answered there: the phones' turn. */
  const appMissed = (s: ReturnType<typeof setUp>, extra: Record<string, string> = {}) =>
    s.ask("next", { call: s.only().id, app: "1" }, { DialCallStatus: "no-answer", ...extra });

  it("rings the app first, alone: the browsers of the people who take every call, and of the person the call is filed under", async () => {
    const s = setUp({ app: TEAM });
    const twiml = await s.ring();
    // A phone's voicemail cannot take the call away from the app: no phone rings with it.
    expect(numbersRung(twiml)).toEqual([]);
    expect(appsRung(twiml)).toEqual(["u_u_owner", "u_u_admin", "u_u_caller"]);
    expect(twiml).toContain("This call may be recorded.");
    // Twelve seconds were set: the app rings for at least twenty.
    expect(attr(twiml, "timeout")).toBe(String(APP_RING_SECONDS));
    expect(APP_RING_SECONDS).toBe(20);
    expect(attr(twiml, "callerId")).toBe(US);
    expect(attr(twiml, "record")).toBe("record-from-answer-dual");
    const id = s.only().id;
    expect(attr(twiml, "action")).toBe(`${BASE}/api/voice?path=next&call=${id}&app=1`);
    // The window in the app names the caller as the Calls list does: the lead, else the number.
    expect(params(twiml, "u_u_owner")).toEqual({ callId: id, who: "Elena Rossi", from: "+1 (415) 555-0132" });
    // A browser has no voicemail: no key is asked, answering takes the call.
    expect(take(twiml, "u_u_admin")).toBe(`${BASE}/api/voice?path=take&call=${id}&u=u-admin`);
  });

  it("keeps a longer ring time that was set", async () => {
    const s = setUp({ app: TEAM, forwarding: { ringSeconds: 40 } });
    expect(attr(await s.ring(), "timeout")).toBe("40");
  });

  it("then rings the phones in their order, without the app, still screened", async () => {
    const s = setUp({ app: TEAM });
    await s.ring();
    const id = s.only().id;
    const first = await appMissed(s);
    expect(numbersRung(first)).toEqual([PRIYA.number]);
    expect(appsRung(first)).toEqual([]);
    expect(first).toContain(`path=screen&amp;call=${id}&amp;i=0`);
    expect(attr(first, "action")).toBe(`${BASE}/api/voice?path=next&call=${id}&i=0`);
    expect(attr(first, "timeout")).toBe("22");
    // The notice was said before the app rang; not again.
    expect(first).not.toContain("This call may be recorded.");
    const second = await s.ask("next", { call: id, i: "0" }, { DialCallStatus: "no-answer" });
    expect(numbersRung(second)).toEqual([SAM.number]);
    expect(appsRung(second)).toEqual([]);
  });

  it("an answer in the app is taken by that person, logged, and nobody's phone rings", async () => {
    const s = setUp({ app: TEAM });
    await s.ring();
    const id = s.only().id;
    expect(await s.ask("take", { call: id, u: "u-admin" })).toContain("<Response/>");
    expect(s.only()).toMatchObject({ answeredBy: "Kit", status: "completed" });
    const end = await s.ask("next", { call: id, app: "1" }, { DialCallStatus: "completed", DialCallDuration: "125" });
    expect(end).toContain("<Hangup/>");
    expect(numbersRung(end)).toEqual([]);
    expect(s.only()).toMatchObject({ status: "completed", seconds: 125, answeredBy: "Kit" });
    expect(describeCall(s.entries[0])).toBe("Call back from +1 (415) 555-0132. Answered by Kit. 2 min 5 s.");
    expect(s.notices).toEqual([]);
  });

  it("lets only the first answer through", async () => {
    const s = setUp({ app: TEAM });
    await s.ring();
    const id = s.only().id;
    await s.ask("take", { call: id, u: "u-admin" });
    expect(await s.ask("take", { call: id, u: "u-owner" })).toContain("<Hangup/>");
    expect(s.only().answeredBy).toBe("Kit");
  });

  it("hangs up the browser of somebody who may no longer take calls, and keeps ringing the others", async () => {
    const s = setUp({ app: TEAM });
    await s.ring();
    const id = s.only().id;
    expect(await s.ask("take", { call: id, u: "u-gone" })).toContain("<Hangup/>");
    // A member who sees only their own calls cannot take somebody else's.
    expect(await s.ask("take", { call: id, u: "u-other" })).toContain("<Hangup/>");
    expect(s.only()).toMatchObject({ answeredBy: null, status: "ringing" });
  });

  it("stops when the caller put the phone down while the app rang: missed, and the owner and admins are told", async () => {
    const s = setUp({ app: TEAM });
    await s.ring();
    const end = await appMissed(s, { CallStatus: "completed" });
    expect(numbersRung(end)).toEqual([]);
    expect(end).toContain(NOBODY_FREE);
    expect(s.only().status).toBe("no_answer");
    expect(s.notices).toHaveLength(1);
  });

  it("with nobody's phone on the list, rings only the app, and logs it as missed when nobody answers", async () => {
    const s = setUp({ app: TEAM, forwarding: { people: [] } });
    const twiml = await s.ring();
    expect(appsRung(twiml)).toEqual(["u_u_owner", "u_u_admin", "u_u_caller"]);
    const end = await appMissed(s);
    expect(end).toContain(NOBODY_FREE);
    expect(s.only().status).toBe("no_answer");
    expect(s.notices).toHaveLength(1);
  });

  it("is missed straight away with nobody's phone and nobody in the app", async () => {
    const s = setUp({ app: [], forwarding: { people: [] } });
    const twiml = await s.ring();
    expect(twiml).not.toContain("<Dial");
    expect(twiml).toContain(NOBODY_FREE);
    expect(s.only().status).toBe("no_answer");
  });

  it("rings no browser while call-backs are switched off", async () => {
    const s = setUp({ app: TEAM, forwarding: { enabled: false } });
    const twiml = await s.ring();
    expect(appsRung(twiml)).toEqual([]);
    expect(twiml).toContain(NOBODY_FREE);
  });

  it("goes straight to the phones for a team that may not call, or whose people could not be read", async () => {
    for (const s of [setUp({ app: TEAM, inApp: false }), setUp({ app: "fails" })]) {
      const twiml = await s.ring();
      expect(appsRung(twiml)).toEqual([]);
      expect(numbersRung(twiml)).toEqual([PRIYA.number]);
      expect(twiml).toContain("This call may be recorded.");
      expect(attr(twiml, "action")).toContain("&i=0");
      expect(await s.ask("take", { call: s.only().id, u: "u-owner" })).toContain("<Hangup/>");
    }
  });

  it("charges an answer in the app at the home price, also when a phone on the list abroad has the same name", async () => {
    const wallet = fakeCredits();
    // The owner Dana put her own phone in India on the list, under her own name.
    const s = setUp({ app: TEAM, credits: wallet.credits, forwarding: { people: [{ name: "Dana", number: PRIYA.number }] } });
    await s.ring();
    const id = s.only().id;
    await s.ask("take", { call: id, u: "u-owner" });
    await s.ask("next", { call: id, app: "1" }, { DialCallStatus: "completed", DialCallDuration: "61" });
    expect(s.only().answeredBy).toBe("Dana");
    expect(wallet.of("settle")).toEqual([expect.objectContaining({ action: "call_minute_home", units: 2, ref: `call:${id}`, userId: "u-caller" })]);
  });

  it("charges an answer on that phone at its own price, with the same name", async () => {
    const wallet = fakeCredits();
    const s = setUp({ app: TEAM, credits: wallet.credits, forwarding: { people: [{ name: "Dana", number: PRIYA.number }] } });
    await s.ring();
    const id = s.only().id;
    await appMissed(s);
    await s.ask("accept", { call: id, i: "0" });
    await s.ask("next", { call: id, i: "0" }, { DialCallStatus: "completed", DialCallDuration: "61" });
    expect(s.only().answeredBy).toBe("Dana");
    expect(wallet.of("settle")).toEqual([expect.objectContaining({ action: "call_minute_abroad", units: 2 })]);
  });

  it("prices by where it was answered also with the key switched off", async () => {
    const inApp = fakeCredits();
    const a = setUp({ app: TEAM, credits: inApp.credits, forwarding: { screen: false } });
    await a.ring();
    await a.ask("take", { call: a.only().id, u: "u-owner" });
    await a.ask("next", { call: a.only().id, app: "1" }, { DialCallStatus: "completed", DialCallDuration: "30" });
    expect(inApp.of("settle")).toEqual([expect.objectContaining({ action: "call_minute_home", units: 1 })]);

    const onPhone = fakeCredits();
    const b = setUp({ app: TEAM, credits: onPhone.credits, forwarding: { screen: false } });
    await b.ring();
    const first = await appMissed(b);
    expect(first).not.toContain("path=screen");
    await b.ask("next", { call: b.only().id, i: "0" }, { DialCallStatus: "completed", DialCallDuration: "30" });
    expect(b.only()).toMatchObject({ answeredBy: "Priya", seconds: 30 });
    expect(onPhone.of("settle")).toEqual([expect.objectContaining({ action: "call_minute_abroad", units: 1 })]);
  });

  it("rings browsers only for a team that may call, through the provider's requests", async () => {
    const s = setUp({ app: TEAM });
    const ENVCONFIG = { accountSid: "AC1", authToken: "tok", apiKeySid: "SK", apiKeySecret: "s", appSid: "AP", numbers: { US, GB: "+442079460958" } };
    // The team's own number: a call to it is the team's whoever runs the site (a call to the site's own numbers never reaches another team).
    const BOUGHT = "+14155550177";
    const store = {
      ...s.store, orgRole: async (_org: string, user: string) => (user === "u-site-owner" ? "owner" : null),
      numberTeam: async (n: string) => (n === BOUGHT ? { organizationId: ORG, country: "US" } : null),
    } as unknown as VoiceStore;
    const ask = (allowedOrgs: string[], over: { appOwners?: string[]; creditsOn?: boolean } = {}) => webhook(
      {
        store, config: () => ({ configured: true, problem: null, config: { ...ENVCONFIG, allowedOrgs, appOwners: over.appOwners ?? [] } }) as never, token: () => "t", fetch: (async () => new Response()) as never, now: () => NOW,
        ...(over.creditsOn === undefined ? {} : { everyTeam: { on: async () => over.creditsOn as boolean, credits: fakeCredits().credits } }),
      },
      { what: "incoming", base: BASE, query: {}, params: { AccountSid: "AC1", From: CALLER, To: BOUGHT, CallSid: `CA${"a".repeat(32)}` } },
    );
    // No list, nobody who runs the site owns this team, credits off: no browsers, the phones only.
    const refused = await ask([]);
    expect(appsRung(refused)).toEqual([]);
    expect(numbersRung(refused)).toEqual([PRIYA.number]);
    expect(appsRung(await ask(["33333333-3333-4333-8333-333333333333"]))).toEqual([]);
    expect(appsRung(await ask([ORG]))).toEqual(["u_u_owner", "u_u_admin", "u_u_caller"]);
    expect(appsRung(await ask([], { appOwners: ["u-site-owner"] }))).toHaveLength(3);
    expect(appsRung(await ask([], { creditsOn: false }))).toEqual([]);
    expect(appsRung(await ask([], { creditsOn: true }))).toHaveLength(3);
  });
});

describe("a call-back for a team out of credits", () => {
  it("is not put through: it is written down as missed and the owner and admins are told", async () => {
    const wallet = fakeCredits({ empty: true });
    const s = setUp({ app: [{ userId: "u-owner", name: "Dana", reach: "all" }] as AppPerson[], credits: wallet.credits });
    const twiml = await s.ring();
    expect(numbersRung(twiml)).toEqual([]);
    expect(appsRung(twiml)).toEqual([]);
    expect(twiml).toContain(NOBODY_FREE);
    expect(s.only()).toMatchObject({ status: "no_answer", seconds: 0 });
    expect(s.notices).toEqual([expect.objectContaining({ title: "Missed call", users: ["u-owner", "u-admin"] })]);
    expect(wallet.of("check")).toEqual([expect.objectContaining({ action: "call_minute_home", units: 1, organizationId: ORG })]);
    expect(wallet.of("settle")).toEqual([]);
  });

  it("is put through as always while the team can pay", async () => {
    const wallet = fakeCredits();
    const s = setUp({ credits: wallet.credits });
    expect(numbersRung(await s.ring())).toEqual([PRIYA.number]);
    expect(wallet.of("check")).toHaveLength(1);
  });

  it("is put through when nobody could be written down, but not when the team cannot pay", async () => {
    expect(numbersRung(await setUp({ insertFails: true, credits: fakeCredits().credits }).ring())).toEqual([PRIYA.number]);
    const out = await setUp({ insertFails: true, credits: fakeCredits({ empty: true }).credits }).ring();
    expect(numbersRung(out)).toEqual([]);
    expect(out).toContain(NOBODY_FREE);
  });
});

describe("a call to the site owner's own numbers", () => {
  const THEIRS = "33333333-3333-4333-8333-333333333333";

  it("never reaches a customer team, even when that team rang the caller last", async () => {
    const s = setUp({ lastTeam: THEIRS, orgs: [THEIRS, ORG] });
    expect(numbersRung(await s.ring())).toEqual([PRIYA.number]);
    // The site owner's team takes it, with its own lead.
    expect(s.only()).toMatchObject({ organizationId: ORG, contactId: "lead-1", workspaceId: "ws-1", userId: "u-caller" });
    expect([...s.calls.values()].some((c) => c.organizationId === THEIRS)).toBe(false);
  });

  it("is nobody's when only customer teams take call-backs", async () => {
    for (const s of [setUp({ called: false, orgs: [THEIRS] }), setUp({ lastTeam: THEIRS, orgs: [THEIRS], called: true, house: [] })]) {
      const twiml = await s.ring();
      expect(numbersRung(twiml)).toEqual([]);
      expect(twiml).toContain(NOBODY_FREE);
      expect([...s.calls.values()].some((c) => c.organizationId === THEIRS)).toBe(false);
    }
  });

  it("goes to the site owner's team when the caller was never called, whoever else takes call-backs", async () => {
    const s = setUp({ called: false, orgs: [THEIRS, ORG] });
    expect(numbersRung(await s.ring())).toEqual([PRIYA.number]);
    expect(s.only()).toMatchObject({ organizationId: ORG, contactId: null });
  });

  it("a team's own number still rings only that team, also a customer team", async () => {
    const BOUGHT = "+14155550177";
    const s = setUp({ bought: { number: BOUGHT, organizationId: THEIRS }, orgs: [ORG, THEIRS], house: [ORG] });
    await s.ask("incoming", {}, { From: CALLER, To: BOUGHT, CallSid: `CA${"a".repeat(32)}` });
    expect(s.only()).toMatchObject({ organizationId: THEIRS, toNumber: BOUGHT });
  });
});

describe("call-backs and the day's minutes", () => {
  it("are not put through once the team's minutes for the day are used up", async () => {
    const s = setUp({ minutesLeft: 0 });
    const twiml = await s.ring();
    expect(numbersRung(twiml)).toEqual([]);
    expect(twiml).toContain(NOBODY_FREE);
    expect(s.only()).toMatchObject({ status: "no_answer" });
  });

  it("last no longer than the minutes left today", async () => {
    const s = setUp({ minutesLeft: 10 });
    expect(attr(await s.ring(), "timeLimit")).toBe("600");
    expect(attr(await s.ask("next", { call: s.only().id, i: "0" }, { DialCallStatus: "no-answer" }), "timeLimit")).toBe("600");
    // Unknown: the longest call, as before.
    expect(attr(await setUp().ring(), "timeLimit")).toBe("7200");
  });
});

describe("call-back settings of a customer team", () => {
  const CORG = "44444444-4444-4444-8444-444444444444";
  const CWS = "55555555-5555-4555-8555-555555555555";
  const SITE_US = "+14155550100";
  const C_US = "+12125550147";
  const C_SID = `PN${"c".repeat(32)}`;
  function customer(over: { lines?: TeamLine[]; mayCall?: boolean } = {}) {
    let stored: Forwarding = { ...DEFAULT_FORWARDING };
    const asked: Array<{ url: string; method: string; body: string }> = [];
    const store = {
      workspaceOrg: async (id: string) => (id === CWS ? CORG : null),
      orgRole: async (org: string, user: string) => (org === CORG && user === "u1" ? "owner" : null),
      forwardingReady: async () => true,
      forwarding: async () => stored,
      saveForwarding: async (_org: string, value: Forwarding) => { stored = value; },
      orgNumbers: async (org: string) => (org === CORG ? over.lines ?? [] : []),
    } as unknown as VoiceStore;
    const deps: VoiceDeps = {
      store,
      // The site owner has a number of their own; this team is not theirs.
      config: () => ({ configured: true, problem: null, config: { accountSid: "AC1", authToken: "tok", apiKeySid: "SK", apiKeySecret: "s", appSid: "AP", numbers: { US: SITE_US }, allowedOrgs: [], appOwners: ["u-site-owner"] } }) as never,
      token: () => "t",
      everyTeam: { on: async () => over.mayCall ?? true, credits: fakeCredits().credits },
      fetch: (async (url: unknown, init?: { method?: string; body?: string }) => {
        asked.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ?? "" });
        return new Response(JSON.stringify({ incoming_phone_numbers: [{ sid: `PN${"b".repeat(32)}` }] }), { status: 200 });
      }) as unknown as typeof fetch,
      site: () => BASE,
    };
    const get = () => route(deps, { method: "GET", path: ["callbacks"], body: {}, query: { workspaceId: CWS }, user: { id: "u1" } });
    const save = (body: Record<string, unknown>) => route(deps, { method: "POST", path: ["callbacks"], body: { workspaceId: CWS, ...body }, query: {}, user: { id: "u1" } });
    return { get, save, asked, stored: () => stored };
  }
  const mine: TeamLine = { number: C_US, country: "US", status: "active", providerSid: C_SID };

  it("lists only the team's own numbers, never the site owner's", async () => {
    const out = (await customer({ lines: [mine] }).get()).json as { numbers: string[] };
    expect(out.numbers).toEqual(["+1 (212) 555-0147"]);
    expect((await customer().get()).json).toMatchObject({ numbers: [] });
  });

  it("are closed to a team that may not call", async () => {
    const c = customer({ lines: [mine], mayCall: false });
    expect(await c.get()).toEqual({ status: 403, json: { error: ORG_NOT_ALLOWED_MESSAGE } });
    expect(await c.save({ enabled: true, people: [PRIYA] })).toEqual({ status: 403, json: { error: ORG_NOT_ALLOWED_MESSAGE } });
    expect(c.stored()).toEqual(DEFAULT_FORWARDING);
    expect(c.asked).toEqual([]);
  });

  it("cannot be switched on without a number of the team's own", async () => {
    const c = customer();
    expect(await c.save({ enabled: true, people: [PRIYA] })).toEqual({ status: 409, json: { error: CALL_BACKS_NEED_NUMBER_MESSAGE } });
    expect(c.stored()).toEqual(DEFAULT_FORWARDING);
    expect(c.asked).toEqual([]);
    // Switched off is always fine.
    expect((await c.save({ enabled: false, people: [PRIYA] })).status).toBe(200);
  });

  it("points only the team's own numbers at this server, and leaves the site owner's alone", async () => {
    const c = customer({ lines: [mine] });
    const out = await c.save({ enabled: true, people: [PRIYA] });
    expect(out.json).toMatchObject({ enabled: true, linked: true, numbers: ["+1 (212) 555-0147"] });
    expect(c.asked).toEqual([expect.objectContaining({ url: `https://api.twilio.com/2010-04-01/Accounts/AC1/IncomingPhoneNumbers/${C_SID}.json`, method: "POST" })]);
    expect(new URLSearchParams(c.asked[0].body).get("VoiceUrl")).toBe(incomingAddress(BASE));
    expect(c.asked.some((a) => a.url.includes(encodeURIComponent(SITE_US)) || a.url.includes("PhoneNumber="))).toBe(false);
  });

  it("matches the site's list of teams however the id is written", async () => {
    const LISTED = "abcdef12-3456-4789-8abc-def123456789";
    const store = {
      workspaceOrg: async () => LISTED.toUpperCase(),
      orgRole: async () => "owner",
      forwardingReady: async () => true,
      forwarding: async () => DEFAULT_FORWARDING,
    } as unknown as VoiceStore;
    const deps: VoiceDeps = {
      store, token: () => "t", fetch: (async () => new Response()) as never,
      config: () => ({ configured: true, problem: null, config: { accountSid: "AC1", authToken: "tok", apiKeySid: "SK", apiKeySecret: "s", appSid: "AP", numbers: { US: SITE_US }, allowedOrgs: [LISTED] } }) as never,
    };
    const out = await route(deps, { method: "GET", path: ["callbacks"], body: {}, query: { workspaceId: CWS }, user: { id: "u1" } });
    expect(out).toMatchObject({ status: 200, json: { numbers: ["+1 (415) 555-0100"] } });
  });
});
