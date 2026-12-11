// @vitest-environment node
// One email from a person to a company, written on the company's page. It goes
// to the company's own address from the CRM (never an address from the
// request), through the workspace's own sender, and is put on the company's
// timeline. It goes at once, or not at all: it never waits in line.
import { describe, expect, it } from "vitest";
import { DEFAULT_CRM_EMAIL_SETTINGS } from "../../../../api/_signroom/crmEmail";
import { errorOf, MEMBER, OTHER_OWNER, OUTSIDER, OWNER, VIEWER, world, WS, WS_OTHER } from "./helpers";

const WORDS = { subject: "Our proposal", body: "Hello,\r\n\r\nHere is the proposal we spoke about.\n\nSam" };

function setup(over: { email?: string | null; mail?: boolean } = {}) {
  const w = world({ mail: over.mail });
  const company = w.store.seedCompany({ workspaceId: WS, name: "Northwind Studio", email: over.email === undefined ? "Hello@Northwind.example" : (over.email ?? "") });
  // A lead of the same workspace, only to know the organisation's id.
  const lead = w.store.seedLead({ workspaceId: WS, firstName: "Elena", email: "elena@northwind.example" });
  const send = (user = OWNER, id = company.id, body: Record<string, unknown> = WORDS) => w.call(user, "POST", `companies/${id}/email`, body);
  return { w, company, lead, send };
}

describe("an email to a company, from the company's page", () => {
  it("goes to the company's own address, as it was written", async () => {
    const s = setup();
    const out = await s.send();
    expect(out.status).toBe(200);
    expect(out.json).toEqual({ sentTo: "hello@northwind.example", tracked: false });
    expect(s.w.resend.calls).toHaveLength(1);
    const sent = s.w.resend.calls[0].body;
    expect(sent.to).toEqual(["hello@northwind.example"]);
    expect(sent.subject).toBe("Our proposal");
    // As written; under it only TaskCalendar's own line.
    expect(sent.text).toBe("Hello,\n\nHere is the proposal we spoke about.\n\nSam\n\nSent with TaskCalendar: https://taskcalendar.co.uk");
  });

  it("is put on the company's timeline with what was written, by the person who sent it", async () => {
    const s = setup();
    await s.send(MEMBER);
    const line = s.w.store.activities().find((a) => a.companyId === s.company.id && a.type === "email");
    expect(line?.description).toBe("Sent “Our proposal”\n\nHello,\n\nHere is the proposal we spoke about.\n\nSam");
    expect(line?.contactId).toBeNull();
    expect(line?.userId).toBe(MEMBER.id);
  });

  it("can be sent by the people of the workspace, never by a viewer or an outsider", async () => {
    const s = setup();
    expect((await s.send(MEMBER)).status).toBe(200);
    expect((await s.send(VIEWER)).status).toBe(403);
    expect((await s.send(OUTSIDER)).status).toBe(403);
    expect(s.w.resend.calls).toHaveLength(1);
  });

  it("never writes to a company of another workspace, or one that does not exist", async () => {
    const s = setup();
    const theirs = s.w.store.seedCompany({ workspaceId: WS_OTHER, name: "Elsewhere", email: "info@elsewhere.example" });
    expect((await s.send(OWNER, theirs.id)).status).toBe(404);
    expect((await s.send(OTHER_OWNER, s.company.id)).status).toBe(404);
    expect((await s.send(OWNER, "not-an-id")).status).toBe(404);
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("takes no address from the request: only the one on the company", async () => {
    const s = setup();
    await s.send(OWNER, s.company.id, { ...WORDS, to: "somebody@elsewhere.example", email: "somebody@elsewhere.example" });
    expect(s.w.resend.calls[0].body.to).toEqual(["hello@northwind.example"]);
  });

  it("needs a subject of one line and some words, and not too many", async () => {
    const s = setup();
    expect(errorOf(await s.send(OWNER, s.company.id, { subject: " ", body: "Hello" }))).toBe("Give the email a subject.");
    expect(errorOf(await s.send(OWNER, s.company.id, { subject: "Hello", body: "  " }))).toBe("Write the email first.");
    expect(errorOf(await s.send(OWNER, s.company.id, { subject: "Hello", body: "a".repeat(20001) }))).toBe("Keep the email to 20,000 characters.");
    expect(s.w.resend.calls).toHaveLength(0);
    await s.send(OWNER, s.company.id, { subject: "One\nline", body: "Hello" });
    expect(s.w.resend.calls[0].body.subject).toBe("One line");
  });

  it("says what to do when the company has no email address", async () => {
    const s = setup({ email: null });
    const out = await s.send();
    expect(out.status).toBe(400);
    expect(errorOf(out)).toBe("This company has no email address. Add one on the company first.");
  });

  it("does not write to an address that asked for no more email", async () => {
    const s = setup();
    s.w.store.leadUnsubscribes(s.lead.organizationId, "hello@northwind.example");
    const out = await s.send();
    expect(out.status).toBe(400);
    expect(errorOf(out)).toMatch(/asked not to get emails/);
    expect(s.w.resend.calls).toHaveLength(0);
  });

  it("is not sent outside the company's sending hours, and says when it can go", async () => {
    const s = setup();
    await s.w.mailStore.saveCrmEmailSettings(WS, { ...DEFAULT_CRM_EMAIL_SETTINGS, hoursOn: true, timeZone: "Europe/London", days: [1, 2, 3, 4, 5], startHour: 11, endHour: 17 });
    s.w.setNow("2026-11-18T08:00:00.000Z");
    const out = await s.send();
    expect(out.status).toBe(409);
    expect(errorOf(out)).toBe("It is outside your sending hours, and an email to a company does not wait in line. Send it on Wednesday at 11:00 (Europe/London).");
    expect(s.w.resend.calls).toHaveLength(0);
    s.w.setNow("2026-11-18T11:00:00.000Z");
    expect((await s.send()).status).toBe(200);
  });

  it("says so, without set-up words, when email cannot be sent from this server", async () => {
    const s = setup({ mail: false });
    const out = await s.send();
    expect(out.status).toBe(503);
    expect(errorOf(out)).not.toMatch(/RESEND|key|secret|env/i);
  });

  it("is only a POST", async () => {
    const s = setup();
    expect((await s.w.call(OWNER, "GET", `companies/${s.company.id}/email`)).status).toBe(404);
  });
});
