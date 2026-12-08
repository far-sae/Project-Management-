import React from "react";
import { Frame, PAD } from "@/components/landing/Frame";

// The areas of the app, as the plans name them (EVERY_FEATURE in
// src/types/subscription.ts), as a plain numbered list: what it does, and the
// tool it is used in place of. Each line says something the app does today.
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

const FeaturesSection: React.FC = () => (
  <section id="product" className="scroll-mt-14 border-b border-border">
    <Frame marks>
      <div className={`flex flex-wrap items-end justify-between gap-x-12 gap-y-6 pb-12 pt-16 lg:pt-24 ${PAD}`}>
        <h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-4xl">
          Eight tools.
          <br />
          One bill.
        </h2>
        <p className="max-w-md text-base leading-relaxed text-muted-foreground">
          Each one is a full part of TaskCalendar and is on every plan. They
          share the same people and the same clients, so nothing is copied
          from one tool into the next.
        </p>
      </div>

      <ol className="border-t border-border">
        {areas.map((area, i) => (
          <li
            key={area.title}
            className={`grid gap-x-8 gap-y-1.5 border-b border-border py-5 transition-colors duration-150 [@media(hover:hover)]:hover:bg-surface-2 lg:grid-cols-[2.5rem_15rem_1fr_13rem] lg:items-baseline lg:py-6 ${PAD}`}
          >
            <span className="text-xs tabular-nums text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
            <h3 className="text-lg font-semibold tracking-tight text-foreground">{area.title}</h3>
            <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">{area.text}</p>
            <p className="pt-1 text-sm text-foreground lg:pt-0 lg:text-right">
              <span className="block text-xs text-muted-foreground">In place of</span>
              {area.inPlaceOf}
            </p>
          </li>
        ))}
      </ol>

      <p className={`py-5 text-sm leading-relaxed text-muted-foreground ${PAD}`}>
        Also in the app: team chat, voice and video calls, a calendar, time
        tracking, reports, files, an inbox, workspaces and dark mode.
      </p>
    </Frame>
  </section>
);

export default FeaturesSection;
