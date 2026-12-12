import { isMailboxRef } from "./crmEmailStore.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { AppError, StoreError } from "./errors.js";
import { DUE_DATE_MISSING_MESSAGE } from "./setupMessages.js";
import { currentWorkspace, type SignedInUser } from "./context.js";
import { brandingOf } from "./branding.js";
import { accountOf, dealOf, listFilter } from "./crmLinks.js";
import { visibleProject } from "./projects.js";
import { financialPdf } from "./financialPdf.js";
import type { BlobLoader } from "./pdf.js";
import type { Store } from "./store.js";
import type { Client, Invoice, InvoiceEvent, Payment, Workspace } from "./shared/types.js";
import { londonToday } from "./shared/accounts.js";
import { balance, CURRENCIES, decimal, money, totals } from "./shared/invoiceMath.js";
import { email, isUuid, text } from "./validate.js";
import { canSend, deliveryAddress, sendMail, type MailDeps } from "./mail.js";
import { minutes, spend as realSpend, UNAVAILABLE_MESSAGE } from "./host/rateLimit.js";
import { moveInvoiceReminders, planInvoiceReminders } from "./reminders.js";

type Body = Record<string, unknown>;
type Ctx = { workspace: Workspace; role: "Owner" | "Member"; user: SignedInUser };

const today = () => londonToday(new Date());

/** A YYYY-MM-DD date plus whole days, by UTC date arithmetic. */
const addDays = (ymd: string, days: number) => new Date(Date.parse(ymd + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);

/** SR's date rule: a real calendar date as YYYY-MM-DD. */
function date(value: unknown): string {
  const s = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s)
    throw new AppError("Enter a valid date.");
  return s;
}

const event = (type: string, actor: string): InvoiceEvent => ({ at: new Date().toISOString(), type, actor });

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The parts of a draft invoice a save changed, in plain words and a fixed
 * order, for the line it leaves in the invoice's history ("Draft updated:
 * due date, notes"). Only the names of the parts: never what was written.
 */
export function changedInvoiceParts(i: Invoice, patch: Record<string, unknown>): string[] {
  const parts: string[] = [];
  if (!sameJson(patch.lines, i.lines)) parts.push("lines");
  if (patch.taxBps !== undefined && patch.taxBps !== i.taxBps) parts.push("tax");
  if (patch.currency !== i.currency) parts.push("currency");
  if (patch.issueDate !== i.issueDate) parts.push("invoice date");
  if (patch.dueDate !== i.dueDate) parts.push("due date");
  if ((patch.notes ?? "") !== (i.notes ?? "")) parts.push("notes");
  if ("projectId" in patch && (patch.projectId || "") !== (i.projectId || "")) parts.push("billing plan");
  if ("customer" in patch && !sameJson(patch.customer, i.customer)) parts.push("who it is made out to");
  if ("receiptDraft" in patch && !sameJson(patch.receiptDraft, i.receiptDraft)) parts.push("receipt");
  return parts;
}

function customerOf(c: Client): NonNullable<Invoice["customer"]> {
  return {
    name: c.name,
    contactName: c.contactName,
    email: c.email,
    companyNumber: c.companyNumber,
    billingAddress: c.billingAddress,
  };
}

/** The invoice if it is in the user's workspace and visible to them (Members see only their own). */
async function visibleInvoice(store: Store, ctx: Ctx, id: string): Promise<Invoice> {
  const i = isUuid(id) ? await store.getInvoice(ctx.workspace.id, id) : null;
  if (!i || (ctx.role !== "Owner" && i.createdBy !== ctx.user.id)) throw new AppError("Invoice not found.", 404);
  return i;
}

async function reload(store: Store, ctx: Ctx, id: string): Promise<Invoice> {
  const i = await store.getInvoice(ctx.workspace.id, id);
  if (!i) throw new AppError("Invoice not found.", 404);
  return i;
}

/**
 * Port of Signroom's billingAction: create, list, get, save, issue, payment,
 * void. `query` narrows the list (?companyId, ?dealId). A new invoice may name
 * the CRM deal it bills for (`dealId`), which then never changes.
 */
