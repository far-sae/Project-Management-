// @vitest-environment node
// Reading the numbers of every connected page for the Analytics tab, also
// when the autopilot is off: on a timer every six hours, and when somebody
// presses "Refresh numbers" (at most once every fifteen minutes).
import { describe, expect, it } from "vitest";
import type { FeedItem } from "../../../api/_social/autopilot/feed";
import type { PilotAccount, PilotStore } from "../../../api/_social/autopilot/engine";
import {
  NUMBERS_EVERY_MS, NUMBERS_PER_TICK, REFRESH_GAP_MS, readDueNumbers, readNumbers, refreshNumbers,
  type FeedOwner, type FeedState, type NumbersStore,
} from "../../../api/_social/autopilot/numbers";
import { NUMBERS_BUSY, NUMBERS_FAILED, pilotHandler } from "../../../api/_social/autopilot/router";

const WS = "11111111-1111-4111-8111-111111111111";
const WS2 = "44444444-4444-4444-8444-444444444444";
const ORG = "22222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2026-11-24T10:00:00Z");
const MIN = 60_000;

type Read = { readAt: number | null; busy: boolean };

function fakeNumbers(_clock: { now: number }) {
  const reads = new Map<string, Read>([[WS, { readAt: null, busy: false }], [WS2, { readAt: null, busy: false }]]);
  const accounts: Record<string, PilotAccount[]> = {
    [WS]: [
      { id: "a1", provider: "instagram", name: "Harbour Dental", status: "connected", serviceId: "spc_ig" },
      { id: "a2", provider: "tiktok", name: "harbourdental", status: "connected", serviceId: "spc_tt" },
      { id: "a3", provider: "facebook", name: "Old page", status: "disconnected", serviceId: "spc_fb" },
      { id: "a4", provider: "linkedin", name: "Northwind Studio", status: "connected", serviceId: null },
    ],
    [WS2]: [{ id: "b1", provider: "youtube", name: "Northwind channel", status: "connected", serviceId: "spc_yt" }],
  };
  const saved: Array<{ owner: FeedOwner; accountId: string; platform: string; items: FeedItem[] }> = [];
  const marks: Array<{ accountId: string; state: FeedState }> = [];
  const store: NumbersStore = {
    async claimReads(limit, _now, dueBefore, workspaceId) {
      const out: FeedOwner[] = [];
      for (const [id, r] of reads) {
        if (out.length >= limit || (workspaceId && id !== workspaceId)) continue;
        if (r.busy || (r.readAt !== null && r.readAt >= dueBefore.getTime())) continue;
        r.busy = true;
        out.push({ workspaceId: id, organizationId: ORG });
      }
      return out;
    },
    async finishRead(id, readAt) { const r = reads.get(id); if (r) { r.busy = false; if (readAt) r.readAt = readAt.getTime(); } },
    async lastRead(id) { const at = reads.get(id)?.readAt; return at ? new Date(at) : null; },
    async accounts(id) { return accounts[id] ?? []; },
    async saveFeed(owner, accountId, platform, items) { saved.push({ owner, accountId, platform, items }); },
    async markFeed(accountId, state) { marks.push({ accountId, state }); },
  };
  return { store, reads, saved, marks, accounts };
}

function deps(clock: { now: number }, statusOf: (accountId: string) => number = () => 200) {
  const asked: string[] = [];
  return {
    asked,
    d: {
      env: { POST_FOR_ME_API_KEY: "pfm_key" },
      now: () => clock.now,
      fetch: (async (input: unknown) => {
        const url = String(input);
        const id = url.split("/").pop()?.split("?")[0] ?? "";
        asked.push(id);
        const status = statusOf(id);
        if (status !== 200) return new Response("{}", { status });
        return new Response(JSON.stringify({ data: [{ platform_post_id: `${id}-1`, platform_url: "https://www.instagram.com/reel/abc", posted_at: "2026-11-20T18:00:00Z", metrics: { views: 900, ig_reels_avg_watch_time: 5000 } }] }), { status: 200 });
      }) as unknown as typeof fetch,
    },
  };
}

