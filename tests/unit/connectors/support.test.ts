// @vitest-environment node
import { describe, expect, it } from "vitest";
import { SUPPORT_LIMIT_PER_HOUR, SUPPORT_SENT_MESSAGE, SUPPORT_UNAVAILABLE_MESSAGE, sendSupport, supportInfo, type SupportDeps, type SupportMail } from "../../../api/_connectors/support";

/**
 * "Contact us" in Settings: the message goes to the site's support address
 * (SUPPORT_EMAIL), or to the site owner's own account when that is not set,
 * with the person's address to reply to. Nothing here sends real mail.
 */

const PERSON = { userId: "0c000000-0000-4000-8000-000000000003", email: "mia@team.test", name: "Mia Member" };

function world(over: Partial<SupportDeps> = {}) {
  const sent: SupportMail[] = [];
  const spent: string[] = [];
  const deps: SupportDeps = {
    supportEmail: "help@taskcalendar.test",
    ownerIds: ["0c000000-0000-4000-8000-0000000000aa"],
    emailOf: async (id) => (id === "0c000000-0000-4000-8000-0000000000aa" ? "owner@site.test" : null),
    spend: async (userId) => {
      spent.push(userId);
      return spent.filter((x) => x === userId).length > SUPPORT_LIMIT_PER_HOUR ? { ok: false, minutesLeft: 12 } : { ok: true };
    },
    send: async (m) => {
      sent.push(m);
      return true;
    },
    ...over,
  };
  return { deps, sent, spent };
}

const good = { subject: "Cannot add a task", message: "When I press Add nothing happens.", page: "Project page" };

describe("Contact us: sending", () => {
  it("sends to SUPPORT_EMAIL, with the person's address to reply to and their words", async () => {
    const w = world();
    const out = await sendSupport(w.deps, PERSON, good);
    expect(out).toEqual({ status: 200, json: { ok: true, message: SUPPORT_SENT_MESSAGE } });
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]).toMatchObject({ to: ["help@taskcalendar.test"], replyTo: "mia@team.test" });
    expect(w.sent[0].subject).toContain("Cannot add a task");
    expect(w.sent[0].text).toContain("When I press Add nothing happens.");
    expect(w.sent[0].text).toContain("Mia Member");
    expect(w.sent[0].text).toContain("mia@team.test");
    expect(w.sent[0].text).toContain("Project page");
  });

  it("sends to the site owner's own address when SUPPORT_EMAIL is not set", async () => {
    const w = world({ supportEmail: undefined });
    expect((await sendSupport(w.deps, PERSON, good)).status).toBe(200);
    expect(w.sent[0].to).toEqual(["owner@site.test"]);
  });

  it("says one plain sentence, and sends nothing, when there is nobody to send to", async () => {
    const w = world({ supportEmail: "", ownerIds: [] });
    expect(await sendSupport(w.deps, PERSON, good)).toEqual({ status: 503, json: { error: SUPPORT_UNAVAILABLE_MESSAGE } });
    expect(w.sent).toEqual([]);
  });

  it(`allows ${SUPPORT_LIMIT_PER_HOUR} messages an hour for one person, then asks them to wait`, async () => {
    const w = world();
    for (let i = 0; i < SUPPORT_LIMIT_PER_HOUR; i += 1) expect((await sendSupport(w.deps, PERSON, good)).status).toBe(200);
    const out = await sendSupport(w.deps, PERSON, good);
    expect(out.status).toBe(429);
    expect((out.json as { error: string }).error).toContain("12 minutes");
    expect(w.sent).toHaveLength(SUPPORT_LIMIT_PER_HOUR);
  });

  it("needs a subject and a message, and keeps them short and plain", async () => {
    const w = world();
    expect((await sendSupport(w.deps, PERSON, { ...good, subject: "  " })).status).toBe(400);
    expect((await sendSupport(w.deps, PERSON, { ...good, message: "" })).status).toBe(400);
    expect((await sendSupport(w.deps, PERSON, { ...good, message: "x".repeat(6000) })).status).toBe(400);
    await sendSupport(w.deps, PERSON, { ...good, subject: "Hi\r\nBcc: someone@evil.test" });
    expect(w.sent[0].subject).not.toMatch(/[\r\n]/);
  });

  it("says so in plain words when the mail could not be sent", async () => {
    const w = world({ send: async () => false });
    const out = await sendSupport(w.deps, PERSON, good);
    expect(out.status).toBe(502);
    expect((out.json as { error: string }).error).not.toMatch(/resend|api|key/i);
  });

  it("shows the support address only when one is set", () => {
    expect(supportInfo(world().deps)).toEqual({ email: "help@taskcalendar.test" });
    expect(supportInfo(world({ supportEmail: undefined }).deps)).toEqual({ email: null });
  });
});
