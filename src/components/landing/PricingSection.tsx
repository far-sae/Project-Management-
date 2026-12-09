import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import { DEFAULT_PRICING, EVERY_FEATURE } from "@/types/subscription";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { PILL, WRAP } from "@/components/landing/palette";

// The plans as the pricing page has them (one price list, src/types/subscription.ts).
// Every plan opens every feature: plans differ only in people, projects and credits.
// So the page says once what every plan has, and each plan lists only what differs.
const tiers = DEFAULT_PRICING.tiers;
const symbol = DEFAULT_PRICING.currencySymbol;
const money = (amount: number) => `${symbol}${amount.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
const differs = (tier: keyof typeof tiers) => tiers[tier].features.filter((line) => line !== EVERY_FEATURE);
const paid = (tier: "basic" | "advanced" | "premium") => ({
  price: { monthly: money(tiers[tier].monthly), yearly: money(tiers[tier].yearly ?? tiers[tier].monthly * 10) },
  extraNote: tiers[tier].extraUserPrice ? `+${money(tiers[tier].extraUserPrice as number)} for each extra person a month` : null,
  lines: differs(tier),
});

const plans = [
  {
    name: "Starter",
    subtitle: "To start and to try",
    price: { monthly: "Free", yearly: "Free" },
    extraNote: null,
    lines: differs("starter"),
    cta: "Start free",
    highlighted: false,
  },
  { name: "Basic", subtitle: "For small teams", ...paid("basic"), cta: "Get started", highlighted: false },
  { name: "Advanced", subtitle: "For growing teams", ...paid("advanced"), cta: "Get started", highlighted: true },
  { name: "Premium", subtitle: "For large teams", ...paid("premium"), cta: "Get started", highlighted: false },
];

/** "Project management", "CRM and sales", …: the list, without the words in front of it. */
const onEveryPlan = EVERY_FEATURE.replace(/^[^:]*:\s*/, "").split(/,\s*/);

const PricingSection = () => {
  const [yearly, setYearly] = useState(false);

  return (
    <section id="pricing" className="scroll-mt-[4.5rem] bg-surface-2">
      <div className={cn(WRAP, "py-20 lg:py-28")}>
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-5xl">
            Every feature is on every plan.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground sm:text-lg">
            Plans differ only in people, projects and AI credits. Start on
            the free plan and move up when the team grows. Cancel at any time.
          </p>

          <div className="mt-8 inline-flex items-center gap-3 rounded-full border border-border bg-card px-4 py-2">
            <span className={`text-sm ${!yearly ? "font-medium text-foreground" : "text-muted-foreground"}`}>Monthly</span>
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
            <span className={`text-sm ${yearly ? "font-medium text-foreground" : "text-muted-foreground"}`}>
              Yearly <span className="text-muted-foreground">(about 2 months free)</span>
            </span>
          </div>
        </div>

        <p className="mx-auto mt-10 max-w-3xl text-center text-sm leading-relaxed text-foreground">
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
                <span className="absolute -top-3 left-7 rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground">
                  Good for most teams
                </span>
              )}
              <h3 className="text-lg font-semibold text-foreground">{plan.name}</h3>
              <p className="text-sm text-muted-foreground">{plan.subtitle}</p>

              <p className="mt-6 flex items-baseline gap-1.5">
                <span className="text-5xl font-semibold tabular-nums tracking-tight text-foreground">
                  {yearly ? plan.price.yearly : plan.price.monthly}
                </span>
                <span className="text-sm text-muted-foreground">
                  {plan.price.monthly === "Free" ? "for ever" : yearly ? "a year" : "a month"}
                </span>
              </p>
              <p className="mt-1 min-h-4 text-xs text-muted-foreground">{plan.extraNote}</p>

              <ul className="mb-8 mt-6 flex flex-1 flex-col gap-2.5">
                {plan.lines.map((line) => (
                  <li key={line} className="flex items-start gap-2.5 text-sm text-foreground">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    {line}
                  </li>
                ))}
              </ul>

              <Button size="lg" variant={plan.highlighted ? "default" : "outline"} className={cn("w-full", PILL)} asChild>
                <Link to="/signup">{plan.cta}</Link>
              </Button>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};

export default PricingSection;
