import { PDFDocument, rgb, type PDFFont } from "pdf-lib";
import { AppError } from "./errors.js";
import { font, drawBranding, type BlobLoader } from "./pdf.js";
import { PAPER } from "./shared/letterhead.js";
import { parseInline, parseLine, plainOf, type Align, type Run } from "./shared/agreementMarkup.js";
import type { Agreement, Branding, PageInfo, SignSlot } from "./shared/types.js";

type Built = { bytes: Uint8Array; pages: PageInfo[] };

/** The sample the design preview draws for "Agreement" (SR's branding-preview). */
export const AGREEMENT_SAMPLE = {
  title: "Company branding preview",
  content:
    "# A clear, consistent company document\nThis sample shows your saved logo, letterhead, colours and typography.\n\nNew agreements, invoices and receipts use these settings. Existing issued documents retain their original branding.",
};

/**
 * Draws an agreement from its text (the marks are in shared/agreementMarkup.ts):
 * headings in bold, lists with bullets or numbers, tables, page breaks, lines
 * across the page, centred and right-aligned lines, and bold, italic and
 * underlined words. Ported from SR pdf.ts authoredPdf; returns the bytes
 * rather than storing them.
 */
export async function authoredPdf(
  title: string,
  content: string,
  branding?: Branding,
  load?: BlobLoader,
  /** false for a record to read (the completion record): no client initials, no signature box. */
  opts: { clientSlots?: boolean } = {},
): Promise<Built> {
  const clientSlots = opts.clientSlots !== false;
  if (!content.trim()) throw new AppError("Write the agreement before preparing the PDF.");
  if (/\{\{[^}]+\}\}/.test(content)) throw new AppError("Resolve all {{placeholders}} before preparing the PDF.");
  if (content.length > 200000) throw new AppError("The document is too long.");
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setProducer("TaskCalendar");

  // The body's own style (Document settings) is where each word starts; a bold or italic word adds to it.
  const baseBold = Boolean(branding?.bodyBold);
  const baseItalic = Boolean(branding?.bodyItalic);
  const fonts = new Map<string, PDFFont>();
  const fontFor = async (bold: boolean, italic: boolean): Promise<PDFFont> => {
    const key = `${bold}:${italic}`;
    let found = fonts.get(key);
    if (!found) {
      found = await font(pdf, branding?.fontFamily, { bold, italic });
      fonts.set(key, found);
    }
    return found;
  };
  const f = await fontFor(baseBold, baseItalic);
  const bold = await fontFor(true, baseItalic);

  const ink = rgb(0.13, 0.18, 0.2);
  const LEFT = 48;
  const WIDTH = 499;
  const bodySize = branding?.fontSize || 12;
  const top = branding?.design ? PAPER.height - branding.design.headerHeight - 34 : branding ? 695 : 780;
  // Under the words, at the foot of every page, a place is kept for the client's initials.
  const base = branding?.design ? branding.design.footerHeight + 16 : 65;
  const INITIALS_HEIGHT = 22;
  const bottom = base + INITIALS_HEIGHT + 12;
  let page = pdf.addPage([595.28, 841.89]),
    y = top;
  const add = () => {
    page = pdf.addPage([595.28, 841.89]);
    y = top;
  };

  type Word = { text: string; font: PDFFont; underline: boolean };
  /** A line's words with the font each is drawn in. Spaces are kept as their own words so a line can be measured. */
  const wordsOf = async (runs: Run[], forceBold = false): Promise<Word[]> => {
    const out: Word[] = [];
    for (const run of runs) {
      const runFont = await fontFor(forceBold || baseBold || run.bold, baseItalic || run.italic);
      for (const piece of run.text.split(/(\s+)/)) if (piece) out.push({ text: /^\s+$/.test(piece) ? " " : piece, font: runFont, underline: run.underline });
    }
    return out;
  };

  /**
   * Draws words wrapped to the width, starting at `indent`. `lead` is drawn
   * once in front of the first line (a bullet or a number) and later lines
   * start under the words, not under it.
   */
  const paragraph = (words: Word[], size: number, align: Align, indent = 0, lead = "") => {
    const leadWidth = lead ? f.widthOfTextAtSize(lead, size) : 0;
    const startX = LEFT + indent + leadWidth;
    const room = WIDTH - indent - leadWidth;
    const width = (w: Word) => w.font.widthOfTextAtSize(w.text, size);
    const lines: Word[][] = [];
    let line: Word[] = [];
    let used = 0;
    const push = () => {
      while (line.length && line[line.length - 1].text === " ") line.pop();
      lines.push(line);
      line = [];
      used = 0;
    };
    for (let word of words) {
      if (word.text === " " && line.length === 0) continue;
      let w = width(word);
      if (used + w > room && line.length) push();
      if (word.text === " " && line.length === 0) continue;
      // A word longer than the whole line is cut where it must be.
      if (w > room) {
        let part = "";
        for (const char of word.text) {
          if (word.font.widthOfTextAtSize(part + char, size) > room && part) {
            line.push({ ...word, text: part });
            push();
            part = "";
          }
          part += char;
        }
        word = { ...word, text: part };
        w = width(word);
      }
      line.push(word);
      used += w;
    }
    push();
    lines.forEach((words, index) => {
      if (y < bottom) add();
      const lineWidth = words.reduce((sum, w) => sum + width(w), 0);
      let x = align === "center" ? LEFT + indent + (WIDTH - indent - lineWidth) / 2 : align === "right" ? LEFT + WIDTH - lineWidth : startX;
      if (index === 0 && lead && align === "left") page.drawText(lead, { x: LEFT + indent, y, size, font: f, color: ink });
      for (const w of words) {
        const ww = width(w);
        if (w.text !== " ") page.drawText(w.text, { x, y, size, font: w.font, color: ink });
        if (w.underline) page.drawLine({ start: { x, y: y - size * 0.15 }, end: { x: x + ww, y: y - size * 0.15 }, thickness: Math.max(0.5, size / 20), color: ink });
        x += ww;
      }
      y -= size * 1.65;
    });
  };

  paragraph(await wordsOf([{ text: title, bold: false, italic: false, underline: false }]), 22, "left");
  y -= 18;

  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const block = parseLine(lines[i]);
    if (block.kind === "pagebreak") {
      add();
      continue;
    }
    if (block.kind === "divider") continue;
    if (block.kind === "blank") {
      y -= bodySize * 0.8;
      continue;
    }
    if (block.kind === "rule") {
      if (y < bottom + 10) add();
      y -= 4;
      page.drawLine({ start: { x: LEFT, y: y + bodySize * 0.4 }, end: { x: LEFT + WIDTH, y: y + bodySize * 0.4 }, thickness: 0.7, color: rgb(0.75, 0.78, 0.8) });
      y -= bodySize;
      continue;
    }
    if (block.kind === "row") {
      // The first row of a table is its header when a divider row follows it.
      const header = parseLine(lines[i + 1] ?? "").kind === "divider";
      if (y < bottom + 20) add();
      const w = WIDTH / Math.max(1, block.cells.length);
      const cellFont = header ? bold : f;
      block.cells.forEach((cell, n) => {
        page.drawRectangle({ x: LEFT + n * w, y: y - 10, width: w, height: 26, borderWidth: 0.6, borderColor: rgb(0.8, 0.83, 0.8) });
        let label = plainOf(cell);
        while (label && cellFont.widthOfTextAtSize(label, 9) > w - 12) label = label.slice(0, -1);
        page.drawText(label, { x: LEFT + 6 + n * w, y: y - 1, size: 9, font: cellFont, color: ink });
      });
      y -= 29;
      continue;
    }
    if (block.kind === "heading") {
      y -= 9;
      paragraph(await wordsOf(parseInline(block.text), true), block.level === 1 ? 18 : block.level === 2 ? 14 : 12.5, block.align);
      continue;
    }
    if (block.kind === "bullet") {
      paragraph(await wordsOf(parseInline(block.text)), bodySize, block.align, 0, "• ");
      continue;
    }
    if (block.kind === "number") {
      paragraph(await wordsOf(parseInline(block.text)), bodySize, block.align, 0, `${block.number}. `);
      continue;
    }
    paragraph(await wordsOf(parseInline(block.text)), bodySize, block.align);
  }
  // Only the client signs: their name, signature and date, kept together on the last page.
  // When the box does not fit under the words, it starts a new page rather than break in two.
  const light = rgb(0.72, 0.75, 0.74);
  const muted = rgb(0.4, 0.45, 0.45);
  const PW = 595.28;
  const PH = 841.89;
  const round = (n: number) => Math.round(n * 10000) / 10000;
  const slotAt = (kind: SignSlot["kind"], x: number, yBottom: number, w: number, h: number): SignSlot => ({
    kind, x: round(x / PW), y: round((PH - (yBottom + h)) / PH), width: round(w / PW), height: round(h / PH),
  });
  const ROWS: Array<[SignSlot["kind"], string, number, number]> = [
    ["full_name", "Full name", 230, 22],
    ["signature", "Signature", 230, 40],
    ["date_signed", "Date", 150, 22],
  ];
  const boxHeight = 12 + 18 + 20 + ROWS.reduce((sum, [, , , h]) => sum + h + 10, 0);
  const lastSlots: SignSlot[] = [];
  if (clientSlots) {
    if (y - boxHeight < bottom) add();
    y -= 12;
    page.drawText("Client signature", { x: LEFT, y, size: 13, font: bold, color: ink });
    y -= 18;
    page.drawText("Signed by the client to accept this document.", { x: LEFT, y, size: 10, font: f, color: muted });
    y -= 20;
    for (const [kind, label, w, h] of ROWS) {
      const boxBottom = y - h;
      page.drawText(label, { x: LEFT, y: boxBottom + 7, size: 10, font: f, color: ink });
      page.drawRectangle({ x: LEFT + 80, y: boxBottom, width: w, height: h, borderWidth: 0.6, borderColor: light });
      lastSlots.push(slotAt(kind, LEFT + 80, boxBottom, w, h));
      y -= h + 10;
    }
  }
  if (pdf.getPageCount() > 100) throw new AppError("The document exceeds the 100-page limit.");
  const INITIALS_WIDTH = 90;
  const initialsX = LEFT + WIDTH - INITIALS_WIDTH;
  const initialsBottom = base + 2;
  if (clientSlots)
    for (const p of pdf.getPages()) {
      p.drawText("Client initials", { x: initialsX - 70, y: initialsBottom + 7, size: 8, font: f, color: muted });
      p.drawRectangle({ x: initialsX, y: initialsBottom, width: INITIALS_WIDTH, height: INITIALS_HEIGHT, borderWidth: 0.6, borderColor: light });
    }
  const initialsSlot = slotAt("initials", initialsX, initialsBottom, INITIALS_WIDTH, INITIALS_HEIGHT);
  if (!branding?.design)
    pdf.getPages().forEach((p, i) =>
      p.drawText(`${i + 1} / ${pdf.getPageCount()}`, {
        x: 48,
        y: 29,
        size: 8,
        font: f,
        color: rgb(0.5, 0.55, 0.5),
      }),
    );
  if (branding) await drawBranding(pdf, branding, load);
  const bytes = await pdf.save();
  return {
    bytes,
    pages: pdf.getPages().map((p, i, all) => ({
      width: p.getWidth(),
      height: p.getHeight(),
      slots: !clientSlots ? [] : i === all.length - 1 ? [...lastSlots, initialsSlot] : [initialsSlot],
    })),
  };
}

