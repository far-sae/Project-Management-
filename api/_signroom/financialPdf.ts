import { PDFDocument, rgb, type PDFFont } from "pdf-lib";
import type { Branding, Invoice, InvoiceLine, Payment } from "./shared/types.js";
import { taxByRate, taxWord } from "./shared/invoiceMath.js";
import { bankAccountFor, bankLines } from "./shared/bankDetails.js";
import { AppError } from "./errors.js";
import { font, drawBranding, type BlobLoader } from "./pdf.js";
import { PAPER } from "./shared/letterhead.js";
const money = (n: number, c: string) =>
  new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: c,
    currencyDisplay: "code",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n / 100);
/** "1,250.00": an amount in a column whose heading names the currency. */
const plain = (n: number) =>
  new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n / 100);
/** The brand colour for the accent lines; the house green when it cannot be read. */
function colorOf(hex: string | undefined) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  const n = m ? parseInt(m[1]!, 16) : 0x24543b;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}
const date = (s: string) =>
  new Date(s + "T12:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
// Financial records are rendered once at issue/payment time, then stored immutably.
// Moved invoices carry a thin branding snapshot; fill the gaps like brandingOf does.
const DEFAULT_BRAND: Omit<Branding, "companyName"> = {
  address: "",
  companyNumber: "",
  taxNumber: "",
  color: "#24543b",
  fontSize: 12,
  fontFamily: "instrument",
  footer: "",
  layout: "letterhead",
  logoPosition: "left",
  paymentInstructions: "",
};
export async function financialPdf(
  i: Invoice,
  payment?: Payment,
  load?: BlobLoader,
): Promise<Uint8Array> {
  const brand: Branding = { ...DEFAULT_BRAND, ...i.branding } as Branding;
  const pdf = await PDFDocument.create();
  pdf.setTitle(
    payment ? "Receipt " + payment.receiptNumber : "Invoice " + i.number,
  );
  pdf.setProducer("TaskCalendar");
  const f = await font(pdf, brand.fontFamily, {
      bold: brand.bodyBold,
      italic: brand.bodyItalic,
    }),
    W = PAPER.width,
    H = PAPER.height,
    L = 48,
    R = W - 48;
  const bold = await font(pdf, brand.fontFamily, { bold: true });
  const top = brand.design ? H - brand.design.headerHeight - 26 : H - 122,
    bottom = brand.design ? brand.design.footerHeight + 18 : 70;
  const ink = rgb(0.13, 0.2, 0.19),
    muted = rgb(0.39, 0.45, 0.42),
    line = rgb(0.86, 0.89, 0.86),
    pale = rgb(0.95, 0.97, 0.94);
  const base = Math.max(10, Math.min(16, brand.fontSize)),
    leading = base * 1.35;
  let page = pdf.addPage([W, H]),
    y = top;
  function next() {
    if (pdf.getPageCount() >= 100)
      throw new AppError("This financial document exceeds 100 pages.");
    page = pdf.addPage([W, H]);
    y = top;
    text(
      (payment ? "PAYMENT RECEIPT" : "INVOICE") + " / CONTINUED",
      L,
      y,
      10,
      muted,
    );
    right(payment ? payment.receiptNumber : i.number, R, y, 10);
    y -= 28;
  }
  function ensure(height: number) {
    if (y - height < bottom) next();
  }
  function text(s: string, x: number, yy: number, size = base, color = ink, face: PDFFont = f) {
    page.drawText(s, { x, y: yy, font: face, size, color });
  }
  function right(s: string, x: number, yy: number, size = 10, color = ink, face: PDFFont = f) {
    while (face.widthOfTextAtSize(s, size) > 125 && size > 6) size -= 0.5;
    text(s, x - face.widthOfTextAtSize(s, size), yy, size, color, face);
  }
  function wrap(value: string, width: number, size: number) {
    const rows: string[] = [];
    for (const para of value.replace(/\r/g, "").split("\n")) {
      let row = "";
      for (const word of para.split(/\s+/)) {
        if (row && f.widthOfTextAtSize(row + " " + word, size) > width) {
          rows.push(row);
          row = "";
        }
        for (const char of (row ? " " : "") + word) {
          if (row && f.widthOfTextAtSize(row + char, size) > width) {
            rows.push(row);
            row = "";
          }
          row += char;
        }
      }
      rows.push(row);
    }
    return rows;
  }
  function paragraph(value: string, size = 10, color = muted, width = R - L) {
    for (const row of wrap(value, width, size)) {
      ensure(size * 1.45);
      text(row, L, y, size, color);
      y -= size * 1.45;
    }
  }
  function rule(yy: number) {
    page.drawLine({
      start: { x: L, y: yy },
      end: { x: R, y: yy },
      color: line,
      thickness: 0.6,
    });
  }
  const draft = i.status === "Draft" && !payment;
  const word = taxWord(i.currency);
  const accent = colorOf(brand.color);
  // Title, top left, as on a Xero invoice. The logo is part of the letterhead.
  text(
    payment ? "PAYMENT RECEIPT" : draft ? "DRAFT - INVOICE" : "INVOICE",
    L,
    y,
    payment ? 26 : 30,
    ink,
    bold,
  );
  y -= 40;

  // Three columns: who it is for, the invoice's own facts, and who it is from.
  const customer = i.customer!;
  const buyer = [
    customer.name,
    customer.contactName,
    customer.billingAddress,
    customer.email,
    customer.companyNumber && "Company no. " + customer.companyNumber,
  ]
    .filter(Boolean)
    .join("\n");
  const facts: [string, string][] = payment
    ? [
        ["Payment date", date(payment.paidOn)],
        ["Receipt number", payment.receiptNumber],
        ["For invoice", i.number],
      ]
    : [
        ["Invoice date", date(i.issueDate)],
        ["Invoice number", i.number],
      ];
  if (i.project) facts.push(["Reference", i.project]);
  if (brand.taxNumber) facts.push([word === "Tax" ? "Tax number" : `${word} number`, brand.taxNumber]);
  const seller = [
    brand.companyName,
    // A letterhead design that prints the address already keeps it in one place.
    brand.design?.elements.address.visible ? "" : brand.address,
    brand.companyNumber && "Company no. " + brand.companyNumber,
  ]
    .filter(Boolean)
    .join("\n");
  const COL2 = L + 180,
    COL3 = L + 340;
  const columns: Array<{ x: number; width: number; label: string; body: string }> = [
    { x: L, width: 165, label: payment ? "RECEIVED FROM" : "BILL TO", body: buyer },
    { x: COL3, width: R - COL3, label: "FROM", body: seller },
  ];
  const size = Math.min(base, 11);
  const tallest =
    Math.max(...columns.map((c) => wrap(c.body, c.width, size).length)) * 15 + 40;
  if (tallest > y - bottom - 120) {
    // Too long for side by side: one under the other.
    for (const c of columns) {
      text(c.label, L, y, 8, muted);
      y -= 16;
      paragraph(c.body, size, ink);
      y -= 10;
    }
    for (const [label, value] of facts) paragraph(`${label}: ${value}`, 10, ink);
    y -= 20;
  } else {
    const blockTop = y;
    let lowest = y;
    for (const c of columns) {
      let cy = blockTop;
      text(c.label, c.x, cy, 8, muted);
      cy -= 16;
      for (const row of wrap(c.body, c.width, size)) {
        text(row, c.x, cy, size);
        cy -= 15;
      }
      lowest = Math.min(lowest, cy);
    }
    let fy = blockTop;
    for (const [label, value] of facts) {
      text(label, COL2, fy, 8, muted);
      fy -= 13;
      for (const row of wrap(value, COL3 - COL2 - 16, 10)) {
        text(row, COL2, fy, 10, ink, label === "Invoice number" ? bold : f);
        fy -= 13;
      }
      fy -= 7;
    }
    lowest = Math.min(lowest, fy);
    // No fixed spacer: the table follows the tallest column.
    y = lowest - 16;
  }

  // The lines: Description, Qty, Unit price, (Disc.), VAT, Amount, as Xero prints them.
  const lines = payment
    ? [
        {
          description: `Payment received against invoice ${i.number}`,
          quantityMilli: 1000,
          rateMinor: payment.amountMinor,
          totalMinor: payment.amountMinor,
        } as InvoiceLine,
      ]
    : i.lines;
  const discounted = lines.some((l) => (l.discountBps ?? 0) > 0);
  const X = discounted
    ? { qty: 292, price: 372, disc: 414, tax: 456, describe: 190 }
    : { qty: 312, price: 400, disc: 0, tax: 452, describe: 205 };
  function tableHeader() {
    ensure(40);
    page.drawLine({ start: { x: L, y: y + 2 }, end: { x: R, y: y + 2 }, color: accent, thickness: 1.5 });
    page.drawRectangle({ x: L, y: y - 26, width: R - L, height: 28, color: pale });
    text("DESCRIPTION", L + 10, y - 15, 8, muted, bold);
    right("QTY", X.qty, y - 15, 8, muted, bold);
    right("UNIT PRICE", X.price, y - 15, 8, muted, bold);
    if (discounted) right("DISC.", X.disc, y - 15, 8, muted, bold);
    right(word.toUpperCase(), X.tax, y - 15, 8, muted, bold);
    right(`AMOUNT ${i.currency}`, R - 8, y - 15, 8, muted, bold);
    y -= 42;
  }
  tableHeader();
  for (const l of lines) {
    const rows = wrap(
      l.description +
        (l.billingType && l.billingType !== "One-off"
          ? ` · ${l.billingType === "Custom" ? l.billingLabel : l.billingType}`
          : ""),
      X.describe,
      base,
    );
    let first = true;
    while (rows.length) {
      if (y - leading - 14 < bottom) {
        next();
        tableHeader();
      }
      const count = Math.max(1, Math.floor((y - bottom - 16) / leading));
      const part = rows.splice(0, count);
      const start = y;
      for (const row of part) {
        text(row, L + 10, y, base);
        y -= leading;
      }
      if (first) {
        right(String(l.quantityMilli / 1000), X.qty, start, 10);
        right(plain(l.rateMinor), X.price, start, 10);
        if (discounted) right(l.discountBps ? `${l.discountBps / 100}%` : "", X.disc, start, 9);
        right(payment ? "—" : `${(l.taxBps ?? i.taxBps) / 100}%`, X.tax, start, 9);
        right(plain(l.totalMinor), R - 8, start, 10);
        first = false;
      }
      y -= 8;
      rule(y);
      y -= 12;
      if (rows.length) {
        next();
        tableHeader();
      }
    }
  }

  // Totals, on the right under the lines.
  const paid = i.payments.reduce((n, p) => n + p.amountMinor, 0);
  const groups = payment ? [] : taxByRate(i);
  ensure(payment ? 142 : 80 + groups.length * 22 + (paid ? 50 : 0));
  y -= 8;
  const TX = 318;
  const totalRow = (label: string, value: string, strong = false) => {
    text(label, TX, y, 10, strong ? ink : muted, strong ? bold : f);
    right(value, R - 8, y, strong ? 11 : 10.5, ink, strong ? bold : f);
    y -= 22;
  };
  const box = (label: string, value: string) => {
    page.drawRectangle({ x: TX - 12, y: y - 21, width: R - TX + 12, height: 39, color: ink });
    text(label, TX, y - 6, 8.5, rgb(1, 1, 1), bold);
    right(value, R - 10, y - 7, 14, rgb(1, 1, 1), bold);
    y -= 48;
  };
  if (payment) {
    totalRow("Invoice total", money(i.totalMinor, i.currency));
    const previous = i.payments.reduce((n, p) => n + p.amountMinor, 0);
    totalRow("Previously received", money(previous, i.currency));
    totalRow("Remaining balance", money(i.totalMinor - previous - payment.amountMinor, i.currency));
    box("PAYMENT RECEIVED", money(payment.amountMinor, i.currency));
  } else {
    totalRow("Subtotal", money(i.subtotalMinor, i.currency));
    const taxName = word === "Tax" ? "tax" : word;
    for (const g of groups) totalRow(`Total ${taxName} ${g.bps / 100}%`, money(g.taxMinor, i.currency));
    if (paid) {
      page.drawLine({ start: { x: TX, y: y + 14 }, end: { x: R, y: y + 14 }, color: ink, thickness: 0.8 });
      totalRow(`TOTAL ${i.currency}`, money(i.totalMinor, i.currency), true);
      totalRow("Less amount paid", money(paid, i.currency));
      box(`AMOUNT DUE ${i.currency}`, money(i.totalMinor - paid, i.currency));
    } else {
      box(`TOTAL ${i.currency}`, money(i.totalMinor, i.currency));
    }
  }

  if (payment) {
    paragraph("Payment method: " + payment.method, 10, ink);
    paragraph("Reference: " + (payment.reference || "Not provided"), 10, ink);
    y -= 12;
    paragraph(
      "This receipt records a payment entered by the issuer. It does not initiate or collect a payment.",
      9,
    );
  } else {
    ensure(30);
    text(`Due date: ${date(i.dueDate)}`, L, y, 11, ink, bold);
    y -= 22;
    if (i.notes) {
      ensure(35);
      text("Notes", L, y, 10, ink, bold);
      y -= 15;
      paragraph(i.notes, 10, ink);
      y -= 8;
    }
    ensure(35);
    text("Payment details", L, y, 10, ink, bold);
    y -= 15;
    // The bank account kept for this invoice's currency, in its region's own details, then any other notes.
    const account = bankAccountFor(brand.bankAccounts, i.currency);
    if (account) for (const row of bankLines(account)) paragraph(row, 10, ink);
    if (brand.paymentInstructions) {
      if (account) y -= 4;
      paragraph(brand.paymentInstructions, 10, ink);
    }
    if (!account && !brand.paymentInstructions) paragraph("Contact the issuer for payment instructions.", 10, ink);
    paragraph(`Please use ${i.number} as the payment reference.`, 10, ink);
  }
  await drawBranding(pdf, brand, load);
  if (!brand.design)
    pdf.getPages().forEach((p) => {
      // The accent colour along the bottom of each page, as in Xero's invoice look.
      p.drawLine({ start: { x: L, y: 58 }, end: { x: R, y: 58 }, color: accent, thickness: 1.5 });
    });
  if (!brand.design)
    pdf.getPages().forEach((p, n) =>
      p.drawText(`${n + 1} / ${pdf.getPageCount()}`, {
        x: L,
        y: 29,
        font: f,
        size: 8,
        color: muted,
      }),
    );
  return pdf.save();
}

export function sampleFinancial(brand: Branding, receipt = false, load?: BlobLoader): Promise<Uint8Array> {
  const i: Invoice = {
    id: "design-preview",
    workspaceId: "preview",
    clientId: "sample",
    createdBy: "preview",
    revision: 1,
    status: "Issued",
    number: "INV-2026-00005",
    project: "Brand & digital services",
    currency: "GBP",
    issueDate: "2026-11-11",
    dueDate: "2026-11-25",
    created: "2026-11-11T12:00:00Z",
    updated: "2026-11-11T12:00:00Z",
    branding: brand,
    customer: {
      name: "Sample Client Ltd",
      contactName: "Client Accounts Team",
      email: "accounts@example.test",
      companyNumber: "",
      billingAddress: "12 Example Street\nLondon",
    },
    lines: [
      {
        description: "Digital marketing services\nMonthly retainer",
        quantityMilli: 1000,
        rateMinor: 50000,
        totalMinor: 50000,
      },
      {
        description: "Application development\nProject milestone",
        quantityMilli: 1000,
        rateMinor: 75000,
        totalMinor: 75000,
      },
      {
        description: "Automation & reporting",
        quantityMilli: 2000,
        rateMinor: 12500,
        totalMinor: 25000,
      },
    ],
    taxBps: 2000,
    subtotalMinor: 150000,
    taxMinor: 30000,
    totalMinor: 180000,
    notes: "Design preview only. No payment is requested.",
    payments: [],
    events: [],
  };
  const p: Payment = {
    id: "preview",
    receiptNumber: "RCT-2026-00005",
    amountMinor: 180000,
    paidOn: "2026-11-11",
    reference: "SAMPLE / PREVIEW ONLY",
    method: "Bank transfer",
    receiptHash: "",
    recordedAt: "2026-11-11T12:00:00Z",
  };
  return financialPdf(i, receipt ? p : undefined, load);
}
