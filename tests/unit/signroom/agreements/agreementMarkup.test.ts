// @vitest-environment node
// The text of an agreement as it is kept: one line a block, a few marks for
// headings, lists, tables and emphasis, and {{blanks}} still to fill in. The
// PDF, the editor and the AI all read it with these rules.
import { describe, expect, it } from 'vitest';
import {
  blankLabel, blanksOf, fillBlanks, parseInline, parseLine, plainOf, showBlanks, stripEmphasis,
} from '../../../../api/_signroom/shared/agreementMarkup';

describe('a line', () => {
  it('is a heading, a list item, a numbered item, a table row, a page break, a line or a paragraph', () => {
    expect(parseLine('# Services')).toEqual({ kind: 'heading', level: 1, align: 'left', text: 'Services' });
    expect(parseLine('### Fees')).toMatchObject({ kind: 'heading', level: 3 });
    expect(parseLine('- Logo design')).toEqual({ kind: 'bullet', align: 'left', text: 'Logo design' });
    expect(parseLine('* Logo design')).toMatchObject({ kind: 'bullet', text: 'Logo design' });
    expect(parseLine('3. Payment terms')).toEqual({ kind: 'number', number: 3, align: 'left', text: 'Payment terms' });
    expect(parseLine('| Item | Price |')).toEqual({ kind: 'row', cells: ['Item', 'Price'] });
    expect(parseLine('| --- | :---: |')).toEqual({ kind: 'divider' });
    expect(parseLine('---PAGE BREAK---')).toEqual({ kind: 'pagebreak' });
    expect(parseLine('---')).toEqual({ kind: 'rule' });
    expect(parseLine('   ')).toEqual({ kind: 'blank' });
    expect(parseLine('The client agrees.')).toEqual({ kind: 'para', align: 'left', text: 'The client agrees.' });
  });

  it('can be centred or put on the right, a heading too', () => {
    expect(parseLine('[center] # Service Agreement')).toEqual({ kind: 'heading', level: 1, align: 'center', text: 'Service Agreement' });
    expect(parseLine('[right] Date: 1 December 2026')).toEqual({ kind: 'para', align: 'right', text: 'Date: 1 December 2026' });
    expect(parseLine('[center] - item')).toMatchObject({ kind: 'bullet', align: 'center' });
  });

  it('keeps what only looks like a mark as words', () => {
    expect(parseLine('#hashtag')).toMatchObject({ kind: 'para', text: '#hashtag' });
    expect(parseLine('2026. A year')).toMatchObject({ kind: 'number', number: 2026 });
    expect(parseLine('1.5 hours')).toMatchObject({ kind: 'para' });
    expect(parseLine('[centre] text')).toMatchObject({ kind: 'para', text: '[centre] text' });
  });
});

describe('words in a line', () => {
  it('are bold, italic, underlined, or plain', () => {
    expect(parseInline('Pay **£500** within *30 days* to __the account below__.')).toEqual([
      { text: 'Pay ', bold: false, italic: false, underline: false },
      { text: '£500', bold: true, italic: false, underline: false },
      { text: ' within ', bold: false, italic: false, underline: false },
      { text: '30 days', bold: false, italic: true, underline: false },
      { text: ' to ', bold: false, italic: false, underline: false },
      { text: 'the account below', bold: false, italic: false, underline: true },
      { text: '.', bold: false, italic: false, underline: false },
    ]);
  });

  it('can be bold and italic at once', () => {
    expect(parseInline('***Important***')).toEqual([{ text: 'Important', bold: true, italic: true, underline: false }]);
  });

  it('can be underlined and bold, a mark inside another', () => {
    expect(parseInline('__**Sign here**__ and **__there__ now**')).toEqual([
      { text: 'Sign here', bold: true, italic: false, underline: true },
      { text: ' and ', bold: false, italic: false, underline: false },
      { text: 'there', bold: true, italic: false, underline: true },
      { text: ' now', bold: true, italic: false, underline: false },
    ]);
  });

  it('leave a mark that is not closed as it is', () => {
    expect(parseInline('5 * 3 = 15')).toEqual([{ text: '5 * 3 = 15', bold: false, italic: false, underline: false }]);
    expect(parseInline('a **b')).toEqual([{ text: 'a **b', bold: false, italic: false, underline: false }]);
    expect(parseInline('snake_case_name')).toEqual([{ text: 'snake_case_name', bold: false, italic: false, underline: false }]);
  });

  it('are read without their marks', () => {
    expect(plainOf('Pay **£500** within *30 days* to __us__.')).toBe('Pay £500 within 30 days to us.');
  });
});

describe('what the AI writes', () => {
  it('has its bold and italic marks taken out, and keeps headings, lists and tables', () => {
    expect(stripEmphasis('# **Fees**\n\n**1. Payment.** The client pays *on time*.\n* item one\n| **A** | B |\n__under__ snake_case')).toBe(
      '# Fees\n\n1. Payment. The client pays on time.\n- item one\n| A | B |\nunder snake_case',
    );
  });

  it('leaves the blanks alone', () => {
    expect(stripEmphasis('Fee: **{{monthly_fee}}**')).toBe('Fee: {{monthly_fee}}');
  });
});

describe('the blanks', () => {
  const text = 'Between {{client_name}} and us. Fee {{monthly_fee}} a month, from {{ start_date }}. Again {{client_name}}.';

  it('are found once each, in the order they come', () => {
    expect(blanksOf(text)).toEqual(['client_name', 'monthly_fee', 'start_date']);
    expect(blanksOf('nothing to fill')).toEqual([]);
  });

  it('are named in words', () => {
    expect(blankLabel('client_name')).toBe('Client name');
    expect(blankLabel('startDate')).toBe('Start date');
    expect(blankLabel('payment-terms')).toBe('Payment terms');
  });

  it('are filled everywhere they come, and the ones with no answer stay', () => {
    expect(fillBlanks(text, { client_name: 'Harbour Dental', start_date: '1 January 2027', monthly_fee: '  ' })).toBe(
      'Between Harbour Dental and us. Fee {{monthly_fee}} a month, from 1 January 2027. Again Harbour Dental.',
    );
  });

  it('take what is typed as words: an answer cannot add a heading, a blank or a page break', () => {
    expect(fillBlanks('Name: {{name}}', { name: 'A\n# Heading\n---PAGE BREAK--- {{other}}' })).toBe('Name: A # Heading ---PAGE BREAK--- other');
  });
});

describe('a blank with a long name', () => {
  const long = 'clause_9_exact_source_wording_controller_and_processor_roles_and_duties';

  it('is found, named and filled like any other, so it never blocks the PDF unseen', () => {
    expect(long.length).toBeGreaterThan(60);
    const text = `Roles: {{${long}}}.`;
    expect(blanksOf(text)).toEqual([long]);
    expect(blankLabel(long)).toBe('Clause 9 exact source wording controller and processor roles and duties');
    expect(fillBlanks(text, { [long]: 'As set out in the DPA' })).toBe('Roles: As set out in the DPA.');
  });

  it('is shown in the preview as its name in brackets', () => {
    expect(showBlanks(`Fee: {{monthly_fee}}. Roles: {{${long}}}.`)).toBe('Fee: [Monthly fee]. Roles: [Clause 9 exact source wording controller and processor roles and duties].');
  });
});
