import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { FREE_PLAN_SUMMARY } from "@/types/subscription";
import { TOUR, TourTiles, TourWindow, useTour } from "@/components/landing/ProductTour";
import { HUE, PILL } from "@/components/landing/palette";

// The first screen, and it fills the screen: on the left what the product is
// and the tiles to pick an area; on the right that area as the app shows it,
// on a background that takes the area's colour.
const HeroSection = () => {
  const tour = useTour();
  const hue = HUE[TOUR[tour.active].hue];

  return (
    <section className="relative flex min-h-[calc(100svh-4.5rem)] items-center overflow-hidden">
      {/* The words start where the rest of the page starts; the box with the window runs on to just before the edge of the screen. */}
      <div
        className={cn(
          "relative grid w-full items-center gap-12 px-5 py-10 sm:px-8",
          "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-stretch lg:gap-10 lg:py-8 lg:pr-8",
          "lg:pl-[max(3rem,calc((100vw_-_90rem)/2_+_3rem))] 2xl:grid-cols-[minmax(0,40rem)_minmax(0,1fr)]",
        )}
      >
        <div className="min-w-0 lg:self-center lg:py-6">
          <h1 className="text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.035em] text-foreground sm:text-6xl lg:text-[3.25rem] xl:text-6xl 2xl:text-7xl">
            Run your{" "}
            <br />
            whole business{" "}
            <br />
            <span className={cn("transition-colors duration-500", hue.ink)}>in one app.</span>
          </h1>

          <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted-foreground sm:text-xl">
            TaskCalendar is one app for the whole job: leads and deals,
            agreements and invoices, projects, email, calls, social media
            and HR. One login. One bill.
          </p>

          <p id="tour-ask" className="mt-8 text-base font-medium text-foreground">What do you want to run?</p>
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
          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
            {FREE_PLAN_SUMMARY}. No card needed.
          </p>
        </div>

        {/* The coloured box, and the window inside it. From its left edge the box runs to the edge of the screen. */}
        <div className="relative min-w-0 lg:flex lg:items-center lg:py-10 lg:pl-10">
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute -inset-x-5 -inset-y-6 rounded-[2rem] transition-colors duration-500",
              "lg:inset-y-0 lg:left-0 lg:-right-8 lg:rounded-l-[3rem] lg:rounded-r-none",
              hue.wash,
            )}
          />
          {/* The window hangs in the air: it moves a little, slowly, and light in the area's colour shines from behind it. */}
          <div className="relative w-full">
            <div
              aria-hidden="true"
              className={cn("pointer-events-none absolute inset-x-8 inset-y-6 rounded-[3rem] blur-3xl transition-colors duration-500", hue.glow)}
            />
            <div className="relative [animation:landing-float_7s_ease-in-out_infinite]">
              <TourWindow tour={tour} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default HeroSection;