/** Brands an uploaded PDF: each page is scaled into the letterhead's body area. Ported from SR brandUploadedPdf. */
export async function brandUploadedPdf(bytes: Uint8Array, brand: Branding, load?: BlobLoader): Promise<Built> {
  // a plain copy: pdf-lib misreads pooled Buffers
  const source = await PDFDocument.load(new Uint8Array(bytes)),
    pdf = await PDFDocument.create();
  for (const original of source.getPages()) {
    const w = original.getWidth(),
      h = original.getHeight();
    if (!original.node.Contents()) {
      pdf.addPage([w, h]);
      continue;
    }
    const embedded = await pdf.embedPage(original);
    const page = pdf.addPage([w, h]);
    const header = brand.design ? (brand.design.headerHeight * h) / PAPER.height + 20 : 110;
    const footer = brand.design ? (brand.design.footerHeight * h) / PAPER.height + 12 : 55;
    const scale = Math.min((w - 70) / w, (h - header - footer) / h);
    page.drawPage(embedded, {
      x: (w - w * scale) / 2,
      y: footer,
      width: w * scale,
      height: h * scale,
    });
  }
  await drawBranding(pdf, brand, load);
  return {
    bytes: await pdf.save(),
    pages: pdf.getPages().map((p) => ({ width: p.getWidth(), height: p.getHeight() })),
  };
}

