// @vitest-environment node
// "Delete this person everywhere", the server's side: who may, what must be
// typed, what goes first (recordings, files) and what a failure leaves alone.
// What the database itself deletes and keeps is tested in tests/sql/erasureAndSignals.test.ts.
import { describe, expect, it, vi } from "vitest";
import {
  ERASE_CONFIRM_MESSAGE, ERASE_NOT_ALLOWED_MESSAGE, ERASE_NOT_FOUND_MESSAGE, ERASE_NOT_SET_UP_MESSAGE, FILES_KEPT_MESSAGE, RECORDING_KEPT_MESSAGE,
  recordingDeleter, route, type EraseDeps, type EraseFacts, type EraseStore,
} from "../../../api/_prospect/erase";
import { eraseConfirmed, type DoNotContactList, type ErasePreview } from "../../../api/_prospect/shared/signals";

const ORG = "0b000000-0000-4000-8000-000000000001";
const WS = "0a000000-0000-4000-8000-000000000001";
const OTHER_WS = "0a000000-0000-4000-8000-000000000002";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const TOM = "0c000000-0000-4000-8000-000000000002"; // a member with the CRM
const NO_DELETE = "0c000000-0000-4000-8000-000000000003";
const VIEWER = "0c000000-0000-4000-8000-000000000004";
const LEAD = "0d000000-0000-4000-8000-000000000001";
const SID = "RE0123456789abcdef0123456789abcdef";

const FACTS: EraseFacts = {
  organizationId: ORG, workspaceId: WS, ownerId: OWNER, name: "Elena Rossi",
  leads: 2, notes: 3, files: 1, followUps: 2, emails: 5, sequences: 1, meetings: 1, calls: 2, recordings: 1, signals: 1, accounts: 0, deals: 1,
  hasEmail: true, hasPhone: true, recordingSids: [SID], filePaths: [`${ORG}/note/brief.pdf`],
};

function setUp(over: { facts?: EraseFacts | null | "not_set_up"; ownOnly?: boolean; recordingGone?: boolean; filesFail?: boolean; list?: Awaited<ReturnType<EraseStore["list"]>> } = {}) {
  const did: string[] = [];
  const store: EraseStore = {
    workspaceOrg: async (id) => (id === WS || id === OTHER_WS ? ORG : null),
    orgRole: async (_o, user) => (user === OWNER ? "owner" : user === TOM || user === NO_DELETE ? "member" : user === VIEWER ? "viewer" : null),
    access: async (_o, user) => (user === TOM ? { crm: "use" } : user === NO_DELETE ? { crm: "use", action_delete: "off" } : {}),
    ownOnly: async () => over.ownOnly ?? false,
    facts: async () => (over.facts === undefined ? FACTS : over.facts),
    removeFiles: async (paths) => { if (over.filesFail) throw new Error("storage is down"); did.push(`files:${paths.join(",")}`); },
    erase: async (id, by) => { did.push(`erase:${id}:${by}`); return { leads: 2, doNotContact: true }; },
    list: async () => over.list ?? { count: 2, rows: [
      { id: "r1", erasedAt: "2026-12-10T10:00:00Z", erasedBy: TOM, email: true, phone: true },
      { id: "r2", erasedAt: "2026-12-01T10:00:00Z", erasedBy: "0c000000-0000-4000-8000-00000000ffff", email: true, phone: false },
    ] },
    memberNames: async () => new Map([[TOM, "Tom Okafor"]]),
  };
  const deps: EraseDeps = { store, deleteRecording: async (sid) => { did.push(`recording:${sid}`); return over.recordingGone ?? true; } };
  const preview = (user: string, ws = WS) => route(deps, { method: "GET", path: ["privacy", "preview"], body: {}, query: { workspaceId: ws, contactId: LEAD }, user: { id: user } });
  const erase = (user: string, confirm: unknown, ws = WS) => route(deps, { method: "POST", path: ["privacy", "erase"], body: { workspaceId: ws, contactId: LEAD, confirm }, user: { id: user } });
  const list = (user: string) => route(deps, { method: "GET", path: ["privacy", "list"], body: {}, query: { workspaceId: WS }, user: { id: user } });
  return { preview, erase, list, did };
}

describe("what must be typed", () => {
  it("is the person's name, in any letters, or the word DELETE", () => {
    expect(eraseConfirmed("elena  rossi ", "Elena Rossi")).toBe(true);
    expect(eraseConfirmed("DELETE", "Elena Rossi")).toBe(true);
    expect(eraseConfirmed("delete", "Elena Rossi")).toBe(false);
    expect(eraseConfirmed("Elena", "Elena Rossi")).toBe(false);
    expect(eraseConfirmed("", "")).toBe(false);
    expect(eraseConfirmed(undefined, "Elena Rossi")).toBe(false);
  });
});

describe("the window before", () => {
  it("tells what would be deleted and kept, in numbers, and nothing that lives on the server", async () => {
    const t = setUp();
    const out = await t.preview(TOM);
    expect(out.status).toBe(200);
    const p = out.json as ErasePreview;
    expect(p).toMatchObject({ name: "Elena Rossi", leads: 2, notes: 3, files: 1, followUps: 2, emails: 5, meetings: 1, calls: 2, recordings: 1, deals: 1 });
    expect(JSON.stringify(p)).not.toContain(SID);
    expect(JSON.stringify(p)).not.toContain("brief.pdf");
    expect(t.did).toEqual([]);
  });
});

