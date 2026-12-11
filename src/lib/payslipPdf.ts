// Payslips as a PDF, one page per person, made in the browser from the pay
// run's own figures. The sections follow the usual payslip: details, earnings,
// deductions, expenses paid back, net pay, what the employer pays on top, and
// the year to date.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Payslip } from '@/lib/payRun';

const W = 595.28;
const H = 841.89;
const L = 48;
const R = W - 48;
const ink = rgb(0.11, 0.13, 0.16);
const muted = rgb(0.42, 0.45, 0.5);
const line = rgb(0.87, 0.88, 0.9);
const pale = rgb(0.96, 0.97, 0.98);

const number = (n: number): string =>
  new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const units = (n: number): string => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 }).format(n);

export async function payslipPdf(slips: Payslip[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(slips.length === 1 ? 'Payslip' : 'Payslips');
  pdf.setProducer('TaskCalendar');
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const b = await pdf.embedFont(StandardFonts.HelveticaBold);
  // The standard PDF font draws Western letters only; any other letter becomes "?" instead of failing.
  const known = new Set(f.getCharacterSet());
  const safe = (s: string): string => Array.from(s).map((c) => (known.has(c.codePointAt(0)!) ? c : '?')).join('');

  for (const slip of slips) {
    const page = pdf.addPage([W, H]);
    let y = H - 64;
    const money = (n: number): string => `${slip.currency} ${number(n)}`;
    const text = (p: PDFPage, s: string, x: number, yy: number, size = 10, face: PDFFont = f, color = ink) =>
      p.drawText(safe(s), { x, y: yy, size, font: face, color });
    const right = (s: string, x: number, yy: number, size = 10, face: PDFFont = f, color = ink) =>
      text(page, s, x - face.widthOfTextAtSize(safe(s), size), yy, size, face, color);
    const rule = (yy: number) => page.drawLine({ start: { x: L, y: yy }, end: { x: R, y: yy }, thickness: 0.6, color: line });

    text(page, slip.title, L, y, 22, b);
    right(slip.company, R, y + 4, 12, b);
    y -= 34;

    // Until a payroll partner files for the country, the payslip says under its title that it is an estimate.
    if (slip.filing) {
      page.drawRectangle({ x: L, y: y - 20, width: R - L, height: 36, color: pale });
      text(page, slip.filing.label, L + 8, y + 2, 10, b);
      text(page, slip.filing.note.slice(0, 130), L + 8, y - 11, 8, f, muted);
      y -= 42;
    }

    // Details in two columns.
    const half = Math.ceil(slip.details.length / 2);
    slip.details.forEach(([label, value], n) => {
      const x = n < half ? L : L + 260;
      const row = n < half ? n : n - half;
      text(page, label, x, y - row * 18, 9, f, muted);
      text(page, value, x + 80, y - row * 18, 10);
    });
    y -= half * 18 + 14;

    const section = (title: string, columns: Array<[string, number]>) => {
      page.drawRectangle({ x: L, y: y - 8, width: R - L, height: 22, color: pale });
      text(page, title, L + 8, y, 10, b);
      for (const [label, x] of columns) right(label, x, y, 8, b, muted);
      y -= 26;
    };
    const totalRow = (label: string, value: string) => {
      rule(y + 12);
      text(page, label, L + 8, y, 10, b);
      right(value, R - 8, y, 10, b);
      y -= 32;
    };

    section('Earnings', [['Units', 330], ['Rate', 420], ['Amount', R - 8]]);
    for (const e of slip.earnings) {
      text(page, e.label, L + 8, y);
      if (e.units !== undefined) right(units(e.units), 330, y);
      if (e.rate !== undefined) right(number(e.rate), 420, y);
      right(number(e.amount), R - 8, y);
      y -= 18;
    }
    totalRow('Gross pay', money(slip.grossPay));

    section('Deductions', [['Amount', R - 8]]);
    if (!slip.deductions.length) {
      text(page, 'Nothing was taken off.', L + 8, y, 10, f, muted);
      y -= 18;
    }
    for (const d of slip.deductions) {
      text(page, d.label, L + 8, y);
      right(number(d.amount), R - 8, y);
      y -= 18;
    }
    totalRow('Total deductions', money(slip.totalDeductions));

    if (slip.reimbursements > 0) {
      text(page, 'Expenses paid back (not taxed)', L + 8, y);
      right(money(slip.reimbursements), R - 8, y);
      y -= 34;
    }

    page.drawRectangle({ x: L, y: y - 16, width: R - L, height: 36, color: ink });
    text(page, 'NET PAY', L + 12, y - 2, 10, b, rgb(1, 1, 1));
    right(money(slip.netPay), R - 12, y - 3, 15, b, rgb(1, 1, 1));
    y -= 50;

    if (slip.employer.length) {
      section('Paid by the employer', [['Amount', R - 8]]);
      for (const e of slip.employer) {
        text(page, e.label, L + 8, y);
        right(number(e.amount), R - 8, y);
        y -= 18;
      }
      text(page, 'For your information. This is not taken from your pay.', L + 8, y, 8, f, muted);
      y -= 24;
    }

    if (slip.ytd) {
      section('Year to date', [['Amount', R - 8]]);
      for (const [label, amount] of [['Gross pay', slip.ytd.gross], ['Tax', slip.ytd.tax], ['Net pay', slip.ytd.net]] as const) {
        text(page, label, L + 8, y);
        right(money(amount), R - 8, y);
        y -= 18;
      }
      y -= 8;
    }

    if (slip.notes) {
      text(page, 'Notes', L, y, 10, b);
      y -= 15;
      for (const row of slip.notes.split(/\r?\n/).slice(0, 6)) {
        text(page, row.slice(0, 110), L, y, 10);
        y -= 14;
      }
    }

    text(page, 'Made from the figures on the pay run. Keep it for your records. Private: for the person named above.', L, 40, 8, f, muted);
  }
  return pdf.save();
}
