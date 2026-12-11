// @vitest-environment node
// "No signature needed": an agreement sent to read. The client gets the PDF by
// email, attached and nothing else (no link, no page to open), the PDF keeps no
// places for initials or a signature, and the agreement is done straight away.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agreementAction, createAgreement, getAgreement, listAgreements } from "../../../../api/_signroom/agreements";
import { prepareAgreement, previewAgreement } from "../../../../api/_signroom/agreementDocument";
import { invite, sendAgreement } from "../../../../api/_signroom/agreementSend";
import { completionRecordText } from "../../../../api/_signroom/agreementPdf";
import { sha } from "../../../../api/_signroom/billing";
import type { MailDeps } from "../../../../api/_signroom/mail";
import { agreementGuestAction, agreementGuestArtifactUrl, type SignGuestAction } from "../../../../api/_signroom/signGuest";
import type { Agreement, Participant } from "../../../../api/_signroom/shared/types";
import type { Store } from "../../../../api/_signroom/store";
import { runJobs, runOps } from "../../../../api/_signroom/worker";
import { madeDraft, mailSetup, newClient, ORIGIN, OWNER, SR_CONTENT, type Resend } from "./agreementFixtures";
import { WS } from "./helpers";

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  logged.mockRestore();
  vi.useRealTimers();
});

type Mail = { to: string[]; subject: string; text: string; html?: string; attachments?: { filename: string; content: string }[] };
const mails = (resend: Resend): Mail[] => resend.calls.map((c) => JSON.parse(String(c.init.body)) as Mail);
const CODE_SUBJECT = /^\d{6} is your verification code$/;

const save = (store: Store, a: Agreement, patch: Record<string, unknown>) =>
  agreementAction(store, OWNER, a.id, "save", { ...a, ...patch }) as Promise<Agreement>;

const person = (name: string, email: string, order: number, role: Participant["role"] = "signer"): Participant => ({
  id: randomUUID(),
  name,
  email,
  role,
  order,
  progress: "waiting",
  version: 0,
});

const ELENA = { name: "Elena Rossi", email: "elena@northwind.example" };
const TOM = { name: "Tom Okafor", email: "tom@northwind.example" };

async function setup() {
  const m = mailSetup();
  const client = await newClient(m.store, OWNER, "Northwind Studio");
  return { ...m, client };
}

/** A written draft for Northwind Studio, set to "No signature needed", with Elena (signer) and Tom (copy), its PDF prepared. */
async function readDraft(t: { deps: MailDeps; store: Store; client: { id: string } }): Promise<Agreement> {
  let a = await createAgreement(t.store, OWNER, { clientId: t.client.id, type: "Other agreement", title: "Welcome pack" });
  a = await save(t.store, a, {
    content: SR_CONTENT,
    needsSignature: false,
    participants: [person(ELENA.name, ELENA.email, 1), person(TOM.name, TOM.email, 2, "copy")],
    fields: [],
  });
  return prepareAgreement(t.store, OWNER, a.id, { revision: a.revision });
}

const sendBody = (a: Agreement, extra: Record<string, unknown> = {}) => ({ revision: a.revision, idempotencyKey: "send-" + a.id, ...extra });

