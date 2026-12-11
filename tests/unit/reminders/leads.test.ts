// @vitest-environment node
import { describe, expect, it } from "vitest";
import { leadLink } from "../../../api/_reminders/crm";
import { firstLine, nudgeNewLeads, nudgeUnansweredReplies, tellLeadReplies } from "../../../api/_reminders/leads";
import { ADA, DANA, ORG, ORG_OTHER, SAM, SHOP, STUDIO, team } from "./helpers";

/**
 * A lead answered, and leads that wait. The lead's owner is told (else the
 * organisation's owner); the lead never gets anything.
 */
describe("a lead answered", () => {
  it("tells the lead's owner once, with the first line of the reply and a link to the lead", async () => {
    const t = team("2026-12-11T14:03:00.000Z");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Elena Rossi", ownerId: DANA });
    t.store.seedReply({ organizationId: ORG, workspaceId: STUDIO, contactId: lead.id, at: "2026-12-11T14:00:00.000Z", body: "Thanks, can we talk on Tuesday?\n\nElena\n\nOn 10 Dec 2026, Dana wrote:\n> Hello Elena" });

    expect(await tellLeadReplies(t.ctx())).toBe(1);
    expect(t.store.notices()).toEqual([
      { userId: DANA, type: "crm_lead_reply", title: "Elena Rossi answered", message: "“Thanks, can we talk on Tuesday?”", link: leadLink(lead.id), workspaceId: STUDIO, details: null },
    ]);
    // Not again, also when the notice is deleted.
    t.store.deleteNotices();
    t.setNow("2026-12-11T14:08:00.000Z");
    expect(await tellLeadReplies(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });

  it("goes to the organisation's owner when the lead has no owner, or its owner cannot open that workspace", async () => {
    const t = team("2026-12-11T14:03:00.000Z");
    const nobodys = t.store.seedLead({ organizationId: ORG, workspaceId: SHOP, name: "Tom Okafor", ownerId: null });
    // Dana does not open the Shop.
    const danas = t.store.seedLead({ organizationId: ORG, workspaceId: SHOP, name: "Elena Rossi", ownerId: DANA });
    t.store.seedReply({ organizationId: ORG, workspaceId: SHOP, contactId: nobodys.id, at: "2026-12-11T14:00:00.000Z" });
    t.store.seedReply({ organizationId: ORG, workspaceId: SHOP, contactId: danas.id, at: "2026-12-11T14:01:00.000Z" });
    expect(await tellLeadReplies(t.ctx())).toBe(2);
    expect(t.store.notices().map((n) => [n.userId, n.title])).toEqual([[SAM, "Tom Okafor answered"], [SAM, "Elena Rossi answered"]]);
  });

  it("covers answers to campaigns too: a prospect's answer opens the Email inbox, an unknown sender is named by address", async () => {
    const t = team("2026-12-11T14:03:00.000Z");
    const prospect = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Tom Okafor", isProspect: true });
    t.store.seedReply({ source: "campaign", organizationId: ORG, workspaceId: STUDIO, contactId: prospect.id, at: "2026-12-11T14:00:00.000Z", body: "Yes please." });
    t.store.seedReply({ source: "campaign", organizationId: ORG, workspaceId: STUDIO, contactId: null, address: "info@harbour.example", at: "2026-12-11T14:01:00.000Z", body: "" });
    await tellLeadReplies(t.ctx());
    expect(t.store.notices().map((n) => [n.title, n.message, n.link])).toEqual([
      ["Tom Okafor answered", "“Yes please.”", "/email?tab=inbox"],
      ["info@harbour.example answered", "Open the lead to read the answer.", "/email?tab=inbox"],
    ]);
  });

  it("shows a stranger's words as plain text, one line, cut short", async () => {
    const t = team("2026-12-11T14:03:00.000Z");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "<img src=x onerror=alert(1)>", ownerId: SAM });
    t.store.seedReply({ organizationId: ORG, workspaceId: STUDIO, contactId: lead.id, at: "2026-12-11T14:00:00.000Z", body: `<script>alert(1)</script><b>Hello</b> ${"very ".repeat(60)}long` });
    await tellLeadReplies(t.ctx());
    const [n] = t.store.notices();
    // Tags of the reply are taken out; what is left is text, and the bell and the email show text only.
    expect(n.message.startsWith("“alert(1) Hello very very")).toBe(true);
    expect(n.message).not.toMatch(/<|>/);
    expect(n.message.length).toBeLessThanOrEqual(142);
    // The lead's name is theirs to write: it stays letters, shown as text.
    expect(n.title).toBe("<img src=x onerror=alert(1)> answered");
  });

  it("firstLine skips empty lines and what was quoted", () => {
    expect(firstLine("\n\n  Hello there  \nSecond line")).toBe("Hello there");
    expect(firstLine("> quoted\n> more\nMy answer")).toBe("My answer");
    expect(firstLine("On Thu, 10 Dec 2026 at 09:00, Sam wrote:\n> Hello")).toBe("");
    expect(firstLine("-----Original Message-----\nFrom: Sam")).toBe("");
    expect(firstLine("")).toBe("");
    expect(firstLine("x".repeat(500))).toHaveLength(140);
  });

  it("does not announce old replies, obeys the switch, and writes down a reply nobody can be told about", async () => {
    const t = team("2026-12-11T14:03:00.000Z");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, ownerId: DANA });
    // Seven hours old: the reminders were set up, or the run was down.
    t.store.seedReply({ organizationId: ORG, workspaceId: STUDIO, contactId: lead.id, at: "2026-12-11T07:00:00.000Z" });
    expect(await tellLeadReplies(t.ctx())).toBe(0);

    t.store.seedPerson({ userId: DANA, timeZone: "America/New_York", prefs: { crmReminders: false } });
    t.store.seedReply({ organizationId: ORG, workspaceId: STUDIO, contactId: lead.id, at: "2026-12-11T14:00:00.000Z" });
    expect(await tellLeadReplies(t.ctx())).toBe(0);
    // It is hers to hear or not: nobody else is told in her place.
    expect(t.store.notices()).toEqual([]);

    // A reply in a team whose owner is gone: looked at once, then left.
    const orphan = t.store.seedReply({ organizationId: "0b000000-0000-4000-8000-0000000000ee", workspaceId: null, at: "2026-12-11T14:00:00.000Z" });
    await tellLeadReplies(t.ctx());
    expect(t.store.log().filter((l) => l.subjectId === orphan.id)).toEqual([{ kind: "crm_lead_reply", subjectId: orphan.id, userId: "00000000-0000-0000-0000-000000000000", slot: "once" }]);
  });

  it("never tells somebody of another team", async () => {
    const t = team("2026-12-11T14:03:00.000Z");
    // A lead of the other team whose owner field names Sam by mistake.
    const lead = t.store.seedLead({ organizationId: ORG_OTHER, workspaceId: "0a000000-0000-4000-8000-000000000009", ownerId: SAM, name: "Elena Rossi" });
    t.store.seedReply({ organizationId: ORG_OTHER, workspaceId: "0a000000-0000-4000-8000-000000000009", contactId: lead.id, at: "2026-12-11T14:00:00.000Z" });
    await tellLeadReplies(t.ctx());
    expect(t.noticesOf(SAM)).toEqual([]);
    expect(t.store.notices()).toHaveLength(1); // the other team's own owner
  });
});