describe("reading the numbers of a workspace's pages", () => {
  it("reads every connected account, also those the autopilot was not given", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    const { d, asked } = deps(clock);
    const result = await readNumbers(n.store, d, { workspaceId: WS, organizationId: ORG });
    expect(asked).toEqual(["spc_ig", "spc_tt"]);
    expect(result).toEqual({ accounts: 2, read: 2, reconnect: [] });
    expect(n.saved.map((s) => [s.accountId, s.platform])).toEqual([["a1", "instagram"], ["a2", "tiktok"]]);
    expect(n.saved[0].items[0]).toMatchObject({ postType: "reel", views: 900, avgWatchSeconds: 5, watchSeconds: 4500 });
    expect(n.marks).toEqual([{ accountId: "a1", state: "ok" }, { accountId: "a2", state: "ok" }]);
  });

  it("names the accounts that must be connected again, and goes on with the others", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    const { d } = deps(clock, (id) => (id === "spc_ig" ? 403 : id === "spc_tt" ? 500 : 200));
    const result = await readNumbers(n.store, d, { workspaceId: WS, organizationId: ORG });
    expect(result).toEqual({ accounts: 2, read: 0, reconnect: ["Harbour Dental"] });
    expect(n.marks).toEqual([{ accountId: "a1", state: "permission" }, { accountId: "a2", state: "failed" }]);
  });
});

describe("the timer", () => {
  it("reads the workspaces that are due, and then not again for six hours", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    const { d, asked } = deps(clock);
    expect(await readDueNumbers(n.store, d)).toBe(2);
    expect(asked).toEqual(["spc_ig", "spc_tt", "spc_yt"]);
    expect(n.reads.get(WS)).toEqual({ readAt: NOW, busy: false });

    clock.now = NOW + NUMBERS_EVERY_MS - MIN;
    expect(await readDueNumbers(n.store, d)).toBe(0);
    clock.now = NOW + NUMBERS_EVERY_MS + MIN;
    expect(await readDueNumbers(n.store, d)).toBe(2);
    expect(NUMBERS_PER_TICK).toBeGreaterThan(0);
  });

  it("lets a workspace go when one of its reads fails, and still counts it read", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    n.store.saveFeed = async () => { throw new Error("feed"); };
    const { d } = deps(clock);
    expect(await readDueNumbers(n.store, d)).toBe(0);
    expect(n.reads.get(WS)).toEqual({ readAt: NOW, busy: false });
  });
});

describe("the Refresh numbers button", () => {
  it("reads now, then waits fifteen minutes before it reads again", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    const { d } = deps(clock);
    expect(await refreshNumbers(n.store, d, WS)).toEqual({ status: "ok", read: { accounts: 2, read: 2, reconnect: [] } });
    clock.now = NOW + 4 * MIN;
    expect(await refreshNumbers(n.store, d, WS)).toEqual({ status: "wait", minutes: 11 });
    clock.now = NOW + REFRESH_GAP_MS + 1;
    expect((await refreshNumbers(n.store, d, WS)).status).toBe("ok");
  });

  it("does not make anybody wait when there was no account to read", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    n.accounts[WS] = [];
    expect(await refreshNumbers(n.store, deps(clock).d, WS)).toEqual({ status: "ok", read: { accounts: 0, read: 0, reconnect: [] } });
    expect(n.reads.get(WS)).toEqual({ readAt: null, busy: false });
  });

  it("does not read while another read has the workspace", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    (n.reads.get(WS) as Read).busy = true;
    expect(await refreshNumbers(n.store, deps(clock).d, WS)).toEqual({ status: "busy" });
  });
});

