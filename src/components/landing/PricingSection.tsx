import { useState } from "react";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Check, Grid3X3, Zap, Users, Star } from "lucide-react";
import { Link } from "react-router-dom";
import { DEFAULT_PRICING } from "@/types/subscription";

// The plans as the pricing page has them (one price list, src/types/subscription.ts).
// Every plan opens every feature: plans differ only in people, projects and credits.
const tiers = DEFAULT_PRICING.tiers;
const symbol = DEFAULT_PRICING.currencySymbol;
const money = (amount: number) => `${symbol}${amount.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
const paid = (tier: "basic" | "advanced" | "premium") => ({
  price: { monthly: money(tiers[tier].monthly), yearly: money(tiers[tier].yearly ?? tiers[tier].monthly * 10) },
  period: "/month",
  extraNote: tiers[tier].extraUserPrice ? `+${money(tiers[tier].extraUserPrice as number)} for each extra person a month` : null,
  features: tiers[tier].features,
});

const plans = [
  {
    icon: Grid3X3,
    name: "Starter",
    subtitle: "Free for ever",
    price: { monthly: "Free", yearly: "Free" },
    period: "forever",
    badge: null,
    offer: null,
    extraNote: null,
    features: tiers.starter.features,
    cta: "Use Free Plan",
    ctaVariant: "outline" as const,
    ctaLink: "/signup",
    highlighted: false,
    bottomNote: null,
  },
  {
    icon: Zap,
    name: "Basic",
    subtitle: "For small teams",
    badge: null,
    offer: null,
    ...paid("basic"),
    cta: "Get Started",
    ctaVariant: "outline" as const,
    ctaLink: "/signup",
    highlighted: false,
    bottomNote: null,
  },
  {
    icon: Users,
    name: "Advanced",
    subtitle: "For growing teams",
    badge: "Most Popular",
    offer: null,
    ...paid("advanced"),
    cta: "Get Started",
    ctaVariant: "default" as const,
    ctaLink: "/signup",
    highlighted: true,
    bottomNote: null,
  },
  {
    icon: Star,
    name: "Premium",
    subtitle: "For large teams",
    badge: null,
    offer: null,
    ...paid("premium"),
    cta: "Get Started",
    ctaVariant: "outline" as const,
    ctaLink: "/signup",
    highlighted: false,
    bottomNote: null,
  },
];

const PricingSection = () => {
  const [yearly, setYearly] = useState(false);

  return (
    <section id="pricing" className="py-24">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="text-center mb-12"
        >
          <h2 className="text-3xl sm:text-4xl font-extrabold text-foreground mb-4">
            Simple, transparent pricing
          </h2>
          <p className="text-lg text-muted-foreground max-w-2xl mx-auto mb-8">
            You'll receive a confirmation when you buy and when your plan renews (monthly or yearly). Cancel anytime.
          </p>

          <div className="flex items-center justify-center gap-3">
            <span className={`text-sm font-medium ${!yearly ? "text-foreground" : "text-muted-foreground"}`}>Monthly</span>
            <button
              type="button"
              onClick={() => setYearly(!yearly)}
              className={`relative w-12 h-6 rounded-full transition-colors ${yearly ? "bg-primary" : "bg-muted"}`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-background shadow transition-transform ${yearly ? "translate-x-6" : ""}`}
              />
            </button>
            <span className={`text-sm font-medium ${yearly ? "text-foreground" : "text-muted-foreground"}`}>Yearly</span>
            {yearly && (
              <span className="text-xs font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                Save ~2 months
              </span>
            )}
          </div>
        </motion.div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
          {plans.map((plan, i) => (
            <motion.div
              key={plan.name}
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.1, duration: 0.4 }}
              className={`relative bg-card rounded-2xl border p-6 flex flex-col ${
                plan.highlighted
                  ? "border-primary shadow-lg shadow-primary/10"
                  : "border-border"
              }`}
            >
              {plan.badge && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-primary text-primary-foreground text-xs font-semibold px-3 py-1 rounded-full flex items-center gap-1">
                  <Star size={12} /> {plan.badge}
                </div>
              )}

              <div className="text-center mb-6">
                <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center mx-auto mb-3">
                  <plan.icon size={20} className="text-foreground" />
                </div>
                <h3 className="text-xl font-bold text-foreground">{plan.name}</h3>
                <p className="text-sm text-muted-foreground">{plan.subtitle}</p>
              </div>

              <div className="text-center mb-6">
                <div className="flex items-baseline justify-center gap-1">
                  <span className="text-4xl font-extrabold text-foreground">
                    {yearly ? plan.price.yearly : plan.price.monthly}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">
                  {yearly ? "/year" : plan.period}
                </p>
                {plan.offer && (
                  <span className="inline-block mt-2 text-xs font-medium text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                    {plan.offer}
                  </span>
                )}
                {plan.extraNote && (
                  <p className="text-xs text-primary mt-2 font-medium">{plan.extraNote}</p>
                )}
              </div>

              <ul className="space-y-2.5 mb-8 flex-1">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Check size={16} className="text-primary shrink-0 mt-0.5" />
                    {f}
                  </li>
                ))}
              </ul>

              <Button
                variant={plan.ctaVariant}
                className={`w-full ${plan.highlighted ? "bg-primary text-primary-foreground hover:bg-primary/90" : ""}`}
                asChild
              >
                <Link to={plan.ctaLink}>{plan.cta}</Link>
              </Button>

              {plan.bottomNote && (
                <p className="text-xs text-muted-foreground text-center mt-3">{plan.bottomNote}</p>
              )}
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
};

export default PricingSection;