describe("a reply nobody answered", () => {
  function waiting(at = "2026-12-10T10:00:00.000Z") {
    const t = team("2026-12-11T10:05:00.000Z");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Elena Rossi", ownerId: SAM });
    const reply = t.store.seedReply({ organizationId: ORG, workspaceId: STUDIO, contactId: lead.id, at });
    return { t, lead, reply };
  }

  it("gets one nudge 24 hours after it came", async () => {
    const { t, lead } = waiting();
    t.setNow("2026-12-11T09:55:00.000Z"); // not yet 24 hours
    expect(await nudgeUnansweredReplies(t.ctx())).toBe(0);
    t.setNow("2026-12-11T10:05:00.000Z");
    expect(await nudgeUnansweredReplies(t.ctx())).toBe(1);
    expect(t.store.notices()).toEqual([
      { userId: SAM, type: "crm_lead_waiting", title: "Elena Rossi is waiting for an answer", message: "Their email came on 10 Dec. Nobody has written back yet.", link: leadLink(lead.id), workspaceId: STUDIO, details: null },
    ]);
    t.setNow("2026-12-11T15:00:00.000Z");
    expect(await nudgeUnansweredReplies(t.ctx())).toBe(0);
    t.setNow("2026-12-12T10:05:00.000Z");
    expect(await nudgeUnansweredReplies(t.ctx())).toBe(0);
    expect(t.store.notices()).toHaveLength(1);
  });

  it("is not sent when somebody wrote back or logged something on the lead since", async () => {
    for (const type of ["email", "call", "note", "meeting"]) {
      const { t, lead } = waiting();
      t.store.seedTouch({ contactId: lead.id, type, at: "2026-12-10T16:00:00.000Z" });
      expect(await nudgeUnansweredReplies(t.ctx()), type).toBe(0);
      expect(t.store.notices()).toEqual([]);
    }
    // Something from before the reply does not count.
    const { t, lead } = waiting();
    t.store.seedTouch({ contactId: lead.id, type: "email", at: "2026-12-10T09:00:00.000Z" });
    expect(await nudgeUnansweredReplies(t.ctx())).toBe(1);
  });

  it("waits for the day on the person's own clock", async () => {
    // The reply came at 02:00 UTC. 24 hours later it is 02:00 in London: the nudge waits for 8.
    const { t } = waiting("2026-12-10T02:00:00.000Z");
    t.setNow("2026-12-11T02:05:00.000Z");
    expect(await nudgeUnansweredReplies(t.ctx())).toBe(0);
    expect(t.store.log()).toEqual([]);
    t.setNow("2026-12-11T08:00:00.000Z");
    expect(await nudgeUnansweredReplies(t.ctx())).toBe(1);
  });

  it("leaves a prospect's answer and a deleted lead alone", async () => {
    const t = team("2026-12-11T10:05:00.000Z");
    const prospect = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, isProspect: true });
    t.store.seedReply({ source: "campaign", organizationId: ORG, workspaceId: STUDIO, contactId: prospect.id, at: "2026-12-10T10:00:00.000Z" });
    t.store.seedReply({ organizationId: ORG, workspaceId: STUDIO, contactId: "0f000000-0000-4000-8000-000000000001", at: "2026-12-10T10:00:00.000Z" });
    expect(await nudgeUnansweredReplies(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });
});

