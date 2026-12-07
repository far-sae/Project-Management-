// @vitest-environment node
// CRM Settings -> Email, on the server: the list of the CRM's mailboxes, the
// default one, adding and removing mailboxes, the IMAP details that let the
// CRM read the answers, and the settings (signature, daily limit, hours).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crmEmailAction, type CrmEmailView } from "../../../../api/_signroom/crmEmailActions";
import { DEFAULT_CRM_EMAIL_SETTINGS } from "../../../../api/_signroom/crmEmail";
import { decryptPassword, readKey } from "../../../../api/_signroom/mailbox/crypto";
import type { ImapLogin, ImapReader } from "../../../../api/_signroom/crmImap";
import { KEY, mailboxRow, mailSetup, withOAuth } from "./mailboxFixtures";
import { inWorkspace, OWNER, withMemberRole, WS } from "./helpers";

const MEMBER = inWorkspace({ id: "u-member", email: "dana@northwind.example" });

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => logged.mockRestore());

/** An IMAP server that lets in only the password it is given. */
function fakeImap(password = "app-password-1") {
  const logins: ImapLogin[] = [];
  const reader: ImapReader = {
    async check(login) {
      logins.push(login);
      if (login.password !== password) throw Object.assign(new Error("AUTHENTICATIONFAILED"), { authenticationFailed: true });
    },
    async findReplies() {
      return [];
    },
  };
  return { reader, logins };
}

function setup() {
  const m = mailSetup({ mailbox: mailboxRow({ from_email: "sam@northwind.example", username: "sam@northwind.example" }) });
  withMemberRole(m.store, MEMBER.id);
  const imap = fakeImap();
  m.deps.imap = imap.reader;
  const act = (action: Parameters<typeof crmEmailAction>[2], body: Record<string, unknown> = {}, user = OWNER) => crmEmailAction(m.deps, user, action, body);
  const view = async (user = OWNER) => (await act("view", {}, user)) as CrmEmailView;
  return { ...m, imap, act, view };
}

const NEW_MAILBOX = { provider: "gmail", email: "sales@northwind.example", password: "app-password-1" };

describe("the list of the CRM's mailboxes", () => {
  it("shows the mailbox the workspace already had as the default", async () => {
    const t = setup();
    const v = await t.view();
    expect(v.canChange).toBe(true);
    expect(v.mailboxes).toEqual([expect.objectContaining({ id: "main", kind: "smtp", email: "sam@northwind.example", ready: true, isDefault: true, reading: "off" })]);
    expect(v.settings).toEqual(DEFAULT_CRM_EMAIL_SETTINGS);
  });

  it("can be read by a member, without the reading details, and changed only by an owner or admin", async () => {
    const t = setup();
    const v = await t.view(MEMBER);
    expect(v.canChange).toBe(false);
    expect(v.mailboxes[0]).not.toHaveProperty("imap");
    await expect(t.act("add", NEW_MAILBOX, MEMBER)).rejects.toMatchObject({ status: 403 });
    await expect(t.act("settings", { signature: "Dana" }, MEMBER)).rejects.toMatchObject({ status: 403 });
  });
});

describe("adding a second mailbox", () => {
  it("signs in once to check it, keeps the password encrypted, and lists it", async () => {
    const t = setup();
    const out = (await t.act("add", NEW_MAILBOX)) as { verified: boolean; view: CrmEmailView };
    expect(out.verified).toBe(true);
    expect(t.transport.verified).toBe(1);
    const [row] = t.store.crmMailboxRows();
    expect(row.from_email).toBe("sales@northwind.example");
    expect(row.password_enc).not.toContain("app-password-1");
    expect(decryptPassword(readKey(KEY)!, WS, row.password_enc)).toBe("app-password-1");
    expect(out.view.mailboxes.map((b) => [b.email, b.isDefault])).toEqual([
      ["sam@northwind.example", true],
      ["sales@northwind.example", false],
    ]);
  });

  it("says why when the mailbox refuses the password, and keeps it as not ready", async () => {
    const t = setup();
    t.transport.failVerify = Object.assign(new Error("Invalid login"), { code: "EAUTH", responseCode: 535 });
    const out = (await t.act("add", NEW_MAILBOX)) as { verified: boolean; error: string; view: CrmEmailView };
    expect(out.verified).toBe(false);
    expect(out.error).toMatch(/password/i);
    expect(out.view.mailboxes[1]).toMatchObject({ email: "sales@northwind.example", ready: false });
  });

  it("needs a password", async () => {
    const t = setup();
    await expect(t.act("add", { ...NEW_MAILBOX, password: "" })).rejects.toMatchObject({ status: 400, message: "Enter your password." });
  });
});

