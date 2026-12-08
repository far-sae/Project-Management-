import React, { useState } from "react";
import { cn } from "@/lib/utils";
import { Frame, PAD } from "@/components/landing/Frame";

// Two things an owner asks before they trust one app with everything: who in
// my team sees what, and what does the AI do. The first one can be tried: the
// switches work. Names and figures are made up.

const PAGES = ["Project management", "CRM", "Email", "Calls", "Social media", "HR"];
const ON_AT_FIRST = ["Project management", "CRM", "Email"];

const PagesExample: React.FC = () => {
  const [on, setOn] = useState<string[]>(ON_AT_FIRST);
  const flip = (page: string) =>
    setOn((now) => (now.includes(page) ? now.filter((p) => p !== page) : [...now, page]));

  return (
    <div role="group" aria-label="Example: the pages of one person" className="overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex h-10 items-center justify-between border-b border-border bg-surface-2 px-4 text-xs">
        <span className="font-medium text-foreground">Pages for Dana</span>
        <span className="tabular-nums text-muted-foreground" aria-live="polite">{on.length} of {PAGES.length} on</span>
      </div>
      {PAGES.map((page) => {
        const isOn = on.includes(page);
        return (
          <div key={page} className="flex h-11 items-center justify-between gap-3 border-b border-border/60 px-4 text-[13px] text-foreground last:border-0">
            <span aria-hidden="true">{page}</span>
            <button
              type="button"
              role="switch"
              aria-checked={isOn}
              aria-label={page}
              onClick={() => flip(page)}
              className={cn(
                "relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                "before:absolute before:-inset-3 before:content-['']",
                isOn ? "bg-primary" : "bg-foreground/15",
              )}
            >
              <span
                className={cn(
                  "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-background shadow-soft transition-transform duration-150 ease-out",
                  isOn && "translate-x-4",
                )}
              />
            </button>
          </div>
        );
      })}
    </div>
  );
};

const ControlSection: React.FC = () => (
  <section className="border-b border-border">
    <Frame marks className="grid lg:grid-cols-2 lg:divide-x lg:divide-border">
      <div className={`flex flex-col py-16 lg:py-20 ${PAD}`}>
        <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          You decide who sees what
        </h2>
        <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground">
          One app for everything does not mean everybody sees everything. The
          owner switches each page on or off for each person. Pay and payroll
          stay with the owner until the owner says otherwise, and each
          company’s data is kept apart from every other.
        </p>
        <div className="mt-8 max-w-md lg:mt-auto lg:pt-10">
          <PagesExample />
          <p className="mt-3 text-xs text-muted-foreground">Try it: switch a page on or off.</p>
        </div>
      </div>

      <div className={`flex flex-col border-t border-border py-16 lg:border-t-0 lg:py-20 ${PAD}`}>
        <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          AI does the writing. You say yes.
        </h2>
        <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground">
          Ask for an agreement, a follow-up email or a summary of a lead. What
          it writes is a draft: you read it and change it before you send it.
          AI credits come with every plan each month, and AI is off for team
          members until you switch it on.
        </p>
        <div className="mt-8 max-w-md lg:mt-auto lg:pt-10" aria-hidden="true">
          <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-background p-4">
            <p className="ml-auto max-w-[85%] rounded-lg rounded-br-sm bg-primary px-3 py-2 text-[13px] leading-snug text-primary-foreground">
              Draft a service agreement for Kestrel Gym: 3 months, £4,800.
            </p>
            <p className="max-w-[85%] rounded-lg rounded-bl-sm bg-secondary px-3 py-2 text-[13px] leading-snug text-foreground">
              The draft is ready, on your letterhead. Read it, change what you
              like, then send it to sign.
            </p>
            <p className="ml-auto max-w-[85%] rounded-lg rounded-br-sm bg-primary px-3 py-2 text-[13px] leading-snug text-primary-foreground">
              And write the email that goes with it.
            </p>
            <div className="flex h-9 items-center justify-between rounded-md border border-input px-3 text-[13px] text-muted-foreground">
              Ask about your work
              <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px]">Enter</span>
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">An example of what you can ask.</p>
        </div>
      </div>
    </Frame>
  </section>
);

export default ControlSection;
