// Invoices laid out like Xero's: a discount on a line, payment terms that set
// the due date, and tax added up per rate ("Total VAT 20%").
import { describe, expect, it } from 'vitest';
import { taxByRate, taxWord, totals } from '../../../../api/_signroom/shared/invoiceMath';
import { PAYMENT_TERMS, dueDateFor, emptyLine, lineDrafts, linesForServer, liveTotals, termOf } from '@/lib/signroom/billing';
import type { Invoice } from '../../../../api/_signroom/shared/types';

const line = (over: Record<string, unknown> = {}) => ({ description: 'Design', quantity: '2', rate: '100.00', ...over });

describe('a discount on a line', () => {
  it('takes the percent off the line before tax', () => {
    const t = totals([line({ discountPercent: '10', taxPercent: '20' })], '0');
    expect(t.lines[0]).toMatchObject({ quantityMilli: 2000, rateMinor: 10000, discountBps: 1000, totalMinor: 18000, taxMinor: 3600 });
    expect(t.subtotalMinor).toBe(18000);
    expect(t.totalMinor).toBe(21600);
  });

  it('is left off a line that has none', () => {
    const t = totals([line(), line({ discountPercent: '0' })], '20');
    expect(t.lines[0]).not.toHaveProperty('discountBps');
    expect(t.lines[1]).not.toHaveProperty('discountBps');
    expect(t.subtotalMinor).toBe(40000);
  });

  it('cannot be more than 100 percent', () => {
    expect(() => totals([line({ discountPercent: '120' })], '0')).toThrow('A discount must be between 0 and 100 percent.');
  });

  it('is typed in the editor and sent only when there is one', () => {
    expect(emptyLine().discount).toBe('');
    const sent = linesForServer([{ ...emptyLine(), description: 'A', discount: '15' }, { ...emptyLine(), description: 'B', discount: '' }, { ...emptyLine(), description: 'C', discount: '0' }], 'line');
    expect(sent[0]).toHaveProperty('discountPercent', '15');
    expect(sent[0]).not.toHaveProperty('discount');
    expect(sent[1]).not.toHaveProperty('discountPercent');
    expect(sent[2]).not.toHaveProperty('discountPercent');
    const saved = { taxBps: 0, lines: [{ description: 'A', quantityMilli: 1000, rateMinor: 1000, totalMinor: 850, discountBps: 1500 }] } as Pick<Invoice, 'lines' | 'taxBps'>;
    expect(lineDrafts(saved)[0]!.discount).toBe('15');
    expect(liveTotals([{ ...emptyLine(), description: 'A', rate: '10.00', discount: '15' }], 'line', '0').totals?.subtotalMinor).toBe(850);
  });
});

describe('payment terms', () => {
  it('set the due date from the invoice date', () => {
    expect(PAYMENT_TERMS.map((t) => t.label)).toEqual(['Due on receipt', 'Net 7', 'Net 14', 'Net 30', 'End of next month']);
    expect(dueDateFor('2026-11-15', 'receipt')).toBe('2026-11-15');
    expect(dueDateFor('2026-11-15', 'net7')).toBe('2026-11-22');
    expect(dueDateFor('2026-11-15', 'net14')).toBe('2026-11-29');
    expect(dueDateFor('2026-11-15', 'net30')).toBe('2026-12-15');
    expect(dueDateFor('2026-11-15', 'next-month-end')).toBe('2026-12-31');
    expect(dueDateFor('2026-12-20', 'next-month-end')).toBe('2027-01-31');
    expect(dueDateFor('2027-01-10', 'next-month-end')).toBe('2027-02-28');
  });

  it('never fail on a missing date or an unknown term', () => {
    expect(dueDateFor('', 'net7')).toBe('');
    expect(dueDateFor('2026-11-15', '' as never)).toBe('2026-11-15');
    expect(dueDateFor('not a date', 'next-month-end')).toBe('not a date');
  });

  it('are read back from the two dates, or called custom', () => {
    expect(termOf('2026-11-15', '2026-12-15')).toBe('net30');
    expect(termOf('2026-11-15', '2026-11-15')).toBe('receipt');
    expect(termOf('2026-11-15', '2026-12-31')).toBe('next-month-end');
    expect(termOf('2026-11-15', '2026-12-02')).toBe('custom');
  });
});

describe('tax per rate', () => {
  const inv = (over: Partial<Invoice>): Pick<Invoice, 'lines' | 'taxBps' | 'taxMinor'> => ({ lines: [], taxBps: 0, taxMinor: 0, ...over });

  it('adds up the lines of each rate, highest rate first', () => {
    const t = totals([line({ taxPercent: '5' }), line({ taxPercent: '20' }), line({ taxPercent: '20' })], '0');
    expect(taxByRate({ ...t })).toEqual([
      { bps: 2000, taxMinor: 8000 },
      { bps: 500, taxMinor: 1000 },
    ]);
  });

  it('is one line for one rate on the whole invoice, and nothing when there is no tax', () => {
    expect(taxByRate(inv({ taxBps: 2000, taxMinor: 300, lines: [{ description: 'A', quantityMilli: 1000, rateMinor: 1500, totalMinor: 1500 }] }))).toEqual([{ bps: 2000, taxMinor: 300 }]);
    expect(taxByRate(inv({ taxBps: 0, taxMinor: 0 }))).toEqual([]);
  });

  it('is called VAT for pounds and euros, and tax for other money', () => {
    expect(taxWord('GBP')).toBe('VAT');
    expect(taxWord('EUR')).toBe('VAT');
    expect(taxWord('AED')).toBe('VAT');
    expect(taxWord('USD')).toBe('Tax');
    expect(taxWord('INR')).toBe('GST');
  });
});
