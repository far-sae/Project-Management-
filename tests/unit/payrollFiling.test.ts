// Whether a country's payroll is only an estimate or is filed by a licensed
// partner: one place says it, and every screen, PDF and export follows it.
import { describe, expect, it } from 'vitest';
import {
  ESTIMATE_LABEL, PARTNER_FILING_COUNTRIES, estimateFileName, filingNotice, filingStateFor, filingStatusLine, recommendedPartner,
} from '@/lib/payrollFiling';

describe('filing state of a country', () => {
  it('is an estimate everywhere today: no partner is connected', () => {
    expect(PARTNER_FILING_COUNTRIES.size).toBe(0);
    for (const country of ['GB', 'US', 'IN', 'IE', 'DE', 'FR', 'NL', 'ES', 'IT', 'PL', 'CH', 'BR', '', null, undefined]) {
      expect(filingStateFor(country)).toBe('estimate');
    }
  });

  it('flips to filed-by-partner for a country once a partner is connected there', () => {
    const connected = new Set(['GB']);
    expect(filingStateFor('GB', connected)).toBe('filed-by-partner');
    expect(filingStateFor('gb', connected)).toBe('filed-by-partner');
    expect(filingStateFor('US', connected)).toBe('estimate');
    expect(filingStateFor(null, connected)).toBe('estimate');
  });

  it('says plainly that an estimate is not filed, and says nothing once a partner files', () => {
    expect(ESTIMATE_LABEL).toBe('Estimate — not filed with the tax office');
    const notice = filingNotice('IN');
    expect(notice?.label).toBe(ESTIMATE_LABEL);
    expect(notice?.note).toMatch(/tax office/);
    expect(filingNotice('GB', new Set(['GB']))).toBeNull();
  });

  it('writes the status line with the country’s name', () => {
    expect(filingStatusLine('IN')).toBe('Filing: Estimate only — a licensed payroll partner is not connected for India yet.');
    expect(filingStatusLine('GB')).toBe('Filing: Estimate only — a licensed payroll partner is not connected for United Kingdom yet.');
    expect(filingStatusLine('GB', new Set(['GB']))).toBe('Filing: a licensed payroll partner files for United Kingdom.');
  });

  it('marks the name of an exported file', () => {
    expect(estimateFileName('payment-list-2026-11.csv', 'GB')).toBe('payment-list-2026-11-estimate.csv');
    expect(estimateFileName('payslips-2026-11.pdf', null)).toBe('payslips-2026-11-estimate.pdf');
    expect(estimateFileName('payment-list-2026-11.csv', 'GB', new Set(['GB']))).toBe('payment-list-2026-11.csv');
  });

  it('knows the partner the research report recommends (for the people who run the site only)', () => {
    expect(recommendedPartner('GB')).toMatch(/Moonworkers/);
    expect(recommendedPartner('US')).toMatch(/Check/);
    expect(recommendedPartner('IN')).toMatch(/Sandbox\.co\.in/);
    for (const country of ['IE', 'DE', 'FR', 'NL', 'ES', 'IT', 'PL', 'CH']) expect(recommendedPartner(country)).toMatch(/Remote Embedded/);
    expect(recommendedPartner('BR')).toBeNull();
  });
});
