import { AppError } from "./errors.js";
import type { SignedInUser } from "./context.js";
import { authoredPdf, prepareUploadedPdf } from "./agreementPdf.js";
import { openAgreement, publicAgreement, withEvent, writeAgreement } from "./agreements.js";
import { brandingOf } from "./branding.js";
import type { MailDeps } from "./mail.js";
import type { Store, StoredAgreement } from "./store.js";
import { asksForSignature, type Agreement } from "./shared/types.js";
import { checkPdf, looksLikePdf } from "./upload.js";
import { scanPdf } from "./virusScan.js";
import { minutes, refuseVerdict, spend as realSpend, userLimitKey } from "./host/rateLimit.js";
import { showBlanks } from "./shared/agreementMarkup.js";
import { clientFields, clientSigner } from "./shared/clientSigning.js";
import { randomUUID } from "node:crypto";

type Body = Record<string, unknown>;

/** Port of SR route.ts "prepare": draws the draft's text as a branded PDF, stores it and points the draft at it. */
export async function prepareAgreement(store: Store, user: SignedInUser, id: string, b: Body): Promise<Agreement> {
  const { ctx, a } = await openAgreement(store, user, id, "prepare");
  if (a.status !== "Draft") throw new AppError("The document is frozen.", 409);
  if (Number(b.revision) !== a.revision) throw new AppError("The draft changed. Reload it.", 409);
  if (a.fields.length && !b.clearFields) throw new AppError("Replacing the PDF clears field placements. Confirm this first.", 409);
  const brand = brandingOf(ctx.workspace);
  // "No signature needed": no initials boxes and no signature box, so no fields either.
  const signs = asksForSignature(a);
  const result = await authoredPdf(a.title, a.content, brand, (w, h) => store.getBlob(w, h), { clientSlots: signs });
  const hash = await store.putBlob(a.workspaceId, result.bytes);
  // Only the client signs: their initials and signature go in the places the PDF kept, for the first signer.
  const record = signs ? await store.getClient(a.workspaceId, a.clientId) : null;
  const client = signs ? clientSigner(a.participants, { clientEmail: record?.email, senderEmail: user.email }) : undefined;
  const fields = client ? clientFields(result.pages, client.id, randomUUID) : [];
  const out = await writeAgreement(
    store,
    a,
    {
      documentHash: hash,
      pages: result.pages,
      sourceKind: "authored",
      branding: brand,
      fields,
      revision: a.revision + 1,
      events: withEvent(a, "Authored PDF prepared", user.email, { sourceHash: hash }).events,
    },
    "The draft changed during PDF generation. Try again.",
  );
  return publicAgreement(out);
}

/** The sr_attempts tool for the preview's limit, keyed by the signed-in account. */
export const PREVIEW_TOOL = "signroom-agreement-preview";
/** 120 previews in 10 minutes per account: one every five seconds, more than typing asks for. */
export const PREVIEW_LIMIT = 120;

/**
 * The draft as the PDF it would become, with the workspace's letterhead, logo
 * and font as they are now: what the editor shows beside the text while it is
 * written. The text comes from the request when it is sent (what is on screen,
 * saved or not), else from the draft.
 *
 * Nothing is stored and the draft is not changed: no hash, no revision, no
 * event. The PDF signers get is still the one "prepare" makes and freezes.
 */
export async function previewAgreement(d: MailDeps, user: SignedInUser, id: string, b: Body): Promise<Uint8Array> {
  const { ctx, a } = await openAgreement(d.store, user, id, "prepare");
  if (a.status !== "Draft") throw new AppError("The document is frozen.", 409);
  const content = typeof b.content === "string" ? b.content : a.content;
  const title = typeof b.title === "string" && b.title.trim() ? b.title.trim().slice(0, 150) : a.title;
  // Refused before anything is spent or drawn.
  if (content.length > 200000) throw new AppError("The document is too long.");
  refuseVerdict(
    await (d.spend ?? realSpend)(d.sb, PREVIEW_TOOL, userLimitKey(user.id), PREVIEW_LIMIT, 10),
    (m) => `The preview is taking a short rest. Try again in ${minutes(m)}.`,
  );
  // A blank still to fill in is drawn as its name in brackets, so the document can be seen while it is written.
  // Only the preview does this: the PDF signers get is not made while a blank is left.
  const shown = showBlanks(content);
  // The choice on screen, saved or not; else the draft's.
  const clientSlots = typeof b.needsSignature === "boolean" ? b.needsSignature : asksForSignature(a);
  return (await authoredPdf(title, shown, brandingOf(ctx.workspace), (w, h) => d.store.getBlob(w, h), { clientSlots })).bytes;
}

export const DOCUMENT_TOOL = "signroom-document";
export const DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;
export const DOCUMENT_SIZE_MESSAGE = "PDFs must be 25 MB or smaller.";
export const DOCUMENT_SCAN_OFF_MESSAGE = "PDF uploads are not switched on yet: the virus check is not set up. You can still write the agreement here.";
export const UPLOAD_GONE_MESSAGE = "This upload has expired. Choose the PDF again.";
/** Quarantine objects older than this are removed on the workspace's next upload-url. */
export const SWEEP_AFTER_MS = 3 * 3600_000;
/** A 25 MB file can take Cloudmersive longer than the letterhead's 30 s (Ruling A3). */
const DOCUMENT_SCAN_TIMEOUT_MS = 120000;

