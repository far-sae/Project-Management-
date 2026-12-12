import { signReminderEmail } from "./agreementEmails.js";
import { invite, linkOriginOf, senderCompany } from "./agreementSend.js";
import { openAgreement } from "./agreements.js";
import { artifactBytes, billingAction, LINK_INTRO, newSecret, sha } from "./billing.js";
import type { SignedInUser } from "./context.js";
import { knownZone } from "./crmEmail.js";
import { AppError, StoreError } from "./errors.js";
import { AUTO_REMINDER, RUN_BUDGET_MS } from "./jobs.js";
import { sendMail, type MailDeps } from "./mail.js";
import type { Reminder, ReminderDoc, ReminderPlan } from "./reminderStore.js";
import { setupSentence } from "./setupMessages.js";
import { balance, money } from "./shared/invoiceMath.js";
import {
  addDays,
  dayIn,
  dayWords,
  isYmd,
  longDay,
  momentWords,
  QUIET_AFTER_MANUAL_MS,
  QUIET_AFTER_SEND_MS,
  reminderSlots,
  slotState,
  type ReminderKind,
  type ReminderSlot,
} from "./shared/reminderTimes.js";
import { asksForSignature, DUE_DATE_CHANGED, type Agreement, type Delivery, type Invoice, type ReminderLine, type ReminderView, type Workspace } from "./shared/types.js";
import type { Store, StoredAgreement } from "./store.js";

/**
 * Automatic reminders: to a signer who has not signed, and to a client whose
 * invoice is not marked paid. One 2 days before the deadline and one on the
 * deadline day (shared/reminderTimes.ts says exactly when), each at most once
 * for each person.
 *
 * Nothing goes unless somebody said yes for that document: the tick "Send
 * reminders automatically" in the send window, or the button on the
 * document's page. That yes is a row of sr_reminder_plans; a document without
 * one (everything sent before this was built) gets nothing. No AI is involved:
 * the words are fixed.
 *
 * The scheduled run (worker.ts maintain, every 5 minutes) sends them. Each
 * reminder is first claimed by adding its row to sr_reminders, where (plan,
 * kind, person) is unique: a run that overlaps another, or runs again, finds
 * the row there and sends nothing. An agreement's reminder is then queued as a
 * mail job (the job runner's own tries and holds apply); an invoice's is sent
 * here. The record is kept in sr_reminders, never in an agreement's own
 * history, which is its signing record.
 */

/** At most this many plans are looked at in one run… */
export const PLAN_LIMIT = 200;
/** …and at most this many reminders are started in it. The rest go on the next run, 5 minutes later. */
export const REMINDER_BATCH = 20;
/** An invoice reminder refused before sending (a send limit, no way to send) is tried this many times in all. */
export const REMINDER_ATTEMPTS = 3;
/** A reminder still "sending" after this long was cut off mid-send. It may have gone, so it is never sent again. */
export const SENDING_LEASE_MS = 15 * 60_000;
/** An invoice's private link works this long, as in billingSend. */
const LINK_MS = 7 * 86_400_000;

export const NO_DEADLINE_MESSAGE = "This agreement has no deadline, so there is nothing to remind about.";
export const NOT_WAITING_MESSAGE = "Reminders are only for an agreement that is waiting for signatures.";
export const NOT_OWED_MESSAGE = "Reminders are only for an invoice that was sent and is not paid yet.";
export const NO_ADDRESS_MESSAGE = "This invoice has no customer email address, so no reminder can be sent.";

const nowOf = (d: Pick<MailDeps, "now">) => (d.now ? d.now() : new Date());
const errorTag = (e: unknown) => (e instanceof AppError ? e.status : e instanceof Error ? e.name : "error");
/** The database says the reminders' tables are not there: migration 282 is not run yet. */
const notSetUp = (e: unknown) => e instanceof StoreError && !!setupSentence(e.message);

/**
 * The clock reminders go by: the workspace's time zone when one is stored
 * (CRM Settings → Email keeps it with the sending hours), otherwise UTC.
 */
export async function reminderZone(store: Store, workspaceId: string): Promise<string> {
  try {
    const zone = (await store.getCrmEmailSettings(workspaceId))?.timeZone;
    return zone && knownZone(zone) ? zone : "UTC";
  } catch {
    return "UTC";
  }
}

// ------------------------------------------------------------------ the yes

