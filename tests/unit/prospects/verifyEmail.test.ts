// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { MV_URL, VerifyError, checkEmails, verifyEmail, verifyEmails } from "../../../api/_prospect/verify";

/**
 * Checking an email is real with MillionVerifier before it becomes a lead or
 * is written to. An answer it does not know is "unknown", never "valid".
 */

function answering(json: unknown | ((email: string) => unknown), status = 200) {
  const urls: string[] = [];
  const fn = vi.fn(async (url: string) => {
    urls.push(String(url));
    const email = new URL(String(url)).searchParams.get("email") ?? "";
    const body = typeof json === "function" ? (json as (e: string) => unknown)(email) : json;
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  });
  return { fn: fn as unknown as typeof fetch, urls };
}

describe("checking one email", () => {
  it("asks MillionVerifier with the key, the email and a timeout", async () => {
    const { fn, urls } = answering({ email: "sam@northwind.example", result: "ok", resultcode: 1, quality: "good", free: false, role: false, error: "" });
    expect(await verifyEmail(fn, "mv-key", "Sam@Northwind.example")).toEqual({ email: "sam@northwind.example", status: "valid", role: false, free: false });
    const url = new URL(urls[0]!);
    expect(`${url.origin}${url.pathname}`).toBe(MV_URL);
    expect(url.searchParams.get("api")).toBe("mv-key");
    expect(url.searchParams.get("email")).toBe("sam@northwind.example");
    expect(url.searchParams.get("timeout")).toBe("10");
  });

  it("names each answer in our own words, and anything else is unknown", async () => {
    for (const [result, status] of [["ok", "valid"], ["catch_all", "catch_all"], ["unknown", "unknown"], ["invalid", "invalid"], ["disposable", "disposable"], ["something new", "unknown"]] as const) {
      const { fn } = answering({ result, error: "" });
      expect((await verifyEmail(fn, "k", "a@b.example")).status).toBe(status);
    }
  });

  it("marks a role address (info@, sales@) and a free mailbox", async () => {
    const { fn } = answering({ result: "ok", role: true, free: true, error: "" });
    expect(await verifyEmail(fn, "k", "info@b.example")).toMatchObject({ status: "valid", role: true, free: true });
  });

  it("does not ask about an address that is not an email at all", async () => {
    const { fn, urls } = answering({ result: "ok" });
    expect(await verifyEmail(fn, "k", "not an email")).toEqual({ email: "not an email", status: "invalid", role: false, free: false });
    expect(urls).toHaveLength(0);
  });

  it("stops on a refused key or no credits left, and says only which", async () => {
    await expect(verifyEmail(answering({ error: "Invalid api key" }).fn, "k", "a@b.example")).rejects.toEqual(new VerifyError("key"));
    await expect(verifyEmail(answering({ error: "Insufficient credits" }).fn, "k", "a@b.example")).rejects.toEqual(new VerifyError("credits"));
    await expect(verifyEmail(answering({}, 401).fn, "k", "a@b.example")).rejects.toEqual(new VerifyError("key"));
    const down = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect((await verifyEmail(down, "k", "a@b.example")).status).toBe("unknown");
  });
});

describe("checking many emails", () => {
  it("checks each address once, a few at a time, in the order given", async () => {
    const { fn, urls } = answering((email: string) => ({ result: email.startsWith("bad") ? "invalid" : "ok", error: "" }));
    const out = await verifyEmails(fn, "k", ["a@x.example", "bad@x.example", "A@x.example"]);
    expect(out.map((r) => [r.email, r.status])).toEqual([["a@x.example", "valid"], ["bad@x.example", "invalid"]]);
    expect(urls).toHaveLength(2);
  });
});

describe("checking with our own check, then MillionVerifier when it is set up", () => {
  const dns = {
    mx: vi.fn(async (domain: string) => {
      if (domain === "nomail.example") throw Object.assign(new Error("x"), { code: "ENODATA" });
      return [{ exchange: `mx.${domain}`, priority: 10 }];
    }),
    a: vi.fn(async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); }),
  };

  it("uses our own check alone when MillionVerifier is not set up", async () => {
    const { fn, urls } = answering({ result: "ok" });
    const out = await checkEmails(fn, dns, null, ["a@harbour.example", "b@nomail.example", "c@mailinator.com"]);
    expect(out.map((r) => r.status)).toEqual(["domain_ok", "invalid", "disposable"]);
    expect(urls).toHaveLength(0);
  });

  it("asks MillionVerifier only about the addresses our check passed", async () => {
    const { fn, urls } = answering((email: string) => ({ result: email.startsWith("gone") ? "invalid" : "ok", error: "" }));
    const out = await checkEmails(fn, dns, "mv-key", ["a@harbour.example", "gone@harbour.example", "b@nomail.example"]);
    expect(out.map((r) => [r.email, r.status])).toEqual([["a@harbour.example", "valid"], ["gone@harbour.example", "invalid"], ["b@nomail.example", "invalid"]]);
    expect(urls).toHaveLength(2);
  });
});