describe("the route behind the button", () => {
  type Res = { code: number; body: unknown; status(n: number): Res; json(b: unknown): Res; setHeader(): void };
  const res = (): Res => ({ code: 0, body: null, status(n) { this.code = n; return this; }, json(b) { this.body = b; return this; }, setHeader() {} });
  const req = (method: string, body: unknown = {}, auth = "") => ({ method, body, headers: { authorization: auth }, query: {} }) as never;
  const noPilot = {} as PilotStore;

  const handler = (store: NumbersStore | undefined, clock: { now: number }, over: { admin?: boolean } = {}) => pilotHandler({
    engine: { ...deps(clock).d, uuid: () => "x", claude: null },
    store: noPilot,
    numbers: store,
    isWorker: (r) => (r as { headers: { authorization: string } }).headers.authorization === "Bearer worker",
    userOf: async () => "user-1",
    organizationOf: async (id) => (id === WS ? ORG : null),
    isAdmin: async () => over.admin ?? true,
  });

  it("answers with what was read, and the accounts to connect again", async () => {
    const clock = { now: NOW };
    const out = res();
    await handler(fakeNumbers(clock).store, clock)(req("POST", { workspaceId: WS }), out as never, "numbers");
    expect(out.code).toBe(200);
    expect(out.body).toEqual({ accounts: 2, read: 2, reconnect: [] });
  });

  it("says plainly how long to wait, and when another read is busy", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    (n.reads.get(WS) as Read).readAt = NOW - 5 * MIN;
    const wait = res();
    await handler(n.store, clock)(req("POST", { workspaceId: WS }), wait as never, "numbers");
    expect(wait.code).toBe(429);
    expect((wait.body as { error: string }).error).toBe("The numbers were brought up to date a few minutes ago. You can refresh them again in 10 minutes.");
    (n.reads.get(WS) as Read).readAt = null;
    (n.reads.get(WS) as Read).busy = true;
    const busy = res();
    await handler(n.store, clock)(req("POST", { workspaceId: WS }), busy as never, "numbers");
    expect(busy.code).toBe(409);
    expect((busy.body as { error: string }).error).toBe(NUMBERS_BUSY);
  });

  it("is only for the people who manage social media in that workspace", async () => {
    const clock = { now: NOW };
    const member = res();
    await handler(fakeNumbers(clock).store, clock, { admin: false })(req("POST", { workspaceId: WS }), member as never, "numbers");
    expect(member.code).toBe(403);
    const other = res();
    await handler(fakeNumbers(clock).store, clock)(req("POST", { workspaceId: WS2 }), other as never, "numbers");
    expect(other.code).toBe(403);
  });

  it("gives a calm sentence, never the database's words, when reading cannot start", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    n.store.claimReads = async () => { throw new Error('function public.claim_social_feed_reads does not exist'); };
    const out = res();
    await handler(n.store, clock)(req("POST", { workspaceId: WS }), out as never, "numbers");
    expect(out.code).toBe(503);
    expect((out.body as { error: string }).error).toBe(NUMBERS_FAILED);
    const off = res();
    await handler(undefined, clock)(req("POST", { workspaceId: WS }), off as never, "numbers");
    expect(off.code).toBe(503);
    expect((off.body as { error: string }).error).toBe(NUMBERS_FAILED);
  });

  it("reads the due workspaces on the timer, before the autopilot's run", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    const pilot = { claim: async () => [] } as unknown as PilotStore;
    const out = res();
    await pilotHandler({
      engine: { ...deps(clock).d, uuid: () => "x", claude: null }, store: pilot, numbers: n.store,
      isWorker: () => true, userOf: async () => null, organizationOf: async () => null, isAdmin: async () => false,
    })(req("GET", {}, "Bearer worker"), out as never, "tick");
    expect(out.body).toEqual({ workspaces: 0 });
    expect(n.saved.length).toBe(3);
  });
});

