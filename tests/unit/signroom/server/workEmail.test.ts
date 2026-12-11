// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  SCOPES, SEND_SCOPES, scopeAllowsReading, PROVIDER_HOSTS, TENANT_PATTERN, SIGN_IN_FAILED_MESSAGE, PROVIDER_UNCONFIRMED_MESSAGE,
  authorizeUrl, exchangeCode, providerFetch, renewAccess,
  sendViaProvider, signedInAddress, isValidTenant,
} from "../../../../api/_signroom/workEmail";

type Call = { url: string; init: RequestInit };
function fake(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return answer(String(url), init ?? {});
  }) as unknown as typeof fetch;
  return { f, calls };
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const google = { provider: "google" as const, clientId: "cid", tenant: "" };
const ms = { provider: "microsoft" as const, clientId: "cid", tenant: "contoso.onmicrosoft.com" };
const form = (c: Call) => new URLSearchParams(String(c.init.body));

describe("authorizeUrl", () => {
  it("builds Google's URL with PKCE S256", () => {
    const verifier = "v".repeat(64);
    const u = new URL(authorizeUrl(google, "https://app.example.com/cb", "st", verifier));
    expect(u.host).toBe("accounts.google.com");
    expect(u.pathname).toBe("/o/oauth2/v2/auth");
    const p = u.searchParams;
    expect(p.get("scope")).toBe(SCOPES.google);
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(p.get("access_type")).toBe("offline");
    expect(p.get("prompt")).toBe("consent");
    expect(p.get("redirect_uri")).toBe("https://app.example.com/cb");
    expect(u.href).not.toContain(verifier);
    expect(u.href).not.toContain("client_secret");
  });
  it("builds Microsoft's tenant URL without access_type", () => {
    const u = new URL(authorizeUrl(ms, "https://app.example.com/cb", "st", "ver"));
    expect(u.host).toBe("login.microsoftonline.com");
    expect(u.pathname).toBe("/contoso.onmicrosoft.com/oauth2/v2.0/authorize");
    expect(u.searchParams.get("access_type")).toBeNull();
    expect(u.searchParams.get("scope")).toBe(SCOPES.microsoft);
  });
  it("refuses hostile tenants", () => {
    for (const t of [".", "..", "a..b", ".a", "a.", "evil.example/x", "a#b", "a?b", "x".repeat(101), ""]) {
      expect(isValidTenant(t), t).toBe(false);
      expect(() => authorizeUrl({ ...ms, tenant: t }, "r", "s", "v"), t).toThrow("Enter a valid Microsoft tenant ID or domain.");
    }
    for (const t of ["organizations", "common", "consumers", "contoso.onmicrosoft.com", "0a-b.c"]) expect(isValidTenant(t)).toBe(true);
    expect(TENANT_PATTERN.test("organizations")).toBe(true);
  });
});

