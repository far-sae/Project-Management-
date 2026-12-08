import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import { DEFAULT_PRICING, EVERY_FEATURE } from "@/types/subscription";
import { Frame, PAD, PRESS } from "@/components/landing/Frame";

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

/** "Project management, CRM and sales, …": the list, without the words in front of it. */
const onEveryPlan = EVERY_FEATURE.replace(/^[^:]*:\s*/, "");

const PricingSection = () => {
  const [yearly, setYearly] = useState(false);

  return (
    <section id="pricing" className="scroll-mt-14 border-b border-border">
      <Frame marks>
        <div className={`flex flex-wrap items-end justify-between gap-x-12 gap-y-6 pb-10 pt-16 lg:pt-24 ${PAD}`}>
          <div className="max-w-xl">
            <h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-4xl">
              Every feature is on every plan.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-muted-foreground">
              Plans differ only in people, projects and AI credits. Start on
              the free plan and move up when the team grows. Cancel at any time.
            </p>
          </div>

          <div className="flex items-center gap-3">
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

        <p className={`border-t border-border py-4 text-sm leading-relaxed text-foreground ${PAD}`}>
          <span className="text-muted-foreground">On every plan: </span>
          {onEveryPlan}
        </p>

        <div className="overflow-hidden border-t border-border">
          <div className="-mb-px -mr-px grid sm:grid-cols-2 lg:grid-cols-4">
            {plans.map((plan) => (
              <div
                key={plan.name}
                className={`flex flex-col border-b border-r border-border px-4 py-7 sm:px-8 lg:px-6 xl:px-10 ${plan.highlighted ? "bg-surface-2" : ""}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-base font-semibold text-foreground">{plan.name}</h3>
                  {plan.highlighted && <span className="text-xs font-medium text-primary">Good for most teams</span>}
                </div>
                <p className="text-xs text-muted-foreground">{plan.subtitle}</p>

                <p className="mt-6 flex items-baseline gap-1.5">
                  <span className="text-4xl font-semibold tabular-nums tracking-tight text-foreground">
                    {yearly ? plan.price.yearly : plan.price.monthly}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {plan.price.monthly === "Free" ? "for ever" : yearly ? "a year" : "a month"}
                  </span>
                </p>
                <p className="mt-1 min-h-4 text-xs text-muted-foreground">{plan.extraNote}</p>

                <ul className="mb-7 mt-5 flex-1 border-t border-border">
                  {plan.lines.map((line) => (
                    <li key={line} className="border-b border-border/60 py-2 text-sm text-foreground">
                      {line}
                    </li>
                  ))}
                </ul>

                <Button variant={plan.highlighted ? "default" : "outline"} className={`w-full ${PRESS}`} asChild>
                  <Link to="/signup">{plan.cta}</Link>
                </Button>
              </div>
            ))}
          </div>
        </div>
      </Frame>
    </section>
  );
};

export default PricingSection;
