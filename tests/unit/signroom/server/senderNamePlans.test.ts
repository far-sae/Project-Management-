// @vitest-environment node
// Which plans send from the platform's address with only the team's own name: Advanced and Premium.
import { describe, expect, it } from "vitest";
import { sendMail, type MailDeps } from "../../../../api/_signroom/mail";
import type { Workspace } from "../../../../api/_signroom/shared/types";

function depsFor(tier: string) {
  const calls: Array<{ body: Record<string, unknown> }> = [];
  const deliveries: unknown[] = [];
  const store = {
    insertDelivery: async (row: unknown) => { deliveries.push(row); return { id: "del-1" }; },
    updateDelivery: async () => undefined,
    getMailbox: async () => null,
    getOAuth: async () => null,
  };
  const sb = {
    rpc: async (fn: string) => (fn === "credit_owner" ? { data: "owner-" + tier, error: null } : { data: tier, error: null }),
  };
  return {
    calls,
    deps: {
      store, sb, resendKey: "re_test", from: "documents@taskcalendar.co.uk", key: null,
      spend: async () => ({ ok: true }), peek: async () => ({ ok: true }),
      fetch: async (_url: string, init: RequestInit) => { calls.push({ body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify({ id: "r1" }), { status: 200 }); },
    } as unknown as MailDeps,
  };
}

const ws = (id: string) => ({ id, name: "Securovix", senderName: "Securovix", owner: "u1", replyTo: "", senderEmail: "", retentionDays: 365, suspended: false, created: "" }) as unknown as Workspace;

describe("the sender name on the platform's address, by plan", () => {
  for (const [tier, from] of [
    ["starter", '"Securovix via TaskCalendar" <documents@taskcalendar.co.uk>'],
    ["trial", '"Securovix via TaskCalendar" <documents@taskcalendar.co.uk>'],
    ["basic", '"Securovix via TaskCalendar" <documents@taskcalendar.co.uk>'],
    ["advanced", '"Securovix" <documents@taskcalendar.co.uk>'],
    ["premium", '"Securovix" <documents@taskcalendar.co.uk>'],
  ] as const) {
    it(`${tier}: ${from}`, async () => {
      const t = depsFor(tier);
      await sendMail(t.deps, ws("ws-" + tier), { to: "elena@example.com", subject: "Hi", text: "Body", purpose: "test" });
      expect(t.calls[0].body.from).toBe(from);
    });
  }
});