/**
 * The final (or, with `partial`, sender-signed) PDF: every accepted field is drawn on the frozen source.
 * Ported from SR finalPdf; the source arrives as bytes, and a ticked box draws a tick only when the
 * embedded font has one (Ruling A11), otherwise an X.
 */
export async function finalPdf(a: Agreement, source: Uint8Array, partial = false): Promise<Uint8Array> {
  if (!a.frozen) throw Error("Missing frozen revision");
  const pdf = await PDFDocument.load(new Uint8Array(source));
  const f = await font(pdf);
  const tick = f.getCharacterSet().includes(0x2713) ? "✓" : "X";
  for (const field of a.frozen.fields) {
    const p = a.participants.find((p) => p.id === field.participantId);
    if (!p || p.progress !== "signed") {
      if (partial) continue;
      throw Error("Missing accepted submission");
    }
    const page = pdf.getPage(field.page - 1);
    const { width: w, height: h } = page.getSize();
    const x = field.x * w,
      y = h - (field.y + field.height) * h,
      width = field.width * w,
      height = field.height * h;
    let value =
      field.kind === "signature"
        ? p.signature || ""
        : field.kind === "date_signed"
          ? new Date(p.signedAt!).toISOString().slice(0, 10)
          : String(p.values?.[field.id] ?? "");
    if (field.kind === "checkbox") value = p.values?.[field.id] ? tick : "";
    if (field.kind === "signature" && p.drawing) {
      try {
        const image = await pdf.embedPng(new Uint8Array(Buffer.from(p.drawing.split(",")[1], "base64")));
        page.drawImage(image, { x, y, width, height });
        continue;
      } catch {
        throw Error("Invalid accepted signature image");
      }
    }
    let size = Math.min(field.kind === "signature" ? 20 : 12, height * 0.7);
    while (f.widthOfTextAtSize(value, size) > width - 5 && size > 5) size -= 0.5;
    page.drawText(value, {
      x: x + 2,
      y: y + Math.max(2, (height - size) / 2),
      font: f,
      size,
      color: rgb(0.1, 0.16, 0.24),
    });
  }
  pdf.setModificationDate(new Date(a.updated));
  return pdf.save();
}