export async function billingAction(
  store: Store,
  user: SignedInUser,
  method: string,
  identifier: string | undefined,
  action: string | undefined,
  body: Body,
  query: { companyId?: string; dealId?: string; personEmail?: string } = {},
): Promise<Invoice | Invoice[]> {
  const ctx = await currentWorkspace(store, user);
  const { workspace } = ctx;

  if (!identifier) {
    if (method === "GET") {
      const filter = await listFilter(store, workspace.id, query);
      const all = filter ? await store.listInvoices(workspace.id, filter) : [];
      // The list never carries the logo (up to ~400 KB per invoice): the screens read it from the workspace.
      return all
        .filter((i) => ctx.role === "Owner" || i.createdBy === user.id)
        .map((i) => {
          if (!i.branding || i.branding.logo === undefined) return i;
          const { logo: _logo, ...branding } = i.branding;
          return { ...i, branding };
        });
    }
    const client = method === "POST" && isUuid(body.clientId) ? await store.getClient(workspace.id, String(body.clientId)) : null;
    if (method !== "POST" || !client || client.archived) throw new AppError("Choose an existing client.");
    // Checked before a number is taken, so a refused deal uses none up.
    const dealId = await dealOf(store, workspace.id, body.dealId);
    // The client service this invoice bills, when it was made from a lead's Accounts tab.
    const service = await accountOf(store, workspace.id, body.accountId, body.billingMonth);
    const now = new Date();
    const number = await store.takeInvoiceNumber(workspace.id, now.getUTCFullYear());
    const t = now.toISOString();
    const issued = londonToday(now);
    return store.insertInvoice(
      {
        workspaceId: workspace.id,
        clientId: client.id,
        dealId,
        ...(service ? { accountId: service.accountId, billingMonth: service.billingMonth } : {}),
        createdBy: user.id,
        revision: 1,
        status: "Draft",
        number,
        currency: client.account?.currency || "GBP",
        issueDate: issued,
        dueDate: addDays(issued, client.account?.paymentTermsDays ?? 30),
        lines: [],
        taxBps: 0,
        subtotalMinor: 0,
        taxMinor: 0,
        totalMinor: 0,
        notes: "",
        created: t,
        updated: t,
      } as Omit<Invoice, "id" | "payments" | "events">,
      event("Draft created", user.email),
    );
  }

  if (action && method !== "POST") throw new AppError("Method not allowed.", 405);
  const i = await visibleInvoice(store, ctx, identifier);
  if (method === "GET" && !action) return i;

  if (action === "save") {
    if (i.status !== "Draft" || i.revision !== Number(body.revision))
      throw new AppError("Only the current draft can be edited. Reload this invoice.", 409);
    const currency = String(body.currency);
    if (!CURRENCIES.includes(currency)) throw new AppError("Choose a supported two-decimal currency.");
    const issueDate = date(body.issueDate),
      dueDate = date(body.dueDate);
    if (dueDate < issueDate) throw new AppError("The due date cannot precede the invoice date.");
    const patch: Record<string, unknown> = {
      ...totals(body.lines, body.taxPercent),
      currency,
      issueDate,
      dueDate,
      notes: text(body.notes, 5000),
      project: text(body.project ?? i.project ?? "", 200),
    };
    // A Draft save sets, keeps or clears the billing plan link (the source's "project"; the field stays projectId).
    // An empty value on an invoice with no link changes nothing, so it writes nothing: the column arrives with migration 186.
    if (body.projectId || i.projectId) {
      const selected = body.projectId === undefined ? i.projectId : body.projectId;
      if (selected) {
        const project = await visibleProject(store, ctx, i.clientId, String(selected));
        if (project.archived) throw new AppError("Restore the billing plan before linking invoices.", 409);
        if (project.currency !== currency) throw new AppError("Invoice currency must match the linked billing plan.");
        patch.projectId = project.id;
      } else patch.projectId = "";
    }
    // Who the draft is made out to, when it is changed by hand (name, contact, email, address).
    // null goes back to the customer's own details; left out keeps what the draft has.
    if (body.customer === null) patch.customer = null;
    else if (body.customer !== undefined) {
      const c = body.customer as Record<string, unknown>;
      const name = text(c.name, 150);
      if (!name) throw new AppError("Enter the name the invoice is made out to.");
      const client = await store.getClient(workspace.id, i.clientId);
      patch.customer = {
        name,
        contactName: text(c.contactName, 150),
        email: email(c.email),
        companyNumber: client?.companyNumber ?? "",
        billingAddress: text(c.billingAddress, 2000),
      };
    }
    if (body.receiptDraft !== undefined) {
      if (body.receiptDraft === null) patch.receiptDraft = null;
      else {
        const draft = body.receiptDraft as Record<string, unknown>;
        if (typeof draft.enabled !== "boolean") throw new AppError("Invalid receipt draft option.");
        if (!draft.enabled) patch.receiptDraft = null;
        else {
          const rd = {
            enabled: true,
            amount: text(draft.amount, 30),
            paidOn: text(draft.paidOn, 10),
            method: text(draft.method, 100),
            reference: text(draft.reference, 200),
          };
          if (rd.amount) decimal(rd.amount, 2);
          if (rd.paidOn) date(rd.paidOn);
          patch.receiptDraft = rd;
        }
      }
    }
    const changed = changedInvoiceParts(i, patch);
    const what = changed.length > 0 ? `Draft updated: ${changed.join(", ")}` : "Draft updated";
    const out = await store.updateDraft(workspace.id, i.id, i.revision, patch as Partial<Invoice>, event(what, user.email));
    if (!out) throw new AppError("Only the current draft can be edited. Reload this invoice.", 409);
    return out;
  }

  if (action === "issue") {
    if (i.status !== "Draft" || i.revision !== Number(body.revision) || !i.lines.length || !i.totalMinor)
      throw new AppError("Save a non-zero invoice draft before issuing it.", 409);
    if (body.createReceipt !== undefined && typeof body.createReceipt !== "boolean")
      throw new AppError("Choose whether to create a receipt.");
    let initial: Payment | null = null;
    if (body.createReceipt) {
      const p = body.payment as Record<string, unknown> | undefined;
      if (!p || p.confirmed !== true)
        throw new AppError("Confirm the payment has been received before creating its receipt.");
      const amountMinor = decimal(p.amount, 2),
        paidOn = date(p.paidOn);
      if (!amountMinor || amountMinor > i.totalMinor)
        throw new AppError("Receipt amount must be positive and no larger than the invoice total.");
      if (paidOn > today()) throw new AppError("A received payment cannot have a future date.");
      initial = {
        id: randomUUID(),
        amountMinor,
        paidOn,
        method: text(p.method, 100) || "Bank transfer",
        reference: text(p.reference, 200),
        receiptNumber: i.number + "-R01",
        receiptHash: "",
        recordedAt: new Date().toISOString(),
      };
    }
    const client = await store.getClient(workspace.id, i.clientId);
    if (!client) throw new AppError("Client not found.", 404);
    const snapshot: Invoice = {
      ...i,
      status: "Issued",
      branding: brandingOf(workspace),
      customer: i.customer ?? customerOf(client),
      issuedAt: new Date().toISOString(),
    };
    const invoiceHash = await store.putBlob(workspace.id, await financialPdf(snapshot, undefined, loader(store)));
    if (initial) initial.receiptHash = await store.putBlob(workspace.id, await financialPdf(snapshot, initial, loader(store)));
    const status: Invoice["status"] = initial ? (initial.amountMinor === i.totalMinor ? "Paid" : "Part paid") : "Issued";
    const events = [event("Invoice issued; PDF and details frozen", user.email)];
    if (initial) events.push(event("Payment received and optional receipt created", user.email));
    const ok = await store.issueInvoice(
      i.id,
      i.revision,
      {
        status,
        branding: snapshot.branding,
        customer: snapshot.customer,
        invoiceHash,
        issuedAt: snapshot.issuedAt,
        receiptDraft: null as unknown as undefined,
      },
      initial,
      events,
    );
    if (!ok) throw new AppError("The invoice changed during PDF generation.", 409);
    return reload(store, ctx, i.id);
  }

  if (action === "payment") {
    if (!["Issued", "Part paid"].includes(i.status) || i.revision !== Number(body.revision))
      throw new AppError("Reload the issued invoice before recording a payment.", 409);
    const amountMinor = decimal(body.amount, 2),
      paidOn = date(body.paidOn);
    if (!amountMinor || amountMinor > balance(i))
      throw new AppError("Payment must be positive and no larger than the outstanding balance.");
    if (paidOn > today()) throw new AppError("A received payment cannot have a future date.");
    const payment: Payment = {
      id: randomUUID(),
      amountMinor,
      paidOn,
      reference: text(body.reference, 200),
      method: text(body.method, 100) || "Bank transfer",
      receiptNumber: i.number + "-R" + String(i.payments.length + 1).padStart(2, "0"),
      receiptHash: "",
      recordedAt: new Date().toISOString(),
    };
    payment.receiptHash = await store.putBlob(workspace.id, await financialPdf(i, payment, loader(store)));
    const status: Invoice["status"] = balance(i) - amountMinor === 0 ? "Paid" : "Part paid";
    const ok = await store.recordPayment(
      i.id,
      i.revision,
      payment,
      status,
      event("Payment received and immutable receipt created", user.email),
    );
    if (!ok) throw new AppError("The invoice changed. Check the balance before recording again.", 409);
    return reload(store, ctx, i.id);
  }

  if (action === "void") {
    if (i.status !== "Issued" || i.payments.length)
      throw new AppError("Only an unpaid issued invoice can be voided. Paid records must be retained.");
    const out = await store.setInvoiceState(workspace.id, i.id, i.revision, { status: "Voided" }, event("Invoice voided", user.email));
    if (!out) throw new AppError("The invoice changed. Reload it and try again.", 409);
    await store.revokeInvoiceTokens(i.id);
    return out;
  }

  // "Change and send again": a new draft with what this invoice billed, to change and send. This one is never touched.
  if (action === "copy") return copyOf(store, ctx, i);

  throw new AppError("Billing action not found.", 404);
}

