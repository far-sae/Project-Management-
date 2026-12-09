import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check, Clock, FileSignature, FolderKanban, Handshake, Mail, Megaphone, Phone, PhoneMissed,
  Sparkles, UserCheck, Video, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { HUE, type Hue } from "@/components/landing/palette";

/**
 * The product, shown as it looks. On the left of the first screen the visitor
 * picks what they want to run (a tile for each of the eight areas); on the
 * right the window shows that area the way the app draws it, on a background
 * in the area's colour.
 *
 * The tour moves to the next tile by itself (a line under the tile fills while
 * it waits) until the visitor picks one. It waits while the pointer or the
 * keyboard is on it, and never moves by itself for somebody who asked their
 * device for less motion.
 *
 * Every name and figure in the screens is made up, and the window says so.
 */

type Tone = "neutral" | "primary" | "success" | "warning" | "danger";

const TONES: Record<Tone, string> = {
  neutral: "bg-secondary text-muted-foreground",
  primary: "bg-primary-soft text-primary-soft-foreground",
  success: "bg-success-soft text-success-soft-foreground",
  warning: "bg-warning-soft text-warning-soft-foreground",
  danger: "bg-destructive-soft text-destructive-soft-foreground",
};

const Pill: React.FC<{ tone?: Tone; children: React.ReactNode }> = ({ tone = "neutral", children }) => (
  <span className={cn("inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium", TONES[tone])}>
    {children}
  </span>
);

const Face: React.FC<{ name: string }> = ({ name }) => (
  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-foreground/10 text-[10px] font-medium text-foreground">
    {name.slice(0, 1)}
  </span>
);

/** A button as the app draws it. It is part of the picture, so it is not a real button. */
const MockButton: React.FC<{ primary?: boolean; children: React.ReactNode }> = ({ primary, children }) => (
  <span
    className={cn(
      "inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium",
      primary ? "bg-primary text-primary-foreground" : "border border-input bg-background text-foreground",
    )}
  >
    {children}
  </span>
);

const ScreenHead: React.FC<{ title: string; meta: string; right?: React.ReactNode }> = ({ title, meta, right }) => (
  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
    <div className="min-w-0">
      <p className="truncate text-sm font-semibold text-foreground">{title}</p>
      <p className="truncate text-xs text-muted-foreground">{meta}</p>
    </div>
    {right}
  </div>
);

const Lanes: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex gap-3 overflow-x-auto pb-1">{children}</div>
);

const Lane: React.FC<{ title: string; note: string; children: React.ReactNode }> = ({ title, note, children }) => (
  <div className="min-w-[190px] flex-1 rounded-lg bg-secondary p-2">
    <div className="mb-2 flex items-center justify-between px-1 text-xs">
      <span className="font-medium text-foreground">{title}</span>
      <span className="tabular-nums text-muted-foreground">{note}</span>
    </div>
    <div className="flex flex-col gap-2">{children}</div>
  </div>
);

const Box: React.FC<{ className?: string; children: React.ReactNode }> = ({ className, children }) => (
  <div className={cn("rounded-md border border-border bg-background p-2.5", className)}>{children}</div>
);

// ── the screens ─────────────────────────────────────────────────────────────

const TaskCard: React.FC<{ title: string; pill: string; tone: Tone; due: string; who: string }> = ({ title, pill, tone, due, who }) => (
  <Box>
    <p className="text-[13px] font-medium leading-snug text-foreground">{title}</p>
    <div className="mt-2 flex items-center gap-2">
      <Pill tone={tone}>{pill}</Pill>
      <span className="text-[11px] text-muted-foreground">{due}</span>
      <span className="ml-auto"><Face name={who} /></span>
    </div>
  </Box>
);