/**
 * "Send reminders automatically" was ticked when an agreement was sent. Only
 * for one that asks for a signature and has a deadline: a document sent to
 * read goes as a PDF alone and is never followed up. Never throws: the send
 * has already happened. Before migration 282 is run nothing is kept, and so
 * nothing is ever sent.
 */
export async function planAgreementReminders(d: Pick<MailDeps, "store">, a: Agreement, by: string): Promise<void> {
  if (!asksForSignature(a) || !isYmd(a.deadline)) return;
  try {
    await d.store.saveReminderPlan({ workspaceId: a.workspaceId, agreementId: a.id, active: true, dueDate: a.deadline, attachPdf: false, includeLink: true, changedBy: by });
  } catch (e) {
    if (!notSetUp(e)) console.error("[signroom] reminders not switched on", errorTag(e));
  }
}

/**
 * The tick in an invoice's send window. Ticked: its reminders are switched on,
 * and they go the way the invoice just went (the PDF attached, a private
 * link, or both). Unticked: reminders it had are stopped. Never throws.
 */
export async function planInvoiceReminders(
  d: Pick<MailDeps, "store">,
  i: Invoice,
  how: { on: boolean; attachPdf: boolean; includeLink: boolean; origin: string },
  by: string,
): Promise<void> {
  try {
    if (!how.on) {
      await d.store.stopReminderPlan({ invoiceId: i.id }, by);
      return;
    }
    if (!invoiceOwed(i) || !isYmd(i.dueDate)) return;
    await d.store.saveReminderPlan({
      workspaceId: i.workspaceId,
      invoiceId: i.id,
      active: true,
      dueDate: i.dueDate,
      attachPdf: how.attachPdf,
      includeLink: how.includeLink,
      linkOrigin: how.origin,
      changedBy: by,
    });
  } catch (e) {
    if (!notSetUp(e)) console.error("[signroom] reminders not switched on", errorTag(e));
  }
}

/**
 * A sent invoice got a new due date: its reminders go by the new date. The
 * plan keeps whether they are on and how they go. Never throws.
 */
export async function moveInvoiceReminders(d: Pick<MailDeps, "store">, i: Invoice): Promise<void> {
  try {
    const plan = await d.store.getReminderPlan({ invoiceId: i.id });
    if (!plan || plan.dueDate === i.dueDate) return;
    await d.store.saveReminderPlan({
      workspaceId: plan.workspaceId,
      invoiceId: i.id,
      active: plan.active,
      dueDate: i.dueDate,
      attachPdf: plan.attachPdf,
      includeLink: plan.includeLink,
      ...(plan.linkOrigin ? { linkOrigin: plan.linkOrigin } : {}),
      changedBy: plan.changedBy,
    });
  } catch (e) {
    if (!notSetUp(e)) console.error("[signroom] reminders not moved", errorTag(e));
  }
}

/**
 * Who an invoice reminder is for, as its row is keyed: the address, and once
 * the due date was changed the address with that date. A reminder sent for
 * the old date then never stops one for the new date. An invoice whose date
 * never changed keeps the key it always had.
 */
export function invoiceReminderKey(i: Invoice): string {
  const to = (i.customer?.email ?? "").trim().toLowerCase();
  return i.events.some((e) => e.type.startsWith(DUE_DATE_CHANGED)) ? `${to}|${i.dueDate}` : to;
}

// ------------------------------------------------------------- who is still waited for

/** An agreement people can still sign: sent on to them, asking for a signature, not signed, declined, cancelled or expired. */
const agreementWaiting = (a: Agreement): boolean =>
  a.status === "Awaiting signatures" && !a.senderReleasePending && asksForSignature(a) && !a.trashedAt;

/** The signers a reminder is for: invited, and not signed. One still waiting for their turn has no link yet. */
const signersToRemind = (a: Agreement) => a.participants.filter((p) => p.role === "signer" && ["invited", "verified", "viewed"].includes(p.progress));

/** An invoice the client still owes on: issued, not paid in full, not voided. */
const invoiceOwed = (i: Invoice): boolean => (i.status === "Issued" || i.status === "Part paid") && balance(i) > 0;

/**
 * A signer's reminders are for one deadline. While the agreement keeps the
 * deadline it was sent with, the key is the signer's id (as it always was);
 * once the deadline was moved, the key carries the new date, so the new date's
 * two reminders are new ones even where the old date's were already sent.
 */
