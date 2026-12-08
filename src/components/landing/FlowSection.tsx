import React from "react";
import { cn } from "@/lib/utils";
import { Frame, PAD } from "@/components/landing/Frame";

// One client's week, told as a log: the day, what happened, and what the app
// shows for it. The names are made up; every step is a part of the app today.

type Tone = "neutral" | "primary" | "success";

const TONES: Record<Tone, string> = {
  neutral: "bg-secondary text-muted-foreground",
  primary: "bg-primary-soft text-primary-soft-foreground",
  success: "bg-success-soft text-success-soft-foreground",
};

const week: Array<{ day: string; time: string; title: string; text: string; what: string; state: string; tone: Tone }> = [
  {
    day: "Mon", time: "09:14",
    title: "A lead comes in",
    text: "Kestrel Gym fills in the form on your website. The lead is in your CRM, with what they asked for.",
    what: "Kestrel Gym", state: "New lead", tone: "primary",
  },
  {
    day: "Mon", time: "11:30",
    title: "You ring them",
    text: "One press calls from your browser. The call is recorded and kept on the lead, next to your notes.",
    what: "Call, 6 min", state: "Recorded", tone: "neutral",
  },
  {
    day: "Tue", time: "16:05",
    title: "The agreement is signed",
    text: "AI drafts it, you read it and send it. Elena opens the link on her phone and signs.",
    what: "Service agreement", state: "Signed", tone: "success",
  },
  {
    day: "Wed", time: "09:00",
    title: "The work starts",
    text: "You mark the deal as won. The project is made for you, with the client’s details already on it.",
    what: "Website rebuild", state: "7 tasks", tone: "neutral",
  },
  {
    day: "Fri", time: "15:20",
    title: "You get paid",
    text: "The invoice goes out from the same deal. When the money comes in you record it, and the receipt is made for you.",
    what: "INV-0042, £4,800", state: "Paid", tone: "success",
  },
];

const FlowSection: React.FC = () => (
  <section id="how" className="scroll-mt-14 border-b border-border">
    <Frame marks>
      <div className={`grid gap-x-12 gap-y-8 py-16 lg:grid-cols-[1fr_2fr] lg:py-24 ${PAD}`}>
        <div className="lg:sticky lg:top-24 lg:self-start">
          <h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-4xl">
            One client,
            <br />
            one week.
          </h2>
          <p className="mt-4 max-w-sm text-base leading-relaxed text-muted-foreground">
            This is how a job runs when everything is in the same app.
            Nobody types the client’s name twice.
          </p>
          <p className="mt-4 max-w-sm text-xs leading-relaxed text-muted-foreground">
            An example. The names are made up; every step is in the app today.
          </p>
        </div>

        <ol className="border-t border-border">
          {week.map((step) => (
            <li
              key={step.title}
              className="grid grid-cols-[4.75rem_1fr] gap-x-4 gap-y-3 border-b border-border py-5 sm:grid-cols-[5.5rem_1fr_auto] sm:gap-x-6"
            >
              <p className="pt-0.5 text-sm tabular-nums text-muted-foreground">
                <span className="font-medium text-foreground">{step.day}</span> {step.time}
              </p>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-foreground">{step.title}</h3>
                <p className="mt-1 max-w-md text-sm leading-relaxed text-muted-foreground">{step.text}</p>
              </div>
              <p className="col-start-2 flex h-8 w-fit items-center gap-2 self-start rounded-md border border-border bg-surface-2 pl-2.5 pr-1.5 text-xs sm:col-start-3">
                <span className="font-medium text-foreground">{step.what}</span>
                <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", TONES[step.tone])}>{step.state}</span>
              </p>
            </li>
          ))}
        </ol>
      </div>
    </Frame>
  </section>
);

export default FlowSection;