describe("who may erase", () => {
  it("is the owner and a member with the CRM whose Delete was not closed", async () => {
    for (const user of [OWNER, TOM]) expect((await setUp().erase(user, "DELETE")).status, user).toBe(200);
  });

  it("is not a member whose Delete is off, a viewer or an outsider: they learn nothing and nothing is deleted", async () => {
    for (const user of [NO_DELETE, VIEWER, "0c000000-0000-4000-8000-00000000ffff"]) {
      const t = setUp();
      expect(await t.erase(user, "DELETE"), user).toEqual({ status: 403, json: { error: ERASE_NOT_ALLOWED_MESSAGE } });
      expect((await t.preview(user)).status).toBe(403);
      expect(t.did).toEqual([]);
    }
  });

  it("is only in the lead's own workspace", async () => {
    const t = setUp();
    expect(await t.erase(OWNER, "DELETE", OTHER_WS)).toEqual({ status: 404, json: { error: ERASE_NOT_FOUND_MESSAGE } });
    expect(await setUp({ facts: null }).erase(OWNER, "DELETE")).toEqual({ status: 404, json: { error: ERASE_NOT_FOUND_MESSAGE } });
    expect(t.did).toEqual([]);
  });

  it("where each person sees only their own leads, a member erases only their own", async () => {
    const t = setUp({ ownOnly: true });
    expect((await t.erase(TOM, "DELETE")).status).toBe(404);
    expect((await t.erase(OWNER, "DELETE")).status).toBe(200);
    expect((await setUp({ ownOnly: true, facts: { ...FACTS, ownerId: TOM } }).erase(TOM, "DELETE")).status).toBe(200);
  });
});

describe("the erase", () => {
  it("needs the name or the word, and deletes nothing without it", async () => {
    const t = setUp();
    for (const typed of ["", "Elena", "yes", undefined]) expect(await t.erase(OWNER, typed)).toEqual({ status: 400, json: { error: ERASE_CONFIRM_MESSAGE } });
    expect(t.did).toEqual([]);
    expect((await t.erase(OWNER, "elena rossi")).status).toBe(200);
  });

  it("deletes the recordings and the files first, then everything in the database, with who asked", async () => {
    const t = setUp();
    expect(await t.erase(TOM, "DELETE")).toEqual({ status: 200, json: { ok: true, leads: 2, doNotContact: true } });
    expect(t.did).toEqual([`recording:${SID}`, `files:${ORG}/note/brief.pdf`, `erase:${LEAD}:${TOM}`]);
  });

  it("stops before the database when a recording or a file could not be deleted", async () => {
    const recording = setUp({ recordingGone: false });
    expect(await recording.erase(OWNER, "DELETE")).toEqual({ status: 502, json: { error: RECORDING_KEPT_MESSAGE } });
    expect(recording.did).toEqual([`recording:${SID}`]);
    const files = setUp({ filesFail: true });
    expect(await files.erase(OWNER, "DELETE")).toEqual({ status: 502, json: { error: FILES_KEPT_MESSAGE } });
    expect(files.did.some((d) => d.startsWith("erase:"))).toBe(false);
  });

  it("says it is not set up before the SQL is run, and deletes nothing", async () => {
    const t = setUp({ facts: "not_set_up" });
    expect(await t.erase(OWNER, "DELETE")).toEqual({ status: 503, json: { error: ERASE_NOT_SET_UP_MESSAGE } });
    expect(t.did).toEqual([]);
  });
});

describe("the do-not-contact list", () => {
  it("shows when and who, never a name or an address of the person, to people with the CRM", async () => {
    const out = (await setUp().list(TOM)).json as DoNotContactList;
    expect(out).toEqual({ setUp: true, count: 2, rows: [
      { id: "r1", erasedAt: "2026-12-10T10:00:00Z", erasedBy: "Tom Okafor", email: true, phone: true },
      { id: "r2", erasedAt: "2026-12-01T10:00:00Z", erasedBy: null, email: true, phone: false },
    ] });
    expect((await setUp().list(VIEWER)).status).toBe(403);
    expect((await setUp({ list: "not_set_up" }).list(OWNER)).json).toEqual({ setUp: false, count: 0, rows: [] });
  });
});

describe("a recording at the phone company", () => {
  const account = () => ({ accountSid: "AC" + "a".repeat(32), authToken: "token" });
  it("is deleted on the site's account; gone already counts as deleted", async () => {
    const fetchFake = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await recordingDeleter(fetchFake as never, account)(SID)).toBe(true);
    expect(String(fetchFake.mock.calls[0][0 as never])).toBe(`https://api.twilio.com/2010-04-01/Accounts/${"AC" + "a".repeat(32)}/Recordings/${SID}.json`);
    expect((fetchFake.mock.calls[0][1 as never] as RequestInit).method).toBe("DELETE");
    expect(await recordingDeleter((async () => new Response(null, { status: 404 })) as never, account)(SID)).toBe(true);
  });
  it("is not counted as deleted when the phone company refuses, cannot be reached, or calling is not set up", async () => {
    expect(await recordingDeleter((async () => new Response(null, { status: 500 })) as never, account)(SID)).toBe(false);
    expect(await recordingDeleter((async () => { throw new Error("down"); }) as never, account)(SID)).toBe(false);
    expect(await recordingDeleter((async () => new Response(null, { status: 204 })) as never, () => null)(SID)).toBe(false);
  });
  it("never sends anything that is not a recording's id", async () => {
    const fetchFake = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await recordingDeleter(fetchFake as never, account)("../../Calls/CA1")).toBe(true);
    expect(fetchFake).not.toHaveBeenCalled();
  });
});
