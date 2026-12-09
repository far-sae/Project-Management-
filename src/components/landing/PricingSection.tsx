import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import {
  DEFAULT_PRICING, EUR_PRICING, EVERY_FEATURE, INDIA_PRICING, USA_PRICING, priceText, topupPacksIn, type CountryPricing,
} from "@/types/subscription";
import { PREFERRED_CURRENCY_KEY, localeCurrency } from "@/lib/preferredCurrency";
import { Check, Coins } from "lucide-react";
import { cn } from "@/lib/utils";
import { PILL, WRAP } from "@/components/landing/palette";

// The plans as the app sells them: one price list (src/types/subscription.ts,
// which reads supabase/functions/_shared/plans.ts), in the four currencies it
// is sold in. Every plan opens every feature: plans differ only in people,
// projects and credits. So the page says once what every plan has, each plan
// lists only what differs, and under them it says what credits are and what
// more of them cost.

const PRICING: Record<string, CountryPricing> = { GBP: DEFAULT_PRICING, USD: USA_PRICING, EUR: EUR_PRICING, INR: INDIA_PRICING };
const CURRENCIES = Object.keys(PRICING);

/** The currency the prices start in: what the visitor chose before, else the one of their country, else pounds. */
function startCurrency(): string {
  try {
    const chosen = window.localStorage.getItem(PREFERRED_CURRENCY_KEY)?.toUpperCase();
    if (chosen && PRICING[chosen]) return chosen;
  } catch {
    /* the country decides */
  }
  const local = localeCurrency();
  return PRICING[local] ? local : "GBP";
}

const differs = (pricing: CountryPricing, tier: keyof CountryPricing["tiers"]) =>
  pricing.tiers[tier].features.filter((line) => line !== EVERY_FEATURE);

function plansIn(pricing: CountryPricing) {
  const money = (amount: number) => priceText(pricing.currencySymbol, amount);
  const paid = (tier: "basic" | "advanced" | "premium") => {
    const t = pricing.tiers[tier];
    return {
      price: { monthly: money(t.monthly), yearly: money(t.yearly ?? t.monthly * 10) },
      extraNote: t.extraUserPrice ? `+${money(t.extraUserPrice)} for each extra person a month` : null,
      lines: differs(pricing, tier),
    };
  };
  return [
    { name: "Starter", subtitle: "To start and to try", price: { monthly: "Free", yearly: "Free" }, extraNote: null, lines: differs(pricing, "starter"), cta: "Start free", highlighted: false },
    { name: "Basic", subtitle: "For small teams", ...paid("basic"), cta: "Get started", highlighted: false },
    { name: "Advanced", subtitle: "For growing teams", ...paid("advanced"), cta: "Get started", highlighted: true },
    { name: "Premium", subtitle: "For large teams", ...paid("premium"), cta: "Get started", highlighted: false },
  ];
}

/** "Project management", "CRM and sales", …: the list, without the words in front of it. */
const onEveryPlan = EVERY_FEATURE.replace(/^[^:]*:\s*/, "").split(/,\s*/);

