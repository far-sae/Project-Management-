import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import { FREE_PLAN_SUMMARY } from "@/types/subscription";
import ProductTour from "@/components/landing/ProductTour";
import { Frame, PAD, PRESS } from "@/components/landing/Frame";

const HeroSection = () => {
  return (
    <section className="border-b border-border">
      <Frame>
        <div className={`grid gap-8 pb-12 pt-14 sm:pt-20 lg:grid-cols-[1.3fr_1fr] lg:items-end lg:gap-12 lg:pb-16 lg:pt-24 ${PAD}`}>
          <h1 className="text-4xl font-semibold leading-[1.04] tracking-[-0.035em] text-foreground sm:text-6xl xl:text-7xl">
            Win the client.
            <br />
            Do the work.
            <br />
            Get paid.
          </h1>

          <div className="lg:pb-2">
            <p className="max-w-md text-base leading-relaxed text-muted-foreground sm:text-lg">
              TaskCalendar is one app for the whole job: leads and deals,
              agreements and invoices, projects, email, calls, social media
              and HR. One login. One bill.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <Button size="lg" className={PRESS} asChild>
                <Link to="/signup">Start free</Link>
              </Button>
              <Button size="lg" variant="outline" className={PRESS} asChild>
                <Link to="/login">Log in</Link>
              </Button>
            </div>
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              {FREE_PLAN_SUMMARY}. No card needed.
            </p>
          </div>
        </div>

        <ProductTour />
      </Frame>
    </section>
  );
};

export default HeroSection;
