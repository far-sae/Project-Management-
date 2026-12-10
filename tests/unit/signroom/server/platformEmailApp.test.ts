// @vitest-environment node
// "Sign in with Microsoft / Google" with the app the site owner registered once
// (EMAIL_MICROSOFT_* / EMAIL_GOOGLE_* in Vercel): a customer only types their
// address and signs in. The site's app secret goes to the provider and is never
// stored with the workspace; each workspace's own tokens stay sealed to it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emailConnectionAction } from "../../../../api/_signroom/emailConnection";
import { decryptPassword, encryptPassword } from "../../../../api/_signroom/mailbox/crypto";
import { accessFor, finishAuthorization } from "../../../../api/_signroom/oauthConnection";
import { PLATFORM_OFF_MESSAGE } from "../../../../api/_signroom/platformEmailApp";
import { WS } from "./helpers";
import { asSite, mailSetup, ORIGIN, OWNER } from "./mailboxFixtures";

const AAD = "oauth:" + WS;
const SITE_SECRET = "site-wide-synthetic-secret";
const SITE_ENV = {
  EMAIL_MICROSOFT_CLIENT_ID: "site-microsoft-app",
  EMAIL_MICROSOFT_CLIENT_SECRET: SITE_SECRET,
  EMAIL_GOOGLE_CLIENT_ID: "site-google-app",
  EMAIL_GOOGLE_CLIENT_SECRET: SITE_SECRET,
};
const CODE = "c1-synthetic-authorization-code";

type Call = { url: string; init: RequestInit };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const form = (c: Call) => new URLSearchParams(String(c.init.body));
const isToken = (c: Call) => /\/token$/.test(new URL(c.url).pathname);

let restoreSite: () => void;
let logs: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  restoreSite = asSite();
  logs = (["error", "warn", "log"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  restoreSite();
  logs.forEach((s) => s.mockRestore());
});

function setup(env: Record<string, string | undefined> = SITE_ENV) {
  const t = mailSetup();
  const calls: Call[] = [];
  t.deps.env = env;
  t.deps.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const c = { url, init: init ?? {} };
    calls.push(c);
    const u = new URL(url);
    if (isToken(c)) {
      if (form(c).get("grant_type") === "refresh_token") return json({ access_token: "at-2", expires_in: 3600 });
      return json({ access_token: "at-1", refresh_token: "rt-1", expires_in: 3600 });
    }
    if (u.hostname === "graph.microsoft.com" && u.pathname === "/v1.0/me") return json({ mail: "sender@example.test" });
    if (u.hostname === "openidconnect.googleapis.com") return json({ email: "sender@example.test" });
    return json({ error: "unexpected" }, 404);
  }) as never;
  return { ...t, calls };
}
type T = ReturnType<typeof setup>;

const act = (t: T, action: string, body: Record<string, unknown> = {}) => emailConnectionAction(t.deps, OWNER, action as never, body, ORIGIN);
const row = (t: T) => t.store.oauthRows()[0];
const saveSite = (t: T, provider: "microsoft" | "google" = "microsoft") =>
  act(t, "save", { provider, email: "sender@example.test", platform: true }) as Promise<{ view: Record<string, unknown> }>;