export function reminderKeyOf(a: Agreement, personId: string): string {
  const moved = !!a.frozen && (a.frozen.settings.deadline ?? "") !== (a.deadline ?? "");
  return moved ? `${personId}@${a.deadline}` : personId;
}

/** The rows of an agreement's reminders that are for its deadline as it is now. */
const forThisDeadline = (a: Agreement) => (r: Reminder) => {
  const at = r.recipientKey.indexOf("@");
  return reminderKeyOf(a, at < 0 ? r.recipientKey : r.recipientKey.slice(0, at)) === r.recipientKey;
};

/**
 * The deadline of an agreement was moved: its reminders, if somebody switched
 * them on (or off), are now for the new date. An agreement nobody said yes for
 * gets nothing. Never throws: the deadline has already changed.
 */
export async function moveAgreementReminders(d: Pick<MailDeps, "store">, a: Agreement): Promise<void> {
  if (!isYmd(a.deadline)) return;
  try {
    const plan = await d.store.getReminderPlan({ agreementId: a.id });
    if (!plan) return;
    const { id: _id, updated: _u, ...kept } = plan;
    await d.store.saveReminderPlan({ ...kept, dueDate: a.deadline });
  } catch (e) {
    if (!notSetUp(e)) console.error("[signroom] reminders not moved", errorTag(e));
  }
}

const agreementSlots = (a: Agreement, zone: string): ReminderSlot[] =>
  reminderSlots({ dueDate: a.deadline, sentAt: a.sentAt ?? "", zone, lastMoment: a.deadline + "T23:59:59.999Z" });

const invoiceSlots = (i: Invoice, zone: string): ReminderSlot[] => reminderSlots({ dueDate: i.dueDate, sentAt: i.sentAt ?? "", zone });

// ------------------------------------------------------------------ claiming

/**
 * Takes one reminder for this run, or null when it is not ours to send: its
 * row is new (claimed now), or it failed before sending and may be tried
 * again. A row cut off mid-send is closed as failed and left alone.
 */
async function take(
  d: MailDeps,
  plan: ReminderPlan,
  kind: ReminderKind,
  person: { key: string; address: string },
  row: Reminder | undefined,
): Promise<Reminder | null> {
  if (!row) return d.store.claimReminder({ planId: plan.id, workspaceId: plan.workspaceId, kind, recipientKey: person.key, recipient: person.address });
  if (row.status === "sending" && nowOf(d).getTime() - Date.parse(row.claimedAt) > SENDING_LEASE_MS) {
    await d.store.settleReminder(row.id, "sending", { status: "failed", reason: "unclear", retry: false });
    return null;
  }
  if (row.status === "failed" && row.retry && row.attempts < REMINDER_ATTEMPTS && (await d.store.retryReminder(row.id, row.attempts)))
    return { ...row, status: "sending", retry: false, attempts: row.attempts + 1 };
  return null;
}

const skip = (d: MailDeps, r: Reminder, reason: string) => d.store.settleReminder(r.id, "sending", { status: "skipped", reason, retry: false });
/** Refused before anything went out: tried again on a later run, up to REMINDER_ATTEMPTS. */
const refused = (d: MailDeps, r: Reminder) => d.store.settleReminder(r.id, "sending", { status: "failed", reason: "refused", retry: r.attempts < REMINDER_ATTEMPTS });

/** A reminder is left out for an address on the do-not-email list, and for a person who asked to be deleted. True when it was. */
async function leftOut(d: MailDeps, r: Reminder, workspaceId: string, address: string): Promise<boolean> {
  const why = await d.store.noEmailReason(workspaceId, address);
  if (!why) return false;
  await skip(d, r, why);
  return true;
}

const recent = (rows: Delivery[], now: number, withinMs: number) => rows.some((x) => x.status !== "failed" && now - Date.parse(x.created) < withinMs);

// ------------------------------------------------------------------ agreements

