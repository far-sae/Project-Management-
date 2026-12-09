import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { FREE_PLAN_SUMMARY } from "@/types/subscription";
import { TOUR, TourTiles, TourWindow, useTour } from "@/components/landing/ProductTour";
import { HUE, PILL, WRAP } from "@/components/landing/palette";

// The first screen, and it fills the screen: on the left what the product is
// and the tiles to pick an area; on the right that area as the app shows it,
// on a background that takes the area's colour.
const HeroSection = () => {
  const tour = useTour();
  const hue = HUE[TOUR[tour.active].hue];

  return (
    <section className="relative flex min-h-[calc(100svh-3.5rem)] items-center overflow-hidden">
      <div
        aria-hidden="true"
        className={cn("pointer-events-none absolute inset-y-0 right-0 hidden w-[54%] rounded-l-[3.5rem] transition-colors duration-500 lg:block", hue.wash)}
      />

      <div className={cn(WRAP, "relative grid items-center gap-12 py-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14 lg:py-12")}>
        <div className="min-w-0">
          <h1 className="text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.035em] text-foreground sm:text-6xl lg:text-[3.25rem] xl:text-7xl">
            Win the client.
            <br />
            Do the work.
            <br />
            <span className={cn("transition-colors duration-500", hue.ink)}>Get paid.</span>
          </h1>

          <p className="mt-5 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            TaskCalendar is one app for the whole job: leads and deals,
            agreements and invoices, projects, email, calls, social media
            and HR. One login. One bill.
          </p>

          <p id="tour-ask" className="mt-8 text-sm font-medium text-foreground">What do you want to run?</p>
          <TourTiles tour={tour} className="mt-3 max-w-xl" />

          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button size="lg" className={PILL} asChild>
              <Link to="/signup">
                Start free
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
            <Button size="lg" variant="outline" className={PILL} asChild>
              <Link to="/login">Log in</Link>
            </Button>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
            {FREE_PLAN_SUMMARY}. No card needed.
          </p>
        </div>

        <div className="relative min-w-0">
          <div aria-hidden="true" className={cn("absolute -inset-x-5 -inset-y-6 rounded-[2rem] transition-colors duration-500 lg:hidden", hue.wash)} />
          <TourWindow tour={tour} className="relative" />
        </div>
      </div>
    </section>
  );
};

export default HeroSection;
