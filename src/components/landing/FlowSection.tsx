import React from "react";
import { cn } from "@/lib/utils";
import { HUE, WRAP, type Hue } from "@/components/landing/palette";

// One client's week, as five cards from left to right: the day, what happened,
// and what the app shows for it. The names are made up; every step is a part
// of the app today. Each card wears the colour of the area it happens in.
const week: Array<{ day: string; time: string; title: string; text: string; what: string; state: string; hue: Hue }> = [
  {
    day: "Mon", time: "09:14", hue: "blue",
    title: "A lead comes in",
    text: "Kestrel Gym fills in the form on your website. The lead is in your CRM, with what they asked for.",
    what: "Kestrel Gym", state: "New lead",
  },
  {
    day: "Mon", time: "11:30", hue: "green",
    title: "You ring them",
    text: "One press calls from your browser. The call is recorded and kept on the lead, next to your notes.",
    what: "Call, 6 min", state: "Recorded",
  },
  {
    day: "Tue", time: "16:05", hue: "teal",
    title: "The agreement is signed",
    text: "AI drafts it, you read it and send it. Elena opens the link on her phone and signs.",
    what: "Service agreement", state: "Signed",
  },
  {
    day: "Wed", time: "09:00", hue: "violet",
    title: "The work starts",
    text: "You mark the deal as won. The project is made for you, with the client’s details already on it.",
    what: "Website rebuild", state: "7 tasks",
  },
  {
    day: "Fri", time: "15:20", hue: "amber",
    title: "You get paid",
    text: "The invoice goes out from the same deal. When the money comes in you record it, and the receipt is made for you.",
    what: "INV-0042, £4,800", state: "Paid",
  },
];

const FlowSection: React.FC = () => (
  <section id="how" className="scroll-mt-[4.5rem] bg-surface-2">
    <div className={cn(WRAP, "py-20 lg:py-28")}>
      <div className="mx-auto max-w-2xl text-center">
        <h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-5xl">
          One client, one week.
        </h2>
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground sm:text-xl">
          This is how a job runs when everything is in the same app.
          Nobody types the client’s name twice.
        </p>
      </div>

      <ol className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {week.map((step) => {
          const hue = HUE[step.hue];
          return (
            <li key={step.title} className="flex flex-col rounded-2xl border border-border bg-card p-5">
              <p className={cn("self-start rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums", hue.soft, hue.ink)}>
                {step.day} {step.time}
              </p>
              <h3 className="mt-4 text-xl font-semibold leading-snug text-foreground">{step.title}</h3>
              <p className="mt-2 text-base leading-relaxed text-muted-foreground">{step.text}</p>
              <p className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-5 text-sm">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", hue.solid)} aria-hidden="true" />
                <span className="font-medium text-foreground">{step.what}</span>
                <span className="text-muted-foreground">{step.state}</span>
              </p>
            </li>
          );
        })}
      </ol>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        An example. The names are made up; every step is in the app today.
      </p>
    </div>
  </section>
);

export default FlowSection;
