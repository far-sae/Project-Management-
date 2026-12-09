import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { FREE_PLAN_SUMMARY } from "@/types/subscription";
import { PILL, WRAP } from "@/components/landing/palette";

const CTASection = () => {
  return (
    <section id="cta" className={cn(WRAP, "pb-20 lg:pb-28")}>
      <div className="relative overflow-hidden rounded-[2rem] bg-primary px-6 py-16 text-center text-primary-foreground sm:px-10 sm:py-24">
        <span aria-hidden="true" className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-primary-foreground/10" />
        <span aria-hidden="true" className="pointer-events-none absolute -bottom-32 -right-16 h-96 w-96 rounded-full bg-primary-foreground/10" />

        <h2 className="relative mx-auto max-w-3xl text-3xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">
          Start on the free plan.
          <br />
          Move up when the team grows.
        </h2>
        <p className="relative mx-auto mt-5 max-w-xl text-base leading-relaxed opacity-90">
          {FREE_PLAN_SUMMARY}. No card needed.
        </p>
        <div className="relative mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
          <Button size="lg" variant="secondary" className={cn(PILL, "bg-background text-foreground hover:bg-background/90")} asChild>
            <Link to="/signup">
              Start free
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
          <Button
            size="lg"
            variant="outline"
            className={cn(PILL, "border-primary-foreground/40 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground")}
            asChild
          >
            <Link to="/login">Log in</Link>
          </Button>
        </div>
      </div>
    </section>
  );
};

export default CTASection;
