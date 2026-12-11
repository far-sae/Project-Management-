// @vitest-environment node
// TaskCalendar's own mark on the emails the product sends: one module, three
// copies (the browser side and the mail worker, the Vercel functions, the
// Supabase functions), kept the same letter for letter.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  BRAND_LOGO_URL,
  BRAND_TEXT_LINE,
  BRAND_URL,
  brandHtml,
  brandText,
  hasBranding,
  serviceEmailHtml,
} from '@/lib/email/appBrand';
import * as apiCopy from '../../api/_lib/appBrand';
import * as edgeCopy from '@/supabase-functions/_shared/appBrand.ts';

const count = (whole: string, part: string): number => whole.split(part).length - 1;

describe('the three copies', () => {
  const read = (file: string) => readFileSync(path.resolve(__dirname, '../..', file), 'utf8').replace(/\r\n/g, '\n');
  const source = read('src/lib/email/appBrand.ts');

  it('are the same file, letter for letter', () => {
    expect(read('api/_lib/appBrand.ts')).toBe(source);
    expect(read('supabase/functions/_shared/appBrand.ts')).toBe(source);
  });

  it('import nothing, so every runtime can load them', () => {
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(/);
  });

  it('give the same answers', () => {
    const page = '<p>Hello Elena</p>';
    for (const copy of [apiCopy, edgeCopy]) {
      expect(copy.brandHtml(page, { kind: 'outreach' })).toBe(brandHtml(page, { kind: 'outreach' }));
      expect(copy.brandText('Hello Elena', { kind: 'service', reason: 'You asked for this.' })).toBe(brandText('Hello Elena', { kind: 'service', reason: 'You asked for this.' }));
      expect(copy.serviceEmailHtml({ contentHtml: page })).toBe(serviceEmailHtml({ contentHtml: page }));
    }
  });
});

describe('the brand itself', () => {
  it('is the real site and a logo on it, over https', () => {
    expect(BRAND_URL).toBe('https://taskcalendar.co.uk');
    expect(BRAND_LOGO_URL).toBe('https://taskcalendar.co.uk/logo.png');
    expect(BRAND_TEXT_LINE).toBe('Sent with TaskCalendar: https://taskcalendar.co.uk');
  });
});

describe('the plain-text line', () => {
  it('goes last, after a blank line, for an email a customer wrote', () => {
    expect(brandText('Hi Elena,\n\nSam', { kind: 'outreach' })).toBe('Hi Elena,\n\nSam\n\nSent with TaskCalendar: https://taskcalendar.co.uk');
    expect(brandText('Your invoice from Harbour Dental.', { kind: 'document' })).toBe('Your invoice from Harbour Dental.\n\nSent with TaskCalendar: https://taskcalendar.co.uk');
  });

  it('carries the reason first for an email of the app itself', () => {
    expect(brandText('Your code is 136963.', { kind: 'service', reason: 'You asked for this code.' })).toBe(
      'Your code is 136963.\n\nYou asked for this code.\nSent with TaskCalendar: https://taskcalendar.co.uk',
    );
  });

  it('is added once, however many times it is asked for', () => {
    const once = brandText('Hi Elena', { kind: 'outreach' });
    expect(brandText(once, { kind: 'outreach' })).toBe(once);
    expect(brandText(once, { kind: 'service' })).toBe(once);
  });

  it('is not repeated under an answer that quotes an earlier email of ours', () => {
    const reply = 'Thanks Elena.\n\n> Hi Elena\n>\n> Sent with TaskCalendar: https://taskcalendar.co.uk';
    expect(brandText(reply, { kind: 'outreach' })).toBe(reply);
  });
});

