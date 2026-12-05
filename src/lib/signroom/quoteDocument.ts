// The text a new quote starts with, in the agreement marks
// (api/_signroom/shared/agreementMarkup.ts): the price lines as a table, the
// total, how long it is valid, and where the client signs to accept it.
import { lineTotal, quoteTotal, validUntil, type DealLine } from '@/lib/crmQuote';

export interface QuoteStart {
  /** Who the quote is for: the company's name. */
  customer: string;
  /** The deal it is for, when there is one. */
  dealName?: string | null;
  /** The deal's price lines. */
  lines: DealLine[];
  /** The deal's value: one line of the quote when the deal has no price lines. */
  value?: number | null;
  /** An amount as money, in the deal's currency. */
  format: (amount: number) => string;
  number: string;
  today: Date;
}

const day = (date: Date): string => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/** Typed words made safe inside a table cell: no cell break, no blank to fill, one line. */
const cell = (text: string): string =>
  text.replace(/\s+/g, ' ').replace(/\|/g, '/').replace(/\{\{/g, '{').replace(/\}\}/g, '}').trim();

const PRICE_BLANK = '{{price}}';

export function quoteDocument(q: QuoteStart): string {
  const lines: DealLine[] = q.lines.length > 0
    ? q.lines
    : q.value && q.value > 0 && q.dealName
      ? [{ description: q.dealName, quantity: 1, unitPrice: q.value }]
      : [];
  const rows = lines.length > 0
    ? lines.map((l) => `| ${cell(l.description)} | ${l.quantity} | ${q.format(l.unitPrice)} | ${q.format(lineTotal(l))} |`)
    : [`| {{item}} | 1 | ${PRICE_BLANK} | ${PRICE_BLANK} |`];
  const total = lines.length > 0 ? q.format(quoteTotal(lines)) : PRICE_BLANK;
  const customer = cell(q.customer);
  const until = day(validUntil(q.today));
  return [
    '# Quote',
    '',
    `**Quote number:** ${cell(q.number)}`,
    `**Date:** ${day(q.today)}`,
    `**Valid until:** ${until}`,
    `**For:** ${customer}`,
    ...(q.dealName ? [`**About:** ${cell(q.dealName)}`] : []),
    '',
    '| Description | Quantity | Price | Total |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    `[right] **Total: ${total}**`,
    '',
    '## Terms',
    `- The prices above stand until ${until}.`,
    '- Work starts once this quote is signed.',
    '',
    '## Acceptance',
    `By signing below, ${customer} accepts this quote.`,
  ].join('\n');
}
