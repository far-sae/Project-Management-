// The Terms, the Privacy Policy and the pricing pages tell the truth about
// prices that may go up later, and about every outside service the app uses.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/components/landing/Navbar', () => ({ default: () => null }));
vi.mock('@/components/landing/Footer', () => ({ default: () => null }));

import TermsPage from '@/pages/legal/TermsPage';
import PrivacyPolicyPage from '@/pages/legal/PrivacyPolicyPage';
import { LEGAL_LAST_UPDATED, PRICE_CHANGE_NOTICE_DAYS, PRICE_CHANGE_SHORT } from '@/lib/legalBrand';

afterEach(cleanup);
const textOf = (page: React.ReactElement): string => render(<MemoryRouter>{page}</MemoryRouter>).container.textContent ?? '';

describe('the Terms', () => {
  it('say prices may go up, with notice, from the next billing date, and that you may cancel first', () => {
    const t = textOf(<TermsPage />);
    expect(PRICE_CHANGE_NOTICE_DAYS).toBe(30);
    expect(t).toMatch(/may (raise|increase|change) (our )?prices/i);
    expect(t).toContain('at least 30 days');
    expect(t).toMatch(/next billing date/i);
    expect(t).toMatch(/cancel before the new price/i);
    // Credits already bought keep working.
    expect(t).toMatch(/credits you have already bought/i);
  });

  it('say there are no refunds, and that a cancelled plan runs to the end of the period paid for', () => {
    const t = textOf(<TermsPage />);
    expect(t).toMatch(/no refunds?/i);
    expect(t).toMatch(/until the end of the (month|period) (you )?(already )?paid for/i);
    expect(t).toMatch(/rights you have by law/i);
  });

  it('cover what the product does today: credits, calls, email, social, leads, booking, agreements, AI', () => {
    const t = textOf(<TermsPage />);
    for (const words of ['credits', 'Phone numbers', 'recorded', 'Email campaigns', 'Social media', 'Find leads', 'Booking pages', 'electronic signature', 'AI']) {
      expect(t, words).toContain(words);
    }
    expect(t).toContain(LEGAL_LAST_UPDATED);
  });
});

describe('the Privacy Policy', () => {
  it('names every outside service that handles personal data', () => {
    const p = textOf(<PrivacyPolicyPage />);
    for (const name of [
      'Supabase', 'Vercel', 'Railway', 'Stripe', 'Resend', 'Anthropic', 'OpenAI', 'Runway', 'Twilio', 'LiveKit',
      'People Data Labs', 'MillionVerifier', 'Post for Me', 'Cloudmersive', 'Cloudflare', 'Google', 'Microsoft',
    ]) {
      expect(p, name).toContain(name);
    }
  });

  it('covers call recordings, booking visitors, erased people and price changes', () => {
    const p = textOf(<PrivacyPolicyPage />);
    expect(p).toMatch(/recordings? and transcripts?/i);
    expect(p).toMatch(/booking page/i);
    expect(p).toMatch(/do-not-contact/i);
    expect(p).toContain(PRICE_CHANGE_SHORT);
  });
});