async function remindSigners(d: MailDeps, plan: ReminderPlan, rows: Reminder[], zone: string): Promise<number> {
  const a = plan.agreementId ? await d.store.getAgreement(plan.workspaceId, plan.agreementId) : null;
  if (!a || !agreementWaiting(a) || !isYmd(a.deadline)) return 0;
  const now = nowOf(d);
  let started = 0;
  let ws: Workspace | null | undefined;
  let deliveries: Delivery[] | undefined;
  for (const slot of agreementSlots(a, zone)) {
    if (slotState(slot, now) !== "open") continue;
    for (const p of signersToRemind(a)) {
      const key = reminderKeyOf(a, p.id);
      const mine = await take(d, plan, slot.kind, { key, address: p.email }, rows.find((r) => r.kind === slot.kind && r.recipientKey === key));
      if (!mine) continue;
      let jobId: string | null = null;
      try {
        if (await leftOut(d, mine, a.workspaceId, p.email)) continue;
        deliveries ??= await d.store.listAgreementDeliveries(a.id);
        const theirs = deliveries.filter((x) => x.participantId === p.id);
        // A reminder somebody sent by hand ("Resend invitations"), or the older repeat reminder, in the last day.
        if (recent(theirs.filter((x) => x.purpose === "reminder"), now.getTime(), QUIET_AFTER_MANUAL_MS)) {
          await skip(d, mine, "manual");
          continue;
        }
        // A signer whose invitation only just went (the next one in a signing order).
        if (recent(theirs.filter((x) => x.purpose === "invite"), now.getTime(), QUIET_AFTER_SEND_MS)) {
          await skip(d, mine, "invited");
          continue;
        }
        ws ??= await d.store.getWorkspace(a.workspaceId);
        if (ws) {
          const company = senderCompany(ws, a);
          // A fresh link to the same document: the links already sent keep working (only a hash of a link is kept, so it cannot be written out again).
          ({ jobId } = await invite(d, ws, a, p, linkOriginOf(a), "reminder", {
            rotate: false,
            auto: {
              dedupe: `${AUTO_REMINDER}:${a.id}:${key}:${slot.kind}`,
              words: (link) => signReminderEmail({ name: p.name, company, title: a.title, deadline: longDay(a.deadline), lastDay: slot.kind === "due", link }),
            },
          }));
        }
      } catch (e) {
        // Nothing was queued: it is tried again on a later run.
        console.error("[signroom] reminder failed", errorTag(e));
      }
      if (jobId) await d.store.settleReminder(mine.id, "sending", { status: "queued", jobId });
      else await refused(d, mine);
      started++;
    }
  }
  return started;
}

// ------------------------------------------------------------------ invoices

/** The words of an invoice reminder: plain text, as an invoice's own email is. */
export function invoiceReminderEmail(p: { name: string; company: string; number: string; due: string; lastDay: boolean; open: string; attached: boolean; link?: string }) {
  const first = p.name.trim().split(/\s+/)[0] ?? "";
  const lines = [
    first ? `Hi ${first.charAt(0).toUpperCase()}${first.slice(1)},` : "Hi,",
    `This is a short reminder from ${p.company}.`,
    p.lastDay ? `Invoice ${p.number} is due today (${p.due}).` : `Invoice ${p.number} is due on ${p.due}.`,
    `Amount still to pay: ${p.open}.`,
    ...(p.attached ? ["The invoice is attached as a PDF."] : []),
    "If you have already paid, please ignore this email. Thank you.",
  ];
  const text = lines.join("\n\n");
  return {
    subject: p.lastDay ? `Reminder: invoice ${p.number} is due today` : `Reminder: invoice ${p.number} is due on ${p.due}`,
    text: p.link ? `${text}\n\n${LINK_INTRO}\n${p.link}` : text,
  };
}

