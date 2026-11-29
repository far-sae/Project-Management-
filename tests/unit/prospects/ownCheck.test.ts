// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { ownCheck, ownChecks, type MxResolver } from "../../../api/_prospect/ownCheck";

/**
 * Our own email check, free and always on: the address is written right, its
 * domain takes mail (an MX record, or an A record as the rules allow), it is
 * not a throw-away address, and a shared one (info@) or a free mailbox
 * (gmail) is marked. It never knocks on the mail server: that would put the
 * mailboxes that send at risk.
 */

const dns = (answers: Record<string, Array<{ exchange: string; priority: number }> | "none" | "fail">, a: string[] = []): MxResolver => ({
  mx: vi.fn(async (domain: string) => {
    const answer = answers[domain];
    if (answer === "fail") throw Object.assign(new Error("timeout"), { code: "ETIMEOUT" });
    if (!answer || answer === "none") throw Object.assign(new Error("no data"), { code: "ENODATA" });
    return answer;
  }),
  a: vi.fn(async (domain: string) => {
    if (a.includes(domain)) return ["192.0.2.1"];
    throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  }),
});

const MX = [{ exchange: "mx.harbour.example", priority: 10 }];

describe("our own email check", () => {
  it("passes an address whose domain takes mail", async () => {
    expect(await ownCheck("Priya@Harbour.example", dns({ "harbour.example": MX }))).toEqual({ email: "priya@harbour.example", status: "domain_ok", role: false, free: false });
  });

  it("fails an address written wrong, without asking anybody", async () => {
    const r = dns({});
    for (const bad of ["priya", "priya@", "@harbour.example", "priya@harbour", "pri ya@harbour.example", "priya@@harbour.example", "priya@harbour..example"]) {
      expect((await ownCheck(bad, r)).status).toBe("invalid");
    }
    expect(r.mx).not.toHaveBeenCalled();
  });

  it("fails a domain with no mail server, and one that says it takes no mail", async () => {
    expect((await ownCheck("a@nomail.example", dns({ "nomail.example": "none" }))).status).toBe("invalid");
    expect((await ownCheck("a@null.example", dns({ "null.example": [{ exchange: "", priority: 0 }] }))).status).toBe("invalid");
    expect((await ownCheck("a@null2.example", dns({ "null2.example": [{ exchange: ".", priority: 0 }] }))).status).toBe("invalid");
  });

  it("takes an A record when there is no MX, as the mail rules allow", async () => {
    expect((await ownCheck("a@small.example", dns({ "small.example": "none" }, ["small.example"]))).status).toBe("domain_ok");
  });

  it("says unknown, not invalid, when the lookup itself fails", async () => {
    expect((await ownCheck("a@slow.example", dns({ "slow.example": "fail" }))).status).toBe("unknown");
  });

  it("knows throw-away addresses, and marks shared and free ones", async () => {
    expect((await ownCheck("x@mailinator.com", dns({ "mailinator.com": MX }))).status).toBe("disposable");
    expect(await ownCheck("info@harbour.example", dns({ "harbour.example": MX }))).toMatchObject({ status: "domain_ok", role: true });
    expect(await ownCheck("sam@gmail.com", dns({ "gmail.com": MX }))).toMatchObject({ status: "domain_ok", free: true });
  });
});

describe("checking many with our own check", () => {
  it("looks each domain up once, and each address once", async () => {
    const r = dns({ "harbour.example": MX });
    const out = await ownChecks(["a@harbour.example", "b@harbour.example", "A@harbour.example"], r);
    expect(out.map((c) => c.email)).toEqual(["a@harbour.example", "b@harbour.example"]);
    expect(r.mx).toHaveBeenCalledTimes(1);
  });
});
