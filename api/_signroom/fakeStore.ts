import { createHash, randomUUID } from "node:crypto";
import { AppError, StoreError } from "./errors.js";
import { orgRoleOf, type OrgRole } from "./context.js";
import { TEMPLATE_FILE_LIMIT, UPLOAD_TICKET_MS, type AiUsage, type CrmCompany, type EmailOAuth, type OAuthState, type StoredAgreement, type Store } from "./store.js";
import type { MailboxRow } from "./mailbox/store.js";
import type { CrmEmailSettings, CrmMailboxRow, MailboxReadingRow, MailboxReply } from "./crmEmailStore.js";
import type { Reminder, ReminderDoc, ReminderPlan } from "./reminderStore.js";
import type {
  Agreement,
  AgreementTemplate,
  BillingToken,
  Client,
  ClientProject,
  Delivery,
  GuestSession,
  Invoice,
  InvoiceEvent,
  Job,
  Payment,
  SignSession,
  SignToken,
  TemplateFile,
  UploadTicket,
  Workspace,
} from "./shared/types.js";

/**
 * An in-memory Store for tests. It enforces the same rules as the database:
 * a stale revision changes nothing (null / false), an issued invoice is frozen
 * (only status, sentAt and an empty invoiceHash may move), payments are
 * append-only except the receipt hash going from empty to a value, and each
 * workspace's numbers and receipt numbers are unique. Agreements follow the
 * sr_agreements_guard trigger: append-only events, a once-only sender-signed
 * hash, and a sent or finished agreement that only moves through the allowed
 * fields (same sentences as the database).
 */