async function remindClient(d: MailDeps, plan: ReminderPlan, rows: Reminder[], zone: string): Promise<number> {
  const i = plan.invoiceId ? await d.store.getInvoice(plan.workspaceId, plan.invoiceId) : null;
  if (!i || !invoiceOwed(i) || !i.sentAt || !isYmd(i.dueDate)) return 0;
  const to = (i.customer?.email ?? "").trim().toLowerCase();
  if (!to) return 0;
  const now = nowOf(d);
  const key = invoiceReminderKey(i);
  let started = 0;
  for (const slot of invoiceSlots(i, zone)) {
    if (slotState(slot, now) !== "open") continue;
    const mine = await take(d, plan, slot.kind, { key, address: to }, rows.find((r) => r.kind === slot.kind && r.recipientKey === key));
    if (!mine) continue;
    let live = false;
    let linkId: string | null = null;
    try {
      if (await leftOut(d, mine, i.workspaceId, to)) continue;
      // The invoice sent again by hand in the last day (its first send is kept apart by the 12 hours in the slot).
      const sends = (await d.store.listDocumentDeliveries(i.workspaceId, { invoiceId: i.id }, 50)).filter((x) => x.purpose === "invoice" && x.status !== "failed");
      if (sends.length > 1 && recent(sends, now.getTime(), QUIET_AFTER_MANUAL_MS)) {
        await skip(d, mine, "manual");
        continue;
      }
      started++;
      const ws = await d.store.getWorkspace(i.workspaceId);
      if (!ws) throw new Error("Workspace missing");
      // The way the invoice went: the same stored PDF, and a private link when it had one.
      const attach = plan.attachPdf || !plan.includeLink || !plan.linkOrigin;
      const attachments = attach ? [{ filename: `${i.number}.pdf`, content: await artifactBytes(d.store, i) }] : undefined;
      let link: string | undefined;
      if (plan.includeLink && plan.linkOrigin && i.invoiceHash) {
        const raw = newSecret();
        const issued = await d.store.insertToken({
          digest: sha(raw),
          purpose: "billing",
          workspaceId: i.workspaceId,
          invoiceId: i.id,
          artifactHash: i.invoiceHash,
          email: to,
          expires: now.getTime() + LINK_MS,
          revoked: false,
          attempts: 0,
          codeSends: 0,
        });
        linkId = issued.id;
        link = `${plan.linkOrigin.replace(/\/+$/, "")}/invoice#billing=${raw}`;
      }
      const words = invoiceReminderEmail({
        name: i.customer?.contactName || "",
        company: i.branding?.companyName || ws.name,
        number: i.number,
        due: longDay(i.dueDate),
        lastDay: slot.kind === "due",
        open: money(balance(i), i.currency),
        attached: !!attachments,
        ...(link ? { link } : {}),
      });
      await sendMail(
        d,
        ws,
        { to, subject: words.subject, text: words.text, purpose: AUTO_REMINDER, invoiceId: i.id, ...(attachments ? { attachments } : {}) },
        {
          sending: async () => {
            live = true;
          },
        },
      );
      await d.store.settleReminder(mine.id, "sending", { status: "sent", sentAt: nowOf(d).toISOString() });
    } catch (e) {
      console.error("[signroom] reminder failed", errorTag(e));
      // The link was never delivered: it must not stay usable.
      if (linkId) await d.store.updateToken(linkId, { revoked: true }).catch(() => undefined);
      // After the send started the outcome is unclear: it may have gone, so it is never sent again.
      // Before that nothing went out: it is tried again on a later run.
      if (live) await d.store.settleReminder(mine.id, "sending", { status: "failed", reason: "unclear", retry: false });
      else await refused(d, mine);
    }
  }
  return started;
}

// ------------------------------------------------------------------ the run

/** What the job runner did with a queued agreement reminder, written onto its row. Rows still waiting are left. */
async function settleFromJob(d: MailDeps, r: Reminder): Promise<Reminder> {
  const job = r.jobId ? await d.store.getJob(r.jobId) : null;
  const patch =
    !job || job.status === "failed"
      ? { status: "failed" as const, reason: job?.manualReview ? "unclear" : "refused", retry: false }
      : job.status === "done"
        ? { status: "sent" as const, sentAt: nowOf(d).toISOString() }
        : job.status === "suppressed"
          ? { status: "skipped" as const, reason: "stopped", retry: false }
          : null;
  if (!patch) return r;
  await d.store.settleReminder(r.id, "queued", patch);
  return { ...r, ...patch };
}

/** Writes down how the queued agreement reminders ended. Never throws. */
export async function settleQueuedReminders(d: MailDeps): Promise<void> {
  try {
    for (const r of await d.store.listQueuedReminders(PLAN_LIMIT)) await settleFromJob(d, r);
  } catch (e) {
    if (!notSetUp(e)) console.error("[signroom] reminders failed", errorTag(e));
  }
}

/**
 * One pass of the scheduled run: the reminders whose morning has come. It
 * looks at the plans whose deadline is near, skips those with nothing open
 * now without reading their document, and starts at most REMINDER_BATCH
 * reminders inside the run's time budget. Never throws; before migration 282
 * is run it does nothing.
 */
