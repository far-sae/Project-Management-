// @vitest-environment node
// The answers to CRM email are read in the CRM's own mailbox the email went
// from, never in a mailbox of the Email page, and only messages from
// addresses the CRM wrote to are ever looked at.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readCrmReplies } from "../../../../api/_signroom/crmReplies";
import type { FoundReply, ImapLogin, ImapReader, WantedAnswer } from "../../../../api/_signroom/crmImap";
import { mailboxRow, mailSetup, withOAuth } from "./mailboxFixtures";
import { WS } from "./helpers";

const NOW = new Date("2026-12-04T12:00:00Z");
const ELENA = "elena@northwind.example";
const TOM = "tom.okafor@northwind.example";

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => logged.mockRestore());

function fakeImap(messages: FoundReply[], opts: { refuse?: boolean } = {}) {
  const asked: Array<{ login: ImapLogin; wanted: WantedAnswer[] }> = [];
  const reader: ImapReader = {
    async check() {},
    async findReplies(login, wanted) {
      asked.push({ login, wanted });
      if (opts.refuse) throw Object.assign(new Error("AUTHENTICATIONFAILED"), { authenticationFailed: true });
      return messages;
    },
  };
  return { reader, asked };
}

function setup(messages: FoundReply[], opts: { refuse?: boolean; reading?: boolean } = {}) {
  const m = mailSetup({ mailbox: mailboxRow({ from_email: "sam@northwind.example", username: "sam@northwind.example" }) });
  m.deps.now = () => NOW;
  const imap = fakeImap(messages, opts);
  m.deps.imap = imap.reader;
  if (opts.reading !== false)
    void m.store.saveMailboxReading({ workspace_id: WS, mailbox: "main", imap_host: "imap.gmail.com", imap_port: 993, imap_username: null, imap_password_enc: null, checked_at: null, last_error: null });
  m.store.seedLeadEmail({ workspaceId: WS, mailbox: "main", address: ELENA, sentAt: "2026-12-01T10:00:00.000Z", subject: "Your website" });
  m.store.seedLeadEmail({ workspaceId: WS, mailbox: "main", address: TOM, sentAt: "2026-12-02T10:00:00.000Z", subject: "Proposal" });
  return { ...m, imap };
}

describe("answers in a CRM mailbox read over IMAP", () => {
  it("are recorded for the addresses the CRM wrote to, and nobody else's mail is kept", async () => {
    const t = setup([
      { from: ELENA, subject: "Re: Your website", at: "2026-12-02T08:00:00.000Z", text: "Yes please, Monday works." },
      { from: "stranger@elsewhere.example", subject: "Lunch?", at: "2026-12-02T09:00:00.000Z", text: "Private words" },
      // Written before the CRM's email: not an answer to it.
      { from: TOM, subject: "Hello", at: "2026-11-30T09:00:00.000Z", text: "Old mail" },
    ]);
    const out = await readCrmReplies(t.deps);
    expect(out).toEqual({ mailboxes: 1, recorded: 1 });
    expect(t.store.crmReplies()).toEqual([
      expect.objectContaining({ workspaceId: WS, mailbox: "main", address: ELENA, subject: "Re: Your website", body: "Yes please, Monday works.", at: "2026-12-02T08:00:00.000Z" }),
    ]);
    expect(JSON.stringify(t.store.crmReplies())).not.toContain("Private words");
    // The server was asked only for messages from those two addresses, each since its first email.
    expect(t.imap.asked).toHaveLength(1);
    expect(t.imap.asked[0].wanted).toEqual([
      { address: ELENA, since: "2026-12-01T10:00:00.000Z" },
      { address: TOM, since: "2026-12-02T10:00:00.000Z" },
    ]);
    expect(t.imap.asked[0].login).toMatchObject({ host: "imap.gmail.com", port: 993, secure: true, user: "sam@northwind.example", password: "app-password-1" });
    expect(t.store.readingRows()[0]).toMatchObject({ checked_at: NOW.toISOString(), last_error: null });
  });

  it("keeps the first answer only, however often the mailbox is read", async () => {
    const t = setup([{ from: ELENA, subject: "Re: Your website", at: "2026-12-02T08:00:00.000Z", text: "Yes please." }]);
    await readCrmReplies(t.deps);
    await readCrmReplies(t.deps);
    expect(t.store.crmReplies()).toHaveLength(1);
  });

  it("says in plain words when the mailbox refuses the sign-in, and records nothing", async () => {
    const t = setup([{ from: ELENA, subject: "Re", at: "2026-12-02T08:00:00.000Z", text: "x" }], { refuse: true });
    await readCrmReplies(t.deps);
    expect(t.store.crmReplies()).toHaveLength(0);
    expect(t.store.readingRows()[0].last_error).toBe("The mailbox refused that sign-in for reading replies. Check the user name and password.");
  });

  it("is not tried for a mailbox without reading details", async () => {
    const t = setup([], { reading: false });
    await readCrmReplies(t.deps);
    expect(t.imap.asked).toHaveLength(0);
  });
});