export function fakeStore(): Store & {
  dump(): unknown;
  putQuarantine(path: string, bytes: Uint8Array): void;
  quarantinePaths(): string[];
  jobs(): Job[];
  signSessions(): SignSession[];
  blobPaths(): string[];
  evidenceKeys(): Map<string, string>;
  /** Test helper: the sr_ai_usage rows, oldest first. */
  aiUsage(): AiUsage[];
  /** Test helpers: what sr_mailboxes, sr_email_oauth and sr_email_oauth_states hold. */
  mailboxRows(): MailboxRow[];
  seedMailbox(row: MailboxRow): void;
  oauthRows(): EmailOAuth[];
  oauthStates(): OAuthState[];
  /** Test helpers: the CRM's extra mailboxes (sr_crm_mailboxes) and how answers are read (sr_crm_mailbox_reading). */
  crmMailboxRows(): CrmMailboxRow[];
  seedCrmMailbox(row: CrmMailboxRow): void;
  readingRows(): MailboxReadingRow[];
  /** Test helper: a lead email (crm_lead_emails, written by the automation server) sent from a CRM mailbox. */
  seedLeadEmail(e: { workspaceId: string; mailbox: string; address: string; sentAt: string; subject?: string }): void;
  /** Test helper: fixes the time the store stamps on new rows (null: the real clock again). */
  setClock(iso: string | null): void;
  /** Test helpers: the automatic reminders' rows (sr_reminder_plans, sr_reminders), oldest first. */
  reminderPlans(): ReminderPlan[];
  reminderRows(): Reminder[];
  /** Test helper: migration 282 is not run (true): the reminders' tables are not there. */
  setRemindersMissing(missing: boolean): void;
  /** Test helper: migration 289 is not run (true): a sent agreement's deadline cannot change, nor can an expired one open again. */
  setDeadlineChangesMissing(missing: boolean): void;
  /** Test helpers: an address on the organisation's do-not-email list, and a person who asked to be deleted. */
  suppressEmail(workspaceId: string, address: string): void;
  eraseEmail(workspaceId: string, address: string): void;
  /** Test helper: the answers record_crm_mailbox_reply() recorded. */
  crmReplies(): Array<MailboxReply & { id: string }>;
  /** Test helper: a TaskCalendar workspace inside an organisation (made if new). `ownerId` is the organisation's owner_id. */
  seedWorkspace(w: { id: string; organizationId: string; name?: string; ownerId?: string }): void;
  /** Test helper: sets (or replaces) a person's entry in the members list of the organisation that owns the workspace. */
  setOrgMember(workspaceId: string, userId: string, role: OrgRole, status?: string): void;
  /** Test helper: an organisation admin ("Owner") or member ("Member") of the workspace's organisation. */
  addMember(workspaceId: string, userId: string, role: "Owner" | "Member"): void;
  /** Test helper: the owner closes these parts and actions for one person (rows 'off' of org_member_access). */
  closeParts(workspaceId: string, userId: string, keys: string[]): void;
  /** Test helpers: what crm_companies, crm_contacts and crm_deals hold. Seeding an id again replaces that row. */
  seedCompany(c: { id: string; workspaceId: string | null; organizationId?: string; name: string; email?: string; address?: string; city?: string; state?: string; postalCode?: string; country?: string }): void;
  seedContact(c: { companyId: string; firstName: string; lastName?: string; email?: string; created?: string }): void;
  seedDeal(d: { id: string; workspaceId: string | null; companyId?: string | null }): void;
  /** A client service (crm_client_accounts) of a workspace. */
  seedAccount(a: { id: string; workspaceId: string }): void;
} {
  const workspaces = new Map<string, Workspace>();
  /** TaskCalendar's own tables: workspaces, organizations (owner_id and the members list) and the CRM. */
  const tcWorkspaces = new Map<string, { id: string; organizationId: string; name: string }>();
  const orgs = new Map<string, { owner_id: string | null; members: { userId: string; role: string; status?: string }[] }>();
  /** org_member_access rows that say 'off', by organisation and person. */
  const closed = new Map<string, string[]>();
  const companies = new Map<string, { workspaceId: string | null; row: Omit<CrmCompany, "contacts"> }>();
  const contacts: { companyId: string; name: string; email: string; created: string }[] = [];
  const deals = new Map<string, { workspaceId: string | null; companyId: string | null }>();
  const accounts = new Map<string, { workspaceId: string }>();
  const DEAL_RULE = "The linked deal cannot change.";
  const seq = new Map<string, number>();
  const clients = new Map<string, Client>();
  const invoices = new Map<string, Omit<Invoice, "payments" | "events">>();
  const payments = new Map<string, Payment & { invoiceId: string; workspaceId: string }>();
  const events: (InvoiceEvent & { invoiceId: string })[] = [];
  const tokens = new Map<string, BillingToken>();
  const sessions = new Map<string, GuestSession>();
  const deliveries = new Map<string, Delivery>();
  const edits: Array<{ agreementId: string; at: string; actor: string; changed: string[] }> = [];
  const blobs = new Map<string, Uint8Array>();
  /** Oldest first; a re-added hash moves to the end. */
  const templateFiles: (TemplateFile & { sizeBytes: number; scanEngine: string })[] = [];
  const agreements = new Map<string, StoredAgreement>();
  const agreementOrder = new Map<string, number>();
  const agreementTemplates: AgreementTemplate[] = [];
  const signTokens = new Map<string, SignToken>();
  const signSessions = new Map<string, SignSession>();
  const jobs = new Map<string, Job>();
  /** When each job last changed (epoch ms), for purgeJobs. */
  const jobUpdated = new Map<string, number>();
  const evidenceKeys = new Map<string, string>();
  const uploads = new Map<string, UploadTicket>();
  const quarantine = new Map<string, Uint8Array>();
  const aiUsage: AiUsage[] = [];
  const projects = new Map<string, ClientProject>();
  const mailboxes = new Map<string, MailboxRow>();
  const oauth = new Map<string, EmailOAuth>();
  const oauthPending = new Map<string, OAuthState>();
  const crmMailboxes = new Map<string, CrmMailboxRow>();
  const crmSettings = new Map<string, CrmEmailSettings>();
  const reading = new Map<string, MailboxReadingRow>();
  const leadEmails: Array<{ id: string; workspaceId: string; mailbox: string; address: string; sentAt: string; subject: string; repliedAt: string | null }> = [];
  const crmReplies: Array<MailboxReply & { id: string }> = [];
  const reminderPlans: ReminderPlan[] = [];
  const reminders: Reminder[] = [];
  let remindersMissing = false;
  let deadlineChangesMissing = false;
  /** As the database answers before migration 282 is run. */
  const needReminders = () => {
    if (remindersMissing) throw new StoreError("Could not find the table 'public.sr_reminder_plans' in the schema cache");
  };
  const planOf = (doc: ReminderDoc) =>
    reminderPlans.find((p) => ("agreementId" in doc ? p.agreementId === doc.agreementId : p.invoiceId === doc.invoiceId));
  const noEmail = new Map<string, "list" | "erased">();
  const HEX64 = /^[0-9a-f]{64}$/;
  /** The checks sr_mailboxes, sr_email_oauth and sr_email_oauth_states make, so a value the database would refuse fails here too. */
  const checkMailbox = (r: MailboxRow) => {
    const bad = (why: string) => new StoreError(`sr_mailboxes check failed: ${why}`);
    if (!["gmail", "outlook", "ionos", "yahoo", "zoho", "godaddy", "hostinger", "custom"].includes(r.provider)) throw bad("provider");
    if (r.host.length < 1 || r.host.length > 253 || !/^[a-z0-9.-]+$/.test(r.host)) throw bad("host");
    if (![465, 587, 2525].includes(r.port)) throw bad("port");
    if (r.security !== "tls" && r.security !== "starttls") throw bad("security");
    if (r.username.length < 1 || r.username.length > 254) throw bad("username");
    if (r.from_email.length > 254 || !/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(r.from_email)) throw bad("from_email");
    if (!/^v1:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$/.test(r.password_enc)) throw bad("password_enc");
    if (r.last_error !== null && r.last_error.length > 300) throw bad("last_error");
  };
  const checkOAuth = (c: EmailOAuth) => {
    const bad = (why: string) => new StoreError(`sr_email_oauth check failed: ${why}`);
    if (c.revision <= 0) throw bad("revision");
    if (c.provider !== "google" && c.provider !== "microsoft") throw bad("provider");
    if (c.email !== c.email.toLowerCase() || c.email.length < 3 || c.email.length > 254) throw bad("email");
    if (c.clientId.length < 1 || c.clientId.length > 300) throw bad("client_id");
    if (c.provider === "google" ? c.tenant !== "" : !/^[A-Za-z0-9.-]{1,100}$/.test(c.tenant)) throw bad("tenant");
    if (!c.secretsEnc.startsWith("v1:")) throw bad("secrets_enc");
    if (!["configured", "authenticated", "verified", "reconnect"].includes(c.status)) throw bad("status");
    if (c.lastError !== undefined && c.lastError.length > 300) throw bad("last_error");
    if (c.challenge && (!HEX64.test(c.challenge.digest) || c.challenge.attempts < 0 || c.challenge.attempts > 5)) throw bad("challenge");
  };
  const checkState = (st: OAuthState) => {
    const bad = (why: string) => new StoreError(`sr_email_oauth_states check failed: ${why}`);
    if (!HEX64.test(st.digest)) throw bad("digest");
    if (!HEX64.test(st.browserDigest)) throw bad("browser_digest");
    if (!st.verifierEnc.startsWith("v1:")) throw bad("verifier_enc");
    const u = st.redirectUri;
    if (u.length > 300 || !(u.startsWith("https://") || u.startsWith("http://localhost:") || u.startsWith("http://localhost/"))) throw bad("redirect_uri");
  };
  const dropPending = (workspaceId: string) => {
    for (const [k, v] of oauthPending) if (v.workspaceId === workspaceId) oauthPending.delete(k);
  };
  /** Tests may fix the store's clock (setClock); otherwise it is the real one. */
  let clock: string | null = null;
  const now = () => clock ?? new Date().toISOString();
  const clone = <T>(v: T): T => structuredClone(v);
  const DAY_MS = 86_400_000;
  const HOUR_MS = 3_600_000;

  const assemble = (i: Omit<Invoice, "payments" | "events">): Invoice =>
    clone({
      ...i,
      payments: [...payments.values()]
        .filter((p) => p.invoiceId === i.id)
        .map(({ invoiceId: _i, workspaceId: _w, ...p }) => p),
      events: events.filter((e) => e.invoiceId === i.id).map(({ invoiceId: _i, ...e }) => e),
    });

  const FREE_AFTER_DRAFT = new Set(["status", "sentAt", "revision", "updated", "invoiceHash"]);
  function applyPatch(inv: Omit<Invoice, "payments" | "events">, patch: Partial<Invoice>) {
    const changes = Object.entries(patch).filter(
      ([k, v]) => v !== undefined && !["id", "workspaceId", "payments", "events", "revision", "created", "updated"].includes(k),
    );
    // As the database: the deal link is set at insert and never moves, even on a draft.
    if (Object.prototype.hasOwnProperty.call(patch, "dealId") && (patch.dealId ?? null) !== (inv.dealId ?? null)) throw new StoreError(DEAL_RULE);
    if (inv.status !== "Draft") {
      for (const [k, v] of changes) {
        if (k === "invoiceHash") {
          if (inv.invoiceHash && inv.invoiceHash !== v) throw new AppError("An issued invoice cannot be changed.");
        } else if (!FREE_AFTER_DRAFT.has(k) && JSON.stringify((inv as Record<string, unknown>)[k]) !== JSON.stringify(v)) {
          throw new AppError("An issued invoice cannot be changed.");
        }
      }
    }
    Object.assign(inv, Object.fromEntries(changes));
    // An empty billing plan id clears the link, as the store writes NULL.
    if (inv.projectId === "") delete inv.projectId;
  }

  function addPayment(inv: { id: string; workspaceId: string }, p: Payment) {
    if (p.amountMinor <= 0) throw new StoreError("Payment amount must be above zero.");
    for (const q of payments.values())
      if (q.workspaceId === inv.workspaceId && q.receiptNumber === p.receiptNumber)
        throw new StoreError("Receipt number already used.");
    payments.set(p.id, { ...clone(p), invoiceId: inv.id, workspaceId: inv.workspaceId });
  }

  const SENT_FREE = new Set([
    "status", "sentAt", "completedAt", "lastReminderAt", "participants", "senderReleasePending", "senderSignedHash",
    "archivedAt", "trashedAt", "legalHold", "events", "finalSnapshot", "artifacts",
  ]);
  const FINISHED_FREE = new Set(["archivedAt", "trashedAt", "legalHold", "events", "exportedAt", "deletionAt"]);
  /** Migration 289: what may change while awaiting signatures (the deadline too), and when an expired agreement opens again. */
  const AWAITING_FREE = new Set([...SENT_FREE, "deadline"]);
  const REOPEN_FREE = new Set(["status", "deadline", "lastReminderAt", "archivedAt", "trashedAt", "legalHold", "events"]);
  const BLANKABLE = ["senderId", "documentHash", "senderSignedHash", "deadline", "sendKey", "templateVersionId", "archivedAt", "trashedAt", "sentAt", "completedAt", "lastReminderAt", "exportedAt", "deletionAt", "linkOrigin"];
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

  const bump = (inv: Omit<Invoice, "payments" | "events">) => {
    inv.revision += 1;
    inv.updated = now();
  };

  return {
    dump: () => clone({ workspaces: [...workspaces.values()], clients: [...clients.values()], invoices: [...invoices.values()].map(assemble), tokens: [...tokens.values()], sessions: [...sessions.values()], deliveries: [...deliveries.values()] }),

    async workspaceAccess(workspaceId, userId) {
      const w = tcWorkspaces.get(workspaceId.toLowerCase());
      const org = w && orgs.get(w.organizationId);
      const role = org ? orgRoleOf(org, userId) : null;
      return w && role ? { workspaceId: w.id, name: w.name, role } : null;
    },
    async closedParts(workspaceId, userId) {
      const w = tcWorkspaces.get(workspaceId.toLowerCase());
      const org = w && orgs.get(w.organizationId);
      if (!w || !org || org.owner_id === userId) return [];
      return [...(closed.get(`${w.organizationId}:${userId}`) ?? [])];
    },
    async ensureWorkspace(workspaceId, name, userId) {
      const existing = workspaces.get(workspaceId);
      if (existing) return clone(existing);
      const w: Workspace = { id: workspaceId, owner: userId, name, replyTo: "", retentionDays: 2555, suspended: false, created: now() };
      workspaces.set(w.id, w);
      return clone(w);
    },

    async getWorkspace(id) {
      const w = workspaces.get(id);
      return w ? clone(w) : null;
    },
    async updateWorkspace(id, patch) {
      const w = workspaces.get(id);
      if (!w) throw new AppError("Workspace not found.", 404);
      Object.assign(w, clone(patch), { id: w.id, owner: w.owner });
      return clone(w);
    },

    async listClients(workspaceId, includeArchived) {
      return [...clients.values()].filter((c) => c.workspaceId === workspaceId && (includeArchived || !c.archived)).map(clone);
    },
    async getClient(workspaceId, id) {
      const c = clients.get(id.toLowerCase());
      return c && c.workspaceId === workspaceId ? clone(c) : null;
    },
    async insertClient(c) {
      // unique (workspace, CRM company): the row that is already there is returned.
      if (c.crmCompanyId)
        for (const x of clients.values()) if (x.workspaceId === c.workspaceId && x.crmCompanyId === c.crmCompanyId) return clone(x);
      const out: Client = { ...clone(c), crmCompanyId: c.crmCompanyId ?? null, id: randomUUID(), created: now() };
      clients.set(out.id, out);
      return clone(out);
    },
    async updateClient(workspaceId, id, patch) {
      const c = clients.get(id);
      if (!c || c.workspaceId !== workspaceId) throw new AppError("Client not found.", 404);
      Object.assign(c, clone(patch), { id: c.id, workspaceId: c.workspaceId, crmCompanyId: c.crmCompanyId ?? null });
      return clone(c);
    },
    async getClientByCompany(workspaceId, companyId) {
      for (const c of clients.values()) if (c.workspaceId === workspaceId && c.crmCompanyId === companyId) return clone(c);
      return null;
    },
    async clientHasDocuments(workspaceId, clientId) {
      if ([...invoices.values()].some((i) => i.workspaceId === workspaceId && i.clientId === clientId && i.status !== "Draft")) return true;
      return [...agreements.values()].some((a) => a.workspaceId === workspaceId && a.clientId === clientId && a.status !== "Draft");
    },
    async crmCompany(workspaceId, companyId) {
      const c = companies.get(companyId);
      if (!c || c.workspaceId !== workspaceId) return null;
      const mine = contacts
        .filter((x) => x.companyId === companyId && x.email)
        .sort((a, b) => a.created.localeCompare(b.created))
        .map(({ name, email }) => ({ name, email }));
      return clone({ ...c.row, contacts: mine });
    },
    async crmDeal(workspaceId, dealId) {
      const d = deals.get(dealId);
      return d && d.workspaceId === workspaceId ? { id: dealId, companyId: d.companyId } : null;
    },
    async crmAccount(workspaceId, accountId) {
      const a = accounts.get(accountId);
      return a && a.workspaceId === workspaceId ? { id: accountId } : null;
    },

    async setClientAccount(workspaceId, clientId, revision, account) {
      const c = clients.get(clientId);
      if (!c || c.workspaceId !== workspaceId || c.archived || (c.account?.revision ?? 0) !== revision) return null;
      c.account = clone(account);
      return clone(c.account);
    },

    async listInvoices(workspaceId, filter = {}) {
      return [...invoices.values()]
        .filter((i) => i.workspaceId === workspaceId)
        .filter((i) => filter.clientId === undefined || i.clientId === filter.clientId)
        .filter((i) => filter.dealId === undefined || i.dealId === filter.dealId)
        .map(assemble)
        .reverse();
    },
    async getInvoice(workspaceId, id) {
      const i = invoices.get(id);
      return i && i.workspaceId === workspaceId ? assemble(i) : null;
    },
    async deleteInvoice(workspaceId, id) {
      const inv = invoices.get(id);
      if (!inv || inv.workspaceId !== workspaceId) return false;
      invoices.delete(id);
      for (const [k, x] of [...payments]) if (x.invoiceId === id) payments.delete(k);
      for (let n = events.length - 1; n >= 0; n -= 1) if (events[n].invoiceId === id) events.splice(n, 1);
      for (const [k, t] of [...tokens]) if (t.invoiceId === id) tokens.delete(k);
      for (const [k, s] of [...sessions]) if (s.invoiceId === id) sessions.delete(k);
      for (const [k, d] of [...deliveries]) if (d.invoiceId === id) deliveries.delete(k);
      return true;
    },
    async takeInvoiceNumber(workspaceId, year) {
      if (!workspaces.has(workspaceId)) throw new StoreError("Workspace not found.");
      const n = seq.get(workspaceId) ?? 1;
      seq.set(workspaceId, n + 1);
      return `INV-${year}-${String(n).padStart(5, "0")}`;
    },
    async insertInvoice(i, event) {
      if (i.number)
        for (const x of invoices.values())
          if (x.workspaceId === i.workspaceId && x.number === i.number) throw new StoreError("Invoice number already used.");
      const t = now();
      const row = { ...clone(i), dealId: i.dealId || null, id: randomUUID(), revision: 1, created: t, updated: t };
      invoices.set(row.id, row);
      events.push({ ...clone(event), invoiceId: row.id });
      return assemble(row);
    },
    async updateDraft(workspaceId, id, revision, patch, event) {
      const inv = invoices.get(id);
      if (!inv || inv.workspaceId !== workspaceId || inv.revision !== revision || inv.status !== "Draft") return null;
      applyPatch(inv, { ...clone(patch), status: undefined });
      bump(inv);
      events.push({ ...clone(event), invoiceId: id });
      return assemble(inv);
    },
    async issueInvoice(id, revision, patch, payment, evs) {
      const inv = invoices.get(id);
      if (!inv || inv.revision !== revision) return false;
      // Validate everything first so a refusal writes nothing, as in the transaction.
      const draftCopy = { ...inv };
      applyPatch(draftCopy, clone(patch));
      if (patch.number)
        for (const x of invoices.values())
          if (x.id !== id && x.workspaceId === inv.workspaceId && x.number === patch.number)
            throw new StoreError("Invoice number already used.");
      if (payment) {
        if (payment.amountMinor <= 0) throw new StoreError("Payment amount must be above zero.");
        for (const q of payments.values())
          if (q.workspaceId === inv.workspaceId && q.receiptNumber === payment.receiptNumber)
            throw new StoreError("Receipt number already used.");
      }
      Object.assign(inv, draftCopy);
      bump(inv);
      if (payment) addPayment(inv, payment);
      for (const e of evs) events.push({ ...clone(e), invoiceId: id });
      return true;
    },
    async recordPayment(id, revision, payment, status, event) {
      const inv = invoices.get(id);
      if (!inv || inv.revision !== revision) return false;
      addPayment(inv, payment);
      applyPatch(inv, { status });
      bump(inv);
      events.push({ ...clone(event), invoiceId: id });
      return true;
    },
    async setInvoiceState(workspaceId, id, revision, patch, event) {
      const inv = invoices.get(id);
      if (!inv || inv.workspaceId !== workspaceId || inv.revision !== revision) return null;
      applyPatch(inv, clone(patch));
      bump(inv);
      events.push({ ...clone(event), invoiceId: id });
      return assemble(inv);
    },
    async changeDueDate(workspaceId, id, revision, patch, evs) {
      const inv = invoices.get(id);
      if (!inv || inv.workspaceId !== workspaceId || inv.revision !== revision || inv.status !== "Issued") return null;
      // As migration 290's rule: only while no payment is recorded, and never before the invoice date.
      if ([...payments.values()].some((p) => p.invoiceId === id)) throw new AppError("An issued invoice cannot be changed.");
      if (!patch.invoiceHash || patch.dueDate < inv.issueDate) throw new AppError("An issued invoice cannot be changed.");
      inv.dueDate = patch.dueDate;
      inv.invoiceHash = patch.invoiceHash;
      bump(inv);
      for (const e of evs) events.push({ ...clone(e), invoiceId: id });
      return assemble(inv);
    },
    async setReceiptHash(paymentId, hash) {
      const p = payments.get(paymentId);
      if (!p || p.receiptHash) return false;
      p.receiptHash = hash;
      return true;
    },
    async setInvoiceHash(invoiceId, hash) {
      const inv = invoices.get(invoiceId);
      if (!inv || inv.invoiceHash) return false;
      inv.invoiceHash = hash;
      return true;
    },

    async insertToken(t) {
      const out: BillingToken = { ...clone(t), id: randomUUID() };
      for (const x of tokens.values()) if (x.digest === out.digest) throw new StoreError("Duplicate token.");
      tokens.set(out.id, out);
      return clone(out);
    },
    async findToken(digest) {
      for (const t of tokens.values()) if (t.digest === digest) return clone(t);
      return null;
    },
    async getToken(id) {
      const t = tokens.get(id);
      return t ? clone(t) : null;
    },
    async updateTokenIf(id, expected, patch) {
      const t = tokens.get(id);
      if (!t || t.attempts !== expected.attempts || t.codeSends !== expected.codeSends) return false;
      Object.assign(t, clone(patch), { id: t.id });
      return true;
    },
    async updateToken(id, patch) {
      const t = tokens.get(id);
      if (t) Object.assign(t, clone(patch), { id: t.id });
    },
    async revokeInvoiceTokens(invoiceId) {
      for (const t of tokens.values()) if (t.invoiceId === invoiceId) t.revoked = true;
    },
    async insertSession(s) {
      sessions.set(s.digest, clone(s));
    },
    async findSession(digest) {
      const s = sessions.get(digest);
      return s ? clone(s) : null;
    },

    async insertDelivery(d) {
      const out: Delivery = { ...clone(d), id: randomUUID(), created: now() };
      deliveries.set(out.id, out);
      return clone(out);
    },
    async finishDelivery(id, status, error) {
      const d = deliveries.get(id);
      if (!d) return;
      d.status = status;
      if (error) d.error = error;
      else delete d.error;
    },
    async holdJobDelivery(jobId, error) {
      let found = false;
      for (const d of deliveries.values())
        if (d.jobId === jobId) {
          d.status = "failed";
          d.error = error;
          found = true;
        }
      return found;
    },
    async listDeliveries(workspaceId, limit) {
      return [...deliveries.values()].filter((d) => d.workspaceId === workspaceId).reverse().slice(0, limit).map(clone);
    },

    async listAgreements(workspaceId, senderId, filter = {}) {
      return [...agreements.values()]
        .filter((a) => a.workspaceId === workspaceId && (senderId === null || a.senderId === senderId))
        .filter((a) => filter.clientId === undefined || a.clientId === filter.clientId)
        .filter((a) => filter.dealId === undefined || a.dealId === filter.dealId)
        .sort((a, b) => b.updated.localeCompare(a.updated) || agreementOrder.get(b.id)! - agreementOrder.get(a.id)!)
        .map((a) => {
          const { content: _c, events: _e, branding: _b, frozen: _f, fields: _fl, rowVersion: _rv, ...summary } = clone(a);
          return summary;
        });
    },
    async getAgreement(workspaceId, id) {
      const a = agreements.get(id);
      return a && a.workspaceId === workspaceId ? clone(a) : null;
    },
    async insertAgreement(a) {
      const t = now();
      const row: StoredAgreement = { ...clone(a), dealId: a.dealId || null, id: randomUUID(), created: t, updated: t, rowVersion: 1 };
      for (const k of BLANKABLE) if ((row as Record<string, unknown>)[k] === "" && k !== "deadline" && k !== "senderId") delete (row as Record<string, unknown>)[k];
      agreements.set(row.id, row);
      agreementOrder.set(row.id, agreementOrder.size);
      return clone(row);
    },
    async updateAgreement(workspaceId, id, rowVersion, patch) {
      const cur = agreements.get(id);
      if (!cur || cur.workspaceId !== workspaceId || cur.rowVersion !== rowVersion) return null;
      const changes = Object.entries(clone(patch)).filter(([, v]) => v !== undefined);
      const next: Record<string, unknown> = { ...cur };
      for (const [k, v] of changes) {
        if (v === "" && BLANKABLE.includes(k)) {
          if (k === "deadline" || k === "senderId") next[k] = "";
          else delete next[k];
        } else next[k] = v;
      }
      // Same checks, same order, same sentences as sr_agreements_guard.
      if (Object.prototype.hasOwnProperty.call(patch, "dealId") && ((patch as { dealId?: unknown }).dealId ?? null) !== (cur.dealId ?? null)) throw new StoreError(DEAL_RULE);
      const oldEvents = cur.events ?? [];
      const newEvents = (next.events as Agreement["events"]) ?? [];
      if (newEvents.length < oldEvents.length || oldEvents.some((e, i) => !same(e, newEvents[i])))
        throw new StoreError("Evidence history is append-only.");
      if (cur.senderSignedHash && next.senderSignedHash !== cur.senderSignedHash)
        throw new StoreError("Sender-signed document is immutable.");
      if (cur.artifacts && !same(next.artifacts, cur.artifacts)) throw new StoreError("Completed artifacts are immutable.");
      if (cur.finalSnapshot && !same(next.finalSnapshot, cur.finalSnapshot)) throw new StoreError("The final evidence snapshot is immutable.");
      if (cur.status !== "Draft") {
        // Migration 289: an agreement awaiting signatures may get a new deadline, and an expired one may open again with one.
        const reopens = !deadlineChangesMissing && cur.status === "Expired" && next.status === "Awaiting signatures";
        if (reopens && !(typeof next.deadline === "string" && next.deadline >= new Date().toISOString().slice(0, 10)))
          throw new StoreError("An agreement opens again only with a deadline of today or later.");
        const free = reopens
          ? REOPEN_FREE
          : cur.status === "Awaiting signatures" && !deadlineChangesMissing
            ? AWAITING_FREE
            : cur.status === "Awaiting signatures" || cur.status === "Finalising"
              ? SENT_FREE
              : FINISHED_FREE;
        for (const k of new Set([...Object.keys(next), ...Object.keys(cur)]))
          if (!free.has(k) && k !== "rowVersion" && k !== "updated" && !same(next[k], (cur as Record<string, unknown>)[k]))
            throw new StoreError("Sent and finished agreements cannot change.");
      }
      Object.assign(cur, next, { id: cur.id, workspaceId: cur.workspaceId, rowVersion: cur.rowVersion + 1, updated: now() });
      for (const k of BLANKABLE) if (!(k in next)) delete (cur as Record<string, unknown>)[k];
      return clone(cur);
    },
    async countDrafts(workspaceId) {
      return [...agreements.values()].filter((a) => a.workspaceId === workspaceId && a.status === "Draft" && !a.trashedAt).length;
    },
    async listAgreementTemplates(workspaceId) {
      return agreementTemplates
        .filter((t) => t.workspaceId === workspaceId)
        .map((t) => ({ id: t.id, name: t.name, type: t.type, version: t.version, created: t.created }))
        .reverse();
    },
    async getAgreementTemplate(workspaceId, id) {
      const t = agreementTemplates.find((x) => x.id === id && x.workspaceId === workspaceId);
      return t ? clone(t) : null;
    },
    async insertAgreementTemplate(t) {
      const top = Math.max(0, ...agreementTemplates.filter((x) => x.workspaceId === t.workspaceId && x.name === t.name).map((x) => x.version));
      const out: AgreementTemplate = { ...clone(t), id: randomUUID(), version: top + 1, created: now() };
      agreementTemplates.push(out);
      return clone(out);
    },
    async insertSignToken(t) {
      const out: SignToken = { ...clone(t), id: randomUUID(), attempts: 0, codeSends: 0 };
      for (const x of signTokens.values()) if (x.digest === out.digest) throw new StoreError("Duplicate token.");
      signTokens.set(out.id, out);
      return clone(out);
    },
    async revokeSignTokens(agreementId, participantId, purpose) {
      for (const t of signTokens.values())
        if (t.agreementId === agreementId && (participantId === undefined || t.participantId === participantId) && (purpose === undefined || t.purpose === purpose))
          t.revoked = true;
    },
    async findSignToken(digest) {
      for (const t of signTokens.values()) if (t.digest === digest) return clone(t);
      return null;
    },
    async getSignToken(id) {
      const t = signTokens.get(id);
      return t ? clone(t) : null;
    },
    async updateSignTokenIf(id, expected, patch) {
      const t = signTokens.get(id);
      if (!t || t.attempts !== expected.attempts || t.codeSends !== expected.codeSends) return false;
      Object.assign(t, clone(patch), { id: t.id });
      return true;
    },
    async updateSignToken(id, patch) {
      const t = signTokens.get(id);
      if (t) Object.assign(t, clone(patch), { id: t.id });
    },
    async insertSignSession(s) {
      signSessions.set(s.digest, clone(s));
    },
    async findSignSession(digest) {
      const s = signSessions.get(digest);
      return s ? clone(s) : null;
    },
    async deleteSignSessions(before) {
      for (const [d, s] of [...signSessions]) if (s.expires < before) signSessions.delete(d);
    },

    async insertJob(j) {
      for (const x of jobs.values()) if (x.dedupe === j.dedupe) return clone(x);
      const out: Job = {
        id: randomUUID(),
        workspaceId: j.workspaceId,
        ...(j.agreementId !== undefined ? { agreementId: j.agreementId } : {}),
        ...(j.participantId !== undefined ? { participantId: j.participantId } : {}),
        kind: j.kind,
        purpose: j.purpose,
        dedupe: j.dedupe,
        status: "queued",
        attempts: 0,
        available: j.available ?? Date.now(),
        payload: j.payload,
        manualReview: false,
        created: now(),
      };
      jobs.set(out.id, out);
      jobUpdated.set(out.id, Date.now());
      return clone(out);
    },
    async claimJobs(limit, leaseSeconds, ids) {
      const t = Date.now();
      const due = [...jobs.values()]
        .filter((j) => (j.status === "queued" && j.available <= t) || (j.status === "working" && (j.leaseUntil ?? 0) < t))
        .filter((j) => !ids || ids.includes(j.id))
        .sort((a, b) => a.available - b.available || a.created.localeCompare(b.created))
        .slice(0, limit);
      for (const j of due) {
        j.status = "working";
        j.attempts += 1;
        j.leaseUntil = t + leaseSeconds * 1000;
        jobUpdated.set(j.id, t);
      }
      return due.map(clone);
    },
    async getJob(id) {
      const j = jobs.get(id);
      return j ? clone(j) : null;
    },
    async updateJob(id, patch) {
      const j = jobs.get(id);
      if (!j) return;
      const { error, ...rest } = clone(patch);
      Object.assign(j, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
      if (error !== undefined) {
        if (error === "") delete j.error;
        else j.error = error;
      }
      jobUpdated.set(id, Date.now());
    },
    async requeueJob(id, from, opts = {}) {
      const j = jobs.get(id);
      if (!j || j.status !== from) return false;
      j.status = "queued";
      j.available = Date.now();
      delete j.error;
      if (opts.resetAttempts) j.attempts = 0;
      jobUpdated.set(id, Date.now());
      return true;
    },
    async markLiveAttempt(id) {
      const j = jobs.get(id);
      if (!j || j.liveAttemptedAt) return false;
      j.liveAttemptedAt = now();
      j.manualReview = true;
      jobUpdated.set(id, Date.now());
      return true;
    },
    async clearJobPayloads(agreementId, exceptId) {
      for (const j of jobs.values())
        if (j.agreementId === agreementId && j.id !== exceptId) {
          j.payload = "";
          if (j.status === "queued") j.status = "suppressed";
          jobUpdated.set(j.id, Date.now());
        }
    },
    async purgeJobs(before) {
      const cutoff = Date.parse(before);
      for (const [id, j] of [...jobs]) if ((j.status === "done" || j.status === "suppressed") && (jobUpdated.get(id) ?? 0) < cutoff) jobs.delete(id);
    },

    async getAgreementById(id) {
      const a = agreements.get(id);
      return a ? clone(a) : null;
    },
    // The lists follow sr_agreements_due, sr_deletions_due, sr_finalising_stranded and sr_completion_mail_refused.
    async listDueAgreements(limit) {
      const t = Date.now();
      const reminderAt = (a: StoredAgreement) =>
        !a.senderReleasePending && a.reminderDays > 0 ? Date.parse(a.lastReminderAt || a.sentAt || "") + a.reminderDays * DAY_MS : NaN;
      const deadlineAt = (a: StoredAgreement) => (a.deadline ? Date.parse(a.deadline + "T00:00:00Z") + DAY_MS : NaN);
      const noticeQueued = (a: StoredAgreement) => a.events.some((e) => e.type === "Expiry notification queued");
      const dueAt = (a: StoredAgreement) =>
        Math.min(...[a.status === "Expired" ? Date.parse(a.updated) : NaN, deadlineAt(a), reminderAt(a)].filter((x) => !Number.isNaN(x)));
      return [...agreements.values()]
        .filter(
          (a) =>
            (a.status === "Awaiting signatures" && (deadlineAt(a) <= t || reminderAt(a) < t)) || (a.status === "Expired" && !noticeQueued(a)),
        )
        .sort((a, b) => dueAt(a) - dueAt(b) || agreementOrder.get(a.id)! - agreementOrder.get(b.id)!)
        .slice(0, limit)
        .map(clone);
    },
    async listDeletionsDue(limit) {
      const t = Date.now();
      const busy = (id: string) => [...jobs.values()].some((j) => j.dedupe === "delete:" + id && j.status !== "suppressed");
      return [...agreements.values()]
        .filter(
          (a) =>
            a.deletionAt &&
            Date.parse(a.deletionAt) <= t &&
            !a.legalHold &&
            a.status !== "Awaiting signatures" &&
            a.status !== "Finalising" &&
            !busy(a.id),
        )
        .sort((a, b) => Date.parse(a.deletionAt!) - Date.parse(b.deletionAt!) || agreementOrder.get(a.id)! - agreementOrder.get(b.id)!)
        .slice(0, limit)
        .map(clone);
    },
    async listStrandedFinalising(limit) {
      const t = Date.now();
      const wait = (j: Job) => Math.min(24 * HOUR_MS, HOUR_MS * 2 ** Math.max(j.attempts - 5, 0));
      const covered = (id: string) =>
        [...jobs.values()].some((j) => j.dedupe === "finalise:" + id && (j.status !== "failed" || (jobUpdated.get(j.id) ?? 0) > t - wait(j)));
      return [...agreements.values()]
        .filter((a) => a.status === "Finalising" && !covered(a.id))
        .sort((a, b) => a.updated.localeCompare(b.updated) || agreementOrder.get(a.id)! - agreementOrder.get(b.id)!)
        .slice(0, limit)
        .map(clone);
    },
    async listRefusedCompletionMail(limit) {
      const t = Date.now();
      return [...jobs.values()]
        .filter(
          (j) =>
            j.kind === "mail" &&
            j.purpose === "completion" &&
            j.status === "failed" &&
            !j.manualReview &&
            !j.liveAttemptedAt &&
            j.payload !== "" &&
            j.attempts < 12 &&
            (jobUpdated.get(j.id) ?? 0) <= t - DAY_MS,
        )
        .sort((a, b) => (jobUpdated.get(a.id) ?? 0) - (jobUpdated.get(b.id) ?? 0) || a.id.localeCompare(b.id))
        .slice(0, limit)
        .map(clone);
    },
    async deleteAgreement(workspaceId, id) {
      const a = agreements.get(id);
      if (!a || a.workspaceId !== workspaceId) return false;
      if (!a.deletionAt || Date.parse(a.deletionAt) > Date.now() || a.legalHold || a.status === "Awaiting signatures" || a.status === "Finalising") return false;
      agreements.delete(id);
      for (const [k, t] of [...signTokens]) if (t.agreementId === id) signTokens.delete(k);
      for (const [k, s] of [...signSessions]) if (s.agreementId === id) signSessions.delete(k);
      for (const [k, d] of [...deliveries]) if (d.agreementId === id) deliveries.delete(k);
      for (const [k, u] of [...uploads]) if (u.agreementId === id) uploads.delete(k);
      return true;
    },
    async blobInUse(workspaceId, hash) {
      for (const a of agreements.values()) {
        if (a.workspaceId !== workspaceId) continue;
        if (a.documentHash === hash || a.senderSignedHash === hash || a.frozen?.sourceHash === hash) return true;
        if (a.artifacts && Object.values(a.artifacts).includes(hash)) return true;
      }
      if (agreementTemplates.some((t) => t.workspaceId === workspaceId && t.documentHash === hash)) return true;
      if ([...invoices.values()].some((i) => i.workspaceId === workspaceId && i.invoiceHash === hash)) return true;
      if ([...payments.values()].some((p) => p.workspaceId === workspaceId && p.receiptHash === hash)) return true;
      return templateFiles.some((f) => f.workspaceId === workspaceId && f.hash === hash);
    },
    async removeBlob(workspaceId, hash) {
      blobs.delete(`${workspaceId}/${hash}`);
    },
    async registerEvidenceKey(keyId, publicKeyPem) {
      const have = evidenceKeys.get(keyId);
      if (have === undefined) evidenceKeys.set(keyId, publicKeyPem);
      else if (have !== publicKeyPem) throw new StoreError(`Evidence key ${keyId} does not match its recorded public key.`);
    },
    jobs: () => [...jobs.values()].map(clone),
    signSessions: () => [...signSessions.values()].map(clone),
    blobPaths: () => [...blobs.keys()],
    evidenceKeys: () => new Map(evidenceKeys),
    aiUsage: () => aiUsage.map(clone),
    async insertAiUsage(u) {
      aiUsage.push(clone(u));
    },
    async getMailbox(workspaceId) {
      const r = mailboxes.get(workspaceId);
      return r ? clone(r) : null;
    },
    async upsertMailbox(row) {
      const { updated_at: _updated, ...r } = row;
      checkMailbox(r);
      mailboxes.set(r.workspace_id, clone(r));
    },
    async markMailbox(checked, patch) {
      const r = mailboxes.get(checked.workspace_id);
      const keys = ["provider", "host", "port", "security", "username", "from_email", "password_enc"] as const;
      if (!r || keys.some((k) => r[k] !== checked[k])) return false;
      const next = { ...r, ...patch };
      checkMailbox(next);
      mailboxes.set(r.workspace_id, next);
      return true;
    },
    async deleteMailbox(workspaceId) {
      mailboxes.delete(workspaceId);
    },
    mailboxRows: () => [...mailboxes.values()].map((r) => clone(r)),

    async listCrmMailboxes(workspaceId) {
      return [...crmMailboxes.values()].filter((r) => r.workspace_id === workspaceId).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(clone);
    },
    async insertCrmMailbox(row) {
      const { updated_at: _updated, ...r } = row;
      checkMailbox(r);
      crmMailboxes.set(r.id, clone(r));
    },
    async markCrmMailbox(checked, patch) {
      const r = crmMailboxes.get(checked.id);
      if (!r || r.workspace_id !== checked.workspace_id || r.password_enc !== checked.password_enc) return false;
      const next = { ...r, ...patch };
      checkMailbox(next);
      crmMailboxes.set(r.id, next);
      return true;
    },
    async deleteCrmMailbox(workspaceId, id) {
      const r = crmMailboxes.get(id);
      if (r && r.workspace_id === workspaceId) crmMailboxes.delete(id);
    },
    crmMailboxRows: () => [...crmMailboxes.values()].map(clone),
    seedCrmMailbox(row) {
      checkMailbox(row);
      crmMailboxes.set(row.id, clone(row));
    },
    async getCrmEmailSettings(workspaceId) {
      const s = crmSettings.get(workspaceId);
      return s ? clone(s) : null;
    },
    async saveCrmEmailSettings(workspaceId, settings) {
      crmSettings.set(workspaceId, clone(settings));
    },
    async listMailboxReading(workspaceId) {
      return [...reading.values()].filter((r) => r.workspace_id === workspaceId).map(clone);
    },
    async saveMailboxReading(row) {
      reading.set(`${row.workspace_id}|${row.mailbox}`, clone(row));
    },
    async markMailboxReading(workspaceId, mailbox, patch) {
      const key = `${workspaceId}|${mailbox}`;
      const old = reading.get(key) ?? { workspace_id: workspaceId, mailbox, imap_host: null, imap_port: null, imap_username: null, imap_password_enc: null, checked_at: null, last_error: null };
      reading.set(key, { ...old, ...patch });
    },
    async deleteMailboxReading(workspaceId, mailbox) {
      reading.delete(`${workspaceId}|${mailbox}`);
    },
    readingRows: () => [...reading.values()].map(clone),
    async countCrmSends(workspaceId, purposes, since) {
      return [...deliveries.values()].filter((d) => d.workspaceId === workspaceId && purposes.includes(d.purpose ?? "") && d.status !== "failed" && d.created >= since).length;
    },
    async crmReadTargets(since) {
      const seen = new Map<string, { workspaceId: string; mailbox: string }>();
      for (const e of leadEmails) if (!e.repliedAt && e.sentAt >= since) seen.set(`${e.workspaceId}|${e.mailbox}`, { workspaceId: e.workspaceId, mailbox: e.mailbox });
      return [...seen.values()];
    },
    async openLeadEmails(workspaceId, mailbox, since, limit) {
      const first = new Map<string, string>();
      for (const e of [...leadEmails].sort((a, b) => a.sentAt.localeCompare(b.sentAt)))
        if (e.workspaceId === workspaceId && e.mailbox === mailbox && !e.repliedAt && e.sentAt >= since && !first.has(e.address)) first.set(e.address, e.sentAt);
      return [...first.entries()].slice(0, limit).map(([address, sentAt]) => ({ address, sentAt }));
    },
    async recordCrmMailboxReply(r) {
      // As record_crm_mailbox_reply(): the newest lead email of that workspace to that address, from that mailbox, sent before the answer; the first answer wins.
      const e = leadEmails
        .filter((x) => x.workspaceId === r.workspaceId && x.mailbox === r.mailbox && x.address === r.address.trim().toLowerCase() && x.sentAt <= r.at)
        .sort((a, b) => b.sentAt.localeCompare(a.sentAt))[0];
      if (!e || e.repliedAt) return null;
      e.repliedAt = r.at;
      const id = randomUUID();
      crmReplies.push({ ...clone(r), address: r.address.trim().toLowerCase(), id });
      return id;
    },
    seedLeadEmail(e) {
      leadEmails.push({ id: randomUUID(), workspaceId: e.workspaceId, mailbox: e.mailbox, address: e.address.toLowerCase(), sentAt: e.sentAt, subject: e.subject ?? "", repliedAt: null });
    },
    crmReplies: () => crmReplies.map(clone),

    async getReminderPlan(doc) {
      needReminders();
      const p = planOf(doc);
      return p ? clone(p) : null;
    },
    async saveReminderPlan(plan) {
      needReminders();
      const doc: ReminderDoc = plan.agreementId ? { agreementId: plan.agreementId } : { invoiceId: plan.invoiceId ?? "" };
      const found = planOf(doc);
      if (found) {
        Object.assign(found, clone(plan), { id: found.id, updated: now() });
        return clone(found);
      }
      const made: ReminderPlan = { ...clone(plan), id: randomUUID(), updated: now() };
      reminderPlans.push(made);
      return clone(made);
    },
    async stopReminderPlan(doc, by) {
      needReminders();
      const p = planOf(doc);
      if (!p) return false;
      Object.assign(p, { active: false, changedBy: by, updated: now() });
      return true;
    },
    async listReminderPlansDue(from, to, limit) {
      needReminders();
      return reminderPlans
        .filter((p) => p.active && !!p.dueDate && p.dueDate >= from && p.dueDate <= to)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, limit)
        .map(clone);
    },
    async listReminders(planIds) {
      needReminders();
      return reminders.filter((r) => planIds.includes(r.planId)).map(clone);
    },
    async listQueuedReminders(limit) {
      needReminders();
      return reminders.filter((r) => r.status === "queued").slice(0, limit).map(clone);
    },
    async claimReminder(r) {
      needReminders();
      // As the database: (plan, kind, person) is unique.
      if (reminders.some((x) => x.planId === r.planId && x.kind === r.kind && x.recipientKey === r.recipientKey)) return null;
      const made: Reminder = { ...clone(r), id: randomUUID(), status: "sending", retry: false, attempts: 1, claimedAt: now() };
      reminders.push(made);
      return clone(made);
    },
    async retryReminder(id, attempts) {
      needReminders();
      const r = reminders.find((x) => x.id === id);
      if (!r || r.status !== "failed" || !r.retry || r.attempts !== attempts) return false;
      Object.assign(r, { status: "sending", retry: false, attempts: attempts + 1, claimedAt: now() });
      delete r.reason;
      return true;
    },
    async settleReminder(id, from, patch) {
      needReminders();
      const r = reminders.find((x) => x.id === id);
      if (!r || r.status !== from) return false;
      const { reason, ...rest } = patch;
      Object.assign(r, clone(rest));
      if (reason === null) delete r.reason;
      else if (reason !== undefined) r.reason = reason;
      return true;
    },
    async remindersReady() {
      return !remindersMissing;
    },
    async noEmailReason(workspaceId, address) {
      const w = tcWorkspaces.get(workspaceId.toLowerCase());
      return (w && noEmail.get(`${w.organizationId}|${address.trim().toLowerCase()}`)) || null;
    },
    reminderPlans: () => reminderPlans.map(clone),
    reminderRows: () => reminders.map(clone),
    setRemindersMissing(missing) {
      remindersMissing = missing;
    },
    setDeadlineChangesMissing(missing) {
      deadlineChangesMissing = missing;
    },
    suppressEmail(workspaceId, address) {
      const w = tcWorkspaces.get(workspaceId.toLowerCase());
      if (w) noEmail.set(`${w.organizationId}|${address.trim().toLowerCase()}`, "list");
    },
    eraseEmail(workspaceId, address) {
      const w = tcWorkspaces.get(workspaceId.toLowerCase());
      if (w) noEmail.set(`${w.organizationId}|${address.trim().toLowerCase()}`, "erased");
    },
    setClock(iso) {
      clock = iso;
    },
    seedMailbox(row) {
      checkMailbox(row);
      mailboxes.set(row.workspace_id, clone(row));
    },
    async getEmailOAuth(workspaceId) {
      const c = oauth.get(workspaceId);
      return c ? clone(c) : null;
    },
    async replaceEmailOAuth(c) {
      checkOAuth(c);
      oauth.set(c.workspaceId, clone(c));
      dropPending(c.workspaceId);
    },
    async updateEmailOAuth(workspaceId, at, patch) {
      const c = oauth.get(workspaceId);
      if (!c || c.id !== at.id || c.revision !== at.revision) return false;
      if (at.attempts !== undefined && (c.challenge?.attempts ?? 0) !== at.attempts) return false;
      if (at.status !== undefined && c.status !== at.status) return false;
      const next: EmailOAuth = { ...c };
      if (patch.secretsEnc !== undefined) next.secretsEnc = patch.secretsEnc;
      if (patch.status !== undefined) next.status = patch.status;
      for (const k of ["verifiedAt", "lastTestAt", "lastError"] as const) {
        const v = patch[k];
        if (v === undefined) continue;
        if (v === null) delete next[k];
        else next[k] = v;
      }
      if (patch.challenge !== undefined) {
        if (patch.challenge === null) delete next.challenge;
        else next.challenge = { ...patch.challenge };
      }
      checkOAuth(next);
      oauth.set(workspaceId, next);
      return true;
    },
    async deleteEmailOAuth(workspaceId) {
      oauth.delete(workspaceId);
      dropPending(workspaceId);
    },
    async insertOAuthState(st) {
      checkState(st);
      dropPending(st.workspaceId);
      oauthPending.set(st.digest, clone(st));
    },
    async takeOAuthState(digest, browserDigest, now) {
      const st = oauthPending.get(digest);
      if (!st || st.browserDigest !== browserDigest || !(st.expires > now)) return null;
      oauthPending.delete(digest);
      return clone(st);
    },
    async purgeOAuthStates(before) {
      for (const [k, v] of oauthPending) if (v.expires < before) oauthPending.delete(k);
    },
    oauthRows: () => [...oauth.values()].map((c) => clone(c)),
    oauthStates: () => [...oauthPending.values()].map((c) => clone(c)),
    async listDocumentDeliveries(workspaceId, doc, limit) {
      const mine = (d: Delivery) => ("invoiceId" in doc ? d.invoiceId === doc.invoiceId : d.agreementId === doc.agreementId);
      // The map keeps insertion order, so reversed is newest first even inside one millisecond.
      return [...deliveries.values()].filter((d) => d.workspaceId === workspaceId && mine(d)).reverse().slice(0, limit).map(clone);
    },
    async renameAgreementTemplate(workspaceId, from, to) {
      const mine = agreementTemplates.filter((t) => t.workspaceId === workspaceId && t.name === from);
      // As the database: (workspace, name, version) is unique.
      if (agreementTemplates.some((t) => t.workspaceId === workspaceId && t.name === to && mine.some((m) => m.version === t.version)))
        throw new AppError("A template with that name already exists.", 409);
      for (const t of mine) t.name = to;
    },
    async deleteAgreementTemplate(workspaceId, id) {
      const at = agreementTemplates.findIndex((t) => t.workspaceId === workspaceId && t.id === id);
      if (at >= 0) agreementTemplates.splice(at, 1);
    },
    async listProjects(workspaceId, clientId) {
      return [...projects.values()].filter((p) => p.workspaceId === workspaceId && (!clientId || p.clientId === clientId)).map(clone);
    },
    async getProject(workspaceId, id) {
      const p = projects.get(id.toLowerCase());
      return p && p.workspaceId === workspaceId ? clone(p) : null;
    },
    async insertProject(p) {
      const t = now();
      const out: ClientProject = { ...clone(p), monthlyEntries: clone(p.monthlyEntries ?? {}), id: randomUUID(), revision: 1, created: t, updated: t };
      projects.set(out.id, out);
      return clone(out);
    },
    async updateProject(workspaceId, id, revision, patch) {
      const p = projects.get(id);
      if (!p || p.workspaceId !== workspaceId || p.revision !== revision) return null;
      Object.assign(p, Object.fromEntries(Object.entries(clone(patch)).filter(([, v]) => v !== undefined)));
      p.revision = revision + 1;
      p.updated = now();
      return clone(p);
    },
    async listSignTokens(agreementId) {
      return [...signTokens.values()].filter((t) => t.agreementId === agreementId).map(clone);
    },
    async listAgreementDeliveries(agreementId) {
      return [...deliveries.values()].filter((d) => d.agreementId === agreementId).map(clone);
    },
    async addAgreementEdit(edit) {
      edits.push({ agreementId: edit.agreementId, at: now(), actor: edit.actor, changed: [...edit.changed] });
    },
    async listAgreementEdits(agreementId) {
      return edits.filter((e) => e.agreementId === agreementId).map(({ at, actor, changed }) => ({ at, actor, changed: [...changed] })).reverse();
    },
    async createUpload(workspaceId, agreementId) {
      const id = randomUUID();
      const ticket: UploadTicket = { id, workspaceId, agreementId, path: `${workspaceId}/quarantine/${id}.pdf`, created: now() };
      uploads.set(id, ticket);
      return { ...clone(ticket), token: `fake-token-${id}` };
    },
    async takeUpload(workspaceId, id) {
      const t = uploads.get(id);
      if (!t || t.workspaceId !== workspaceId || t.used || Date.now() - Date.parse(t.created) > UPLOAD_TICKET_MS) return null;
      t.used = now();
      return clone(t);
    },
    async readQuarantine(path) {
      const b = quarantine.get(path);
      return b ? new Uint8Array(b) : null;
    },
    async removeQuarantine(path) {
      quarantine.delete(path);
    },
    async sweepUploads(workspaceId, before) {
      for (const [id, t] of [...uploads]) {
        if (t.workspaceId !== workspaceId || t.created >= before) continue;
        quarantine.delete(t.path);
        uploads.delete(id);
      }
    },
    putQuarantine(path, bytes) {
      quarantine.set(path, new Uint8Array(bytes));
    },
    quarantinePaths() {
      return [...quarantine.keys()];
    },

    async putBlob(workspaceId, bytes) {
      const hash = createHash("sha256").update(bytes).digest("hex");
      blobs.set(`${workspaceId}/${hash}`, new Uint8Array(bytes));
      return hash;
    },
    async getBlob(workspaceId, hash) {
      const b = blobs.get(`${workspaceId}/${hash}`);
      if (!b) throw new StoreError("Blob not found.");
      return new Uint8Array(b);
    },
    async signedBlobUrl(workspaceId, hash, seconds, downloadName) {
      if (!blobs.has(`${workspaceId}/${hash}`)) throw new StoreError("Blob not found.");
      const q = new URLSearchParams({ token: "fake", expires: String(seconds), ...(downloadName ? { download: downloadName } : {}) });
      return `https://storage.test/signroom/${workspaceId}/${hash}?${q}`;
    },

    async listTemplateFiles(workspaceId) {
      return templateFiles.filter((t) => t.workspaceId === workspaceId).map(({ workspaceId: w, hash, name }) => ({ workspaceId: w, hash, name }));
    },
    async addTemplateFile(f) {
      const at = templateFiles.findIndex((t) => t.workspaceId === f.workspaceId && t.hash === f.hash);
      if (at >= 0) templateFiles.splice(at, 1);
      templateFiles.push(clone(f));
      const mine = templateFiles.filter((t) => t.workspaceId === f.workspaceId);
      for (const old of mine.slice(0, Math.max(0, mine.length - TEMPLATE_FILE_LIMIT))) templateFiles.splice(templateFiles.indexOf(old), 1);
    },

    seedWorkspace(w) {
      tcWorkspaces.set(w.id.toLowerCase(), { id: w.id.toLowerCase(), organizationId: w.organizationId, name: w.name ?? "Workspace" });
      const org = orgs.get(w.organizationId) ?? { owner_id: null, members: [] };
      if (w.ownerId !== undefined) org.owner_id = w.ownerId;
      orgs.set(w.organizationId, org);
    },
    setOrgMember(workspaceId, userId, role, status = "active") {
      const w = tcWorkspaces.get(workspaceId.toLowerCase());
      const org = w && orgs.get(w.organizationId);
      if (!org) throw new Error("Seed the workspace first.");
      org.members = org.members.filter((m) => m.userId !== userId);
      org.members.push({ userId, role, status });
    },
    addMember(workspaceId, userId, role) {
      this.setOrgMember(workspaceId, userId, role === "Owner" ? "admin" : "member");
    },
    closeParts(workspaceId, userId, keys) {
      const w = tcWorkspaces.get(workspaceId.toLowerCase());
      if (!w) throw new Error("Seed the workspace first.");
      closed.set(`${w.organizationId}:${userId}`, [...keys]);
    },
    seedCompany(c) {
      companies.set(c.id, {
        workspaceId: c.workspaceId,
        row: { id: c.id, name: c.name, email: c.email ?? "", address: c.address ?? "", city: c.city ?? "", state: c.state ?? "", postalCode: c.postalCode ?? "", country: c.country ?? "" },
      });
    },
    seedContact(c) {
      contacts.push({ companyId: c.companyId, name: [c.firstName, c.lastName ?? ""].map((v) => v.trim()).filter(Boolean).join(" "), email: (c.email ?? "").trim(), created: c.created ?? now() });
    },
    seedDeal(d) {
      deals.set(d.id, { workspaceId: d.workspaceId, companyId: d.companyId ?? null });
    },
    seedAccount(a) {
      accounts.set(a.id, { workspaceId: a.workspaceId });
    },
  };
}