const ProjectsScreen: React.FC = () => (
  <>
    <ScreenHead
      title="Website rebuild"
      meta="Northwind Studio · 7 tasks"
      right={
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="rounded-md border border-border bg-background px-2 py-1 font-medium text-foreground">Board</span>
          <span className="px-2 py-1">List</span>
          <span className="px-2 py-1">Calendar</span>
          <span className="px-2 py-1">Timeline</span>
        </div>
      }
    />
    <Lanes>
      <Lane title="To do" note="3">
        <TaskCard title="Write the home page text" pill="Medium" tone="warning" due="Fri" who="Dana" />
        <TaskCard title="Choose the photos" pill="Low" tone="neutral" due="Mon" who="Tom" />
        <TaskCard title="Book the photo day" pill="Low" tone="neutral" due="Next week" who="Priya" />
      </Lane>
      <Lane title="In progress" note="2">
        <TaskCard title="Set up the booking page" pill="Urgent" tone="danger" due="Today" who="Sam" />
        <TaskCard title="Design the contact form" pill="High" tone="danger" due="Tomorrow" who="Priya" />
      </Lane>
      <Lane title="Done" note="2">
        <TaskCard title="Agree the site map" pill="Done" tone="success" due="Tue" who="Sam" />
        <TaskCard title="Sign the agreement" pill="Done" tone="success" due="Mon" who="Dana" />
      </Lane>
    </Lanes>
  </>
);

const DealCard: React.FC<{ name: string; amount: string; note: string; tone?: Tone; children?: React.ReactNode }> = ({ name, amount, note, tone = "neutral", children }) => (
  <Box>
    <div className="flex items-baseline justify-between gap-2">
      <p className="truncate text-[13px] font-medium text-foreground">{name}</p>
      <p className="shrink-0 text-[13px] tabular-nums text-foreground">{amount}</p>
    </div>
    <div className="mt-2 flex items-center justify-between gap-2">
      <Pill tone={tone}>{note}</Pill>
      {children}
    </div>
  </Box>
);

const CrmScreen: React.FC = () => (
  <>
    <ScreenHead title="Deals" meta="Lead, deal, won: then the project is made for you" right={<Pill tone="primary">£17,800 open</Pill>} />
    <Lanes>
      <Lane title="Lead" note="£3,300">
        <DealCard name="Harbour Dental" amount="£2,400" note="New today" tone="primary" />
        <DealCard name="Elm Street Bakery" amount="£900" note="Follow up Fri" />
      </Lane>
      <Lane title="Deal" note="£9,700">
        <DealCard name="Northwind Studio" amount="£6,500" note="Quote sent" tone="warning" />
        <DealCard name="Pine and Co" amount="£3,200" note="Meeting Thu" />
      </Lane>
      <Lane title="Won" note="£4,800">
        <DealCard name="Kestrel Gym" amount="£4,800" note="Signed" tone="success">
          <MockButton primary>Create project</MockButton>
        </DealCard>
      </Lane>
    </Lanes>
  </>
);

const Done: React.FC<{ children: React.ReactNode; note: string }> = ({ children, note }) => (
  <li className="flex items-center gap-2 text-[13px] text-foreground">
    <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-success-soft text-success-soft-foreground">
      <Check className="h-3 w-3" />
    </span>
    <span className="min-w-0 flex-1 truncate">{children}</span>
    <span className="shrink-0 text-[11px] text-muted-foreground">{note}</span>
  </li>
);

const AgreementsScreen: React.FC = () => (
  <>
    <ScreenHead title="Service agreement" meta="Kestrel Gym · sent to sign" right={<Pill tone="success">Completed</Pill>} />
    <div className="grid gap-3 sm:grid-cols-[1.1fr_1fr]">
      <Box className="p-4">
        <p className="text-[13px] font-semibold text-foreground">Service agreement</p>
        <p className="text-[11px] text-muted-foreground">Between Northwind Studio and Kestrel Gym</p>
        <div className="mt-3 flex flex-col gap-1.5" aria-hidden="true">
          {["w-full", "w-11/12", "w-10/12", "w-full", "w-8/12"].map((width, i) => (
            <span key={i} className={cn("h-1.5 rounded-full bg-foreground/10", width)} />
          ))}
        </div>
        <div className="mt-4 border-t border-dashed border-border pt-3">
          <svg viewBox="0 0 120 28" className="h-7 w-28 text-primary" aria-hidden="true">
            <path
              d="M3 20c8-14 13-16 15-9s-6 14-3 12 9-17 14-15 0 12 4 11 7-9 11-8 1 7 5 6 8-8 13-7 2 6 8 5 12-6 22-9"
              fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
            />
          </svg>
          <p className="mt-1 text-[11px] text-muted-foreground">Signed by Elena Rossi · today, 10:42</p>
        </div>
      </Box>
      <div className="flex flex-col gap-3">
        <Box>
          <ul className="flex flex-col gap-2">
            <Done note="Mon">Drafted with AI</Done>
            <Done note="Mon">Sent to Elena Rossi</Done>
            <Done note="Tue">Opened</Done>
            <Done note="Today">Signed</Done>
          </ul>
        </Box>
        <Box>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-foreground">Invoice INV-0042</p>
            <p className="text-[13px] tabular-nums text-foreground">£4,800</p>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <Pill tone="warning">Due in 14 days</Pill>
            <MockButton>Record payment</MockButton>
          </div>
        </Box>
      </div>
    </div>
  </>
);

