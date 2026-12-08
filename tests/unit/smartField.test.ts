// What is written in a custom field is read for what it is: a link, a social
// media page, an email address or a phone number. The page then shows it as
// something that can be pressed, and the form can name the field by itself.
import { describe, expect, it } from 'vitest';
import { readSmartValue, smartFieldName } from '@/lib/smartField';

describe('reading what a custom field holds', () => {
  it('knows the social media pages by their address', () => {
    const cases: Array<[string, string, string, string]> = [
      ['https://www.linkedin.com/in/elena-rossi/', 'linkedin', 'LinkedIn', 'in/elena-rossi'],
      ['linkedin.com/company/northwind-studio', 'linkedin', 'LinkedIn', 'company/northwind-studio'],
      ['https://instagram.com/northwind.studio?hl=en', 'instagram', 'Instagram', '@northwind.studio'],
      ['https://www.facebook.com/northwindstudio', 'facebook', 'Facebook', 'northwindstudio'],
      ['https://x.com/northwind', 'x', 'X', '@northwind'],
      ['https://twitter.com/northwind', 'x', 'X', '@northwind'],
      ['https://www.tiktok.com/@northwind', 'tiktok', 'TikTok', '@northwind'],
      ['https://www.youtube.com/@northwind', 'youtube', 'YouTube', '@northwind'],
      ['https://github.com/northwind', 'github', 'GitHub', '@northwind'],
      ['https://t.me/northwind', 'telegram', 'Telegram', '@northwind'],
      ['https://wa.me/447700900123', 'whatsapp', 'WhatsApp', '+447700900123'],
    ];
    for (const [value, kind, label, text] of cases) {
      const read = readSmartValue(value);
      expect(read, value).not.toBeNull();
      expect(read?.kind, value).toBe(kind);
      expect(read?.label, value).toBe(label);
      expect(read?.text, value).toBe(text);
      expect(read?.href, value).toMatch(/^https:\/\//);
    }
  });

  it('reads a website, with or without https in front', () => {
    expect(readSmartValue('https://www.northwind.studio/work/')).toMatchObject({
      kind: 'website', label: 'Website', href: 'https://www.northwind.studio/work/', text: 'northwind.studio/work',
    });
    expect(readSmartValue('northwind.co.uk')).toMatchObject({ kind: 'website', href: 'https://northwind.co.uk/', text: 'northwind.co.uk' });
    expect(readSmartValue('www.northwind.example')).toMatchObject({ kind: 'website', href: 'https://www.northwind.example/' });
  });

  it('reads an email address and a phone number', () => {
    expect(readSmartValue('elena@northwind.test')).toMatchObject({ kind: 'email', label: 'Email', href: 'mailto:elena@northwind.test', text: 'elena@northwind.test' });
    expect(readSmartValue('+44 7700 900123')).toMatchObject({ kind: 'phone', label: 'Phone', href: 'tel:+447700900123', text: '+44 7700 900123' });
  });

  it('takes a plain number for a phone only when the field says so', () => {
    expect(readSmartValue('1500000')).toBeNull();
    expect(readSmartValue('1500000', 'Budget')).toBeNull();
    expect(readSmartValue('020 7946 0958', 'Office phone')).toMatchObject({ kind: 'phone', href: 'tel:02079460958' });
    expect(readSmartValue('07700 900123', 'WhatsApp')).toMatchObject({ kind: 'whatsapp' });
  });

  it('reads a handle when the field is named after the place', () => {
    expect(readSmartValue('@northwind', 'Instagram')).toMatchObject({ kind: 'instagram', href: 'https://instagram.com/northwind', text: '@northwind' });
    expect(readSmartValue('northwind.studio', 'Instagram')).toMatchObject({ kind: 'instagram', href: 'https://instagram.com/northwind.studio' });
    expect(readSmartValue('northwind', 'TikTok')).toMatchObject({ href: 'https://www.tiktok.com/@northwind' });
    expect(readSmartValue('elena-rossi', 'LinkedIn')).toMatchObject({ href: 'https://www.linkedin.com/in/elena-rossi' });
    // A handle alone says nothing about where it is.
    expect(readSmartValue('@northwind')).toBeNull();
    expect(readSmartValue('@northwind', 'Notes')).toBeNull();
  });

  it('leaves ordinary words and figures alone', () => {
    for (const value of ['', '   ', 'Retail', 'Mr. Smith', 'v1.2', '12.50', 'yes', 'Next week, maybe', 'a b.com c', 'budget: 5k']) {
      expect(readSmartValue(value), value).toBeNull();
    }
  });

  it('never makes a link that runs code or opens a file', () => {
    for (const value of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)//.com', 'data:text/html,hi', 'file:///c:/x.com', 'vbscript:x.com']) {
      expect(readSmartValue(value), value).toBeNull();
    }
    expect(readSmartValue('https://northwind.test/"onmouseover="x')?.href).not.toContain('"');
  });
});

describe('naming a field from what was put in it', () => {
  it('names it after what it is', () => {
    expect(smartFieldName('https://linkedin.com/in/elena-rossi', [])).toBe('LinkedIn');
    expect(smartFieldName('northwind.co.uk', [])).toBe('Website');
    expect(smartFieldName('elena@northwind.test', [])).toBe('Other email');
    expect(smartFieldName('+44 7700 900123', [])).toBe('Other phone');
    expect(smartFieldName('Retail', [])).toBeNull();
  });

  it('counts on when the name is taken', () => {
    expect(smartFieldName('https://linkedin.com/in/tom', ['LinkedIn'])).toBe('LinkedIn 2');
    expect(smartFieldName('https://linkedin.com/in/tom', ['linkedin', 'LinkedIn 2'])).toBe('LinkedIn 3');
  });
});
