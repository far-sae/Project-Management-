// @vitest-environment node
// "Sent with TaskCalendar" under the emails of the Email area: campaigns,
// sequences, single emails and their tests. The message stays as written; one
// short line with one link goes under it, before the unsubscribe line.
import { describe, expect, it } from 'vitest';

import { buildMessage } from '@/lib/email/message';
import { buildMessage as apiBuildMessage } from '../../api/_lib/message';
import { applySignature } from '@/lib/email/signature';
import { renderSentEmail } from '@/lib/email/sentEmail';
import { rewriteLinks, trackableLinks } from '@/lib/email/clickTracking';
import { buildTestEmail } from '../../api/_lib/testEmail';

const LINE = 'Sent with TaskCalendar: https://taskcalendar.co.uk';
const UNSUBSCRIBE = 'https://app.example.com/api/email/unsubscribe?m=abc&t=tok';
const count = (whole: string, part: string): number => whole.split(part).length - 1;

const base = {
  subject: 'A question, {{first_name}}',
  bodyHtml: applySignature('<p>Hi {{first_name}}, a word about {{company}}?</p>', '<div>Sam, Harbour Dental</div>'),
  mergeData: { first_name: 'Elena', company: 'Rossi <b>& Co</b>' },
};

describe.each([
  ['the worker and the app', buildMessage],
  ['the server routes', apiBuildMessage],
])('a campaign email, as built for %s', (_name, build) => {
  const built = build({ ...base, kind: 'bulk', unsubscribeUrl: UNSUBSCRIBE });

  it('has the line once, after the signature and before the unsubscribe link', () => {
    expect(count(built.html, 'Sent with')).toBe(1);
    const signature = built.html.indexOf('Sam, Harbour Dental');
    const line = built.html.indexOf('Sent with');
    const unsubscribe = built.html.indexOf(`href="${UNSUBSCRIBE}"`);
    expect(signature).toBeGreaterThan(-1);
    expect(line).toBeGreaterThan(signature);
    expect(unsubscribe).toBeGreaterThan(line);
    expect(built.html).toContain('href="https://taskcalendar.co.uk"');
  });

  it('has it in the plain text too, with the address, before the unsubscribe line', () => {
    expect(count(built.text, 'Sent with TaskCalendar')).toBe(1);
    expect(built.text).toContain(LINE);
    expect(built.text.indexOf(LINE)).toBeGreaterThan(built.text.indexOf('Sam, Harbour Dental'));
    expect(built.text.endsWith(`Unsubscribe: ${UNSUBSCRIBE}`)).toBe(true);
  });

  it('keeps the unsubscribe link and both one-click headers', () => {
    expect(built.html).toContain(`<a href="${UNSUBSCRIBE}"`);
    expect(built.headers).toEqual({ 'List-Unsubscribe': `<${UNSUBSCRIBE}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  });

  it('leaves the subject and the message alone, and what a lead’s record holds stays escaped', () => {
    expect(built.subject).toBe('A question, Elena');
    expect(built.html.startsWith('<p>Hi Elena, a word about Rossi &lt;b&gt;&amp; Co&lt;/b&gt;?</p><br><br><div>Sam, Harbour Dental</div>')).toBe(true);
    expect(built.html).not.toContain('<b>&');
  });

  it('adds no image and no second link of ours', () => {
    expect(built.html).not.toContain('<img');
    expect(count(built.html, 'taskcalendar.co.uk')).toBe(1);
  });

  it('is on a sequence step and on a single email too, where there is no unsubscribe line', () => {
    const step = build({ ...base, kind: 'sequence', unsubscribeUrl: UNSUBSCRIBE });
    expect(count(step.html, 'Sent with')).toBe(1);
    const single = build({ ...base, kind: 'single' });
    expect(count(single.html, 'Sent with')).toBe(1);
    expect(single.text.endsWith(LINE)).toBe(true);
    expect(single.headers).toEqual({});
    expect(single.html).not.toContain('Unsubscribe');
  });

  it('goes under the text a person wrote for the plain part', () => {
    const own = build({ ...base, kind: 'bulk', bodyText: 'Hi {{first_name}}\n\nSam', unsubscribeUrl: UNSUBSCRIBE });
    expect(own.text).toBe(`Hi Elena\n\nSam\n\n${LINE}\n\nUnsubscribe: ${UNSUBSCRIBE}`);
  });

  it('is never there twice: a body that already has it is left as it is', () => {
    const again = build({ ...base, kind: 'bulk', bodyHtml: built.html, mergeData: {}, unsubscribeUrl: UNSUBSCRIBE });
    expect(count(again.html, 'Sent with')).toBe(1);
    expect(count(again.text, 'Sent with TaskCalendar')).toBe(1);
  });

  it('can be left out by the one caller that shows an email inside the app', () => {
    const plain = build({ ...base, kind: 'bulk', unsubscribeUrl: UNSUBSCRIBE, brand: false });
    expect(plain.html).not.toContain('Sent with');
    expect(plain.text).not.toContain('Sent with');
    expect(plain.html).toContain(`href="${UNSUBSCRIBE}"`);
  });
});

describe('the two copies of the builder', () => {
  it('agree on every kind', () => {
    for (const kind of ['single', 'bulk'] as const) {
      const input = { ...base, kind, unsubscribeUrl: UNSUBSCRIBE };
      expect(apiBuildMessage(input)).toEqual(buildMessage(input));
    }
  });
});

describe('a sent email shown inside the app', () => {
  it('is the person’s own words: our line is not drawn into it', () => {
    const view = renderSentEmail({ kind: 'bulk', subject: 'Hello', bodyHtml: '<p>Hi {{first_name}}</p>', mergeData: { first_name: 'Elena' }, signatureHtml: '' });
    expect(view.html).toBe('<p>Hi Elena</p>');
    expect(view.text).toBe('Hi Elena');
  });
});

describe('click counting and our own line', () => {
  const body = '<p><a href="https://harbour.example/plans">Plans</a></p>';

  it('never counts or rewrites the link of our line', () => {
    const html = buildMessage({ subject: 'x', bodyHtml: body, mergeData: {}, kind: 'bulk', unsubscribeUrl: UNSUBSCRIBE }).html;
    expect(trackableLinks(html)).toEqual(['https://harbour.example/plans']);
    const out = rewriteLinks(html, new Map([['https://harbour.example/plans', 'https://app.example.com/api/email/click?m=1&u=x&t=y'], ['https://taskcalendar.co.uk', 'https://app.example.com/api/email/click?m=1&u=tc&t=z']]));
    expect(out).toContain('href="https://taskcalendar.co.uk"');
    expect(out).not.toContain('u=tc');
    expect(out).toContain('/api/email/click?m=1&amp;u=x&amp;t=y');
  });

  it('still counts a link to the same address that the person wrote themselves', () => {
    const own = '<p><a href="https://taskcalendar.co.uk">Our site</a></p>';
    const html = buildMessage({ subject: 'x', bodyHtml: own, mergeData: {}, kind: 'bulk', unsubscribeUrl: UNSUBSCRIBE }).html;
    expect(trackableLinks(html)).toEqual(['https://taskcalendar.co.uk']);
    const out = rewriteLinks(html, new Map([['https://taskcalendar.co.uk', 'https://app.example.com/api/email/click?m=1&u=tc&t=z']]));
    expect(count(out, 'u=tc')).toBe(1);
    expect(count(out, 'href="https://taskcalendar.co.uk"')).toBe(1);
  });
});

describe('a test email of the Email area', () => {
  it('shows the email as its readers will get it, our line included', () => {
    const mail = buildTestEmail({ subject: 'Hi {{first_name}}', bodyHtml: '<p>About {{company}}</p>', mergeData: { first_name: 'Elena', company: 'Harbour Dental' } });
    expect(count(String(mail.html), 'Sent with')).toBe(1);
    expect(mail.text).toContain(LINE);
    // The note about the unsubscribe link still comes last.
    expect(String(mail.html).indexOf('This is a test.')).toBeGreaterThan(String(mail.html).indexOf('Sent with'));
    expect(mail.text.indexOf('This is a test.')).toBeGreaterThan(mail.text.indexOf(LINE));
  });

  it('is in TaskCalendar’s own layout when it only proves the mailbox can send', () => {
    const mail = buildTestEmail(null);
    expect(mail.subject).toBe('TaskCalendar test email');
    expect(mail.text).toBe(`This is a test message. Your sending account works.\n\n${LINE}`);
    expect(mail.html).toContain('This is a test message. Your sending account works.');
    expect(mail.html).toContain('alt="TaskCalendar"');
    expect(count(String(mail.html), 'Sent with')).toBe(1);
  });
});