export async function sendDueReminders(d: MailDeps, started = Date.now()): Promise<{ started: number }> {
  let count = 0;
  try {
    await settleQueuedReminders(d);
    const now = nowOf(d);
    const today = now.toISOString().slice(0, 10);
    // A morning is "open" within a day either side of the UTC date, and the first reminder is 2 days before the deadline.
    const plans = await d.store.listReminderPlansDue(addDays(today, -1), addDays(today, 3), PLAN_LIMIT);
    if (!plans.length) return { started: 0 };
    const rows = await d.store.listReminders(plans.map((p) => p.id));
    const zones = new Map<string, string>();
    for (const plan of plans) {
      if (count >= REMINDER_BATCH || Date.now() - started >= RUN_BUDGET_MS) break;
      try {
        let zone = zones.get(plan.workspaceId);
        if (!zone) zones.set(plan.workspaceId, (zone = await reminderZone(d.store, plan.workspaceId)));
        // By the plan's own date first: nothing is read for a document whose mornings are not now.
        if (!reminderSlots({ dueDate: plan.dueDate, sentAt: "", zone }).some((s) => slotState(s, now) === "open")) continue;
        const mine = rows.filter((r) => r.planId === plan.id);
        count += plan.agreementId ? await remindSigners(d, plan, mine, zone) : await remindClient(d, plan, mine, zone);
      } catch (e) {
        console.error("[signroom] reminder failed", errorTag(e));
      }
    }
  } catch (e) {
    if (!notSetUp(e)) console.error("[signroom] reminders failed", errorTag(e));
  }
  return { started: count };
}

/**
 * The older repeat reminder of an agreement ("every 3 days") is held back when
 * "Stop reminders" was pressed for it, and within a day of one of its deadline
 * reminders, so nobody gets two reminders close together. Never throws.
 */
export async function repeatHeldBack(d: MailDeps, a: StoredAgreement): Promise<boolean> {
  let plan: ReminderPlan | null;
  try {
    plan = await d.store.getReminderPlan({ agreementId: a.id });
  } catch {
    return false;
  }
  if (!plan) return false;
  if (!plan.active) return true;
  if (!isYmd(a.deadline)) return false;
  const now = nowOf(d).getTime();
  const zone = await reminderZone(d.store, a.workspaceId);
  return agreementSlots(a, zone).some((s) => !s.skip && Math.abs(now - s.from.getTime()) < QUIET_AFTER_MANUAL_MS);
}

// ------------------------------------------------------------------ the document's page

const WHY_NOT: Record<string, string> = {
  list: "the address is on the do-not-email list",
  erased: "this person asked to be deleted (do-not-contact)",
  manual: "a reminder was sent by hand less than 24 hours before",
  invited: "the invitation went out less than 12 hours before",
  stopped: "it was signed by then, or the agreement was no longer waiting for signatures",
};

/** One reminder's row in words. `retrying`: it failed before sending and a later run can still try it (its morning is not over). */
function lineOf(r: Reminder, zone: string, retrying: boolean): ReminderLine {
  const base = { kind: r.kind };
  if (r.status === "sent") return { ...base, state: "sent", text: `Reminder sent ${momentWords(r.sentAt || r.claimedAt, zone)} to ${r.recipient}` };
  if (r.status === "sending" || r.status === "queued") return { ...base, state: "sending", text: `Reminder to ${r.recipient} is being sent` };
  if (r.status === "skipped") return { ...base, state: "skipped", text: `Reminder not sent to ${r.recipient}: ${WHY_NOT[r.reason ?? ""] ?? "it was not needed"}` };
  if (retrying && r.retry && r.attempts < REMINDER_ATTEMPTS) return { ...base, state: "failed", text: `Reminder to ${r.recipient} not sent yet: we will try again` };
  if (r.reason === "unclear")
    return { ...base, state: "failed", text: `Reminder to ${r.recipient} may not have arrived: sending was cut off, so it is not sent again. Please check with them.` };
  return { ...base, state: "failed", text: `Reminder not sent: the email to ${r.recipient} could not be sent` };
}

/** What a kind with no row yet shows: when it will go, or why it never will. */
function plannedLine(slot: ReminderSlot, now: Date, zone: string): ReminderLine {
  const state = slotState(slot, now);
  const today = dayIn(now, zone);
  const day = dayWords(slot.date, today);
  if (state === "waiting" || state === "open") return { kind: slot.kind, state: "planned", text: slot.date === today ? "Reminder planned for today" : `Reminder planned for ${day}` };
  if (state === "over") return { kind: slot.kind, state: "skipped", text: `Reminder for ${day} not sent: that day had passed` };
  return {
    kind: slot.kind,
    state: "skipped",
    text: slot.kind === "before" ? "No reminder 2 days before: it was sent too close to the deadline" : "No reminder on the deadline day: it was sent too close to it",
  };
}

