import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { FREE_PLAN_SUMMARY } from "@/types/subscription";
import { PILL, WRAP } from "@/components/landing/palette";
import { useInViewOnce } from "@/components/landing/useInViewOnce";

// The last part of the homepage. It comes in when the visitor scrolls to it:
// the box rises and fades in, then its words and buttons follow one after the
// other, and the soft circles behind them keep drifting slowly. It plays once.
// Somebody who asked for less motion gets the box at once, with a plain fade
// and still circles (the rule in index.css, and the motion-reduce classes here).

/** One piece of the box coming in after the box itself: faded and a little lower until then. */
const piece = (seen: boolean, delay: string) => cn(
  "transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transform-none motion-reduce:duration-200",
  delay,
  seen ? "translate-y-0 opacity-100" : "translate-y-5 opacity-0",
);

const CTASection = () => {
  const { ref, seen } = useInViewOnce<HTMLDivElement>();
  // The circles move only once the box is on screen.
  const drifting = seen ? "[animation-play-state:running]" : "[animation-play-state:paused]";

  return (
    <section id="cta" className={cn(WRAP, "pb-20 lg:pb-28")}>
      <div
        ref={ref}
        data-visible={seen ? "true" : "false"}
        className={cn(
          "relative overflow-hidden rounded-[2rem] bg-primary px-6 py-16 text-center text-primary-foreground sm:px-10 sm:py-24",
          "transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transform-none motion-reduce:duration-200",
          seen ? "translate-y-0 scale-100 opacity-100" : "translate-y-10 scale-[0.96] opacity-0",
        )}
      >
        <span aria-hidden="true" className={cn("pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-primary-foreground/10 [animation:landing-drift_16s_ease-in-out_infinite_alternate]", drifting)} />
        <span aria-hidden="true" className={cn("pointer-events-none absolute -bottom-32 -right-16 h-96 w-96 rounded-full bg-primary-foreground/10 [animation:landing-drift_22s_ease-in-out_infinite_alternate-reverse]", drifting)} />
        <span aria-hidden="true" className={cn("pointer-events-none absolute left-1/2 top-8 h-40 w-40 rounded-full bg-primary-foreground/[0.07] [animation:landing-drift_19s_ease-in-out_-6s_infinite_alternate]", drifting)} />

        <h2 className={cn("relative mx-auto max-w-3xl text-3xl font-semibold leading-[1.08] tracking-tight sm:text-5xl", piece(seen, "delay-100"))}>
          Start on the free plan.
          <br />
          Move up when the team grows.
        </h2>
        <p className={cn("relative mx-auto mt-5 max-w-xl text-lg leading-relaxed text-primary-foreground/90 sm:text-xl", piece(seen, "delay-200"))}>
          {FREE_PLAN_SUMMARY}. No card needed.
        </p>
        <div className={cn("relative mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center", piece(seen, "delay-300"))}>
          <Button size="lg" variant="secondary" className={cn(PILL, "bg-background text-base text-foreground hover:bg-background/90")} asChild>
            <Link to="/signup">
              Start free
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
          <Button
            size="lg"
            variant="outline"
            className={cn(PILL, "border-primary-foreground/40 bg-transparent text-base text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground")}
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