describe("the choice on the draft", () => {
  it("a new draft needs a signature, as every agreement did before", async () => {
    const t = await setup();
    const a = await createAgreement(t.store, OWNER, { clientId: t.client.id, type: "NDA" });
    expect(a.needsSignature).not.toBe(false);
  });

  it("is saved, and a save that does not mention it keeps it", async () => {
    const t = await setup();
    let a = await createAgreement(t.store, OWNER, { clientId: t.client.id, type: "NDA" });
    a = await save(t.store, a, { needsSignature: false });
    expect(a.needsSignature).toBe(false);
    const { needsSignature: _n, ...rest } = a;
    a = (await agreementAction(t.store, OWNER, a.id, "save", { ...rest, title: "Renamed" })) as Agreement;
    expect(a.needsSignature).toBe(false);
    a = await save(t.store, a, { needsSignature: true });
    expect(a.needsSignature).not.toBe(false);
  });

  it("shows on the list", async () => {
    const t = await setup();
    const a = await createAgreement(t.store, OWNER, { clientId: t.client.id, type: "NDA" });
    await save(t.store, a, { needsSignature: false });
    const [row] = await listAgreements(t.store, OWNER);
    expect(row.needsSignature).toBe(false);
  });

  it("changing it on a written document asks for the PDF again (its boxes change) and clears placed fields", async () => {
    const t = await setup();
    const a = await madeDraft(t.deps, t.client.id);
    expect(a.documentHash).toBeTruthy();
    expect(a.fields.length).toBeGreaterThan(0);
    const out = await save(t.store, a, { needsSignature: false, clearFields: true });
    expect(out.documentHash).toBeUndefined();
    expect(out.pages).toEqual([]);
    expect(out.fields).toEqual([]);
  });
});

describe("the PDF with no signature asked for", () => {
  it("has no initials boxes and no signature box, and no fields are placed", async () => {
    const t = await setup();
    const a = await readDraft(t);
    expect(a.pages.length).toBeGreaterThan(0);
    for (const page of a.pages) expect(page.slots ?? []).toEqual([]);
    expect(a.fields).toEqual([]);
  });

  it("a draft that needs a signature still gets the client's boxes", async () => {
    const t = await setup();
    let a = await createAgreement(t.store, OWNER, { clientId: t.client.id, type: "NDA" });
    a = await save(t.store, a, { content: SR_CONTENT });
    a = await prepareAgreement(t.store, OWNER, a.id, { revision: a.revision });
    expect(a.pages.some((p) => (p.slots ?? []).length > 0)).toBe(true);
    expect(a.fields.some((f) => f.kind === "signature")).toBe(true);
  });

  it("the live preview leaves the boxes out too", async () => {
    const t = await setup();
    let a = await createAgreement(t.store, OWNER, { clientId: t.client.id, type: "NDA" });
    a = await save(t.store, a, { content: SR_CONTENT });
    const withBoxes = await previewAgreement(t.deps, OWNER, a.id, {});
    const withoutBoxes = await previewAgreement(t.deps, OWNER, a.id, { needsSignature: false });
    const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");
    // The client signature block is drawn only when the client signs.
    expect(withoutBoxes.length).toBeLessThan(withBoxes.length);
    expect(text(withoutBoxes)).not.toBe(text(withBoxes));
  });
});