describe("providerFetch", () => {
  it("refuses other hosts before fetching", async () => {
    const { f, calls } = fake(() => json({}));
    for (const url of [
      "https://evil.example/token", "http://oauth2.googleapis.com/token",
      "https://oauth2.googleapis.com.evil.example/", "https://graph.microsoft.com@evil.example/",
    ]) await expect(providerFetch(f, url)).rejects.toThrow("Unapproved email API endpoint");
    expect(calls).toHaveLength(0);
    expect(PROVIDER_HOSTS).toHaveLength(5);
  });
  it("calls allowed hosts with redirect error and a signal", async () => {
    const { f, calls } = fake(() => json({}));
    await providerFetch(f, "https://graph.microsoft.com/v1.0/me");
    expect(calls[0].init.redirect).toBe("error");
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("exchangeCode", () => {
  const args = ["CODE-123", "https://app.example.com/cb?x=1", "VER"] as const;
  it("posts the grant with client_secret when stored", async () => {
    const { f, calls } = fake(() => json({ access_token: "a", refresh_token: "r", expires_in: 3599 }));
    const out = await exchangeCode(f, google, { clientSecret: "S" }, ...args);
    expect(out).toEqual({ accessToken: "a", refreshToken: "r", expiresIn: 3599 });
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    const b = form(calls[0]);
    expect(b.get("grant_type")).toBe("authorization_code");
    expect(b.get("code")).toBe("CODE-123");
    expect(b.get("client_id")).toBe("cid");
    expect(b.get("redirect_uri")).toBe("https://app.example.com/cb?x=1");
    expect(b.get("code_verifier")).toBe("VER");
    expect(b.get("client_secret")).toBe("S");
  });
  it("omits client_secret and uses the tenant token URL", async () => {
    const { f, calls } = fake(() => json({ access_token: "a" }));
    await exchangeCode(f, ms, {}, ...args);
    expect(calls[0].url).toBe("https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token");
    expect(form(calls[0]).has("client_secret")).toBe(false);
  });
  it("fails with the fixed sentence, leaking nothing", async () => {
    for (const r of [json({ error: "SECRET-BODY" }, 400), new Response("<html>SECRET-BODY</html>"), json({ foo: 1 })]) {
      const { f } = fake(() => r);
      const e = await exchangeCode(f, google, {}, ...args).catch((x) => x);
      expect(e.message).toBe(SIGN_IN_FAILED_MESSAGE);
      expect(e.status).toBe(400);
      expect(e.message).not.toContain("CODE-123");
    }
  });
});

describe("signedInAddress", () => {
  it("reads Google userinfo", async () => {
    const { f, calls } = fake(() => json({ email: "You@Acme.test" }));
    expect(await signedInAddress(f, "google", "T")).toBe("you@acme.test");
    expect(calls[0].url).toBe("https://openidconnect.googleapis.com/v1/userinfo");
  });
  it("reads Graph me", async () => {
    const { f, calls } = fake(() => json({ mail: null, userPrincipalName: "Me@Contoso.com" }));
    expect(await signedInAddress(f, "microsoft", "T")).toBe("me@contoso.com");
    expect(calls[0].url).toBe("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer T");
  });
  it("returns empty when not ok", async () => {
    const { f } = fake(() => json({ email: "a@b.co" }, 401));
    expect(await signedInAddress(f, "google", "T")).toBe("");
  });
});

describe("renewAccess", () => {
  const secrets = { refreshToken: "R", clientSecret: "S" };
  it("renews", async () => {
    const { f, calls } = fake(() => json({ access_token: "a2", expires_in: 3599 }));
    expect(await renewAccess(f, google, secrets)).toEqual({ kind: "ok", accessToken: "a2", refreshToken: undefined, expiresIn: 3599 });
    expect(form(calls[0]).get("grant_type")).toBe("refresh_token");
    expect(form(calls[0]).get("refresh_token")).toBe("R");
    expect(form(calls[0]).has("scope")).toBe(false);
  });
  it("adds scope for Microsoft: only sending for a connection made before reading was asked for", async () => {
    const { f, calls } = fake(() => json({ access_token: "a2" }));
    await renewAccess(f, ms, secrets);
    expect(form(calls[0]).get("scope")).toBe(SEND_SCOPES.microsoft);
    expect(form(calls[0]).get("scope")).not.toContain("Mail.Read");
    await renewAccess(f, ms, { ...secrets, canRead: true });
    expect(form(calls[1]).get("scope")).toBe(SCOPES.microsoft);
  });
  it("asks for reading as well as sending at sign-in, so the CRM can read the answers", () => {
    expect(SCOPES.google).toContain("https://www.googleapis.com/auth/gmail.readonly");
    expect(SCOPES.google).toContain("https://www.googleapis.com/auth/gmail.send");
    expect(SCOPES.microsoft).toContain("https://graph.microsoft.com/Mail.Read");
    expect(SCOPES.microsoft).toContain("https://graph.microsoft.com/Mail.Send");
    expect(scopeAllowsReading("google", "openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly")).toBe(true);
    expect(scopeAllowsReading("google", "openid email https://www.googleapis.com/auth/gmail.send")).toBe(false);
    expect(scopeAllowsReading("microsoft", "https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send")).toBe(true);
    expect(scopeAllowsReading("microsoft", "Mail.Send User.Read")).toBe(false);
    expect(scopeAllowsReading("microsoft", "Mail.Read Mail.Send")).toBe(true);
    expect(scopeAllowsReading("google", undefined)).toBe(false);
  });
  it("classifies failures", async () => {
    for (const [r, kind] of [[json({ error: "invalid_grant" }, 400), "refused"], [json({}, 401), "refused"], [json({}, 503), "unreachable"], [json({}), "unreachable"], [new Response("x"), "unreachable"]] as const) {
      const { f } = fake(() => r);
      expect((await renewAccess(f, google, secrets)).kind).toBe(kind);
    }
    const thrown = vi.fn(async () => { throw new TypeError("net"); }) as unknown as typeof fetch;
    expect((await renewAccess(thrown, google, secrets)).kind).toBe("unreachable");
  });
  it("is refused with no refresh token, without a request", async () => {
    const { f, calls } = fake(() => json({}));
    expect((await renewAccess(f, google, {})).kind).toBe("refused");
    expect(calls).toHaveLength(0);
  });
});

describe("sendViaProvider", () => {
  const from = { name: "Acme Ltd", address: "you@acme.test" };
  const m = { to: "pay@bloom.co", subject: "Invoice ü", text: "Hello ".repeat(40), replyTo: "accounts@acme.test" };
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  it("sends a Gmail raw message", async () => {
    const { f, calls } = fake(() => json({ id: "g1" }));
    await sendViaProvider(f, "google", "T", from, m, "d1");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    const raw = Buffer.from(JSON.parse(String(calls[0].init.body)).raw, "base64url").toString();
    const lines = raw.split("\r\n");
    expect(lines).toContain(`From: =?UTF-8?B?${b64("Acme Ltd")}?= <you@acme.test>`);
    expect(lines).toContain("To: pay@bloom.co");
    expect(lines).toContain("Reply-To: accounts@acme.test");
    expect(lines).toContain(`Subject: =?UTF-8?B?${b64("Invoice ü")}?=`);
    expect(lines).toContain("Message-ID: <d1@acme.test>");
    expect(lines).toContain("Content-Type: text/plain; charset=UTF-8");
    const body = lines.slice(lines.indexOf("") + 1);
    expect(body.every((l) => l.length <= 76)).toBe(true);
    expect(Buffer.from(body.join(""), "base64").toString()).toBe(m.text);
  });
  it("encodes a hostile sender name and rejects CR/LF in addresses", async () => {
    const { f, calls } = fake(() => json({ id: "g1" }));
    await sendViaProvider(f, "google", "T", { name: "Evil\r\nBcc: x@y.z", address: "you@acme.test" }, m, "d1");
    const raw = Buffer.from(JSON.parse(String(calls[0].init.body)).raw, "base64url").toString();
    expect(raw).not.toMatch(/\r\nBcc:/);
    expect(raw).toContain("From: =?UTF-8?B?");
    await expect(sendViaProvider(f, "google", "T", { name: "A", address: "you@acme.test\r\nBcc: x@y.z" }, m, "d1")).rejects.toThrow();
    await expect(sendViaProvider(f, "google", "T", from, { ...m, to: "a@b.co\nBcc: x@y.z" }, "d1")).rejects.toThrow();
    await expect(sendViaProvider(f, "google", "T", from, { ...m, replyTo: "a@b.co\r\nX: y" }, "d1")).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });
  it("sends a Graph message", async () => {
    const { f, calls } = fake(() => new Response(null, { status: 202 }));
    await sendViaProvider(f, "microsoft", "T", from, m, "d1");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://graph.microsoft.com/v1.0/me/sendMail");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.message.toRecipients[0].emailAddress.address).toBe("pay@bloom.co");
    expect(body.message.body.contentType).toBe("Text");
    expect(body.saveToSentItems).toBe(true);
  });
  it("sends the page version with Gmail as text and page alternatives, and with Graph as HTML", async () => {
    const page = "<p>Join <b>now</b></p>";
    const g = fake(() => json({ id: "g1" }));
    await sendViaProvider(g.f, "google", "T", from, { ...m, html: page }, "d1");
    const raw = Buffer.from(JSON.parse(String(g.calls[0].init.body)).raw, "base64url").toString();
    expect(raw).toMatch(/Content-Type: multipart\/alternative; boundary="=_alt_[0-9a-f]{32}"/);
    expect(raw).toContain("Content-Type: text/plain; charset=UTF-8");
    expect(raw).toContain("Content-Type: text/html; charset=UTF-8");
    expect(raw).toContain(b64(page));
    const ms = fake(() => new Response(null, { status: 202 }));
    await sendViaProvider(ms.f, "microsoft", "T", from, { ...m, html: page }, "d1");
    expect(JSON.parse(String(ms.calls[0].init.body)).message.body).toEqual({ contentType: "HTML", content: page });
  });
  it("maps a refusal to 502 without the body", async () => {
    const { f } = fake(() => json({ error: "LEAK" }, 401));
    const e = await sendViaProvider(f, "google", "T", from, m, "d1").catch((x) => x);
    expect(e.status).toBe(502);
    expect(e.message).toBe(PROVIDER_UNCONFIRMED_MESSAGE);
  });
  it("turns line breaks in a subject into one line", async () => {
    const g = fake(() => json({ id: "g1" }));
    await sendViaProvider(g.f, "google", "T", from, { ...m, subject: "A\r\nB\nC" }, "d1");
    const raw = Buffer.from(JSON.parse(String(g.calls[0].init.body)).raw, "base64url").toString();
    expect(raw.split("\r\n")).toContain(`Subject: =?UTF-8?B?${b64("A B C")}?=`);
    const o = fake(() => new Response(null, { status: 202 }));
    await sendViaProvider(o.f, "microsoft", "T", from, { ...m, subject: "A\r\nB" }, "d1");
    expect(JSON.parse(String(o.calls[0].init.body)).message.subject).toBe("A B");
  });
  it("sends a Gmail message with a PDF as multipart/mixed, the text first and the PDF wrapped at 76", async () => {
    const { f, calls } = fake(() => json({ id: "g1" }));
    const pdf = new Uint8Array(Buffer.from("%PDF-1.7\n" + "x".repeat(300)));
    await sendViaProvider(f, "google", "T", from, { ...m, attachments: [{ filename: "INV-1.pdf", content: pdf }] }, "d1");
    const raw = Buffer.from(JSON.parse(String(calls[0].init.body)).raw, "base64url").toString();
    const lines = raw.split("\r\n");
    const type = lines.find((l) => l.startsWith("Content-Type: multipart/mixed"))!;
    expect(type).toBeTruthy();
    const boundary = /boundary="([^"]+)"/.exec(type)![1];
    const parts = raw.split(`--${boundary}`);
    // preamble, text, pdf, closing "--"
    expect(parts).toHaveLength(4);
    expect(parts[3].startsWith("--")).toBe(true);
    const [textHead, textBody] = parts[1].split("\r\n\r\n");
    expect(textHead).toContain("Content-Type: text/plain; charset=UTF-8");
    expect(Buffer.from(textBody.replace(/\s+/g, ""), "base64").toString()).toBe(m.text);
    const [pdfHead, pdfBody] = parts[2].split("\r\n\r\n");
    expect(pdfHead).toContain('Content-Type: application/pdf; name="INV-1.pdf"');
    expect(pdfHead).toContain('Content-Disposition: attachment; filename="INV-1.pdf"');
    expect(pdfHead).toContain("Content-Transfer-Encoding: base64");
    expect(pdfBody.trim().split("\r\n").every((l) => l.length <= 76)).toBe(true);
    expect(Buffer.from(pdfBody.replace(/\s+/g, ""), "base64").equals(Buffer.from(pdf))).toBe(true);
  });
  it("sends a calendar file as text/calendar, through Gmail and through Graph", async () => {
    const ics = new Uint8Array(Buffer.from("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"));
    const g = fake(() => json({ id: "g1" }));
    await sendViaProvider(g.f, "google", "T", from, { ...m, attachments: [{ filename: "Intro call.ics", content: ics, contentType: "text/calendar" }] }, "d1");
    const raw = Buffer.from(JSON.parse(String(g.calls[0].init.body)).raw, "base64url").toString();
    expect(raw).toContain('Content-Type: text/calendar; charset=UTF-8; name="Intro call.ics"');
    expect(raw).toContain('Content-Disposition: attachment; filename="Intro call.ics"');
    expect(raw).not.toContain("application/pdf");
    const o = fake(() => new Response(null, { status: 202 }));
    await sendViaProvider(o.f, "microsoft", "T", from, { ...m, attachments: [{ filename: "Intro call.ics", content: ics, contentType: "text/calendar" }] }, "d1");
    expect(JSON.parse(String(o.calls[0].init.body)).message.attachments).toEqual([
      { "@odata.type": "#microsoft.graph.fileAttachment", name: "Intro call.ics", contentType: "text/calendar", contentBytes: Buffer.from(ics).toString("base64") },
    ]);
  });
  it("sends a Graph message with the PDF as a file attachment", async () => {
    const { f, calls } = fake(() => new Response(null, { status: 202 }));
    const pdf = new Uint8Array([37, 80, 68, 70, 1, 2, 3]);
    await sendViaProvider(f, "microsoft", "T", from, { ...m, attachments: [{ filename: "INV-1.pdf", content: pdf }] }, "d1");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.message.attachments).toEqual([
      { "@odata.type": "#microsoft.graph.fileAttachment", name: "INV-1.pdf", contentType: "application/pdf", contentBytes: Buffer.from(pdf).toString("base64") },
    ]);
  });
  it("leaves Graph's message without attachments when there are none", async () => {
    const { f, calls } = fake(() => new Response(null, { status: 202 }));
    await sendViaProvider(f, "microsoft", "T", from, m, "d1");
    expect(JSON.parse(String(calls[0].init.body)).message).not.toHaveProperty("attachments");
  });
  it("refuses an unsafe message id before any request", async () => {
    const { f, calls } = fake(() => json({}));
    await expect(sendViaProvider(f, "google", "T", from, m, "d1>\r\nBcc: x@y.z")).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
  it("refuses an invalid stored tenant on renewal without a request", async () => {
    const { f, calls } = fake(() => json({ access_token: "a" }));
    expect((await renewAccess(f, { ...ms, tenant: ".." }, { refreshToken: "R" })).kind).toBe("refused");
    expect(calls).toHaveLength(0);
  });
  it("keeps the host list read-only", () => {
    expect(Object.isFrozen(PROVIDER_HOSTS)).toBe(true);
  });
});
