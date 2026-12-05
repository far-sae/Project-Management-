// The text a new quote starts with: the deal's price lines as a table, the
// total, how long it is valid, and where the client signs to accept it.
import { describe, expect, it } from 'vitest';
import { parseLine } from '../../../api/_signroom/shared/agreementMarkup';
import { quoteDocument } from '@/lib/signroom/quoteDocument';

const pounds = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const TODAY = new Date(2026, 11, 5);

describe('quoteDocument', () => {
  it('writes each line of the deal as a table row, with the total and the dates', () => {
    const text = quoteDocument({
      customer: 'Northwind Studio', dealName: 'Northwind website', number: 'Q-1A2B3C4D', today: TODAY, format: pounds,
      lines: [
        { description: 'Website design', quantity: 1, unitPrice: 1200 },
        { description: 'Hosting, per month', quantity: 12, unitPrice: 20.5 },
      ],
    });
    const lines = text.split('\n');
    expect(lines[0]).toBe('# Quote');
    expect(text).toContain('**Quote number:** Q-1A2B3C4D');
    expect(text).toContain('**Date:** 5 December 2026');
    expect(text).toContain('**Valid until:** 4 January 2027');
    expect(text).toContain('**For:** Northwind Studio');
    expect(text).toContain('**About:** Northwind website');
    const rows = lines.map(parseLine).filter((b) => b.kind === 'row');
    expect(rows.map((r) => (r as { cells: string[] }).cells)).toEqual([
      ['Description', 'Quantity', 'Price', 'Total'],
      ['Website design', '1', '£1,200.00', '£1,200.00'],
      ['Hosting, per month', '12', '£20.50', '£246.00'],
    ]);
    expect(text).toContain('[right] **Total: £1,446.00**');
    expect(text).toContain('By signing below, Northwind Studio accepts this quote.');
    // Nothing is left to fill in, so it can be made into a PDF straight away.
    expect(text).not.toMatch(/\{\{/);
  });

  it('uses the deal value as one line when the deal has no price lines', () => {
    const text = quoteDocument({ customer: 'Harbour Dental', dealName: 'Booking system', value: 5000, number: 'Q-9', today: TODAY, format: pounds, lines: [] });
    expect(text).toContain('| Booking system | 1 | £5,000.00 | £5,000.00 |');
    expect(text).toContain('**Total: £5,000.00**');
  });

  it('leaves blanks to fill in when there is no deal or no price yet', () => {
    const text = quoteDocument({ customer: 'Harbour Dental', number: 'Q-9', today: TODAY, format: pounds, lines: [] });
    expect(text).toContain('| {{item}} | 1 | {{price}} | {{price}} |');
    expect(text).toContain('**Total: {{price}}**');
    expect(text).not.toContain('**About:**');
  });

  it('keeps what was typed on a line from breaking the table or making a blank', () => {
    const text = quoteDocument({
      customer: 'A | B', number: 'Q-9', today: TODAY, format: pounds,
      lines: [{ description: 'Logo | icons {{x}}\nand more', quantity: 2, unitPrice: 10 }],
    });
    const row = text.split('\n').map(parseLine).filter((b) => b.kind === 'row')[1] as { cells: string[] };
    expect(row.cells).toEqual(['Logo / icons {x} and more', '2', '£10.00', '£20.00']);
    expect(text).not.toMatch(/\{\{/);
  });
});