describe("sending it", () => {
  it("is done straight away: Completed, with every person emailed the PDF, attached, and no link", async () => {
    const t = await setup();
    const a = await readDraft(t);
    const out = await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN);

    expect(out.status).toBe("Completed");
    expect(out.completedAt).toBeTruthy();
    expect(out.sentAt).toBeTruthy();
    expect(out.needsSignature).toBe(false);
    // Everybody only receives it: nobody signs.
    expect(out.participants.map((p) => p.role)).toEqual(["copy", "copy"]);
    expect(out.fields).toEqual([]);
    expect(out.frozen?.fields).toEqual([]);
    expect(out.frozen?.settings.needsSignature).toBe(false);
    expect(out.events.map((e) => e.type)).toContain("Sent to read; no signature asked for");
    expect(out.events.map((e) => e.type)).toContain("Agreement frozen and sent");

    const source = await t.store.getBlob(WS, a.documentHash!);
    const sent = mails(t.resend);
    for (const who of [ELENA, TOM]) {
      const m = sent.find((x) => x.to[0] === who.email);
      expect(m, who.email).toBeDefined();
      expect(m!.subject).toBe("For you to read: Welcome pack");
      expect(m!.text).toContain("No signature is asked for.");
      expect(m!.text).not.toMatch(/has been signed/);
      expect(m!.text).toContain("The PDF is attached to this email.");
      // The PDF is all there is: no link to a page of the document, in the words or behind a button.
      // The one address in the email is the site's own, in the "Sent with TaskCalendar" line.
      expect(m!.text.endsWith("Sent with TaskCalendar: https://taskcalendar.co.uk")).toBe(true);
      expect(m!.text.replace("Sent with TaskCalendar: https://taskcalendar.co.uk", "")).not.toMatch(/https?:|#access=|short code/);
      expect(m!.html.match(/<a /g)).toHaveLength(1);
      expect(m!.html.match(/https?:[^"<\s]*/g)).toEqual(["https://taskcalendar.co.uk"]);
      expect(m!.html).not.toMatch(/#access=/);
      expect(m!.attachments).toHaveLength(1);
      expect(Buffer.from(m!.attachments![0].content, "base64").equals(Buffer.from(source))).toBe(true);
    }
    // The sender is not told "signed by everyone".
    expect(sent.some((m) => m.text.includes("signed by everyone"))).toBe(false);
    // No link of any kind was made: not to sign, not to download.
    expect(await t.store.listSignTokens(a.id)).toEqual([]);
  });

  it("sends the words the sender wrote and nothing of ours around them", async () => {
    const t = await setup();
    let a = await readDraft(t);
    const message = "Hello Elena,\n\nHere is the welcome pack for the new office.\n\nSam";
    a = await save(t.store, a, { message });
    await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN);
    const m = mails(t.resend).find((x) => x.to[0] === ELENA.email)!;
    // The words as written, and under them only the small "Sent with TaskCalendar" line.
    expect(m.text).toBe(`${message}\n\nSent with TaskCalendar: https://taskcalendar.co.uk`);
    expect(m.html).toContain("Here is the welcome pack for the new office.");
    for (const ours of ["Hi Elena", "has sent you", "No signature is asked for", "attached to this email"]) {
      expect(m.text, ours).not.toContain(ours);
      expect(m.html, ours).not.toContain(ours);
    }
    expect(m.attachments).toHaveLength(1);
  });

  it("is refused while its email still asks the person to sign, and nothing is sent", async () => {
    const t = await setup();
    let a = await readDraft(t);
    a = await save(t.store, a, { message: "Hello Elena,\n\nPlease review and sign online. Once you have signed, please arrange payment." });
    await expect(sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN)).rejects.toMatchObject({
      status: 400,
      message: "Your email asks the person to sign, but this document needs no signature. Change the subject or the message on the Recipients step.",
    });
    expect((await getAgreement(t.store, OWNER, a.id)).status).toBe("Draft");
    expect(mails(t.resend)).toHaveLength(0);
    // Saying that nothing is signed is fine.
    a = await save(t.store, a, { subject: "Your welcome pack", message: "Hello Elena,\n\nThe pack is attached. No signature is needed." });
    expect((await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN)).status).toBe("Completed");
  });

  it("emails each person once, however often the finishing runs", async () => {
    const t = await setup();
    const a = await readDraft(t);
    await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN);
    const before = mails(t.resend).length;
    expect(before).toBe(2);
    const row = (await t.store.getAgreement(WS, a.id))!;
    const ws = (await t.store.getWorkspace(WS))!;
    for (const p of row.participants) {
      const again = await invite(t.deps, ws, row, p, ORIGIN, "complete");
      expect(again.jobId).toBeTruthy();
      await runJobs(t.deps, { ids: [again.jobId!] });
    }
    expect(mails(t.resend)).toHaveLength(before);
  });

  it("keeps the document as sent as the final one, with the record and the evidence", async () => {
    const t = await setup();
    const a = await readDraft(t);
    const out = await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN);
    expect(out.artifacts?.source).toBe(a.documentHash);
    expect(out.artifacts?.final).toBe(a.documentHash);
    expect(out.artifacts?.completion).toBeTruthy();
    expect(out.artifacts?.export).toBeTruthy();
    expect(out.frozen?.sourceHash).toBe(a.documentHash);
    expect(out.frozen?.snapshotHash).toBeTruthy();
  });

  it("the record says it was sent to read, not signed", async () => {
    const t = await setup();
    const a = await readDraft(t);
    const out = await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN);
    const row = (await t.store.getAgreement(WS, out.id))!;
    const record = Buffer.from(await t.store.getBlob(WS, row.artifacts!.completion)).toString("latin1");
    expect(record.length).toBeGreaterThan(0);
    // The words completionPdf draws.
    const words = completionRecordText(row, row.frozen!.sourceHash, row.artifacts!.final);
    expect(words).toContain("This record shows that “Welcome pack” was sent to read. No signature was asked for.");
    expect(words).not.toContain("was signed.");
    expect(words).not.toContain("Final signed document");
  });

  it("does not need a signer, nor the ordinary-agreement tick, nor signature fields", async () => {
    const t = await setup();
    let a = await readDraft(t);
    a = await save(t.store, a, { participants: [person(TOM.name, TOM.email, 1, "copy")] });
    const out = await sendAgreement(t.deps, OWNER, a.id, sendBody(a, { eligible: false }), ORIGIN);
    expect(out.status).toBe("Completed");
  });

  it("still needs one person with an email address", async () => {
    const t = await setup();
    let a = await readDraft(t);
    a = await save(t.store, a, { participants: [] });
    await expect(sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN)).rejects.toMatchObject({
      status: 400,
      message: "Add at least one person with an email address.",
    });
    expect((await getAgreement(t.store, OWNER, a.id)).status).toBe("Draft");
  });

  it("refuses a PDF that still has the client's boxes (the server does not trust the browser)", async () => {
    const t = await setup();
    // Prepared while it needed a signature, then switched in the database behind the editor's back.
    let a = await createAgreement(t.store, OWNER, { clientId: t.client.id, type: "NDA" });
    a = await save(t.store, a, { content: SR_CONTENT, participants: [person(ELENA.name, ELENA.email, 1)] });
    a = await prepareAgreement(t.store, OWNER, a.id, { revision: a.revision });
    const row = (await t.store.getAgreement(WS, a.id))!;
    await t.store.updateAgreement(WS, a.id, row.rowVersion, { needsSignature: false });
    const fresh = await getAgreement(t.store, OWNER, a.id);
    await expect(sendAgreement(t.deps, OWNER, a.id, sendBody(fresh), ORIGIN)).rejects.toMatchObject({
      status: 400,
      message: "Prepare and review the PDF first.",
    });
  });

  it("has no deadline and no reminders, ever", async () => {
    const t = await setup();
    let a = await readDraft(t);
    a = await save(t.store, a, { deadline: "2099-01-01", reminderDays: 1 });
    const out = await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN);
    expect(out.deadline).toBe("");
    expect(out.reminderDays).toBe(0);
    t.resend.calls.length = 0;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 30 * 86_400_000);
    await runOps(t.deps);
    expect(t.store.jobs().some((j) => j.agreementId === a.id && j.purpose === "reminder")).toBe(false);
    expect(t.resend.calls).toHaveLength(0);
    expect((await t.store.getAgreement(WS, a.id))!.status).toBe("Completed");
  }, 60000);

  it("cannot be changed back once sent", async () => {
    const t = await setup();
    const a = await readDraft(t);
    const out = await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN);
    await expect(save(t.store, out, { needsSignature: true })).rejects.toMatchObject({ status: 409 });
  });
});