describe("the site's own app", () => {
  it("the page is told which sign-ins need nothing but an address", async () => {
    expect(await act(setup(), "view")).toMatchObject({ platformApps: { microsoft: true, google: true } });
    expect(await act(setup({ EMAIL_MICROSOFT_CLIENT_ID: "x", EMAIL_MICROSOFT_CLIENT_SECRET: "" }), "view")).toMatchObject({ platformApps: { microsoft: false, google: false } });
  });

  it("saving needs only the address; nothing of the site's app is stored with the workspace", async () => {
    const t = setup();
    const saved = await saveSite(t);
    expect(saved.view).toMatchObject({ configured: true, provider: "microsoft", status: "configured", platform: true, clientId: "", email: "sender@example.test" });
    expect(row(t)).toMatchObject({ clientId: "platform", tenant: "common" });
    expect(JSON.parse(decryptPassword(t.deps.key!, AAD, row(t).secretsEnc)!)).toEqual({});
    expect(JSON.stringify(row(t))).not.toContain(SITE_SECRET);
  });

  it("signs in with the site's app: any Microsoft account (common), the site's id, the site's secret sent only to Microsoft", async () => {
    const t = setup();
    await saveSite(t);
    const a = (await act(t, "authorize")) as { url: string; browser: string };
    const u = new URL(a.url);
    expect(u.hostname).toBe("login.microsoftonline.com");
    expect(u.pathname.startsWith("/common/")).toBe(true);
    expect(u.searchParams.get("client_id")).toBe("site-microsoft-app");
    expect(a.url).not.toContain(SITE_SECRET);
    await finishAuthorization(t.deps, { state: u.searchParams.get("state")!, code: CODE, browser: a.browser });
    const token = form(t.calls.find(isToken)!);
    expect(token.get("client_id")).toBe("site-microsoft-app");
    expect(token.get("client_secret")).toBe(SITE_SECRET);
    expect(row(t).status).toBe("authenticated");
    // The workspace keeps its own tokens, and never the site's secret.
    const kept = JSON.parse(decryptPassword(t.deps.key!, AAD, row(t).secretsEnc)!);
    expect(kept).toMatchObject({ accessToken: "at-1", refreshToken: "rt-1" });
    expect(kept.clientSecret).toBeUndefined();
  });

  it("Google works the same way", async () => {
    const t = setup();
    await saveSite(t, "google");
    const a = (await act(t, "authorize")) as { url: string; browser: string };
    const u = new URL(a.url);
    expect(u.searchParams.get("client_id")).toBe("site-google-app");
    await finishAuthorization(t.deps, { state: u.searchParams.get("state")!, code: CODE, browser: a.browser });
    expect(form(t.calls.find(isToken)!).get("client_secret")).toBe(SITE_SECRET);
  });

  it("renewing a token uses the site's secret as it is now (a changed secret is picked up)", async () => {
    const t = setup();
    await saveSite(t);
    const a = (await act(t, "authorize")) as { url: string; browser: string };
    await finishAuthorization(t.deps, { state: new URL(a.url).searchParams.get("state")!, code: CODE, browser: a.browser });
    const r = row(t);
    await t.store.updateEmailOAuth(WS, { id: r.id, revision: r.revision }, {
      secretsEnc: encryptPassword(t.deps.key!, AAD, JSON.stringify({ accessToken: "at-1", refreshToken: "rt-1", expires: Date.now() - 1 })), status: "verified",
    });
    t.deps.env = { ...SITE_ENV, EMAIL_MICROSOFT_CLIENT_SECRET: "rotated-site-secret" };
    expect(await accessFor(t.deps, row(t))).toBe("at-2");
    const refresh = t.calls.filter((c) => isToken(c) && form(c).get("grant_type") === "refresh_token");
    expect(form(refresh[0]).get("client_secret")).toBe("rotated-site-secret");
    expect(JSON.parse(decryptPassword(t.deps.key!, AAD, row(t).secretsEnc)!).clientSecret).toBeUndefined();
  });

  it("without the site's app it says so plainly, and stores nothing", async () => {
    const off = setup({});
    await expect(saveSite(off)).rejects.toMatchObject({ status: 503, message: PLATFORM_OFF_MESSAGE });
    expect(off.store.oauthRows()).toHaveLength(0);
    // Saved while it was there, taken away later: signing in is refused the same way.
    const t = setup();
    await saveSite(t);
    t.deps.env = {};
    await expect(act(t, "authorize")).rejects.toMatchObject({ status: 503, message: PLATFORM_OFF_MESSAGE });
  });

  it("a workspace's own app still works as before, beside it", async () => {
    const t = setup();
    await act(t, "save", { provider: "microsoft", email: "sender@example.test", clientId: "their-own-app", clientSecret: "their-secret", tenant: "organizations" });
    const a = (await act(t, "authorize")) as { url: string };
    expect(new URL(a.url).searchParams.get("client_id")).toBe("their-own-app");
    expect((await act(t, "view")) as Record<string, unknown>).toMatchObject({ platform: false, clientId: "their-own-app" });
  });
});