/**
 * A new draft with what `i` billed: the same client and person, lines, tax,
 * currency, notes and reference, and the deal, client service (the same
 * month) and billing plan while they are still there. Its own number, dated
 * today, due on the same day unless that day has passed (then by the
 * client's payment terms). `i` itself is never touched.
 */
async function copyOf(store: Store, ctx: Ctx, i: Invoice): Promise<Invoice> {
  const { workspace, user } = ctx;
  const client = await store.getClient(workspace.id, i.clientId);
  if (!client) throw new AppError("Client not found.", 404);
  if (client.archived) throw new AppError("Restore this client before making a new invoice for them.", 409);
  // A link that is gone (a deleted deal, service or plan) is left off: the copy is still made, for the client alone.
  const dealId = await dealOf(store, workspace.id, i.dealId).catch(() => null);
  const service = i.accountId ? await accountOf(store, workspace.id, i.accountId, i.billingMonth).catch(() => null) : null;
  let projectId: string | undefined;
  if (i.projectId) {
    const plan = await visibleProject(store, ctx, i.clientId, i.projectId).catch(() => null);
    if (plan && !plan.archived && plan.currency === i.currency) projectId = plan.id;
  }
  const now = new Date();
  const number = await store.takeInvoiceNumber(workspace.id, now.getUTCFullYear());
  const t = now.toISOString();
  const issued = londonToday(now);
  return store.insertInvoice(
    {
      workspaceId: workspace.id,
      clientId: client.id,
      dealId,
      ...(service ? { accountId: service.accountId, billingMonth: service.billingMonth } : {}),
      ...(projectId ? { projectId } : {}),
      createdBy: user.id,
      revision: 1,
      status: "Draft",
      number,
      currency: i.currency,
      issueDate: issued,
      dueDate: i.dueDate >= issued ? i.dueDate : addDays(issued, client.account?.paymentTermsDays ?? 30),
      lines: structuredClone(i.lines),
      taxBps: i.taxBps,
      subtotalMinor: i.subtotalMinor,
      taxMinor: i.taxMinor,
      totalMinor: i.totalMinor,
      notes: i.notes ?? "",
      project: i.project ?? "",
      ...(i.customer ? { customer: structuredClone(i.customer) } : {}),
      created: t,
      updated: t,
    } as Omit<Invoice, "id" | "payments" | "events">,
    event(`Draft created from ${i.number}`, user.email),
  );
}