describe("the person who gets it", () => {
  const act = (d: MailDeps, action: SignGuestAction, body: Record<string, unknown> = {}, raw?: string) =>
    agreementGuestAction(d, action, body, raw, ORIGIN);
  /** A download link as it was emailed before the PDF went alone: some are still in people's inboxes. */
  const olderLink = async (store: Store, a: Agreement, email: string) => {
    const raw = "older-" + randomUUID();
    await store.insertSignToken({
      digest: sha(raw),
      purpose: "complete",
      workspaceId: WS,
      agreementId: a.id,
      participantId: a.participants.find((p) => p.email === email)!.id,
      email,
      version: 1,
      expires: Date.now() + 3_600_000,
      revoked: false,
    });
    return raw;
  };
  const codeFor = (resend: Resend, email: string) =>
    mails(resend).filter((m) => m.to[0] === email && CODE_SUBJECT.test(m.subject)).at(-1)!.text.match(/\b(\d{6})\b/)![1];

  it("with a link from an older email still opens the document, and is never offered signing", async () => {
    const t = await setup();
    const a = await readDraft(t);
    const out = await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN);
    const access = await olderLink(t.store, out, ELENA.email);

    const intro = await act(t.deps, "intro", { access });
    expect(intro.json).toMatchObject({ purpose: "complete", needsSignature: false });

    await act(t.deps, "code", { access });
    const { session } = await act(t.deps, "verify", { access, code: codeFor(t.resend, ELENA.email) });
    const doc = (await act(t.deps, "document", { access }, session!.raw)).json;
    expect(doc).toMatchObject({ purpose: "complete", needsSignature: false, fields: [] });

    // The document opens; a signature is refused.
    await expect(agreementGuestArtifactUrl(t.deps, session!.raw, "final")).resolves.toMatchObject({ filename: "final.pdf" });
    await expect(act(t.deps, "sign", { access, consent: true, signature: "Elena Rossi", values: {} }, session!.raw)).rejects.toMatchObject({ status: 403 });
    await expect(act(t.deps, "decline", { access, reason: "no" }, session!.raw)).rejects.toMatchObject({ status: 403 });
  });

  it("asking for it again brings the PDF again, attached, and still no link", async () => {
    const t = await setup();
    const a = await readDraft(t);
    const out = await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN);
    const source = await t.store.getBlob(WS, a.documentHash!);
    t.resend.calls.length = 0;

    await act(t.deps, "recover", { agreementId: out.id, email: ELENA.email });
    const sent = mails(t.resend);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual([ELENA.email]);
    expect(sent[0].text.replace("Sent with TaskCalendar: https://taskcalendar.co.uk", "")).not.toMatch(/https?:|#access=/);
    expect(sent[0].attachments).toHaveLength(1);
    expect(Buffer.from(sent[0].attachments![0].content, "base64").equals(Buffer.from(source))).toBe(true);
    expect(await t.store.listSignTokens(out.id)).toEqual([]);
  });

  it("a signing link, however it was made, does not open a document that needs no signature", async () => {
    const t = await setup();
    const a = await readDraft(t);
    const out = await sendAgreement(t.deps, OWNER, a.id, sendBody(a), ORIGIN);
    const raw = "forged-" + randomUUID();
    await t.store.insertSignToken({
      digest: sha(raw),
      purpose: "sign",
      workspaceId: WS,
      agreementId: out.id,
      participantId: out.participants[0].id,
      email: ELENA.email,
      version: 1,
      expires: Date.now() + 3_600_000,
      revoked: false,
    });
    await expect(act(t.deps, "intro", { access: raw })).rejects.toMatchObject({ status: 403, message: "This document does not need a signature." });
  });
});

describe("agreements that need a signature are unchanged", () => {
  it("send waits for signatures, with nothing extra frozen", async () => {
    const t = await setup();
    const a = await madeDraft(t.deps, t.client.id);
    const out = await sendAgreement(t.deps, OWNER, a.id, { revision: a.revision, eligible: true, idempotencyKey: "k-" + a.id }, ORIGIN);
    expect(out.status).toBe("Awaiting signatures");
    expect(out.frozen?.settings).not.toHaveProperty("needsSignature");
    expect(out.needsSignature).not.toBe(false);
    expect(mails(t.resend)[0].subject).toBe("Please sign: " + a.title);
  });

  it("still needs the ordinary-agreement tick", async () => {
    const t = await setup();
    const a = await madeDraft(t.deps, t.client.id);
    await expect(sendAgreement(t.deps, OWNER, a.id, { revision: a.revision, eligible: false }, ORIGIN)).rejects.toMatchObject({ status: 400 });
  });
});
