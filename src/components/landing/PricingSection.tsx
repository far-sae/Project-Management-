import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import {
  DEFAULT_PRICING, EUR_PRICING, EVERY_FEATURE, INDIA_PRICING, USA_PRICING, priceText, topupPacksIn,
  type CountryPricing, type SubscriptionTier,
} from "@/types/subscription";
import { PREFERRED_CURRENCY_KEY, localeCurrency } from "@/lib/preferredCurrency";
import { ArrowRight, Coins } from "lucide-react";
import { cn } from "@/lib/utils";
import { PRICE_CHANGE_SHORT } from "@/lib/legalBrand";
import { TOUR } from "@/components/landing/ProductTour";
import { HUE, PILL, WRAP, type Hue } from "@/components/landing/palette";
import { useInViewOnce } from "@/components/landing/useInViewOnce";

// The plans as the app sells them: one price list (src/types/subscription.ts,
// which reads supabase/functions/_shared/plans.ts), in the four currencies it
// is sold in. Every plan opens every feature: plans differ only in people,
// projects and credits. So the page says once what every plan has (each area
// in its own colour, as everywhere on the homepage), each plan shows the same
// three rows so they are easy to compare, and under them it says what credits
// are and what more of them cost.
//
// The look is the homepage's: one colour for each plan, round corners, big
// figures. The plans and the credits box come in once when the visitor
// scrolls to them, one after the other. Somebody who asked for less motion
// gets a plain fade.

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

/** The colour a plan wears. The plan that is pointed out wears the brand's own. */
type PlanHue = Hue | "brand";
const lookOf = (hue: PlanHue): { wash: string; ink: string } =>
  hue === "brand" ? { wash: "bg-primary/10", ink: "text-primary" } : { wash: HUE[hue].wash, ink: HUE[hue].ink };

const PLANS: Array<{ tier: SubscriptionTier; name: string; subtitle: string; cta: string; hue: PlanHue; highlighted: boolean }> = [
  { tier: "starter", name: "Starter", subtitle: "To start and to try", cta: "Start free", hue: "green", highlighted: false },
  { tier: "basic", name: "Basic", subtitle: "For small teams", cta: "Get started", hue: "teal", highlighted: false },
  { tier: "advanced", name: "Advanced", subtitle: "For growing teams", cta: "Get started", hue: "brand", highlighted: true },
  { tier: "premium", name: "Premium", subtitle: "For large teams", cta: "Get started", hue: "violet", highlighted: false },
];

function plansIn(pricing: CountryPricing) {
  const money = (amount: number) => priceText(pricing.currencySymbol, amount);
  return PLANS.map((plan) => {
    const t = pricing.tiers[plan.tier];
    const free = t.monthly === 0;
    return {
      ...plan,
      free,
      price: free ? { monthly: "Free", yearly: "Free" } : { monthly: money(t.monthly), yearly: money(t.yearly ?? t.monthly * 10) },
      extraNote: t.extraUserPrice ? `+${money(t.extraUserPrice)} for each extra person a month` : null,
      // The same three rows on every plan, so the eye can run across them.
      rows: [
        { term: "People", value: t.maxUsers === null ? "Unlimited" : String(t.maxUsers) },
        { term: "Credits a month", value: t.credits.toLocaleString("en-GB") },
        { term: "Projects", value: t.limits.projects === null ? "Unlimited" : String(t.limits.projects) },
      ],
      // What only some plans have, in the words of the price list (its first three lines are the rows above).
      extras: t.features.slice(3).filter((line) => line !== EVERY_FEATURE),
    };
  });
}

/** "Project management", "CRM and sales", …: the list, without the words in front of it, each with its area of the product. */
const AREA_OF: Array<[RegExp, string]> = [
  [/^project/i, "projects"], [/^crm/i, "crm"], [/^calls/i, "calls"], [/^email/i, "email"],
  [/^social/i, "social"], [/^hr/i, "hr"], [/^ai/i, "ai"],
];
const onEveryPlan = EVERY_FEATURE.replace(/^[^:]*:\s*/, "").split(/,\s*/).map((name) => {
  const id = AREA_OF.find(([starts]) => starts.test(name))?.[1];
  return { name, area: TOUR.find((a) => a.id === id) ?? null };
});