const PricingSection = () => {
  const [yearly, setYearly] = useState(false);
  const [currency, setCurrency] = useState<string>(startCurrency);
  const pricing = PRICING[currency] ?? DEFAULT_PRICING;
  const plans = plansIn(pricing);
  const packs = topupPacksIn(pricing.currency);

  const choose = (code: string) => {
    setCurrency(code);
    // The sign-up form starts in the same currency, and the new company is made in it.
    try {
      window.localStorage.setItem(PREFERRED_CURRENCY_KEY, code);
    } catch {
      /* it is chosen again on the sign-up form */
    }
  };

  return (
    <section id="pricing" className="scroll-mt-[4.5rem] bg-surface-2">
      <div className={cn(WRAP, "py-20 lg:py-28")}>
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-5xl">
            Every feature is on every plan.
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-muted-foreground sm:text-xl">
            Plans differ only in people, projects and credits. Start on
            the free plan and move up when the team grows. Cancel at any time.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <div className="inline-flex items-center gap-3 rounded-full border border-border bg-card px-4 py-2">
              <span className={`text-base ${!yearly ? "font-medium text-foreground" : "text-muted-foreground"}`}>Monthly</span>
              <button
                type="button"
                role="switch"
                aria-checked={yearly}
                aria-label="Pay yearly"
                onClick={() => setYearly(!yearly)}
                className={`relative h-6 w-11 rounded-full transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${yearly ? "bg-primary" : "bg-foreground/15"}`}
              >
                <span
                  className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-background shadow-soft transition-transform duration-150 ease-out ${yearly ? "translate-x-5" : ""}`}
                />
              </button>
              <span className={`text-base ${yearly ? "font-medium text-foreground" : "text-muted-foreground"}`}>
                Yearly <span className="text-muted-foreground">(about 2 months free)</span>
              </span>
            </div>

            <div role="radiogroup" aria-label="Currency" className="inline-flex items-center gap-1 rounded-full border border-border bg-card p-1">
              {CURRENCIES.map((code) => (
                <button
                  key={code}
                  type="button"
                  role="radio"
                  aria-checked={currency === code}
                  onClick={() => choose(code)}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-sm font-medium tabular-nums transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    currency === code ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {PRICING[code].currencySymbol} {code}
                </button>
              ))}
            </div>
          </div>
        </div>

        <p className="mx-auto mt-10 max-w-3xl text-center text-base leading-relaxed text-foreground">
          <span className="text-muted-foreground">On every plan: </span>
          {onEveryPlan.join(", ")}
        </p>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {plans.map((plan) => (
            <div
              key={plan.name}
              className={cn(
                "relative flex flex-col rounded-2xl bg-card p-7",
                plan.highlighted ? "border-2 border-primary" : "border border-border",
              )}
            >
              {plan.highlighted && (
                <span className="absolute -top-3 left-7 rounded-full bg-primary px-3 py-1 text-sm font-medium text-primary-foreground">
                  Good for most teams
                </span>
              )}
              <h3 className="text-xl font-semibold text-foreground">{plan.name}</h3>
              <p className="text-base text-muted-foreground">{plan.subtitle}</p>

              <p className="mt-6 flex flex-wrap items-baseline gap-x-1.5">
                <span className="text-5xl font-semibold tabular-nums tracking-tight text-foreground">
                  {yearly ? plan.price.yearly : plan.price.monthly}
                </span>
                <span className="text-base text-muted-foreground">
                  {plan.price.monthly === "Free" ? "for ever" : yearly ? "a year" : "a month"}
                </span>
              </p>
              <p className="mt-1 min-h-5 text-sm text-muted-foreground">{plan.extraNote}</p>

              <ul className="mb-8 mt-6 flex flex-1 flex-col gap-2.5">
                {plan.lines.map((line) => (
                  <li key={line} className="flex items-start gap-2.5 text-base text-foreground">
                    <Check className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    {line}
                  </li>
                ))}
              </ul>

              <Button size="lg" variant={plan.highlighted ? "default" : "outline"} className={cn("w-full text-base", PILL)} asChild>
                <Link to="/signup">{plan.cta}</Link>
              </Button>
            </div>
          ))}
        </div>

        {/* What credits are, and what more of them cost: the same packs the app sells. */}
        <div className="mt-6 rounded-2xl border border-border bg-card p-7 lg:flex lg:items-start lg:gap-10">
          <div className="lg:max-w-xl">
            <h3 className="flex items-center gap-2 text-xl font-semibold text-foreground">
              <Coins className="h-5 w-5 text-primary" aria-hidden="true" />
              What credits are for
            </h3>
            <p className="mt-2 text-base leading-relaxed text-muted-foreground">
              Credits pay for the things that cost money each time they are used: AI writing and agents, calls by the minute,
              emails sent, leads found and phone numbers. Every plan brings its credits again each month, and the app shows
              where they went.
            </p>
          </div>
          <div className="mt-6 flex-1 lg:mt-0">
            <p className="text-base font-medium text-foreground">Need more? Buy them when you want.</p>
            <ul className="mt-3 flex flex-wrap gap-2">
              {packs.map((pack) => (
                <li key={pack.id} className="rounded-full border border-border bg-surface-2 px-4 py-2 text-base tabular-nums text-foreground">
                  {pack.credits.toLocaleString("en-GB")} credits
                  <span className="text-muted-foreground"> for </span>
                  <span className="font-semibold">{priceText(pricing.currencySymbol, pack.price)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Or choose your own amount. Bought credits do not run out at the end of the month.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};

export default PricingSection;
