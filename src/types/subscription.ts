import { PLAN_CREDITS, PLAN_PRICES, PLAN_SEATS, SEAT_PRICES, TOPUP_PACKS, type Currency, type PackId } from '../../supabase/functions/_shared/plans';

export type SubscriptionTier = "starter" | "basic" | "advanced" | "premium";
export type BillingCycle = "monthly" | "yearly";

export interface TierPricing {
  monthly: number;
  monthlyPromo: number | null;
  promoMonths: number;
  yearly: number | null;
  /** How many people the plan has seats for. */
  maxUsers: number | null;
  /** What one more person costs a month, on the plans that sell extra seats. */
  extraUserPrice: number | null;
  /** The credits the plan gives each month. */
  credits: number;
  features: string[];
  // ✅ Enforce limits
  limits: {
    projects: number | null; // null = unlimited
    workspaces: number | null;
    teamMembers: number | null;
    tasksPerProject: number | null;
    storageGB: number | null; // null = unlimited, 0 = none
  };
}

export interface CountryPricing {
  countryCode: string;
  countryName: string;
  currencyCode: string;
  currencySymbol: string;
  /** The currency as the payment page is asked for it. */
  currency: Currency;
  tiers: Record<SubscriptionTier, TierPricing>;
}

export interface UserSubscription {
  status: "trial" | "active" | "starter" | "cancelled" | "expired";
  tier: SubscriptionTier | null;
  billingCycle: BillingCycle | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  trialStartDate: Date | null;
  trialEndDate: Date | null;
  cancelAtPeriodEnd: boolean;
  promoMonthsUsed?: number;
}

export interface TrialInfo {
  isInTrial: boolean;
  daysRemaining: number;
  trialEndDate: Date;
}

/** "1 person", "3 people": how many people a plan includes, in words. */
const peopleWords = (seats: number): string => `${seats} ${seats === 1 ? 'person' : 'people'}`;

// ── Limits the page knows of. Seats, projects and mailboxes are held by the
// database (plan_limits, 230); these are what the page says and checks first.
const TIER_LIMITS = {
  starter: { projects: 3, workspaces: 1, teamMembers: PLAN_SEATS.starter, tasksPerProject: 20, storageGB: 0 },
  basic: { projects: 10, workspaces: 3, teamMembers: PLAN_SEATS.basic, tasksPerProject: null, storageGB: 5 },
  advanced: { projects: null, workspaces: 10, teamMembers: PLAN_SEATS.advanced, tasksPerProject: null, storageGB: 20 },
  premium: { projects: null, workspaces: null, teamMembers: PLAN_SEATS.premium, tasksPerProject: null, storageGB: null },
} as const;

/**
 * The free plan in one line, with its real numbers. Every new team starts on
 * it: there is no free trial any more.
 */
export const FREE_PLAN_SUMMARY =
  `Free plan: ${peopleWords(PLAN_SEATS.starter)}, ${TIER_LIMITS.starter.projects} projects, every feature, ${PLAN_CREDITS.starter} AI credits a month`;

/** The plan a new team is on before the server has answered: Starter, no trial. */
export function starterSubscription(): UserSubscription {
  return {
    status: "starter",
    tier: "starter",
    billingCycle: null,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    trialStartDate: null,
    trialEndDate: null,
    cancelAtPeriodEnd: false,
  };
}

const credits = (tier: SubscriptionTier): string => `${PLAN_CREDITS[tier].toLocaleString('en-GB')} credits every month`;

// ── What each plan card says. The first three lines of every plan are its
// people, its credits and its projects, in that order. Every plan opens every
// feature: plans differ only in people and projects (and the credits they give).
export const EVERY_FEATURE =
  'Every feature: Project management, CRM and sales, Calls, Email marketing, Social media, HR and payroll, AI assistant';
const TIER_FEATURES: Record<SubscriptionTier, string[]> = {
  starter: [
    peopleWords(PLAN_SEATS.starter),
    credits('starter'),
    `${TIER_LIMITS.starter.projects} projects`,
    EVERY_FEATURE,
  ],
  basic: [
    peopleWords(PLAN_SEATS.basic),
    credits('basic'),
    `${TIER_LIMITS.basic.projects} projects`,
    EVERY_FEATURE,
  ],
  advanced: [
    peopleWords(PLAN_SEATS.advanced),
    credits('advanced'),
    'Unlimited projects',
    EVERY_FEATURE,
    '1 phone number included',
  ],
  premium: [
    peopleWords(PLAN_SEATS.premium),
    credits('premium'),
    'Unlimited projects',
    EVERY_FEATURE,
    '3 phone numbers included',
    'Priority support',
  ],
};

/** An amount of the price list (pence, cents, paise) as the page shows it: 900 is 9, 499 is 4.99. */
const shown = (minor: number): number => minor / 100;

/** The plans in one currency, from the one price list (supabase/functions/_shared/plans.ts). */
function pricingIn(countryCode: string, countryName: string, currency: Currency, currencySymbol: string): CountryPricing {
  const paid = (tier: 'basic' | 'advanced' | 'premium'): TierPricing => ({
    monthly: shown(PLAN_PRICES[tier][currency].monthly),
    monthlyPromo: null,
    promoMonths: 0,
    yearly: shown(PLAN_PRICES[tier][currency].yearly),
    maxUsers: PLAN_SEATS[tier],
    extraUserPrice: tier === 'basic' ? null : shown(SEAT_PRICES[tier][currency]),
    credits: PLAN_CREDITS[tier],
    features: TIER_FEATURES[tier],
    limits: TIER_LIMITS[tier],
  });
  return {
    countryCode,
    countryName,
    currencyCode: currency.toUpperCase(),
    currencySymbol,
    currency,
    tiers: {
      starter: {
        monthly: 0, monthlyPromo: null, promoMonths: 0, yearly: null,
        maxUsers: PLAN_SEATS.starter, extraUserPrice: null, credits: PLAN_CREDITS.starter,
        features: TIER_FEATURES.starter, limits: TIER_LIMITS.starter,
      },
      basic: paid('basic'),
      advanced: paid('advanced'),
      premium: paid('premium'),
    },
  };
}

export const DEFAULT_PRICING: CountryPricing = pricingIn('GB', 'United Kingdom', 'gbp', '£');
export const USA_PRICING: CountryPricing = pricingIn('US', 'United States', 'usd', '$');
export const INDIA_PRICING: CountryPricing = pricingIn('IN', 'India', 'inr', '₹');
export const EUR_PRICING: CountryPricing = pricingIn('EU', 'Europe', 'eur', '€');

/** The packs of credits, with their price as the page shows it in one currency. */
export function topupPacksIn(currency: Currency): Array<{ id: PackId; credits: number; price: number }> {
  return TOPUP_PACKS.map((pack) => ({ id: pack.id, credits: pack.credits, price: shown(pack.price[currency]) }));
}

/** A price as it is written: 9 is "£9", 4.99 is "£4.99", 1290 is "£1,290". */
export function priceText(symbol: string, amount: number): string {
  return `${symbol}${amount.toLocaleString('en-GB', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
}
