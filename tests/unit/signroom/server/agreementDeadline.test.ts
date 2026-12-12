// @vitest-environment node
// Changing the deadline of a sent agreement, also to open one that expired
// again. The frozen snapshot never changes; the signing page, the links and
// the automatic reminders follow the agreement's own deadline.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agreementAction, getAgreement } from "../../../../api/_signroom/agreements";
import { cancelAgreement, changeDeadline, DEADLINE_SETUP_MESSAGE, sendAgreement } from "../../../../api/_signroom/agreementSend";
import { sha } from "../../../../api/_signroom/billing";
import { agreementReminders } from "../../../../api/_signroom/reminders";
import { actionOf, route } from "../../../../api/_signroom/router";
import { agreementGuestAction, findInvitation } from "../../../../api/_signroom/signGuest";
import type { Agreement } from "../../../../api/_signroom/shared/types";
import { runOps } from "../../../../api/_signroom/worker";
import { madeDraft, mailSetup, newClient, ORIGIN, OWNER } from "./agreementFixtures";
import { WS } from "./helpers";

type Setup = ReturnType<typeof mailSetup>;
type Sent = { to: string[]; subject: string; text: string; html?: string };

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-01T10:00:00Z");
});
afterEach(() => {
  logged.mockRestore();
  vi.useRealTimers();
});

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const emails = (t: Setup): Sent[] => t.resend.calls.map((c) => JSON.parse(String(c.init.body)) as Sent);
const rawOf = (text: string) => /#access=([\w-]+)/.exec(text)![1];

/** An agreement for Harbour Dental with signers Elena Rossi (and Priya Nair), sent with a deadline of 14 December 2026. */
async function sentAgreement(t: Setup, opts: { autoReminders?: boolean; recipients?: number } = {}) {
  const client = await newClient(t.store, OWNER, "Harbour Dental");
  const draft = await madeDraft(t.deps, client.id, { recipients: opts.recipients ?? 1 });
  const names = ["Elena Rossi", "Priya Nair"];
  const participants = draft.participants.map((p, i) => ({ ...p, name: names[i] ?? p.name }));
  const saved = (await agreementAction(t.store, OWNER, draft.id, "save", {
    ...draft,
    title: "Harbour Dental service agreement",
    participants,
    deadline: "2026-12-14",
    reminderDays: 0,
  })) as Agreement;
  const a = await sendAgreement(
    t.deps,
    OWNER,
    saved.id,
    { revision: saved.revision, eligible: true, idempotencyKey: "send-" + saved.id, autoReminders: !!opts.autoReminders },
    ORIGIN,
  );
  const firstRaw = rawOf(emails(t).find((m) => m.text.includes("#access="))!.text);
  t.resend.calls.length = 0;
  const row = async () => (await t.store.getAgreement(a.workspaceId, a.id))!;
  return { a, row, firstRaw };
}