type Facts = {
  ref: ReminderDoc;
  workspaceId: string;
  what: "agreement" | "invoice";
  /** Reminders can still be sent for it. */
  open: boolean;
  /** Why not, in a sentence, when they cannot. */
  closed: string;
  dueDate: string;
  slots: (zone: string) => ReminderSlot[];
  repeatDays: number;
  /** "unless it is signed first" */
  unless: string;
  /** The reminder rows for the date as it is now (an agreement's deadline or an invoice's due date can be moved). All when left out. */
  current?: (r: Reminder) => boolean;
};

function agreementFacts(a: Agreement): Facts {
  const open = agreementWaiting(a);
  const closed = !asksForSignature(a)
    ? "No signature is needed, so no reminders are sent."
    : a.status === "Draft"
      ? "Reminders start once the agreement is sent."
      : a.status === "Awaiting signatures" && a.senderReleasePending
        ? "Reminders start once you have signed and sent it on."
        : a.status === "Completed" || a.status === "Finalising"
          ? "Everyone has signed, so no more reminders are sent."
          : open
            ? ""
            : `The agreement is ${a.trashedAt ? "in Trash" : a.status.toLowerCase()}, so no more reminders are sent.`;
  return {
    ref: { agreementId: a.id },
    workspaceId: a.workspaceId,
    what: "agreement",
    open,
    closed,
    dueDate: isYmd(a.deadline) ? a.deadline : "",
    slots: (zone) => agreementSlots(a, zone),
    repeatDays: open && a.reminderDays > 0 ? a.reminderDays : 0,
    unless: "unless it is signed first",
    current: forThisDeadline(a),
  };
}

function invoiceFacts(i: Invoice): Facts {
  const address = !!(i.customer?.email ?? "").trim();
  const open = invoiceOwed(i) && !!i.sentAt && address;
  const closed =
    i.status === "Paid" || (i.status !== "Voided" && i.status !== "Draft" && balance(i) <= 0)
      ? "The invoice is paid, so no more reminders are sent."
      : i.status === "Voided"
        ? "The invoice is voided, so no more reminders are sent."
        : !address
          ? NO_ADDRESS_MESSAGE
          : !i.sentAt
            ? "Reminders start once the invoice is sent to the client."
            : "";
  return {
    ref: { invoiceId: i.id },
    workspaceId: i.workspaceId,
    what: "invoice",
    open,
    closed,
    dueDate: isYmd(i.dueDate) ? i.dueDate : "",
    slots: (zone) => invoiceSlots(i, zone),
    repeatDays: 0,
    unless: "unless it is marked paid first",
    current: (r) => r.recipientKey === invoiceReminderKey(i),
  };
}

async function viewOf(d: MailDeps, f: Facts): Promise<ReminderView> {
  let plan: ReminderPlan | null = null;
  let rows: Reminder[] = [];
  let ready = true;
  try {
    plan = await d.store.getReminderPlan(f.ref);
    if (plan) {
      rows = await d.store.listReminders([plan.id]);
      // The page is as current as the job runner: a reminder it has finished since the last run is written down now.
      rows = await Promise.all(rows.map((r) => (r.status === "queued" ? settleFromJob(d, r) : r)));
      if (f.current) rows = rows.filter(f.current);
    }
  } catch (e) {
    if (!notSetUp(e)) throw e;
    ready = false;
  }
  const zone = await reminderZone(d.store, f.workspaceId);
  const now = nowOf(d);
  const on = !!plan?.active;
  const lines: ReminderLine[] = [];
  const slots = f.dueDate ? f.slots(zone) : [];
  for (const kind of ["before", "due"] as const) {
    const mine = rows.filter((r) => r.kind === kind && (!f.current || f.current(r)));
    const slot = slots.find((s) => s.kind === kind);
    const live = on && f.open && !!slot && slotState(slot, now) === "open";
    if (mine.length) lines.push(...mine.map((r) => lineOf(r, zone, live)));
    else if (on && f.open && slot) lines.push(plannedLine(slot, now, zone));
  }
  const stopped = !!plan && !plan.active;
  const note = !ready
    ? ""
    : f.closed
      ? f.closed
      : stopped
        ? `Reminders are stopped for this ${f.what}.`
        : !f.dueDate
          ? "This agreement has no deadline, so no deadline reminders are sent."
          : !on
            ? `Automatic reminders are off for this ${f.what}.`
            : `One reminder goes 2 days before the ${f.what === "invoice" ? "due date" : "deadline"} and one on the day, in the morning (time zone: ${zone}), ${f.unless}.`;
  return {
    ready,
    on,
    note,
    lines,
    repeatDays: stopped ? 0 : f.repeatDays,
    hasDeadline: !!f.dueDate,
    canStop: ready && f.open && (plan ? plan.active : f.repeatDays > 0),
    canStart: ready && f.open && !on && (!!f.dueDate || (stopped && f.repeatDays > 0)),
  };
}