const Step: React.FC<{ icon: LucideIcon; title: string; note: string }> = ({ icon: Icon, title, note }) => (
  <li className="flex items-center gap-2.5">
    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-border bg-background text-muted-foreground">
      <Icon className="h-3.5 w-3.5" />
    </span>
    <span className="min-w-0">
      <span className="block truncate text-[13px] font-medium text-foreground">{title}</span>
      <span className="block truncate text-[11px] text-muted-foreground">{note}</span>
    </span>
  </li>
);

const Figure: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex-1 px-3 py-2">
    <p className="text-[11px] text-muted-foreground">{label}</p>
    <p className="text-base font-semibold tabular-nums text-foreground">{value}</p>
  </div>
);

const EmailScreen: React.FC = () => (
  <>
    <ScreenHead title="Welcome new leads" meta="Sequence · sent from your own mailbox" right={<Pill tone="success">Running</Pill>} />
    <div className="grid gap-3 sm:grid-cols-2">
      <Box className="p-3">
        <ul className="flex flex-col gap-2.5">
          <Step icon={Mail} title="Hello from Northwind Studio" note="Day 1 · email" />
          <Step icon={Clock} title="Wait 2 days" note="Then the next email goes out" />
          <Step icon={Mail} title="A quick question" note="Day 3 · email" />
          <Step icon={Check} title="Stops when they reply" note="The reply lands on the lead" />
        </ul>
      </Box>
      <div className="flex flex-col gap-3">
        <div className="flex divide-x divide-border rounded-md border border-border bg-background">
          <Figure label="Sent" value="420" />
          <Figure label="Opened" value="248" />
          <Figure label="Replied" value="38" />
        </div>
        <Box>
          <div className="flex items-center gap-2">
            <Face name="Priya" />
            <p className="text-[13px] font-medium text-foreground">Priya Nair</p>
            <span className="ml-auto"><Pill tone="primary">New reply</Pill></span>
          </div>
          <p className="mt-2 text-[13px] leading-snug text-muted-foreground">
            Yes, please send me the quote. Can we talk on Thursday?
          </p>
        </Box>
      </div>
    </div>
  </>
);

const CallRow: React.FC<{ missed?: boolean; name: string; note: string; pill: string; tone: Tone }> = ({ missed, name, note, pill, tone }) => (
  <li className="flex items-center gap-2.5 border-b border-border/60 px-3 py-2 last:border-0">
    <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-md", missed ? "bg-destructive-soft text-destructive-soft-foreground" : "bg-secondary text-muted-foreground")}>
      {missed ? <PhoneMissed className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" />}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[13px] font-medium text-foreground">{name}</span>
      <span className="block truncate text-[11px] text-muted-foreground">{note}</span>
    </span>
    <Pill tone={tone}>{pill}</Pill>
  </li>
);

const CallsScreen: React.FC = () => (
  <>
    <ScreenHead title="Calls" meta="Ring a lead from the app · every call is kept on the lead" right={<MockButton primary>New call</MockButton>} />
    <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr]">
      <ul className="rounded-md border border-border bg-background">
        <CallRow name="Tom Okafor" note="Harbour Dental · 4 min · recorded" pill="Interested" tone="success" />
        <CallRow name="Priya Nair" note="Pine and Co · 2 min · recorded" pill="Call back Thu" tone="warning" />
        <CallRow missed name="Elm Street Bakery" note="Missed call · 09:14" pill="Call back" tone="danger" />
      </ul>
      <Box className="p-3">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-primary-soft text-primary-soft-foreground">
            <Video className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-foreground">Northwind kick-off</p>
            <p className="truncate text-[11px] text-muted-foreground">Video meeting · 3 people and 1 guest</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Pill>Guest link</Pill>
          <Pill>Background blur</Pill>
          <Pill tone="success">Transcript ready</Pill>
        </div>
      </Box>
    </div>
  </>
);

