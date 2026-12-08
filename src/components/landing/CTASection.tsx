import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import { FREE_PLAN_SUMMARY } from "@/types/subscription";
import { Frame, PAD, PRESS } from "@/components/landing/Frame";

const CTASection = () => {
  return (
    <section id="cta">
      <Frame marks>
        <div className={`flex flex-wrap items-end justify-between gap-x-12 gap-y-8 py-20 lg:py-28 ${PAD}`}>
          <h2 className="text-3xl font-semibold leading-[1.08] tracking-tight text-foreground sm:text-5xl">
            Start on the free plan.
            <br />
            <span className="text-muted-foreground">Move up when the team grows.</span>
          </h2>
          <div className="w-full sm:w-auto">
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button size="lg" className={PRESS} asChild>
                <Link to="/signup">Start free</Link>
              </Button>
              <Button size="lg" variant="outline" className={PRESS} asChild>
                <Link to="/login">Log in</Link>
              </Button>
            </div>
            <p className="mt-4 max-w-xs text-xs leading-relaxed text-muted-foreground">
              {FREE_PLAN_SUMMARY}. No card needed.
            </p>
          </div>
        </div>
      </Frame>
    </section>
  );
};

export default CTASection;