/** How the history line of a new due date starts: "Due date changed from 20 Dec 2026 to 10 Jan 2027". */
export const DUE_DATE_CHANGED = "Due date changed from ";
/** The history line that keeps the PDF a new due date replaced (its sha256, as stored). */
export const EARLIER_PDF = "Earlier PDF kept: ";
export const DUE_DATE_NOT_OPEN = "Only a sent invoice with no payment can get a new due date.";
export const NO_ADDRESS = "This invoice has no customer email address, so it cannot be sent.";

/** "20 Dec 2026" for a YYYY-MM-DD date. */
export const shortDay = (ymd: string): string =>
  new Date(ymd + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export type DueDateResult = { invoice: Invoice; emailed: boolean; emailError?: string };

/**
 * POST billing/:id/due-date { revision, dueDate, notify }: a new due date for
 * an issued invoice with no payment (as Xero allows until it is paid). Open
 * to whoever may void it. The PDF is made again, as issue makes it, with the
 * new date; the earlier one stays stored and is named in the history. The
 * number, the lines and the amounts never change. The reminders move to the
 * new date. `notify: true` is the person's yes to email the client the new
 * PDF; the date is changed even when that email cannot go.
 */
export async function billingDueDate(deps: MailDeps, user: SignedInUser, id: string, body: Body, origin: string): Promise<DueDateResult> {
  const { store } = deps;
  const ctx = await currentWorkspace(store, user);
  const i = await visibleInvoice(store, ctx, id);
  if (i.status !== "Issued" || i.payments.length) throw new AppError(DUE_DATE_NOT_OPEN, 409);
  if (body.revision !== undefined && Number(body.revision) !== i.revision) throw new AppError("The invoice changed. Reload it and try again.", 409);
  const dueDate = date(body.dueDate);
  if (dueDate < i.issueDate) throw new AppError("The due date cannot be before the invoice date.");
  if (dueDate === i.dueDate) throw new AppError("That is already the due date.");
  const notify = choiceOf(body.notify, false);
  if (notify && !(i.customer?.email ?? "").trim()) throw new AppError(NO_ADDRESS);

  // The invoice as it was issued (its letterhead, its customer, its lines), with the new date.
  const invoiceHash = await store.putBlob(ctx.workspace.id, await financialPdf({ ...i, dueDate }, undefined, loader(store)));
  const events = [event(`${DUE_DATE_CHANGED}${shortDay(i.dueDate)} to ${shortDay(dueDate)}`, user.email)];
  if (i.invoiceHash) events.push(event(EARLIER_PDF + i.invoiceHash, user.email));
  let out: Invoice | null;
  try {
    out = await store.changeDueDate(ctx.workspace.id, i.id, i.revision, { dueDate, invoiceHash }, events);
  } catch (e) {
    if (!(e instanceof AppError || e instanceof StoreError) || !/issued invoice cannot be changed/i.test(e.message)) throw e;
    // A payment that came in meanwhile, or a database without migration 290.
    const now = await reload(store, ctx, i.id);
    if (now.status !== "Issued" || now.payments.length) throw new AppError(DUE_DATE_NOT_OPEN, 409);
    throw new AppError(DUE_DATE_MISSING_MESSAGE, 503);
  }
  if (!out) throw new AppError("The invoice changed. Reload it and try again.", 409);
  await moveInvoiceReminders(deps, out);
  if (!notify) return { invoice: out, emailed: false };

  const company = out.branding?.companyName || ctx.workspace.name;
  const message = [
    `Your invoice from ${company} has a new due date.`,
    `${out.number} · Invoice total: ${money(out.totalMinor, out.currency)}.`,
    `The due date is now ${shortDay(out.dueDate)}.`,
    `Amount still to pay: ${money(balance(out), out.currency)}.`,
    "The PDF is attached.",
  ].join("\n");
  try {
    const sent = await billingSend(deps, user, out.id, "send", { attachPdf: true, includeLink: false, subject: `Invoice ${out.number}: new due date`, message }, origin);
    return { invoice: sent, emailed: true };
  } catch (e) {
    console.error("[signroom] new due date not emailed", e instanceof AppError ? e.status : e instanceof Error ? e.name : "error");
    return { invoice: await reload(store, ctx, out.id), emailed: false, emailError: e instanceof AppError ? e.message : "The email could not be sent. Please try again." };
  }
}

/** How a PDF draws a stored letterhead: straight from this store. */
const loader = (store: Store): BlobLoader => (w, h) => store.getBlob(w, h);

/** A draft's PDF, rendered on the spot and never stored. Other states return the stored artifact. */
/**
 * Removes an invoice for good: the invoice, its payments and receipts, its
 * history, its private links, its sending history and its stored PDFs. Any
 * invoice, whatever its state. The owner decides, and only the owner may: an
 * issued invoice is a business record, and whether it may go is theirs to
 * answer for. Its number is not handed out again.
 */
export async function deleteInvoice(store: Store, user: SignedInUser, id: string): Promise<{ deleted: true; number: string }> {
  const ctx = await currentWorkspace(store, user);
  if (ctx.role !== "Owner") throw new AppError("Only the owner can delete an invoice.", 403);
  const i = await visibleInvoice(store, ctx, id);
  // The PDFs a new due date replaced are its files too.
  const earlier = i.events.filter((e) => e.type.startsWith(EARLIER_PDF)).map((e) => e.type.slice(EARLIER_PDF.length)).filter((hash) => /^[0-9a-f]{64}$/.test(hash));
  const files = [...new Set([i.invoiceHash, ...i.payments.map((p) => p.receiptHash), ...earlier].filter((hash): hash is string => Boolean(hash)))];
  if (!(await store.deleteInvoice(ctx.workspace.id, i.id))) throw new AppError("Invoice not found.", 404);
  // Its stored files go too, each one unless something else still uses the same file.
  for (const hash of files) {
    try {
      if (!(await store.blobInUse(ctx.workspace.id, hash))) await store.removeBlob(ctx.workspace.id, hash);
    } catch {
      // The invoice is gone already: a file that could not be removed is only logged, by what it is.
      console.error("[signroom] a file of a deleted invoice could not be removed");
    }
  }
  return { deleted: true, number: i.number };
}

export async function billingPreview(store: Store, user: SignedInUser, id: string): Promise<Uint8Array> {
  const ctx = await currentWorkspace(store, user);
  const i = await visibleInvoice(store, ctx, id);
  if (i.status !== "Draft") return artifactBytes(store, i);
  const client = await store.getClient(ctx.workspace.id, i.clientId);
  if (!client) throw new AppError("Client not found.", 404);
  return financialPdf({ ...i, branding: brandingOf(ctx.workspace), customer: i.customer ?? customerOf(client) }, undefined, loader(store));
}

export async function billingArtifact(store: Store, user: SignedInUser, id: string, paymentId?: string): Promise<Uint8Array> {
  const ctx = await currentWorkspace(store, user);
  return artifactBytes(store, await visibleInvoice(store, ctx, id), paymentId);
}

/**
 * The stored PDF of an invoice, or of one of its receipts. A moved invoice or
 * payment with no hash yet is rendered from its snapshots, stored, and its hash
 * saved the first time; after that the stored copy is always served.
 */
export async function artifactBytes(store: Store, invoice: Invoice, paymentId?: string): Promise<Uint8Array> {
  const payment = paymentId ? invoice.payments.find((p) => p.id === paymentId) : undefined;
  const hash = paymentId ? payment?.receiptHash : invoice.invoiceHash;
  if (hash) return store.getBlob(invoice.workspaceId, hash);
  if (paymentId ? !payment : invoice.status === "Draft") throw new AppError("This PDF is not ready.", 409);

  // A receipt shows what had been received before it, so it sees only the payments recorded before it.
  const upTo = payment ? { ...invoice, payments: invoice.payments.slice(0, invoice.payments.indexOf(payment)) } : invoice;
  const bytes = await financialPdf(upTo, payment, loader(store));
  const stored = await store.putBlob(invoice.workspaceId, bytes);
  const won = payment ? await store.setReceiptHash(payment.id, stored) : await store.setInvoiceHash(invoice.id, stored);
  if (won) return bytes;
  // Another request stored its PDF first: serve that one so every viewer sees the same bytes.
  const now = await store.getInvoice(invoice.workspaceId, invoice.id);
  const winner = payment ? now?.payments.find((p) => p.id === payment.id)?.receiptHash : now?.invoiceHash;
  if (!winner) throw new AppError("This PDF is not ready.", 409);
  return store.getBlob(invoice.workspaceId, winner);
}

/** Signroom's token(): a random secret for the link, and its sha256 digest, the only form stored. */
export const newSecret = () => randomBytes(32).toString("base64url");
export const sha = (v: string) => createHash("sha256").update(v).digest("hex");

export const SEND_TOOL = "signroom-email";
export const SEND_LIMIT = 5;

export const MESSAGE_MAX = 20_000;
export const SUBJECT_MAX = 200;
export const MESSAGE_TOO_LONG = "Keep the message to 20,000 characters.";
export const NOTHING_TO_SEND = "Choose to attach the PDF, add a link, or both.";
export const SEND_HOW = "Choose how to send the document.";

/** What the person chose for this email: their own subject and message (empty means the default), the PDF, the link. */
export type SendOptions = { subject: string; message: string; attachPdf: boolean; includeLink: boolean; fromMailbox?: string };

/** One line: line breaks become spaces, trimmed, at most SUBJECT_MAX characters. */
export const subjectOf = (v: unknown): string =>
  typeof v === "string" ? v.replace(/\r\n|[\r\n]/g, " ").trim().slice(0, SUBJECT_MAX).trim() : "";

/** The person's own text: \r\n made \n, trimmed; longer than MESSAGE_MAX is refused. */
export function messageOf(v: unknown): string {
  const message = typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "";
  if (message.length > MESSAGE_MAX) throw new AppError(MESSAGE_TOO_LONG);
  return message;
}

/** A yes/no choice: left out is the default; anything but true or false is refused. */
export function choiceOf(v: unknown, fallback: boolean): boolean {
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "boolean") throw new AppError(SEND_HOW);
  return v;
}