/** GET agreements/:id/reminders: for someone who may open the agreement. */
export async function agreementReminders(d: MailDeps, user: SignedInUser, id: string): Promise<ReminderView> {
  const { a } = await openAgreement(d.store, user, id, "get");
  return viewOf(d, agreementFacts(a));
}

/** GET billing/:id/reminders: for someone who may open the invoice. */
export async function invoiceReminders(d: MailDeps, user: SignedInUser, id: string): Promise<ReminderView> {
  const i = (await billingAction(d.store, user, "GET", id, undefined, {})) as Invoice;
  return viewOf(d, invoiceFacts(i));
}

/**
 * POST agreements/:id/reminders { on }: "Stop reminders" (which also stops the
 * agreement's older repeat reminder) or "Send reminders automatically" on the
 * agreement's page. Before migration 282 is run it is refused with the
 * set-up sentence (router.ts).
 */
export async function setAgreementReminders(d: MailDeps, user: SignedInUser, id: string, body: Record<string, unknown>): Promise<ReminderView> {
  if (typeof body.on !== "boolean") throw new AppError("Choose on or off.");
  const { a } = await openAgreement(d.store, user, id, "reminders");
  const due = isYmd(a.deadline) ? a.deadline : "";
  const plan = { workspaceId: a.workspaceId, agreementId: a.id, dueDate: due, attachPdf: false, includeLink: true, changedBy: user.email };
  if (body.on) {
    if (!agreementWaiting(a)) throw new AppError(NOT_WAITING_MESSAGE, 409);
    if (!due && !(a.reminderDays > 0)) throw new AppError(NO_DEADLINE_MESSAGE, 409);
    await d.store.saveReminderPlan({ ...plan, active: true });
  } else if (!(await d.store.stopReminderPlan({ agreementId: a.id }, user.email))) {
    // No row yet (an agreement with only the older repeat reminder): a stopped one is made, which holds that back too.
    await d.store.saveReminderPlan({ ...plan, active: false });
  }
  return viewOf(d, agreementFacts(a));
}

/** POST billing/:id/reminders { on }: the same switch on an invoice's page. A reminder goes with the PDF attached unless the invoice went another way. */
export async function setInvoiceReminders(d: MailDeps, user: SignedInUser, id: string, body: Record<string, unknown>, origin: string): Promise<ReminderView> {
  if (typeof body.on !== "boolean") throw new AppError("Choose on or off.");
  const i = (await billingAction(d.store, user, "GET", id, undefined, {})) as Invoice;
  if (body.on) {
    if (!invoiceOwed(i) || !i.sentAt || !isYmd(i.dueDate)) throw new AppError(NOT_OWED_MESSAGE, 409);
    if (!(i.customer?.email ?? "").trim()) throw new AppError(NO_ADDRESS_MESSAGE, 409);
    const had = await d.store.getReminderPlan({ invoiceId: i.id });
    await d.store.saveReminderPlan({
      workspaceId: i.workspaceId,
      invoiceId: i.id,
      active: true,
      dueDate: i.dueDate,
      attachPdf: had?.attachPdf ?? true,
      includeLink: had?.includeLink ?? false,
      linkOrigin: had?.linkOrigin ?? origin,
      changedBy: user.email,
    });
  } else {
    await d.store.stopReminderPlan({ invoiceId: i.id }, user.email);
  }
  return viewOf(d, invoiceFacts(i));
}