/**
 * The completion record. Ported from SR pdf.ts completionPdf (330–343); it
 * returns the bytes rather than storing them, and its Verification line says
 * how access is really verified (SR's named a local sandbox inbox).
 */
/** "17 November 2026, 09:30:00 UTC": a server time as people read it. Anything else stays as it is. */
export function readableUtc(at: string | undefined | null): string {
  if (!at) return "";
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return String(at);
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(d);
  return `${day}, ${time} UTC`;
}

export async function completionPdf(a: Agreement, source: string, final: string, load?: BlobLoader): Promise<Uint8Array> {
  const sender = a.frozen?.sender;
  const signers = a.participants
    .map((p) => `${p.name} <${p.email}> — ${p.role} — ${p.progress}${p.signedAt ? ` on ${readableUtc(p.signedAt)}` : ""}`)
    .join("\n");
  const timeline = (a.finalSnapshot || a.events).map((e) => `${e.seq}. ${readableUtc(e.at)} — ${e.type} — ${e.actor}`).join("\n");
  const content = [
    "# Completion record",
    `This record shows how “${a.title}” was signed.`,
    "",
    `Reference: ${a.id}`,
    `Sent by: ${sender?.name || "the sender"}${sender?.email ? ` (${sender.email})` : ""}${sender?.workspaceName ? `, ${sender.workspaceName}` : ""}`,
    `Consent ${a.frozen?.consent.version}: ${a.frozen?.consent.text}`,
    "Verification: email access verified by a one-time code sent to the invited address. This verifies mailbox access, not legal identity.",
    "All timestamps are server UTC.",
    "",
    "# Signers",
    signers,
    "",
    "# What happened",
    timeline,
    "",
    "# Proof the document was not changed",
    "Each file has a fingerprint (SHA-256). If anybody changes the file, its fingerprint no longer matches the one written here.",
    `Document as sent: ${source}`,
    `Final signed document: ${final}`,
    "",
    "Application-level evidence export. No certificate or universal enforceability claim is made.",
  ].join("\n");
  return (await authoredPdf(a.title + " — completion record", content, a.frozen?.branding || a.branding, load, { clientSlots: false })).bytes;
}

/** Checks a drawn signature (a small PNG data URL). Ported from SR validateDrawing. */
export async function validateDrawing(data: unknown): Promise<void> {
  if (!data) return;
  const value = String(data);
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value) || value.length > 200000)
    throw new AppError("Use a small PNG signature drawing.");
  try {
    const pdf = await PDFDocument.create();
    const image = await pdf.embedPng(new Uint8Array(Buffer.from(value.split(",")[1], "base64")));
    if (image.width > 2000 || image.height > 1000) throw Error("Image too large");
  } catch {
    throw new AppError("The drawn signature is invalid. Clear it or use your typed signature.");
  }
}