/** SR route.ts upload: the draft checks, run again against the fresh row before the write. */
function refuseStaleDraft(a: StoredAgreement, b: Body): void {
  if (Number(b.revision) !== a.revision) throw new AppError("The draft changed. Reload it.", 409);
  if (a.fields.length && b.clearFields !== true)
    throw new AppError("Replacing this PDF clears all field placements. Confirm this first.", 409);
}

/**
 * The first half of SR route.ts "upload" (Ruling A2): the same checks, then a
 * ticket for <ws>/quarantine/<ticket>.pdf that the browser uploads to directly.
 */
export async function uploadUrl(d: MailDeps, user: SignedInUser, id: string, b: Body): Promise<{ uploadId: string; path: string; token: string }> {
  const { a } = await openAgreement(d.store, user, id, "upload");
  if (a.status !== "Draft") throw new AppError("The document is frozen.", 409);
  if (!String(b.name).toLowerCase().endsWith(".pdf")) throw new AppError("Choose a PDF file.");
  if (!(Number(b.size) > 0 && Number(b.size) <= DOCUMENT_MAX_BYTES)) throw new AppError(DOCUMENT_SIZE_MESSAGE);
  refuseStaleDraft(a, b);
  const ws = a.workspaceId;
  const verdict = await (d.spend ?? realSpend)(d.sb, DOCUMENT_TOOL, "workspace:" + ws, 20, 10);
  refuseVerdict(verdict, () => "You can upload up to 20 PDFs every 10 minutes. Try again shortly.");
  try {
    await d.store.sweepUploads(ws, new Date(Date.now() - SWEEP_AFTER_MS).toISOString());
  } catch {
    // The limit is already spent: a failed sweep must not cost the user their upload.
    console.error("[signroom] quarantine cleanup failed");
  }
  const ticket = await d.store.createUpload(ws, a.id);
  return { uploadId: ticket.id, path: ticket.path, token: ticket.token };
}

/**
 * The second half of SR route.ts "upload": takes the ticket once, then checks the
 * uploaded file (size, PDF header, virus scan, structure), brands it, stores it and
 * points the draft at it. Nothing is stored until every check has passed, and the
 * quarantine object is deleted however this ends. Never logs the name or bytes.
 */
export async function finishUpload(d: MailDeps, user: SignedInUser, id: string, b: Body): Promise<Agreement> {
  const { ctx, a } = await openAgreement(d.store, user, id, "upload");
  const ws = a.workspaceId;
  const ticket = await d.store.takeUpload(ws, String(b.uploadId ?? ""));
  if (!ticket) throw new AppError(UPLOAD_GONE_MESSAGE, 404);
  try {
    if (ticket.agreementId !== a.id) throw new AppError(UPLOAD_GONE_MESSAGE, 404);
    const bytes = await d.store.readQuarantine(ticket.path);
    if (!bytes) throw new AppError(UPLOAD_GONE_MESSAGE, 404);
    if (!bytes.length || bytes.length > DOCUMENT_MAX_BYTES) throw new AppError(DOCUMENT_SIZE_MESSAGE);
    if (!looksLikePdf(bytes)) throw new AppError("This file is not a PDF.");
    const scan = await scanPdf(
      bytes,
      { ...(d.scan ?? { fetch, apiKey: undefined }), timeoutMs: DOCUMENT_SCAN_TIMEOUT_MS },
      { fileName: "agreement.pdf", offMessage: DOCUMENT_SCAN_OFF_MESSAGE },
    );
    const checked = await checkPdf(bytes);

    const { a: fresh } = await openAgreement(d.store, user, id, "upload");
    if (fresh.status !== "Draft") throw new AppError("The document is frozen.", 409);
    refuseStaleDraft(fresh, b);

    const brand = brandingOf(ctx.workspace);
    // The letterhead is added unless the person switched it off; a PDF that already has ours never gets a second one.
    const result = await prepareUploadedPdf(checked.bytes, brand, (w, h) => d.store.getBlob(w, h), { letterhead: b.letterhead !== false });
    const hash = await d.store.putBlob(ws, result.bytes);
    const out = await writeAgreement(
      d.store,
      fresh,
      {
        documentHash: hash,
        pages: result.pages,
        fields: [],
        sourceKind: "upload",
        branding: brand,
        revision: fresh.revision + 1,
        events: withEvent(fresh, "PDF validated and normalised for signing", user.email, {
          pages: result.pages.length,
          sourceHash: hash,
          scan: { engine: scan.engine, verdict: scan.verdict, scannedAt: scan.scannedAt },
        }).events,
      },
      "The draft changed while validating the PDF. Try again.",
    );
    return publicAgreement(out);
  } finally {
    await d.store.removeQuarantine(ticket.path);
  }
}
