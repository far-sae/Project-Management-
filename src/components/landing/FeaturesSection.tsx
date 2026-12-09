import React from "react";
import { cn } from "@/lib/utils";
import { TOUR } from "@/components/landing/ProductTour";
import { HUE, WRAP } from "@/components/landing/palette";

// The eight areas of the app, as the plans name them (EVERY_FEATURE in
// src/types/subscription.ts), in the order of the tiles on the first screen:
// each card wears its tile's colour and sign. Each line says something the
// app does today, and the tool it is used in place of.
const areas: Array<{ title: string; text: string; inPlaceOf: string }> = [
  {
    title: "Project management",
    text: "Board, list, calendar and timeline. Tasks with owners, due dates and priority. Workload shows who has too much.",
    inPlaceOf: "your task board",
  },
  {
    title: "CRM and sales",
    text: "Find leads or bring in your own. Follow each one from lead to deal to won. A won deal becomes a project in one press.",
    inPlaceOf: "your sales spreadsheet",
  },
  {
    title: "Agreements and invoices",
    text: "Write an agreement or let AI draft it, on your letterhead. Send it to sign, or just to read. Quotes, invoices and receipts.",
    inPlaceOf: "an e-sign tool and an invoice tool",
  },
  {
    title: "Email marketing",
    text: "Bulk email and sequences, sent from your own mailbox. Templates you can use again. The replies land on the lead.",
    inPlaceOf: "a newsletter tool",
  },
  {
    title: "Calls and meetings",
    text: "Ring a lead from your browser; the call is recorded. Video meetings with guests, background blur and a transcript.",
    inPlaceOf: "a dialler and a meeting app",
  },
  {
    title: "Social media",
    text: "Write a post once and send it to YouTube, TikTok, Instagram, Facebook and X. Plan the posts ahead.",
    inPlaceOf: "a post scheduler",
  },
  {
    title: "HR and payroll",
    text: "Attendance and time, leave, documents, expenses and payroll. Each person sees their own; pay stays private.",
    inPlaceOf: "timesheets and a payroll sheet",
  },
  {
    title: "AI assistant",
    text: "Drafts agreements and emails, and helps in projects, sales, HR and reports. On only for the people you choose.",
    inPlaceOf: "copying text into a chatbot",
  },
];

const alsoThere = [
  "Team chat", "Voice and video calls", "Calendar", "Time tracking", "Reports",
  "Files", "Inbox", "Workspaces", "Dark mode",
];

const FeaturesSection: React.FC = () => (
  <section id="product" className="scroll-mt-[4.5rem]">
    <div className={cn(WRAP, "py-20 lg:py-28")}>
      <div className="mx-auto max-w-2xl text-center">
        <h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-5xl">
          Eight tools. One bill.
        </h2>
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground sm:text-xl">
          Each one is a full part of TaskCalendar and is on every plan. They
          share the same people and the same clients, so nothing is copied
          from one tool into the next.
        </p>
      </div>

      <ol className="mt-12 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {areas.map((area, i) => {
          const tile = TOUR[i];
          const hue = HUE[tile.hue];
          return (
            <li
              key={area.title}
              data-hue={tile.hue}
              className={cn(
                "flex flex-col rounded-2xl border border-border bg-card p-6",
                "transition-[border-color,transform] duration-200 ease-out [@media(hover:hover)]:hover:-translate-y-0.5",
                hue.hoverLine,
              )}
            >
              <span className={cn("grid h-11 w-11 place-items-center rounded-xl text-white", hue.solid)}>
                <tile.icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <h3 className="mt-5 text-xl font-semibold tracking-tight text-foreground">{area.title}</h3>
              <p className="mt-2 text-base leading-relaxed text-muted-foreground">{area.text}</p>
              <p className="mt-auto pt-5">
                <span className={cn("inline-flex flex-wrap rounded-lg px-2.5 py-1.5 text-sm leading-snug", hue.soft)}>
                  <span className="mr-1 text-muted-foreground">In place of</span>
                  <span className="font-medium text-foreground">{area.inPlaceOf}</span>
                </span>
              </p>
            </li>
          );
        })}
      </ol>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
        <span className="mr-1 text-base text-muted-foreground">Also in the app:</span>
        {alsoThere.map((item) => (
          <span key={item} className="rounded-full border border-border bg-card px-3 py-1 text-sm text-foreground">
            {item}
          </span>
        ))}
      </div>
    </div>
  </section>
);

export default FeaturesSection;