describe("keeping the numbers in the database", () => {
  /** A stand-in for the database: records every write, and refuses the new columns when told the migration is not run. */
  function fakeDb(before238: boolean, before288 = false) {
    const writes: Array<{ table: string; rows: Array<Record<string, unknown>> }> = [];
    const from = (table: string) => {
      let rows: Array<Record<string, unknown>> = [];
      const builder: Record<string, unknown> = {};
      const result = () => {
        const fresh = rows.some((r) => "watch_seconds" in r || "post_type" in r || "impressions" in r);
        if (before238 && fresh) return { data: null, error: { code: "PGRST204", message: `Could not find the 'impressions' column of '${table}' in the schema cache` } };
        if ((before238 || before288) && rows.some((r) => "ad_views" in r)) return { data: null, error: { code: "PGRST204", message: `Could not find the 'ad_views' column of '${table}' in the schema cache` } };
        if (table === "social_feed_posts" && rows.length) return { data: rows.map((r, i) => ({ id: `fp-${i}`, content_id: null, ...r })), error: null };
        return { data: [], error: null };
      };
      for (const name of ["select", "eq", "not", "order", "limit", "in", "maybeSingle"]) builder[name] = () => builder;
      builder.upsert = (r: Array<Record<string, unknown>>) => { rows = r; writes.push({ table, rows: r }); return builder; };
      builder.update = (r: Record<string, unknown>) => { rows = [r]; writes.push({ table, rows: [r] }); return builder; };
      builder.then = (ok: (v: unknown) => unknown) => Promise.resolve(result()).then(ok);
      return builder;
    };
    return { db: { from } as never, writes };
  }

  const item = feedItemOfReel();
  function feedItemOfReel(): FeedItem {
    return {
      platformPostId: "p1", url: "https://www.instagram.com/reel/abc", caption: "Three brushing mistakes", kind: "video", postType: "reel", postedAt: "2026-11-20T18:00:00.000Z", servicePostId: null,
      views: 900, likes: 40, comments: 3, shares: 2, saves: 5, reach: 700, impressions: 0, watchSeconds: 4500, avgWatchSeconds: 5, follows: 2, metrics: { views: 900 },
      adViews: 200, organicViews: 700,
    };
  }

  it("keeps the kind, the watch time and the raw numbers of each post, and of each day", async () => {
    const { supabasePilotStore } = await import("../../../api/_social/autopilot/supabaseStore");
    const f = fakeDb(false);
    await supabasePilotStore(f.db).saveFeed({ workspaceId: WS, organizationId: ORG }, "a1", "instagram", [item], new Date(NOW));
    const posts = f.writes.filter((w) => w.table === "social_feed_posts");
    expect(posts).toHaveLength(1);
    expect(posts[0].rows[0]).toMatchObject({ post_type: "reel", watch_seconds: 4500, avg_watch_seconds: 5, follows: 2, metrics: { views: 900 } });
    const snaps = f.writes.filter((w) => w.table === "social_feed_snapshots");
    expect(snaps[0].rows[0]).toMatchObject({ taken_on: "2026-11-24", views: 900, watch_seconds: 4500, follows: 2 });
  });

  it("keeps the views from ads and the normal views of each post", async () => {
    const { supabasePilotStore } = await import("../../../api/_social/autopilot/supabaseStore");
    const f = fakeDb(false);
    await supabasePilotStore(f.db).saveFeed({ workspaceId: WS, organizationId: ORG }, "a1", "facebook", [item, { ...item, platformPostId: "p2", adViews: null, organicViews: null }], new Date(NOW));
    const posts = f.writes.filter((w) => w.table === "social_feed_posts");
    expect(posts).toHaveLength(1);
    expect(posts[0].rows[0]).toMatchObject({ ad_views: 200, organic_views: 700, post_type: "reel" });
    expect(posts[0].rows[1]).toMatchObject({ ad_views: null, organic_views: null });
  });

  it("still keeps everything else before migration 288 is run", async () => {
    const { supabasePilotStore } = await import("../../../api/_social/autopilot/supabaseStore");
    const f = fakeDb(false, true);
    await supabasePilotStore(f.db).saveFeed({ workspaceId: WS, organizationId: ORG }, "a1", "facebook", [item], new Date(NOW));
    const posts = f.writes.filter((w) => w.table === "social_feed_posts");
    expect(posts).toHaveLength(2);
    expect(posts[1].rows[0]).toMatchObject({ post_type: "reel", watch_seconds: 4500, metrics: { views: 900 } });
    expect(posts[1].rows[0]).not.toHaveProperty("ad_views");
    const snaps = f.writes.filter((w) => w.table === "social_feed_snapshots");
    expect(snaps[0].rows[0]).toMatchObject({ watch_seconds: 4500 });
  });

  it("still keeps the six numbers before the new columns are there", async () => {
    const { supabasePilotStore } = await import("../../../api/_social/autopilot/supabaseStore");
    const f = fakeDb(true);
    await supabasePilotStore(f.db).saveFeed({ workspaceId: WS, organizationId: ORG }, "a1", "instagram", [item], new Date(NOW));
    const posts = f.writes.filter((w) => w.table === "social_feed_posts");
    expect(posts).toHaveLength(2);
    expect(posts[1].rows[0]).toMatchObject({ views: 900, reach: 700, kind: "video" });
    expect(posts[1].rows[0]).not.toHaveProperty("post_type");
    const snaps = f.writes.filter((w) => w.table === "social_feed_snapshots");
    expect(snaps).toHaveLength(1);
    expect(snaps[0].rows[0]).not.toHaveProperty("watch_seconds");
  });
});

