import { describe, expect, it } from 'vitest';
import { rewriteLinks, trackableLinks } from '@/lib/email/clickTracking';
import { clickTokenSubject, clickTrackingUrl, isTrackableUrl } from '@/lib/email/openTracking';
import {
  clickTokenSubject as apiClickTokenSubject, clickTrackingUrl as apiClickTrackingUrl, isTrackableUrl as apiIsTrackableUrl,
} from '../../api/_lib/openTracking';

describe('which links are tracked', () => {
  it('takes the web links of a message, once each, as they will be opened', () => {
    const html = '<p><a href="https://northwind.example/plans?a=1&amp;b=2">Plans</a> '
      + '<a href=\'http://northwind.example/\'>Home</a> <a href="https://northwind.example/plans?a=1&amp;b=2">Again</a> '
      + '<a href="mailto:sam@northwind.example">Mail</a> <a href="tel:+442079460000">Phone</a> <a href="#top">Top</a></p>';
    expect(trackableLinks(html)).toEqual(['https://northwind.example/plans?a=1&b=2', 'http://northwind.example/']);
  });

  it('never tracks the unsubscribe link or a link already tracked', () => {
    const html = '<a href="https://app.example.com/api/email/unsubscribe?m=1&amp;t=2">Unsubscribe</a>'
      + '<a href="https://app.example.com/api/email/click?m=1&amp;u=x&amp;t=y">Seen</a>';
    expect(trackableLinks(html)).toEqual([]);
  });

  it('puts the tracked address in place of each link, written safely for HTML', () => {
    const html = '<a class="btn" href="https://northwind.example/plans?a=1&amp;b=2">Plans</a>';
    const out = rewriteLinks(html, new Map([['https://northwind.example/plans?a=1&b=2', 'https://app.example.com/api/email/click?m=1&u=x&t=y']]));
    expect(out).toBe('<a class="btn" href="https://app.example.com/api/email/click?m=1&amp;u=x&amp;t=y">Plans</a>');
  });
});

describe('the click address', () => {
  it('signs the message and the link together, and is the same in the app and the API', () => {
    expect(clickTokenSubject('m1', 'https://northwind.example/')).toBe('click:m1:https://northwind.example/');
    expect(apiClickTokenSubject('m1', 'https://northwind.example/')).toBe(clickTokenSubject('m1', 'https://northwind.example/'));
    const url = clickTrackingUrl('https://app.example.com/', 'm1', 'https://northwind.example/a b', 'tok');
    expect(url).toBe('https://app.example.com/api/email/click?m=m1&u=https%3A%2F%2Fnorthwind.example%2Fa%20b&t=tok');
    expect(apiClickTrackingUrl('https://app.example.com/', 'm1', 'https://northwind.example/a b', 'tok')).toBe(url);
  });

  it('only ever leads to a web address', () => {
    for (const f of [isTrackableUrl, apiIsTrackableUrl]) {
      expect(f('https://northwind.example/')).toBe(true);
      expect(f('javascript:alert(1)')).toBe(false);
      expect(f('data:text/html,hi')).toBe(false);
      expect(f('//evil.example')).toBe(false);
    }
  });
});