describe("changeDeadline on an agreement awaiting signatures", () => {
  it("moves the deadline, keeps the frozen snapshot, writes one event and sends nothing without the switch", async () => {
    const t = mailSetup();
    const { a, row } = await sentAgreement(t);
    const before = await row();
    const link = (await t.store.listSignTokens(a.id)).find((x) => !x.revoked)!;

    const out = await changeDeadline(t.deps, OWNER, a.id, { deadline: "2027-01-10" }, ORIGIN);

    expect(out.status).toBe("Awaiting signatures");
    expect(out.deadline).toBe("2027-01-10");
    expect(out.frozen).toEqual(before.frozen);
    expect(out.frozen!.settings.deadline).toBe("2026-12-14");
    const last = out.events.at(-1)!;
    expect(last).toMatchObject({ type: "Deadline changed from 14 Dec 2026 to 10 Jan 2027", actor: OWNER.email });
    expect(last.detail).toMatchObject({ from: "2026-12-14", to: "2027-01-10", reopened: false, notified: 0 });
    // Every earlier event stays as it was.
    expect(out.events.slice(0, before.events.length)).toEqual(before.events);
    expect(emails(t)).toHaveLength(0);
    expect((await t.store.getSignToken(link.id))!.revoked).toBe(false);
  });

  it("with the switch on, emails each signer who has not signed; the old link keeps working and a fresh one goes too", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    const old = (await t.store.listSignTokens(a.id)).find((x) => !x.revoked)!;

    const out = await changeDeadline(t.deps, OWNER, a.id, { deadline: "2027-01-10", notify: true }, ORIGIN);

    const sent = emails(t);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(["signer-1@example.test"]);
    expect(sent[0].subject).toBe("New deadline: Harbour Dental service agreement");
    expect(sent[0].text).toContain("The deadline to sign “Harbour Dental service agreement” is now 10 January 2027. Your link still works.");
    expect(sent[0].text).toContain(ORIGIN + "/sign#access=");
    expect((await t.store.getSignToken(old.id))!.revoked).toBe(false);
    const fresh = (await t.store.listSignTokens(a.id)).filter((x) => !x.revoked && x.id !== old.id);
    expect(fresh).toHaveLength(1);
    expect(sha(rawOf(sent[0].text))).toBe(fresh[0].digest);
    expect(out.participants[0].version).toBe(old.version);
    expect(out.events.find((e) => e.type.startsWith("Deadline changed"))!.detail).toMatchObject({ notified: 1 });
    // The email is a link email: the person's "Delivery:" line follows it.
    expect((await t.store.listAgreementDeliveries(a.id)).at(-1)!.purpose).toBe("reminder");
  });

  it("refuses a bad date, a past date, the same date, and an agreement that is not sent or is cancelled", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    await expect(changeDeadline(t.deps, OWNER, a.id, { deadline: "10/01/2027" }, ORIGIN)).rejects.toMatchObject({ status: 400, message: "Choose a valid date." });
    await expect(changeDeadline(t.deps, OWNER, a.id, { deadline: "2027-02-30" }, ORIGIN)).rejects.toMatchObject({ status: 400, message: "Choose a valid date." });
    await expect(changeDeadline(t.deps, OWNER, a.id, { deadline: "2026-11-30" }, ORIGIN)).rejects.toMatchObject({ status: 400, message: "Choose today or a later date." });
    await expect(changeDeadline(t.deps, OWNER, a.id, { deadline: "2026-12-14" }, ORIGIN)).rejects.toMatchObject({ status: 409, message: "That is already the deadline." });
    // Today is allowed.
    expect((await changeDeadline(t.deps, OWNER, a.id, { deadline: "2026-12-01" }, ORIGIN)).deadline).toBe("2026-12-01");

    const client = await newClient(t.store, OWNER, "Harbour Dental");
    const draft = await madeDraft(t.deps, client.id);
    await expect(changeDeadline(t.deps, OWNER, draft.id, { deadline: "2027-01-10" }, ORIGIN)).rejects.toMatchObject({
      status: 409,
      message: "Only a sent agreement that is waiting for signatures, or that expired, can get a new deadline.",
    });
    await cancelAgreement(t.deps, OWNER, a.id, { reason: "Changing it" });
    await expect(changeDeadline(t.deps, OWNER, a.id, { deadline: "2027-01-10" }, ORIGIN)).rejects.toMatchObject({ status: 409 });
  });

  it("before migration 289 is run: the set-up sentence, and nothing changes", async () => {
    const t = mailSetup();
    const { a, row } = await sentAgreement(t);
    const before = await row();
    t.store.setDeadlineChangesMissing(true);
    await expect(changeDeadline(t.deps, OWNER, a.id, { deadline: "2027-01-10", notify: true }, ORIGIN)).rejects.toMatchObject({
      status: 503,
      message: DEADLINE_SETUP_MESSAGE,
    });
    expect((await row()).deadline).toBe("2026-12-14");
    expect((await row()).events).toEqual(before.events);
    expect(emails(t)).toHaveLength(0);
  });

  it("is a route of its own; with emails it is the owner's Send agreement switch", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    expect(actionOf("POST", ["agreements", a.id, "deadline"], {}, { notify: true })).toBe("action_send_agreement");
    expect(actionOf("POST", ["agreements", a.id, "deadline"], {}, { notify: false })).toBeNull();
    t.store.closeParts(WS, OWNER.id, ["action_send_agreement"]);
    const refused = await route({ mail: t.deps }, { method: "POST", path: ["agreements", a.id, "deadline"], query: {}, body: { deadline: "2027-01-10", notify: true }, user: OWNER, origin: ORIGIN });
    expect(refused.status).toBe(403);
    const quiet = await route({ mail: t.deps }, { method: "POST", path: ["agreements", a.id, "deadline"], query: {}, body: { deadline: "2027-01-10" }, user: OWNER, origin: ORIGIN });
    expect(quiet.status).toBe(200);
    expect((quiet.json as Agreement).deadline).toBe("2027-01-10");
  });
});

