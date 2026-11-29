// The agreement editor shows the text as a document (headings, lists, bold,
// tables…) and keeps it as text. What goes in comes back out the same.
import { describe, expect, it } from 'vitest';
import { htmlToText, textToHtml } from '@/lib/signroom/agreementHtml';

const roundTrip = (text: string): string => {
  const root = document.createElement('div');
  root.innerHTML = textToHtml(text);
  return htmlToText(root);
};
const fromHtml = (html: string): string => {
  const root = document.createElement('div');
  root.innerHTML = html;
  return htmlToText(root);
};

describe('text shown as a document', () => {
  it('has headings, paragraphs, lists and words in bold, italic and underlined', () => {
    const html = textToHtml('# Services\nThe client pays **£500** within *30 days* to __us__.\n- Logo\n- Website\n1. Scope\n2. Fees');
    expect(html).toBe(
      '<h1>Services</h1><p>The client pays <strong>£500</strong> within <em>30 days</em> to <u>us</u>.</p>'
      + '<ul><li>Logo</li><li>Website</li></ul><ol start="1"><li>Scope</li><li>Fees</li></ol>',
    );
  });

  it('places centred and right-aligned lines, and draws tables, lines and page breaks', () => {
    const html = textToHtml('[center] # Agreement\n[right] Date\n| Item | Fee |\n| --- | --- |\n| Logo | £500 |\n---\n---PAGE BREAK---');
    expect(html).toContain('<h1 style="text-align: center;">Agreement</h1>');
    expect(html).toContain('<p style="text-align: right;">Date</p>');
    expect(html).toContain('<table><tbody><tr><th>Item</th><th>Fee</th></tr><tr><td>Logo</td><td>£500</td></tr></tbody></table>');
    expect(html).toContain('<hr>');
    expect(html).toContain('data-page-break="true"');
  });

  it('marks the blanks still to fill in', () => {
    expect(textToHtml('Fee: {{monthly_fee}}')).toBe('<p>Fee: <mark data-blank="monthly_fee">{{monthly_fee}}</mark></p>');
  });

  it('shows what a person typed as words, never as a page part', () => {
    const html = textToHtml('<img src=x onerror=alert(1)> & <b>');
    expect(html).toBe('<p>&lt;img src=x onerror=alert(1)&gt; &amp; &lt;b&gt;</p>');
  });

  it('keeps an empty line as an empty paragraph', () => {
    expect(textToHtml('One\n\nTwo')).toBe('<p>One</p><p><br></p><p>Two</p>');
  });
});

describe('a document kept as text', () => {
  it('comes back as the same text', () => {
    for (const text of [
      '# Services\nThe client pays **£500** within *30 days* to __us__.',
      '- Logo\n- Website\n1. Scope\n2. Fees',
      '[center] # Agreement\n[right] Date: 1 December 2026',
      '| Item | Fee |\n| --- | --- |\n| Logo | £500 |',
      'Before\n---\nAfter\n---PAGE BREAK---\nNext page',
      'Fee: {{monthly_fee}} from {{start_date}}',
      '***Important*** and __**signed**__',
      'One\n\nTwo',
    ]) expect(roundTrip(text), text).toBe(text);
  });

  it('reads what the browser makes while a person writes', () => {
    expect(fromHtml('<div>First line</div><div><b>Bold</b> and <i>italic</i> and <span style="font-weight: bold;">heavy</span></div><div><br></div>'))
      .toBe('First line\n**Bold** and *italic* and **heavy**\n');
    expect(fromHtml('<p style="text-align:center">Middle</p><h2>Part</h2><h3 style="text-align: right">Small</h3>'))
      .toBe('[center] Middle\n## Part\n[right] ### Small');
    expect(fromHtml('Loose words<br>next line')).toBe('Loose words\nnext line');
    expect(fromHtml('<ol start="3"><li>Third</li><li>Fourth</li></ol>')).toBe('3. Third\n4. Fourth');
  });

  it('makes a table with a header row when the first row is a header', () => {
    expect(fromHtml('<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>')).toBe('| A | B |\n| 1 | 2 |');
    expect(fromHtml('<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>')).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |');
  });

  it('keeps words that are typed to look like marks as words', () => {
    // A cell cannot hold a "|": it would split the row.
    expect(fromHtml('<table><tr><td>a | b</td></tr></table>')).toBe('| a / b |');
    expect(fromHtml('<p>line one\nstill one</p>')).toBe('line one still one');
  });
});