/** The body's sending choices, checked before anything is made, spent or sent. */
export function sendOptionsOf(body: Body): SendOptions {
  const attachPdf = choiceOf(body.attachPdf, true);
  const includeLink = choiceOf(body.includeLink, false);
  if (!attachPdf && !includeLink) throw new AppError(NOTHING_TO_SEND);
  // The CRM mailbox chosen in From; anything else is the default mailbox.
  const fromMailbox = isMailboxRef(body.fromMailbox) ? body.fromMailbox : undefined;
  return { subject: subjectOf(body.subject), message: messageOf(body.message), attachPdf, includeLink, ...(fromMailbox ? { fromMailbox } : {}) };
}

/** The line the link goes under, at the very end of the email. */
export const LINK_INTRO = "View it online (you confirm your email first):";

/**
 * Port of Signroom's billing send and send-receipt: issues a private link
 * (7 days, digest only stored), emails it, then stamps the invoice as sent.
 * `origin` is the request's origin, already checked by the entry with
 * allowedOrigin.
 */
export async function billingSend(
  deps: MailDeps,
  user: SignedInUser,
  id: string,
  action: "send" | "send-receipt",
  body: Body,
  origin: string,
): Promise<Invoice> {
  const { store } = deps;
  const ctx = await currentWorkspace(store, user);
  let i = await visibleInvoice(store, ctx, id);
  if (["Draft", "Voided"].includes(i.status)) throw new AppError("Issue the invoice before sending it.");
  const options = sendOptionsOf(body);
  // "Send reminders automatically" in the send window: yes, no, or (left out) as it was.
  const autoReminders = action === "send" && body.autoReminders !== undefined && body.autoReminders !== null ? choiceOf(body.autoReminders, false) : undefined;
  const wanted = action === "send-receipt" ? i.payments.find((p) => p.id === body.paymentId) : undefined;
  if (action === "send-receipt" && !wanted) throw new AppError("Receipt not found.");
  // A moved invoice or receipt has no stored PDF yet: make it now, so the link is bound to the document's own hash.
  await artifactBytes(store, i);
  if (wanted) await artifactBytes(store, i, wanted.id);
  i = await reload(store, ctx, i.id);
  if (!i.invoiceHash) throw new AppError("Issue the invoice before sending it.");
  const verdict = await (deps.spend ?? realSpend)(deps.sb, SEND_TOOL, "invoice:" + i.id, SEND_LIMIT, 60);
  if (verdict.ok === false) {
    if (verdict.unavailable) throw new AppError(UNAVAILABLE_MESSAGE, 503);
    throw new AppError(
      `This ${action === "send" ? "invoice" : "receipt"} has been sent ${SEND_LIMIT} times this hour. Try again in ${minutes(verdict.minutesLeft)}.`,
      429,
    );
  }
  const payment = wanted ? i.payments.find((p) => p.id === wanted.id) : undefined;
  if (wanted && !payment?.receiptHash) throw new AppError("This receipt is not ready.", 409);
  const to = email(i.customer?.email);
  const artifactHash = payment ? payment.receiptHash : i.invoiceHash;
  // The same stored bytes the download and the private link serve.
  const attachments = options.attachPdf
    ? [{ filename: `${payment ? payment.receiptNumber : i.number}.pdf`, content: await store.getBlob(i.workspaceId, artifactHash) }]
    : undefined;
  // A private link is made only when the person asked for one.
  let link: { id: string; url: string } | null = null;
  if (options.includeLink) {
    const raw = newSecret();
    const issued = await store.insertToken({
      digest: sha(raw),
      purpose: "billing",
      workspaceId: i.workspaceId,
      invoiceId: i.id,
      ...(payment ? { paymentId: payment.id } : {}),
      artifactHash,
      email: to,
      expires: Date.now() + 7 * 86400000,
      revoked: false,
      attempts: 0,
      codeSends: 0,
    });
    link = { id: issued.id, url: `${origin.replace(/\/+$/, "")}/invoice#billing=${raw}` };
  }
  const company = i.branding?.companyName || ctx.workspace.name;
  const message =
    options.message ||
    [
      `${payment ? "Your payment receipt" : "Your invoice"} from ${company}.`,
      `${i.number} · Invoice total: ${money(i.totalMinor, i.currency)}.`,
      payment ? "Payment received: " + money(payment.amountMinor, i.currency) : "Status: " + i.status,
      `Recorded outstanding balance: ${money(balance(i), i.currency)}.`,
      ...(options.attachPdf ? ["The PDF is attached."] : []),
    ].join("\n");
  const text = link ? `${message}\n\n${LINK_INTRO}\n${link.url}` : message;
  try {
    await sendMail(deps, ctx.workspace, {
      to,
      subject: options.subject || (payment ? `Receipt ${payment.receiptNumber}` : `Invoice ${i.number}`),
      text,
      purpose: payment ? "receipt" : "invoice",
      invoiceId: i.id,
      ...(attachments ? { attachments } : {}),
      ...(options.fromMailbox ? { fromMailbox: options.fromMailbox } : {}),
    });
  } catch (e) {
    // The link was never delivered: it must not stay usable.
    if (link) await store.updateToken(link.id, { revoked: true });
    throw e;
  }
  const current = await reload(store, ctx, i.id);
  const out = await store.setInvoiceState(
    ctx.workspace.id,
    current.id,
    current.revision,
    { sentAt: new Date().toISOString() },
    event(payment ? "Receipt emailed" : "Invoice emailed", user.email),
  );
  // The reminders go the way this email went. Kept beside the invoice; never throws.
  if (autoReminders !== undefined)
    await planInvoiceReminders(deps, current, { on: autoReminders, attachPdf: options.attachPdf, includeLink: options.includeLink, origin }, user.email);
  return out ?? reload(store, ctx, i.id);
}

/**
 * GET billing/delivery: how this workspace's email goes out, and the address
 * it will really go from. "live" is the workspace's own verified mailbox (SMTP,
 * Google or Microsoft); "securovix" (that route's name in the delivery log) is
 * the platform's own address, and there `ready` is false until the Resend key
 * and a from address are configured.
 */
export async function billingDelivery(
  deps: MailDeps,
  user: SignedInUser,
): Promise<{ mode: "live" | "securovix"; sender: string; ready: boolean }> {
  const { workspace } = await currentWorkspace(deps.store, user);
  const own = await deliveryAddress(deps, workspace.id);
  if (own) return { mode: "live", sender: own, ready: true };
  return { mode: "securovix", sender: deps.from ?? "", ready: canSend(deps) };
}