describe("changeDeadline on an agreement that expired", () => {
  async function expired(t: Setup, opts: { autoReminders?: boolean } = {}) {
    const s = await sentAgreement(t, opts);
    at("2026-12-16T10:00:00Z");
    await runOps(t.deps);
    expect((await s.row()).status).toBe("Expired");
    t.resend.calls.length = 0;
    return s;
  }

  it("opens it again; with the switch on each signer gets a fresh link that works on the signing page", async () => {
    const t = mailSetup();
    const { a, row, firstRaw } = await expired(t);
    const old = (await t.store.listSignTokens(a.id))[0];
    expect(old.revoked).toBe(true);
    const before = await row();

    const out = await changeDeadline(t.deps, OWNER, a.id, { deadline: "2027-01-10", notify: true }, ORIGIN);

    expect(out.status).toBe("Awaiting signatures");
    expect(out.deadline).toBe("2027-01-10");
    expect(out.frozen).toEqual(before.frozen);
    expect(out.events.find((e) => e.type === "Deadline changed from 14 Dec 2026 to 10 Jan 2027")!.detail).toMatchObject({ reopened: true, notified: 1 });
    const sent = emails(t);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("The deadline to sign “Harbour Dental service agreement” is now 10 January 2027.");
    expect(sent[0].text).toContain("The link we sent before has stopped working. Please use this one.");
    // The old link stays dead; the new one opens the agreement.
    expect((await t.store.getSignToken(old.id))!.revoked).toBe(true);
    await expect(findInvitation(t.store, firstRaw)).rejects.toMatchObject({ status: 410 });
    const opened = await findInvitation(t.store, rawOf(sent[0].text));
    expect(opened.a.status).toBe("Awaiting signatures");
    expect(opened.p.email).toBe("signer-1@example.test");
  });

  it("opens it again without emails; nobody has a working link until invitations are resent", async () => {
    const t = mailSetup();
    const { a } = await expired(t);
    const out = await changeDeadline(t.deps, OWNER, a.id, { deadline: "2027-01-10" }, ORIGIN);
    expect(out.status).toBe("Awaiting signatures");
    expect(emails(t)).toHaveLength(0);
    expect((await t.store.listSignTokens(a.id)).every((x) => x.revoked)).toBe(true);
    // The next run does not expire it again.
    await runOps(t.deps);
    expect((await getAgreement(t.store, OWNER, a.id)).status).toBe("Awaiting signatures");
  });

  it("when it expires again, the sender is told again", async () => {
    const t = mailSetup();
    const { a, row } = await expired(t);
    await changeDeadline(t.deps, OWNER, a.id, { deadline: "2026-12-20" }, ORIGIN);
    at("2026-12-22T10:00:00Z");
    await runOps(t.deps);
    await runOps(t.deps);
    expect((await row()).status).toBe("Expired");
    expect(emails(t).filter((m) => m.subject === `Expired: ${a.title}`)).toHaveLength(1);
    expect((await row()).events.filter((e) => e.type === "Expiry notification queued")).toHaveLength(2);
  });
});

describe("the automatic reminders follow the new deadline", () => {
  it("a reminder already sent for the old date does not stop the ones for the new date", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t, { autoReminders: true });
    const reminders = () => emails(t).filter((m) => m.subject.startsWith("Reminder:"));

    at("2026-12-12T09:00:00Z");
    await runOps(t.deps);
    expect(reminders()).toHaveLength(1);

    await changeDeadline(t.deps, OWNER, a.id, { deadline: "2026-12-24" }, ORIGIN);
    expect(t.store.reminderPlans()[0].dueDate).toBe("2026-12-24");
    // The agreement's page shows the new date's two reminders, not the one sent for the old date.
    expect((await agreementReminders(t.deps, OWNER, a.id)).lines.map((l) => l.text)).toEqual(["Reminder planned for 22 Dec", "Reminder planned for 24 Dec"]);

    // The old deadline day passes quietly.
    at("2026-12-14T09:00:00Z");
    await runOps(t.deps);
    expect(reminders()).toHaveLength(1);

    at("2026-12-22T09:00:00Z");
    await runOps(t.deps);
    expect(reminders()).toHaveLength(2);
    expect(reminders()[1].subject).toBe("Reminder: please sign Harbour Dental service agreement by 24 December 2026");

    at("2026-12-24T09:00:00Z");
    await runOps(t.deps);
    expect(reminders()).toHaveLength(3);
    expect(reminders()[2].text).toContain("Today (24 December 2026) is the last day to sign");
  });

  it("an agreement with reminders off gets no plan from a deadline change", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    await changeDeadline(t.deps, OWNER, a.id, { deadline: "2027-01-10" }, ORIGIN);
    expect(t.store.reminderPlans()).toHaveLength(0);
  });
});

describe("the signing page", () => {
  it("shows the agreement's current deadline", async () => {
    const t = mailSetup();
    const { a } = await sentAgreement(t);
    await changeDeadline(t.deps, OWNER, a.id, { deadline: "2027-01-10", notify: true }, ORIGIN);
    const access = rawOf(emails(t)[0].text);
    await agreementGuestAction(t.deps, "code", { access }, undefined, ORIGIN);
    const code = emails(t).at(-1)!.text.match(/\b(\d{6})\b/)![1];
    const verified = await agreementGuestAction(t.deps, "verify", { access, code }, undefined, ORIGIN);
    const doc = await agreementGuestAction(t.deps, "document", { access }, verified.session!.raw, ORIGIN);
    expect(doc.json.deadline).toBe("2027-01-10");
  });
});