/** A Gmail or Graph mailbox answering the reading requests; everything else goes to the fixture's fake provider. */
function providerMail(t: ReturnType<typeof mailSetup>, answer: (url: URL) => unknown) {
  const urls: URL[] = [];
  const inner = t.deps.fetch;
  t.deps.fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const reading = (url.hostname === "gmail.googleapis.com" && !url.pathname.endsWith("/send")) || (url.hostname === "graph.microsoft.com" && url.pathname === "/v1.0/me/messages");
    if (!reading) return inner(input, init);
    urls.push(url);
    return new Response(JSON.stringify(answer(url)), { status: 200 });
  }) as never;
  return urls;
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

describe("answers in a Google or Microsoft CRM mailbox", () => {
  const readSecrets = { clientSecret: "s", accessToken: "a1", refreshToken: "r1", expires: NOW.getTime() + 3600_000, canRead: true };

  it("are read through Gmail, asking only for mail from the addresses the CRM wrote to", async () => {
    const t = mailSetup();
    t.deps.now = () => NOW;
    await withOAuth(t, { secrets: readSecrets });
    t.store.seedLeadEmail({ workspaceId: WS, mailbox: "oauth", address: ELENA, sentAt: "2026-12-01T10:00:00.000Z" });
    const urls = providerMail(t, (url) =>
      url.pathname.endsWith("/messages")
        ? { messages: [{ id: "m1" }] }
        : {
            id: "m1",
            internalDate: String(Date.parse("2026-12-02T08:00:00Z")),
            payload: {
              headers: [{ name: "From", value: "Elena Rossi <Elena@Northwind.example>" }, { name: "Subject", value: "Re: Your website" }],
              mimeType: "multipart/alternative",
              parts: [{ mimeType: "text/plain", body: { data: b64("Yes please.") } }, { mimeType: "text/html", body: { data: b64("<p>Yes please.</p>") } }],
            },
          },
    );
    expect(await readCrmReplies(t.deps)).toEqual({ mailboxes: 1, recorded: 1 });
    expect(t.store.crmReplies()).toEqual([expect.objectContaining({ mailbox: "oauth", address: ELENA, subject: "Re: Your website", body: "Yes please." })]);
    expect(urls[0].searchParams.get("q")).toBe(`from:${ELENA} after:${Math.floor(Date.parse("2026-12-01T10:00:00Z") / 1000)}`);
  });

  it("are read through Microsoft Graph", async () => {
    const t = mailSetup();
    t.deps.now = () => NOW;
    await withOAuth(t, { provider: "microsoft", secrets: readSecrets });
    t.store.seedLeadEmail({ workspaceId: WS, mailbox: "oauth", address: ELENA, sentAt: "2026-12-01T10:00:00.000Z" });
    const urls = providerMail(t, () => ({
      value: [{ from: { emailAddress: { address: ELENA } }, subject: "Re: Your website", receivedDateTime: "2026-12-02T08:00:00Z", body: { contentType: "text", content: "Monday works." } }],
    }));
    await readCrmReplies(t.deps);
    expect(t.store.crmReplies()).toEqual([expect.objectContaining({ mailbox: "oauth", address: ELENA, body: "Monday works." })]);
    expect(urls[0].searchParams.get("$filter")).toBe(`from/emailAddress/address eq '${ELENA}' and receivedDateTime ge 2026-12-01T10:00:00.000Z`);
  });

  it("are not read through a connection made before reading was allowed: nothing is asked of the provider", async () => {
    const t = mailSetup();
    t.deps.now = () => NOW;
    await withOAuth(t);
    t.store.seedLeadEmail({ workspaceId: WS, mailbox: "oauth", address: ELENA, sentAt: "2026-12-01T10:00:00.000Z" });
    const urls = providerMail(t, () => ({ messages: [] }));
    expect(await readCrmReplies(t.deps)).toEqual({ mailboxes: 0, recorded: 0 });
    expect(urls).toHaveLength(0);
  });
});