describe("a new lead nobody contacted", () => {
  it("gets one nudge after one working day", async () => {
    // Came in on Wednesday at 10:00 London time.
    const t = team("2026-12-10T09:55:00.000Z");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Elena Rossi", ownerId: SAM, created: "2026-12-09T10:00:00.000Z" });
    expect(await nudgeNewLeads(t.ctx())).toBe(0);
    t.setNow("2026-12-10T10:05:00.000Z");
    expect(await nudgeNewLeads(t.ctx())).toBe(1);
    expect(t.store.notices()).toEqual([
      { userId: SAM, type: "crm_lead_waiting", title: "New lead not contacted: Elena Rossi", message: "Added on 9 Dec. Nobody has contacted this lead yet.", link: leadLink(lead.id), workspaceId: STUDIO, details: null },
    ]);
    t.setNow("2026-12-11T10:05:00.000Z");
    expect(await nudgeNewLeads(t.ctx())).toBe(0);
    expect(t.store.notices()).toHaveLength(1);
  });

  it("does not count the weekend", async () => {
    // Came in on Friday at 15:00: one working day later is Monday 15:00.
    const t = team("2026-12-12T15:05:00.000Z");
    t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, ownerId: SAM, created: "2026-12-11T15:00:00.000Z" });
    expect(await nudgeNewLeads(t.ctx())).toBe(0);
    t.setNow("2026-12-14T14:55:00.000Z");
    expect(await nudgeNewLeads(t.ctx())).toBe(0);
    t.setNow("2026-12-14T15:05:00.000Z");
    expect(await nudgeNewLeads(t.ctx())).toBe(1);
  });

  it("is not sent for a lead somebody called, wrote to or met; a note is not a contact", async () => {
    for (const type of ["call", "email", "meeting"]) {
      const t = team("2026-12-10T10:05:00.000Z");
      const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, ownerId: SAM, created: "2026-12-09T10:00:00.000Z" });
      t.store.seedTouch({ contactId: lead.id, type, at: "2026-12-09T12:00:00.000Z" });
      expect(await nudgeNewLeads(t.ctx()), type).toBe(0);
    }
    const t = team("2026-12-10T10:05:00.000Z");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, ownerId: SAM, created: "2026-12-09T10:00:00.000Z" });
    t.store.seedTouch({ contactId: lead.id, type: "note", at: "2026-12-09T12:00:00.000Z" });
    t.store.seedTouch({ contactId: lead.id, type: "contact_created", at: "2026-12-09T10:00:00.000Z" });
    expect(await nudgeNewLeads(t.ctx())).toBe(1);
  });

  it("leaves alone a lead that was emailed, is no longer new, is a prospect, or is older than a week", async () => {
    const t = team("2026-12-10T10:05:00.000Z");
    const base = { organizationId: ORG, workspaceId: STUDIO, ownerId: SAM, created: "2026-12-09T10:00:00.000Z" };
    t.store.seedLead({ ...base, lastContactedAt: "2026-12-09T11:00:00.000Z" });
    t.store.seedLead({ ...base, leadStatus: "connected" });
    t.store.seedLead({ ...base, isProspect: true });
    t.store.seedLead({ ...base, created: "2026-12-01T10:00:00.000Z" });
    expect(await nudgeNewLeads(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });

  it("puts several leads of one person in one notice: a list brought in at once is not a flood", async () => {
    const t = team("2026-12-10T10:05:00.000Z");
    const names = ["Elena Rossi", "Tom Okafor", "Harbour Dental"];
    const leads = names.map((name, i) => t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, ownerId: SAM, name, created: `2026-12-09T10:0${i}:00.000Z` }));
    t.store.seedLead({ organizationId: ORG, workspaceId: SHOP, ownerId: ADA, name: "Northwind Studio", created: "2026-12-09T10:00:00.000Z" });
    expect(await nudgeNewLeads(t.ctx())).toBe(2);
    const [sams] = t.noticesOf(SAM);
    expect(sams).toMatchObject({ title: "3 new leads are not contacted yet", message: "Nobody has contacted them yet. The first is Elena Rossi.", link: "/crm/contacts", workspaceId: STUDIO });
    expect(sams.details?.groups).toEqual([{ title: "New leads nobody has contacted", items: leads.map((l, i) => ({ text: names[i], link: leadLink(l.id), note: "added 9 Dec" })) }]);
    expect(t.noticesOf(ADA).map((n) => n.title)).toEqual(["New lead not contacted: Northwind Studio"]);
    // Each lead once.
    t.setNow("2026-12-10T10:10:00.000Z");
    expect(await nudgeNewLeads(t.ctx())).toBe(0);
  });

  it("waits for a working day and the day's hours of the person who is told", async () => {
    // Dana in New York. The lead came on Thursday 10:00 UTC (05:00 for her).
    const t = team("2026-12-11T10:05:00.000Z"); // Friday 05:05 in New York: a working day has passed, but it is night
    t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, ownerId: DANA, created: "2026-12-10T10:00:00.000Z" });
    expect(await nudgeNewLeads(t.ctx())).toBe(0);
    t.setNow("2026-12-11T13:00:00.000Z"); // 08:00
    expect(await nudgeNewLeads(t.ctx())).toBe(1);
  });
});
