import type { OrganizationSettings } from '@/types/organization';

/**
 * A company's settings as the app reads them from its row. What is saved is
 * kept; what is missing is filled in, except the currency: a company that has
 * none is read as having none (''), so the company's country, or the currency
 * its owner chose at sign-up, can say what it is (useOrgCurrency). Inventing
 * "USD" here is what made every new company start in dollars.
 */
export function readOrgSettings(raw: unknown): OrganizationSettings {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Partial<OrganizationSettings> & Record<string, unknown>;
  const features = (saved.features && typeof saved.features === 'object' ? saved.features : {}) as Partial<OrganizationSettings['features']>;
  return {
    ...saved,
    timezone: typeof saved.timezone === 'string' && saved.timezone ? saved.timezone : 'UTC',
    currency: typeof saved.currency === 'string' ? saved.currency.trim() : '',
    locale: typeof saved.locale === 'string' && saved.locale ? saved.locale : 'en',
    branding: (saved.branding && typeof saved.branding === 'object' ? saved.branding : {}) as OrganizationSettings['branding'],
    features: {
      aiEnabled: false,
      fileUploadsEnabled: true,
      advancedAnalytics: false,
      ...features,
    },
  } as OrganizationSettings;
}