describe("the default mailbox", () => {
  it("is the one chosen, and new email goes from it", async () => {
    const t = setup();
    await t.act("add", NEW_MAILBOX);
    const id = t.store.crmMailboxRows()[0].id;
    const v = (await t.act("default", { id })) as CrmEmailView;
    expect(v.mailboxes.find((b) => b.isDefault)?.email).toBe("sales@northwind.example");
    expect((await t.store.getCrmEmailSettings(WS))?.defaultMailbox).toBe(id);
  });

  it("must be a mailbox that can send", async () => {
    const t = setup();
    t.transport.failVerify = Object.assign(new Error("Invalid login"), { code: "EAUTH", responseCode: 535 });
    await t.act("add", NEW_MAILBOX);
    const id = t.store.crmMailboxRows()[0].id;
    await expect(t.act("default", { id })).rejects.toMatchObject({ status: 400, message: "This mailbox can't send yet. Check it first." });
    await expect(t.act("default", { id: "5e000000-0000-4000-8000-000000000009" })).rejects.toMatchObject({ status: 404 });
  });

  it("goes back to the rule of before when the default mailbox is removed", async () => {
    const t = setup();
    await t.act("add", NEW_MAILBOX);
    const id = t.store.crmMailboxRows()[0].id;
    await t.act("default", { id });
    const v = (await t.act("remove", { id })) as CrmEmailView;
    expect(t.store.crmMailboxRows()).toHaveLength(0);
    expect(v.mailboxes).toEqual([expect.objectContaining({ id: "main", isDefault: true })]);
    expect((await t.store.getCrmEmailSettings(WS))?.defaultMailbox).toBeNull();
  });
});

describe("reading the answers", () => {
  it("keeps the IMAP details of an SMTP mailbox after signing in once, with the SMTP password when none is given", async () => {
    const t = setup();
    const v = (await t.act("reading", { id: "main", host: "imap.gmail.com", port: 993 })) as CrmEmailView;
    expect(t.imap.logins).toEqual([expect.objectContaining({ host: "imap.gmail.com", port: 993, secure: true, user: "sam@northwind.example", password: "app-password-1" })]);
    expect(v.mailboxes[0]).toMatchObject({ reading: "on", imap: { host: "imap.gmail.com", port: 993, username: "sam@northwind.example", ownPassword: false } });
    expect(t.store.readingRows()[0].imap_password_enc).toBeNull();
  });

  it("refuses details it cannot sign in with, and keeps nothing", async () => {
    const t = setup();
    await expect(t.act("reading", { id: "main", host: "imap.gmail.com", port: 993, password: "wrong" })).rejects.toMatchObject({
      status: 400,
      message: "The mailbox refused that sign-in for reading replies. Check the user name and password.",
    });
    expect(t.store.readingRows()).toHaveLength(0);
    await expect(t.act("reading", { id: "main", host: "localhost", port: 993 })).rejects.toMatchObject({ status: 400 });
  });

  it("can be switched off", async () => {
    const t = setup();
    await t.act("reading", { id: "main", host: "imap.gmail.com", port: 993 });
    const v = (await t.act("reading", { id: "main", off: true })) as CrmEmailView;
    expect(v.mailboxes[0].reading).toBe("off");
  });

  it("asks a Google or Microsoft connection made before reading was possible to be connected again", async () => {
    const t = setup();
    await withOAuth(t);
    const v = await t.view();
    expect(v.mailboxes.find((b) => b.id === "oauth")).toMatchObject({ kind: "google", ready: true, isDefault: true, reading: "reconnect" });
  });

  it("reads a Google or Microsoft connection that allowed it", async () => {
    const t = setup();
    await withOAuth(t, { secrets: { clientSecret: "s", accessToken: "a1", refreshToken: "r1", expires: Date.now() + 3600_000, canRead: true } });
    const v = await t.view();
    expect(v.mailboxes.find((b) => b.id === "oauth")?.reading).toBe("on");
  });
});

describe("the settings", () => {
  it("are saved by an owner or admin, and read back", async () => {
    const t = setup();
    const v = (await t.act("settings", { signature: "Sam\nNorthwind Studio", dailyLimit: 120, hoursOn: true, timeZone: "Europe/London", days: [1, 2, 3, 4, 5], startHour: 9, endHour: 17 })) as CrmEmailView;
    expect(v.settings).toMatchObject({ signature: "Sam\nNorthwind Studio", dailyLimit: 120, hoursOn: true, startHour: 9, endHour: 17 });
    expect((await t.view(MEMBER)).settings.signature).toBe("Sam\nNorthwind Studio");
  });
});
