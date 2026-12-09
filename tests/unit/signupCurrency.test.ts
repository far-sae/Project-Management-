// The currency chosen at sign-up becomes the company's currency, so the whole
// system (deals, invoices, expenses, pay) starts in it. Before, it was kept
// only in the browser and the company was shown in USD whatever was chosen.
import { afterEach, describe, expect, it } from 'vitest';
import {
  PREFERRED_CURRENCY_KEY, chosenCurrency, currencyToSave, localeCurrency, signUpMetadata,
} from '@/lib/preferredCurrency';
import { readOrgSettings } from '@/lib/orgSettings';

afterEach(() => localStorage.clear());

describe('the currency a sign-up starts with', () => {
  it('is the currency of the country the browser is set to', () => {
    expect(localeCurrency(['en-GB', 'en'])).toBe('GBP');
    expect(localeCurrency(['hi-IN'])).toBe('INR');
    expect(localeCurrency(['de-DE'])).toBe('EUR');
    expect(localeCurrency(['en-US'])).toBe('USD');
  });

  it('is USD when the browser names no country, or one whose currency is not offered', () => {
    expect(localeCurrency(['en'])).toBe('USD');
    expect(localeCurrency([])).toBe('USD');
    expect(localeCurrency(['xx-ZZ'])).toBe('USD');
  });
});

describe('the currency somebody chose at sign-up', () => {
  it('goes with the new account, next to the name', () => {
    expect(signUpMetadata('Sam Carter', 'GBP')).toEqual({ display_name: 'Sam Carter', preferred_currency: 'GBP' });
    // Something that is not a currency is not sent.
    expect(signUpMetadata('Sam Carter', 'pounds')).toEqual({ display_name: 'Sam Carter' });
    expect(signUpMetadata('Sam Carter')).toEqual({ display_name: 'Sam Carter' });
  });

  it('is read from the account first, so it is known on another device too', () => {
    localStorage.setItem(PREFERRED_CURRENCY_KEY, 'EUR');
    expect(chosenCurrency({ preferred_currency: 'GBP' })).toBe('GBP');
    expect(chosenCurrency({ preferred_currency: 'gbp' })).toBe('GBP');
  });

  it('is read from this browser when the account does not say (a Google sign-up)', () => {
    localStorage.setItem(PREFERRED_CURRENCY_KEY, 'EUR');
    expect(chosenCurrency({})).toBe('EUR');
    expect(chosenCurrency(undefined)).toBe('EUR');
    expect(chosenCurrency({ preferred_currency: 'nonsense' })).toBe('EUR');
  });

  it('is nothing when nobody chose one', () => {
    expect(chosenCurrency({})).toBeNull();
    localStorage.setItem(PREFERRED_CURRENCY_KEY, 'not a code');
    expect(chosenCurrency({})).toBeNull();
  });
});

describe('a company that was made before its currency was kept', () => {
  const org = (over: { currency?: string; country?: string | null } = {}) => ({ settings: { currency: over.currency ?? '' }, country: over.country ?? null });

  it('gets the currency its owner chose at sign-up, once', () => {
    expect(currencyToSave(org(), { isOwner: true, chosen: 'GBP' })).toBe('GBP');
  });

  it('keeps a currency that is set, and a country that says one', () => {
    expect(currencyToSave(org({ currency: 'EUR' }), { isOwner: true, chosen: 'GBP' })).toBeNull();
    expect(currencyToSave(org({ country: 'IN' }), { isOwner: true, chosen: 'GBP' })).toBeNull();
  });

  it('is not changed by somebody who is not its owner, or when nothing was chosen', () => {
    expect(currencyToSave(org(), { isOwner: false, chosen: 'GBP' })).toBeNull();
    expect(currencyToSave(org(), { isOwner: true, chosen: null })).toBeNull();
    expect(currencyToSave(null, { isOwner: true, chosen: 'GBP' })).toBeNull();
  });
});

describe('the settings of a company, as the app reads them', () => {
  it('invents no currency: a company without one has none, so the country or the sign-up choice can speak', () => {
    expect(readOrgSettings(null).currency).toBe('');
    expect(readOrgSettings(undefined).currency).toBe('');
    expect(readOrgSettings({ timezone: 'Europe/London' }).currency).toBe('');
  });

  it('keeps what is saved and fills in the rest', () => {
    const read = readOrgSettings({ currency: 'GBP' });
    expect(read.currency).toBe('GBP');
    expect(read.timezone).toBe('UTC');
    expect(read.locale).toBe('en');
    expect(read.features).toEqual({ aiEnabled: false, fileUploadsEnabled: true, advancedAnalytics: false });
    const full = readOrgSettings({ currency: 'EUR', timezone: 'Europe/Paris', locale: 'fr', branding: { logo: 'x' }, features: { aiEnabled: true }, extra: 1 });
    expect(full.timezone).toBe('Europe/Paris');
    expect(full.features).toEqual({ aiEnabled: true, fileUploadsEnabled: true, advancedAnalytics: false });
    expect((full as Record<string, unknown>).extra).toBe(1);
  });
});
