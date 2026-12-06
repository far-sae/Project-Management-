// @vitest-environment node
// One email from a person to one lead, written on the lead's page. It goes to
// the lead's own address from the CRM, through the workspace's own sender, and
// is put on the lead's timeline.
import { describe, expect, it } from "vitest";
import { LEAD_EMAIL_PURPOSE } from "../../../../api/_automation/leadEmail";
import { errorOf, MEMBER, ORG, OTHER_OWNER, OUTSIDER, OWNER, VIEWER, world, WS, WS2, WS_OTHER } from "./helpers";

function setup(over: { email?: string | null; mail?: boolean } = {}) {
  const w = world({ mail: over.mail });
  const lead = w.store.seedLead({ workspaceId: WS, firstName: "Elena", lastName: "Rossi", email: over.email === undefined ? "elena@northwind.example" : (over.email ?? ""), leadStatus: "new" });
  const send = (user = OWNER, id = lead.id, body: Record<string, unknown> = { subject: "Your website", body: "Hello Elena,\n\nHere is the plan we spoke about.\n\nSam" }) =>
    w.call(user, "POST", `leads/${id}/email`, body);
  return { w, lead, send };
}

describe("an email to a lead, from the lead's page", () => {
  it("goes to the lead's own address, as it was written", async () => {
    const s = setup();
    const out = await s.send();
    expect(out.status).toBe(200);
    expect(out.json).toEqual({ sentTo: "elena@northwind.example", tracked: false });
    expect(s.w.resend.calls).toHaveLength(1);
    const sent = s.w.resend.calls[0].body;
    expect(sent.to).toEqual(["elena@northwind.example"]);
    expect(sent.subject).toBe("Your website");
    expect(sent.text).toBe("Hello Elena,\n\nHere is the plan we spoke about.\n\nSam");
    expect(LEAD_EMAIL_PURPOSE).toBe("lead-email");
  });

  it("is put on the lead's timeline with what was written, by the person who sent it", async () => {
    const s = setup();
    await s.send(MEMBER);
    const line = s.w.store.activities().find((a) => a.contactId === s.lead.id && a.type === "email");
    expect(line?.description).toBe("Sent “Your website”\n\nHello Elena,\n\nHere is the plan we spoke about.\n\nSam");
    expect(line?.userId).toBe(MEMBER.id);
    // A lead that was new has now been written to.
    expect(s.w.store.leads().find((l) => l.id === s.lead.id)?.leadStatus).toBe("attempted_to_contact");
  });

  it("can be sent by the people of the workspace, never by a viewer or an outsider", async () => {
    const s = setup();
    expect((await s.send(MEMBER)).status).toBe(200);
    expect((await s.send(VIEWER)).status).toBe(403);
    expect((await s.send(OUTSIDER)).status).toBe(403);
    expect(s.w.resend.calls).toHaveLength(1);
  });

  it("never writes to a lead of another workspace, or one that does not exist", async () => {
    const s = setup();
    const theirs = s.w.store.seedLead({ workspaceId: WS_OTHER, firstName: "Otto", email: "otto@elsewhere.example" });
    expect((await s.send(OWNER, theirs.id)).status).toBe(404);
    expect((await s.send(OTHER_OWNER, s.lead.id)).status).toBe(404);
    expect((await s.send(OWNER, "not-an-id")).status).toBe(404);
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("takes no address from the request: only the one on the lead", async () => {
    const s = setup();
    await s.send(OWNER, s.lead.id, { subject: "Hi", body: "Hello there, a few words.", to: "victim@other.example", cc: "x@y.example" });
    expect(s.w.resend.calls[0].body.to).toEqual(["elena@northwind.example"]);
    expect(JSON.stringify(s.w.resend.calls[0].body)).not.toContain("victim@other.example");
  });

  it("needs a subject and some words, and keeps the subject on one line", async () => {
    const s = setup();
    expect(errorOf(await s.send(OWNER, s.lead.id, { subject: "  ", body: "Hello" }))).toBe("Give the email a subject.");
    expect(errorOf(await s.send(OWNER, s.lead.id, { subject: "Hi", body: "   " }))).toBe("Write the email first.");
    expect((await s.send(OWNER, s.lead.id, { subject: "Hi", body: "x".repeat(20001) })).status).toBe(400);
    expect(s.w.resend.calls).toHaveLength(0);
    await s.send(OWNER, s.lead.id, { subject: "Your\r\nBcc: someone@else.example", body: "Hello there." });
    expect(s.w.resend.calls[0].body.subject).toBe("Your Bcc: someone@else.example");
  });

  it("says what to do when the lead has no email address", async () => {
    const s = setup({ email: null });
    const out = await s.send();
    expect(out.status).toBe(400);
    expect(errorOf(out)).toBe("This lead has no email address. Add one on the lead first.");
  });

  it("says the real reason when an earlier email to the address bounced, and where to take it off the list", async () => {
    const s = setup();
    s.w.store.leadUnsubscribes(s.lead.organizationId, "elena@northwind.example", "bounced");
    const out = await s.send();
    expect(out.status).toBe(400);
    expect(errorOf(out)).toMatch(/bounced/);
    expect(errorOf(out)).not.toMatch(/asked not to get emails/);
    expect(errorOf(out)).toMatch(/Email page, Suppression tab/);
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("does not write to somebody who asked for no more email", async () => {
    const s = setup();
    s.w.store.leadUnsubscribes(s.lead.organizationId, "elena@northwind.example");
    const out = await s.send();
    expect(out.status).toBe(400);
    expect(errorOf(out)).toMatch(/asked not to get emails/);
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("says so, without set-up words, when email cannot be sent from this server, and logs nothing", async () => {
    const s = setup({ mail: false });
    const out = await s.send();
    expect(out.status).toBe(503);
    expect(errorOf(out)).toBe("The email could not be sent from here. Connect a mailbox in Email, or send it from your own mail program.");
    expect(s.w.store.activities().filter((a) => a.type === "email")).toHaveLength(0);
  });

  it("puts nothing on the timeline when the email did not go out", async () => {
    const s = setup();
    s.w.resend.status = 500;
    const out = await s.send();
    expect(out.status).toBeGreaterThanOrEqual(500);
    expect(s.w.store.activities().filter((a) => a.type === "email")).toHaveLength(0);
  });
});

describe("the answer to an email to a lead", () => {
  it("is sent to a mailbox whose inbox the app reads, and the email is kept so the answer can be found", async () => {
    const s = setup();
    s.w.store.seedReadMailbox({ organizationId: ORG, workspaceId: WS, address: "sales@studio.example" });
    const out = await s.send(MEMBER);
    expect(out.status).toBe(200);
    expect(out.json).toEqual({ sentTo: "elena@northwind.example", tracked: true });
    expect(s.w.resend.calls[0].body.reply_to).toBe("sales@studio.example");
    expect(s.w.store.leadEmails()).toEqual([
      expect.objectContaining({
        organizationId: ORG, workspaceId: WS, contactId: s.lead.id, userId: MEMBER.id, toEmail: "elena@northwind.example",
        subject: "Your website", body: "Hello Elena,\n\nHere is the plan we spoke about.\n\nSam", replyTo: "sales@studio.example",
      }),
    ]);
  });

  it("uses a mailbox of the whole organisation when the workspace has none of its own, and never another workspace's", async () => {
    const s = setup();
    s.w.store.seedReadMailbox({ organizationId: ORG, workspaceId: WS2, address: "retainers@studio.example" });
    await s.send();
    expect(s.w.resend.calls[0].body.reply_to).toBeUndefined();
    expect(s.w.store.leadEmails()).toHaveLength(0);

    s.w.store.seedReadMailbox({ organizationId: ORG, workspaceId: null, address: "hello@studio.example" });
    await s.send();
    expect(s.w.resend.calls[1].body.reply_to).toBe("hello@studio.example");
    expect(s.w.store.leadEmails()).toHaveLength(1);
  });

  it("goes where it always did, and is not kept, when no mailbox's inbox is read", async () => {
    const s = setup();
    const out = await s.send();
    expect(out.json).toEqual({ sentTo: "elena@northwind.example", tracked: false });
    expect(s.w.resend.calls[0].body.reply_to).toBeUndefined();
    expect(s.w.store.leadEmails()).toHaveLength(0);
  });

  it("still counts as sent when the email could not be kept", async () => {
    const s = setup();
    s.w.store.seedReadMailbox({ organizationId: ORG, workspaceId: WS, address: "sales@studio.example" });
    s.w.store.failNext("recordLeadEmail", "relation does not exist");
    const out = await s.send();
    expect(out.status).toBe(200);
    expect(out.json).toEqual({ sentTo: "elena@northwind.example", tracked: false });
    expect(s.w.store.activities().filter((a) => a.type === "email")).toHaveLength(1);
  });

  it("keeps nothing when the email did not go out", async () => {
    const s = setup();
    s.w.store.seedReadMailbox({ organizationId: ORG, workspaceId: WS, address: "sales@studio.example" });
    s.w.resend.status = 500;
    await s.send();
    expect(s.w.store.leadEmails()).toHaveLength(0);
  });
});