/** A piece that comes in when its part of the page is scrolled to: faded and a little lower until then. */
const comesIn = (seen: boolean) => cn(
  "transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transform-none motion-reduce:duration-200",
  seen ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0",
);
/** One after the other, 70 ms apart. Written out in full so Tailwind finds them. */
const AFTER = ["delay-0", "delay-[70ms]", "delay-[140ms]", "delay-[210ms]"];

const PricingSection = () => {
  const [yearly, setYearly] = useState(false);
  const [currency, setCurrency] = useState<string>(startCurrency);
  const pricing = PRICING[currency] ?? DEFAULT_PRICING;
  const plans = plansIn(pricing);
  const packs = topupPacksIn(pricing.currency);
  // Four plans stand one under the other on a phone: they come in as soon as the first of them shows.
  const cards = useInViewOnce<HTMLDivElement>("0px 0px -10% 0px", 0);
  const creditsBox = useInViewOnce<HTMLDivElement>("0px 0px -10% 0px", 0);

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
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-5xl">
            Every feature is on every plan.
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-muted-foreground sm:text-xl">
            Plans differ only in people, projects and credits. Start on
            the free plan and move up when the team grows. Cancel at any time.
          </p>
        </div>

        <ul aria-label="On every plan" className="mx-auto mt-8 flex max-w-5xl flex-wrap items-center justify-center gap-2.5">
          {onEveryPlan.map(({ name, area }) => (
            <li key={name} className="inline-flex items-center gap-2.5 rounded-full border border-border bg-card py-1.5 pl-1.5 pr-4 text-base font-medium text-foreground">
              {area && (
                <span aria-hidden="true" className={cn("grid h-8 w-8 place-items-center rounded-full text-white", HUE[area.hue].solid)}>
                  <area.icon className="h-4 w-4" />
                </span>
              )}
              {name}
            </li>
          ))}
        </ul>

        <div className="mt-12 flex flex-wrap items-center justify-center gap-3">
          <div className="inline-flex items-center gap-3 rounded-full border border-border bg-card px-5 py-2.5">
            <span className={cn("text-base", !yearly ? "font-semibold text-foreground" : "text-muted-foreground")}>Monthly</span>
            <button
              type="button"
              role="switch"
              aria-checked={yearly}
              aria-label="Pay yearly"
              onClick={() => setYearly(!yearly)}
              className={cn(
                "relative h-7 w-12 rounded-full transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                yearly ? "bg-primary" : "bg-foreground/15",
              )}
            >
              <span className={cn("absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-background shadow-soft transition-transform duration-150 ease-out", yearly && "translate-x-5")} />
            </button>
            <span className={cn("text-base", yearly ? "font-semibold text-foreground" : "text-muted-foreground")}>
              Yearly <span className="font-normal text-muted-foreground">(2 months free)</span>
            </span>
          </div>

          <div role="radiogroup" aria-label="Currency" className="inline-flex items-center gap-1 rounded-full border border-border bg-card p-1.5">
            {CURRENCIES.map((code) => (
              <button
                key={code}
                type="button"
                role="radio"
                aria-checked={currency === code}
                onClick={() => choose(code)}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-base font-medium tabular-nums transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  currency === code ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {PRICING[code].currencySymbol} {code}
              </button>
            ))}
          </div>
        </div>

        <div ref={cards.ref} className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {plans.map((plan, i) => {
            const look = lookOf(plan.hue);
            return (
              <article
                key={plan.name}
                data-hue={plan.hue}
                data-visible={cards.seen ? "true" : "false"}
                className={cn(
                  "relative flex flex-col rounded-[2rem] bg-card p-2",
                  plan.highlighted ? "border-2 border-primary" : "border border-border",
                  comesIn(cards.seen),
                  AFTER[i],
                )}
              >
                {/* The coloured top of the card: the plan and its price. Its corner is the card's own, less the gap. */}
                {plan.highlighted && (
                  <span className="absolute -top-3.5 right-7 rounded-full bg-primary px-3.5 py-1 text-sm font-medium text-primary-foreground">
                    Good for most teams
                  </span>
                )}
                <div className={cn("rounded-[1.5rem] px-6 pb-6 pt-5", look.wash)}>
                  <h3 className={cn("text-2xl font-semibold tracking-tight", look.ink)}>{plan.name}</h3>
                  <p className="mt-0.5 text-base text-muted-foreground">{plan.subtitle}</p>

                  {/* The price over its unit, and room for two lines of note: every card is the same height, in every currency. */}
                  <p className="mt-7">
                    <span className="block text-5xl font-semibold tabular-nums tracking-tight text-foreground 2xl:text-6xl">
                      {yearly ? plan.price.yearly : plan.price.monthly}
                    </span>
                    <span className="mt-1.5 block text-lg text-muted-foreground">{plan.free ? "for ever" : yearly ? "a year" : "a month"}</span>
                  </p>
                  <p className="mt-2 min-h-10 text-sm leading-5 text-muted-foreground">{plan.extraNote}</p>
                </div>

                <div className="flex flex-1 flex-col px-5 pb-5 pt-3">
                  <dl>
                    {plan.rows.map((row) => (
                      <div key={row.term} className="flex items-baseline justify-between gap-3 border-b border-border/70 py-3.5 last:border-0">
                        <dt className="text-base text-muted-foreground">{row.term}</dt>
                        <dd className="text-xl font-semibold tabular-nums tracking-tight text-foreground">{row.value}</dd>
                      </div>
                    ))}
                  </dl>

                  <ul className="mt-2 flex flex-col gap-2 pb-6 sm:min-h-[6rem]">
                    {plan.extras.map((line) => (
                      <li key={line} className={cn("inline-flex w-fit items-center rounded-full px-3 py-1 text-[15px] font-medium text-foreground", look.wash)}>
                        {line}
                      </li>
                    ))}
                  </ul>

                  <Button size="lg" variant={plan.highlighted ? "default" : "outline"} className={cn("mt-auto h-12 w-full text-base", PILL)} asChild>
                    <Link to="/signup">
                      {plan.cta}
                      <ArrowRight aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </article>
            );
          })}
        </div>

        {/* What credits are, and what more of them cost: the same packs the app sells. */}
        <div
          ref={creditsBox.ref}
          className={cn("mt-5 grid gap-8 rounded-[2rem] p-7 sm:p-10 lg:grid-cols-2 lg:items-center lg:gap-12", HUE.amber.wash, comesIn(creditsBox.seen))}
        >
          <div>
            <span aria-hidden="true" className={cn("grid h-12 w-12 place-items-center rounded-2xl text-white", HUE.amber.solid)}>
              <Coins className="h-6 w-6" />
            </span>
            <h3 className="mt-5 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">What credits are for</h3>
            <p className="mt-3 max-w-xl text-lg leading-relaxed text-muted-foreground">
              Credits pay for the things that cost money each time they are used: AI writing and agents, calls by the minute,
              emails sent, leads found and phone numbers. Every plan brings its credits again each month, and the app shows
              where they went.
            </p>
          </div>
          <div>
            <p className="text-lg font-semibold text-foreground">Need more? Buy them when you want.</p>
            <ul className="mt-4 grid gap-3 sm:grid-cols-3">
              {packs.map((pack) => (
                <li key={pack.id} className="rounded-2xl border border-border bg-card px-5 py-4">
                  <p className="text-base text-muted-foreground">{pack.credits.toLocaleString("en-GB")} credits</p>
                  <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-foreground">{priceText(pricing.currencySymbol, pack.price)}</p>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-base leading-relaxed text-muted-foreground">
              Or choose your own amount. Bought credits do not run out at the end of the month.
            </p>
          </div>
        </div>
        <p className="mt-6 text-center text-sm text-muted-foreground">
          {PRICE_CHANGE_SHORT}{" "}
          <Link to="/terms#prices" className="underline underline-offset-2 hover:text-foreground">How price changes work</Link>
        </p>
      </div>
    </section>
  );
};

export default PricingSection;