const PEOPLE: Array<{ name: string; today: string; tone: Tone; week: string }> = [
  { name: "Sam", today: "Clocked in 09:02", tone: "success", week: "31 h" },
  { name: "Priya Nair", today: "Clocked in 08:47", tone: "success", week: "28 h" },
  { name: "Dana", today: "On leave", tone: "warning", week: "16 h" },
  { name: "Tom Okafor", today: "Clocked out 17:30", tone: "neutral", week: "36 h" },
];

const HrScreen: React.FC = () => (
  <>
    <ScreenHead title="Attendance" meta="Time, leave, documents, expenses and payroll" right={<Pill>This week</Pill>} />
    <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr]">
      <div className="overflow-hidden rounded-md border border-border bg-background">
        <div className="flex h-8 items-center bg-surface-2 px-3 text-[11px] font-medium text-muted-foreground">
          <span className="flex-1">Person</span>
          <span className="w-32">Today</span>
          <span className="w-10 text-right">Week</span>
        </div>
        {PEOPLE.map((person) => (
          <div key={person.name} className="flex min-h-9 items-center border-t border-border/60 px-3 text-[13px]">
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <Face name={person.name} />
              <span className="truncate text-foreground">{person.name}</span>
            </span>
            <span className="w-32"><Pill tone={person.tone}>{person.today}</Pill></span>
            <span className="w-10 text-right tabular-nums text-muted-foreground">{person.week}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3">
        <Box>
          <p className="text-[13px] font-medium text-foreground">Leave request</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Dana · 2 days · next week</p>
          <div className="mt-2 flex gap-2">
            <MockButton primary>Approve</MockButton>
            <MockButton>Decline</MockButton>
          </div>
        </Box>
        <Box>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-foreground">Payroll</p>
            <Pill tone="primary">Draft ready</Pill>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">This month · 4 people</p>
        </Box>
      </div>
    </div>
  </>
);

const PostRow: React.FC<{ day: string; text: string; where: string; pill: string; tone: Tone }> = ({ day, text, where, pill, tone }) => (
  <li className="flex items-center gap-3 border-b border-border/60 px-3 py-2 last:border-0">
    <span className="w-9 shrink-0 text-xs font-medium text-muted-foreground">{day}</span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[13px] font-medium text-foreground">{text}</span>
      <span className="block truncate text-[11px] text-muted-foreground">{where}</span>
    </span>
    <Pill tone={tone}>{pill}</Pill>
  </li>
);

const SocialScreen: React.FC = () => (
  <>
    <ScreenHead title="Social media" meta="Write a post once · send it to every platform" right={<MockButton primary>New post</MockButton>} />
    <div className="grid gap-3 sm:grid-cols-[1fr_1.1fr]">
      <Box className="p-3">
        <p className="text-[13px] leading-snug text-foreground">
          Opening week at Kestrel Gym. Your first class is free: bring a friend.
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {["YouTube", "TikTok", "Instagram", "Facebook", "X"].map((place) => (
            <span key={place} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-foreground">
              <Check className="h-3 w-3 text-success" />{place}
            </span>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">Goes out Wed, 09:00</span>
          <MockButton primary>Post to 5</MockButton>
        </div>
      </Box>
      <ul className="rounded-md border border-border bg-background">
        <PostRow day="Mon" text="Meet the trainers" where="Instagram, Facebook" pill="Posted" tone="success" />
        <PostRow day="Wed" text="Opening week: first class free" where="All five platforms" pill="Planned" tone="primary" />
        <PostRow day="Fri" text="A look inside the new studio" where="YouTube, TikTok" pill="Draft" tone="neutral" />
      </ul>
    </div>
  </>
);

const AiScreen: React.FC = () => (
  <>
    <ScreenHead title="AI assistant" meta="Ask about your work · it writes the draft, you say yes" right={<Pill tone="primary">42 credits left</Pill>} />
    <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr]">
      <div className="flex flex-col gap-2 rounded-md border border-border bg-background p-3">
        <p className="ml-auto max-w-[88%] rounded-lg rounded-br-sm bg-primary px-3 py-2 text-[13px] leading-snug text-primary-foreground">
          Which leads should I ring today?
        </p>
        <p className="max-w-[88%] rounded-lg rounded-bl-sm bg-secondary px-3 py-2 text-[13px] leading-snug text-foreground">
          Three. Harbour Dental asked for a quote, Pine and Co has a meeting on Thursday, and Elm Street Bakery missed your call.
        </p>
        <p className="ml-auto max-w-[88%] rounded-lg rounded-br-sm bg-primary px-3 py-2 text-[13px] leading-snug text-primary-foreground">
          Write the follow-up email for Harbour Dental.
        </p>
      </div>
      <Box className="p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-foreground">Draft email</p>
          <Pill tone="warning">Not sent</Pill>
        </div>
        <p className="mt-2 text-[13px] leading-snug text-muted-foreground">
          Hello Tom, thank you for your time today. Here is the quote we spoke about…
        </p>
        <div className="mt-3 flex gap-2">
          <MockButton primary>Read and send</MockButton>
          <MockButton>Change</MockButton>
        </div>
      </Box>
    </div>
  </>
);

// ── the eight areas ─────────────────────────────────────────────────────────

export interface TourArea { id: string; label: string; hue: Hue; icon: LucideIcon; Screen: React.FC }

export const TOUR: TourArea[] = [
  { id: "projects", label: "Projects", hue: "violet", icon: FolderKanban, Screen: ProjectsScreen },
  { id: "crm", label: "CRM", hue: "blue", icon: Handshake, Screen: CrmScreen },
  { id: "agreements", label: "Agreements", hue: "teal", icon: FileSignature, Screen: AgreementsScreen },
  { id: "email", label: "Email", hue: "amber", icon: Mail, Screen: EmailScreen },
  { id: "calls", label: "Calls", hue: "green", icon: Phone, Screen: CallsScreen },
  { id: "social", label: "Social", hue: "pink", icon: Megaphone, Screen: SocialScreen },
  { id: "hr", label: "HR", hue: "orange", icon: UserCheck, Screen: HrScreen },
  { id: "ai", label: "AI", hue: "indigo", icon: Sparkles, Screen: AiScreen },
];

const NEXT_AFTER_MS = 6000;

const wantsLessMotion = (): boolean => {
  if (typeof window === "undefined") return true;
  if (document.documentElement.classList.contains("motion-reduced")) return true;
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
};

export interface Tour {
  active: number;
  /** Still moving by itself. */
  running: boolean;
  /** The pointer or the keyboard is on the tour: it waits. */
  resting: boolean;
  /** The screen fades in (chosen with the pointer, or came by itself); never for the keyboard. */
  fade: boolean;
  choose: (index: number, byKey?: boolean) => void;
  next: () => void;
  rest: (on: boolean) => void;
}

/** The tour's place and pace, shared by the tiles and the window. */
export function useTour(): Tour {
  const [active, setActive] = useState(0);
  const [auto, setAuto] = useState(true);
  const [resting, setResting] = useState(false);
  const [fade, setFade] = useState(false);
  const [lessMotion] = useState(wantsLessMotion);

  const choose = useCallback((index: number, byKey = false) => {
    setAuto(false);
    setFade(!byKey);
    setActive(index);
  }, []);
  const next = useCallback(() => {
    setFade(true);
    setActive((i) => (i + 1) % TOUR.length);
  }, []);

  return { active, running: auto && !lessMotion, resting, fade, choose, next, rest: setResting };
}

/** The tiles: "What do you want to run?" One for each area, in the area's colour. */
export const TourTiles: React.FC<{ tour: Tour; className?: string }> = ({ tour, className }) => {
  const tiles = useRef<Array<HTMLButtonElement | null>>([]);
  const focusNext = useRef<number | null>(null);

  useEffect(() => {
    if (focusNext.current === null) return;
    tiles.current[focusNext.current]?.focus();
    focusNext.current = null;
  });

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    const last = TOUR.length - 1;
    const to =
      event.key === "ArrowRight" || event.key === "ArrowDown" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (to === null) return;
    event.preventDefault();
    focusNext.current = to;
    tour.choose(to, true);
  };

  return (
    <div
      role="tablist"
      aria-label="Product tour"
      className={cn("grid grid-cols-4 gap-2 sm:gap-2.5", className)}
      onMouseEnter={() => tour.rest(true)}
      onMouseLeave={() => tour.rest(false)}
      onFocus={() => tour.rest(true)}
      onBlur={() => tour.rest(false)}
    >
      {TOUR.map((area, index) => {
        const selected = index === tour.active;
        const hue = HUE[area.hue];
        return (
          <button
            key={area.id}
            ref={(node) => { tiles.current[index] = node; }}
            type="button"
            role="tab"
            id={`tour-tab-${area.id}`}
            data-hue={area.hue}
            aria-selected={selected}
            aria-controls="tour-panel"
            tabIndex={selected ? 0 : -1}
            onClick={() => tour.choose(index)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "group relative flex flex-col items-center gap-1.5 overflow-hidden rounded-xl border bg-card px-1 pb-2.5 pt-3 text-xs font-medium",
              "transition-[border-color,background-color,transform] duration-150 ease-out active:scale-[0.97]",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              selected ? cn(hue.line, hue.wash, "text-foreground") : cn("border-border text-muted-foreground hover:text-foreground", hue.hoverLine),
            )}
          >
            <span className={cn("grid h-9 w-9 place-items-center rounded-lg transition-colors duration-150", selected ? cn(hue.solid, "text-white") : cn(hue.soft, hue.ink))}>
              <area.icon className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            {area.label}
            {selected && (
              <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-foreground/10">
                <span
                  key={tour.running ? `fill-${index}` : "full"}
                  className={cn("block h-full origin-left", hue.solid)}
                  style={tour.running
                    ? { animation: `landing-tour-progress ${NEXT_AFTER_MS}ms linear both`, animationPlayState: tour.resting ? "paused" : "running" }
                    : undefined}
                  onAnimationEnd={tour.running ? tour.next : undefined}
                />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

/** The window: the chosen area as the app draws it. */
export const TourWindow: React.FC<{ tour: Tour; className?: string }> = ({ tour, className }) => {
  const area = TOUR[tour.active];
  const Screen = area.Screen;
  return (
    <div
      className={cn("overflow-hidden rounded-2xl border border-border bg-card text-left shadow-[0_32px_80px_-24px_rgb(0_0_0/0.28)]", className)}
      onMouseEnter={() => tour.rest(true)}
      onMouseLeave={() => tour.rest(false)}
    >
      <div className="flex h-11 items-center gap-3 border-b border-border bg-surface-2 px-4">
        <div className="flex shrink-0 items-center gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-foreground/15" />
          <span className="h-2.5 w-2.5 rounded-full bg-foreground/15" />
          <span className="h-2.5 w-2.5 rounded-full bg-foreground/15" />
        </div>
        <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-md text-white", HUE[area.hue].solid)} aria-hidden="true">
          <area.icon className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 truncate text-[13px] font-medium text-foreground">TaskCalendar · {area.label}</span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">Example data</span>
      </div>
      <div
        key={area.id}
        role="tabpanel"
        id="tour-panel"
        aria-labelledby={`tour-tab-${area.id}`}
        className={cn("min-h-[388px] min-w-0 p-4 sm:p-5 lg:min-h-[27rem] 2xl:min-h-[31rem] 2xl:p-6", tour.fade && "animate-in fade-in duration-200 ease-out")}
      >
        <Screen />
      </div>
    </div>
  );
};
