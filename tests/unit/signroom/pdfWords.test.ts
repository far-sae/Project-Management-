// @vitest-environment node
// Uploading a PDF opens its words in the editor, so the agreement can be changed.
import { describe, expect, it } from 'vitest';
import { authoredPdf } from '../../../api/_signroom/agreementPdf';
import type { Branding } from '../../../api/_signroom/shared/types';
import { readPdfWords, wordsToMarkup, type PdfLine } from '@/lib/signroom/pdfWords';

const pdfjs = () => import('pdfjs-dist/legacy/build/pdf.mjs');

const brand: Branding = {
  companyName: 'Northwind Studio Ltd',
  address: '1 High Street\nLondon',
  companyNumber: '12345678',
  taxNumber: 'GB123',
  color: '#24543b',
  fontSize: 12,
  fontFamily: 'instrument',
  footer: 'Thanks',
  layout: 'letterhead',
  logoPosition: 'left',
  paymentInstructions: '',
};

const long = 'This Agreement is made between the Provider and the Client, and it runs over a long line that wraps onto the next line of the page.';
const text = [
  '## 1. Parties',
  long,
  '',
  '- First point',
  '- Second point',
  '---PAGE BREAK---',
  '## 2. Fees',
  'The fee is £500 a month.',
].join('\n');

describe('reading the words of an uploaded PDF', () => {
  it('gives back the exact text of a PDF this app made', async () => {
    const made = await authoredPdf('Website agreement', text, brand);
    expect(await readPdfWords(made.bytes, { pdfjs: await pdfjs() })).toEqual({ title: 'Website agreement', content: text });
  }, 30000);

  it('reads an older PDF from the page: no letterhead, initials, page numbers or signature box', async () => {
    const made = await authoredPdf('Website agreement', text, brand);
    const out = await readPdfWords(made.bytes, { pdfjs: await pdfjs(), useSource: false });
    expect(out?.title).toBe('Website agreement');
    const lines = out!.content.split('\n');
    expect(lines).toContain('## 1. Parties');
    expect(lines).toContain(long);
    expect(lines).toContain('- First point');
    expect(lines).toContain('- Second point');
    expect(lines).toContain('## 2. Fees');
    expect(lines).toContain('The fee is £500 a month.');
    for (const gone of ['Northwind Studio Ltd', 'Client initials', 'Client signature', 'Full name', '/ 2', 'High Street']) {
      expect(out!.content).not.toContain(gone);
    }
  }, 30000);
});

describe('lines that are not wrapped', () => {
  it('keeps short lines one under the other apart, and still joins a line that wrapped', async () => {
    const own = [
      '- **Commencement Date** means 10/12/2026.',
      '**Project** means the design, build and launch of the Client website.',
      '**Project Fee** means the fixed price of £6,000.',
      long,
    ].join('\n');
    const made = await authoredPdf('Definitions', own, brand);
    const out = await readPdfWords(made.bytes, { pdfjs: await pdfjs(), useSource: false });
    expect(out!.content.split('\n')).toEqual([
      '- Commencement Date means 10/12/2026.',
      'Project means the design, build and launch of the Client website.',
      'Project Fee means the fixed price of £6,000.',
      long,
    ]);
  }, 30000);
});

describe('turning lines of a page into agreement text', () => {
  const line = (over: Partial<PdfLine>): PdfLine => ({ page: 1, cells: ['Words'], x: 48, y: 700, size: 12, ...over });

  it('puts cells far apart into a table row', () => {
    const out = wordsToMarkup([
      line({ cells: ['Service', 'Description'], y: 700, size: 9 }),
      line({ cells: ['Website', 'Design and build'], y: 671, size: 9 }),
      line({ cells: ['After the table.'], y: 630 }),
    ]);
    expect(out.content.split('\n')).toEqual(['| Service | Description |', '| --- | --- |', '| Website | Design and build |', '', 'After the table.']);
  });

  it('gives nothing for a PDF without words (a scan)', () => {
    expect(wordsToMarkup([]).content).toBe('');
  });
});
