// @vitest-environment node
// The payslip PDF: one page per person, with the sections a payslip has.
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { payslipPdf } from '@/lib/payslipPdf';
import type { Payslip } from '@/lib/payRun';

async function textOf(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }).promise;
  let out = '';
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    out += content.items.map((it) => ('str' in it ? it.str : '')).join(' ') + '\n';
  }
  return out.replace(/\s+/g, ' ');
}

const slip = (over: Partial<Payslip> = {}): Payslip => ({
  company: 'Fieldway Logistics Ltd', currency: 'GBP', draft: false, title: 'PAYSLIP',
  details: [['Employee', 'Sam'], ['Pay period', '1 Nov 2026 – 30 Nov 2026'], ['Pay date', '28 Nov 2026']],
  earnings: [{ label: 'Regular hours', units: 160, rate: 15, amount: 2400 }, { label: 'Bonus', amount: 100 }],
  grossPay: 2500,
  deductions: [{ label: 'Income tax', amount: 300 }, { label: 'Pension', amount: 130 }],
  totalDeductions: 430, reimbursements: 40, netPay: 2110,
  employer: [{ label: 'Employer pension', amount: 80 }],
  ytd: { gross: 9000, tax: 1100, net: 7000 }, notes: 'Pay rise from December.',
  ...over,
});

describe('payslip PDF', () => {
  it('has every section of a payslip', async () => {
    const text = await textOf(await payslipPdf([slip()]));
    for (const part of [
      'PAYSLIP', 'Fieldway Logistics Ltd', 'Employee Sam', 'Pay date 28 Nov 2026',
      'Earnings', 'Regular hours 160 15.00 2,400.00', 'Bonus', 'Gross pay GBP 2,500.00',
      'Deductions', 'Income tax 300.00', 'Pension 130.00', 'Total deductions GBP 430.00',
      'Expenses paid back (not taxed) GBP 40.00', 'NET PAY GBP 2,110.00',
      'Paid by the employer', 'Employer pension 80.00',
      'Year to date', 'Gross pay GBP 9,000.00', 'Tax GBP 1,100.00', 'Net pay GBP 7,000.00',
      'Pay rise from December.',
    ]) expect(text).toContain(part);
  });

  it('makes one page for each person', async () => {
    const bytes = await payslipPdf([slip(), slip({ details: [['Employee', 'Dana']] }), slip({ details: [['Employee', 'Tom']] })]);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
  });

  it('marks a draft, and leaves out sections with nothing in them', async () => {
    const text = await textOf(await payslipPdf([slip({ draft: true, title: 'PAYSLIP (DRAFT)', employer: [], ytd: null, reimbursements: 0, notes: null })]));
    expect(text).toContain('PAYSLIP (DRAFT)');
    expect(text).not.toContain('Paid by the employer');
    expect(text).not.toContain('Year to date');
    expect(text).not.toContain('Expenses paid back');
  });

  it('says under the title that it is an estimate, not filed with the tax office', async () => {
    const filing = { label: 'Estimate — not filed with the tax office', note: 'The tax and deductions are your employer’s own figures. This payslip has not been sent to the tax office.' };
    const text = await textOf(await payslipPdf([slip({ filing })]));
    expect(text).toContain('Estimate — not filed with the tax office');
    expect(text).toContain('has not been sent to the tax office');
    // The figures are the same with and without the label.
    for (const part of ['Gross pay GBP 2,500.00', 'Total deductions GBP 430.00', 'NET PAY GBP 2,110.00']) expect(text).toContain(part);
    expect(await textOf(await payslipPdf([slip({ filing: null })]))).not.toContain('Estimate');
  });

  it('does not fail on letters the PDF font cannot draw', async () => {
    const text = await textOf(await payslipPdf([slip({ details: [['Employee', 'Zoë 王 Ahmed']] })]));
    expect(text).toContain('Zoë ? Ahmed');
  });
});