describe("one deadline for the timer", () => {
  /** A feed that takes `ms` of the clock for each account it is asked for. */
  const slow = (clock: { now: number }, ms: number) => {
    const asked: string[] = [];
    const d = {
      env: { POST_FOR_ME_API_KEY: "pfm_key" },
      now: () => clock.now,
      fetch: (async (input: unknown) => {
        asked.push(String(input).split("/").pop()?.split("?")[0] ?? "");
        clock.now += ms;
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }) as unknown as typeof fetch,
    };
    return { d, asked };
  };

  it("starts no new account read once its time is spent, and leaves an unfinished workspace due", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    n.accounts[WS].push({ id: "a5", provider: "youtube", name: "Harbour Dental TV", status: "connected", serviceId: "spc_yt2" });
    const { d, asked } = slow(clock, 30_000);
    // 45 s: the first account (30 s) and the second (starts at 30 s, ends at 60 s); the third, and the next workspace, are not started.
    expect(await readDueNumbers(n.store, d, NOW + 45_000)).toBe(0);
    expect(asked).toEqual(["spc_ig", "spc_tt"]);
    expect(n.reads.get(WS)).toEqual({ readAt: null, busy: false });
    expect(n.reads.get(WS2)).toEqual({ readAt: null, busy: false });
  });

  it("stops a feed that does not answer in time", async () => {
    const { readFeed, FeedError } = await import("../../../api/_social/autopilot/feed");
    const d = {
      env: { POST_FOR_ME_API_KEY: "pfm_key" },
      fetch: ((_url: unknown, init?: { signal?: AbortSignal }) => new Promise((_ok, fail) => {
        init?.signal?.addEventListener("abort", () => fail(new Error("aborted")));
      })) as unknown as typeof fetch,
    };
    await expect(readFeed(d, "spc_ig", "instagram", 20)).rejects.toBeInstanceOf(FeedError);
  });

  it("gives the autopilot only the time the numbers left over", async () => {
    const clock = { now: NOW };
    const n = fakeNumbers(clock);
    const { d } = slow(clock, 210_000);
    const released: Array<string | null> = [];
    const row = { workspaceId: WS, organizationId: ORG, settings: { mode: "auto" } };
    const pilot = {
      claim: async () => [row],
      release: async (_ws: string, at: Date | null) => { released.push(at ? at.toISOString() : null); },
    } as unknown as PilotStore;
    const out = { code: 0, body: null as unknown, status(c: number) { this.code = c; return this; }, json(b: unknown) { this.body = b; return this; }, setHeader() {} };
    await pilotHandler({
      engine: { ...d, uuid: () => "x", claude: null }, store: pilot, numbers: n.store,
      isWorker: () => true, userOf: async () => null, organizationOf: async () => null, isAdmin: async () => false,
    })({ method: "GET", body: {}, headers: { authorization: "Bearer worker" }, query: {} } as never, out as never, "tick");
    // One slow read (210 s) ran past the 200 s the whole tick may start work in: the autopilot's workspace waits for the next tick.
    expect(out.body).toEqual({ workspaces: 0 });
    expect(released).toEqual([null]);
  });
});