describe('the small line under an email a customer wrote', () => {
  const body = '<p>Hi Elena,</p><p>Sam<br>Harbour Dental</p>';

  it('leaves the message as written and adds one short line with one link, and no image', () => {
    const out = brandHtml(body, { kind: 'outreach' });
    expect(out.startsWith(body)).toBe(true);
    const added = out.slice(body.length);
    expect(added).toContain('Sent with <a');
    expect(added).toContain('href="https://taskcalendar.co.uk"');
    expect(added).toContain('>TaskCalendar</a>');
    expect(count(added, '<a ')).toBe(1);
    expect(added).not.toContain('<img');
    expect(hasBranding(out)).toBe(true);
  });

  it('is the same line for a document email', () => {
    expect(brandHtml(body, { kind: 'document' })).toBe(brandHtml(body, { kind: 'outreach' }));
  });

  it('goes inside the page when the email is a whole page', () => {
    const page = '<!doctype html><html><body style="margin:0"><table><tr><td>Review and sign</td></tr></table>\n</body></html>';
    const out = brandHtml(page, { kind: 'document' });
    expect(out.indexOf('Sent with')).toBeGreaterThan(out.indexOf('Review and sign'));
    expect(out.indexOf('Sent with')).toBeLessThan(out.indexOf('</body>'));
    expect(out.endsWith('</body></html>')).toBe(true);
    expect(out).not.toContain('<img');
  });

  it('is added once, however many times it is asked for', () => {
    const once = brandHtml(body, { kind: 'outreach' });
    expect(brandHtml(once, { kind: 'outreach' })).toBe(once);
    expect(brandHtml(brandHtml(once, { kind: 'document' }), { kind: 'service' })).toBe(once);
    expect(count(once, 'Sent with')).toBe(1);
  });

  it('is not repeated when the words are already there (an answer that quotes our earlier email)', () => {
    const quoted = '<p>Thanks.</p><blockquote><p>Hi</p><p>Sent with <a href="https://taskcalendar.co.uk">TaskCalendar</a></p></blockquote>';
    expect(brandHtml(quoted, { kind: 'outreach' })).toBe(quoted);
  });
});

describe('the layout of an email of the app itself', () => {
  const html = serviceEmailHtml({ contentHtml: '<p>Your code is 136963.</p>', reason: 'You asked for this code.', title: 'Your code', preheader: 'Your code is inside' });

  it('is a whole page: the name and the logo on top, the words in a card, the footer under it', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    const logo = html.indexOf(`src="${BRAND_LOGO_URL}"`);
    const words = html.indexOf('<p>Your code is 136963.</p>');
    const footer = html.indexOf('Sent with');
    expect(logo).toBeGreaterThan(-1);
    expect(words).toBeGreaterThan(logo);
    expect(footer).toBeGreaterThan(words);
    expect(html).toContain('You asked for this code.');
    expect(html).toContain('href="https://taskcalendar.co.uk"');
    expect(html).toContain('taskcalendar.co.uk</a>');
  });

  it('still says TaskCalendar when the mail program blocks images', () => {
    expect(html).toContain('alt="TaskCalendar"');
    expect(html).toMatch(/<span[^>]*>TaskCalendar<\/span>/);
  });

  it('is built from tables with the styles written on each part, 600 wide at most', () => {
    expect(html).toContain('role="presentation"');
    expect(html).toContain('max-width:600px');
    expect(html).toContain('width="600"');
    expect(html).toContain('name="viewport"');
  });

  it('says it can be shown in light and in dark', () => {
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain('prefers-color-scheme: dark');
  });

  it('escapes the reason, the title and the preview line', () => {
    const out = serviceEmailHtml({ contentHtml: '<p>x</p>', reason: 'From <b>Sam</b> & "Co"', title: '<script>alert(1)</script>', preheader: '<i>hi</i>' });
    expect(out).toContain('From &lt;b&gt;Sam&lt;/b&gt; &amp; &quot;Co&quot;');
    expect(out).not.toContain('<script>alert(1)</script>');
    expect(out).not.toContain('<i>hi</i>');
  });

  it('counts as branded, so nothing is added to it again', () => {
    expect(hasBranding(html)).toBe(true);
    expect(brandHtml(html, { kind: 'service' })).toBe(html);
  });
});

describe('an email of the app itself that was written without the layout', () => {
  it('is put in the layout when it is only a piece of a page', () => {
    const out = brandHtml('<div>Sam booked a meeting with you.</div>', { kind: 'service', reason: 'You get this because the meeting is with you.' });
    expect(out.startsWith('<!doctype html>')).toBe(true);
    expect(out).toContain('<div>Sam booked a meeting with you.</div>');
    expect(out).toContain(`src="${BRAND_LOGO_URL}"`);
    expect(out).toContain('You get this because the meeting is with you.');
    expect(count(out, 'Sent with')).toBe(1);
  });

  it('gets the name on top and the footer under it when it is already a whole page, and its own words stay as they are', () => {
    const card = '<table role="presentation"><tr><td style="padding:28px"><p>Here is your code</p></td></tr></table>';
    const page = `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6">\n${card}\n</body></html>`;
    const out = brandHtml(page, { kind: 'service' });
    expect(out).toContain(card);
    const top = out.indexOf(`src="${BRAND_LOGO_URL}"`);
    expect(top).toBeGreaterThan(out.indexOf('<body'));
    expect(top).toBeLessThan(out.indexOf(card));
    expect(out.indexOf('Sent with')).toBeGreaterThan(out.indexOf(card));
    expect(out.indexOf('Sent with')).toBeLessThan(out.indexOf('</body>'));
    expect(count(out, '<body')).toBe(1);
    expect(brandHtml(out, { kind: 'service' })).toBe(out);
  });
});
