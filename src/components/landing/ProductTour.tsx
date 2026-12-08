import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  BarChart3, Calendar, Check, CheckSquare, Clock, FolderKanban, Handshake, Mail,
  Megaphone, Phone, PhoneMissed, Sparkles, UserCheck, UserSearch, Video, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The product, shown as it looks: one tab for each big area, drawn the way
 * the app draws it. The line under the tab fills while the tour waits, then
 * the tour moves to the next tab. It stops moving by itself once the visitor
 * chooses a tab, waits while the pointer or the keyboard is on it, and never
 * moves by itself for somebody who asked their device for less motion.
 *
 * Every name and figure in the screens is made up, and the page says so.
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

// ── the window ──────────────────────────────────────────────────────────────

const TABS: Array<{ id: string; label: string; menu: string; Screen: React.FC }> = [
  { id: "projects", label: "Projects", menu: "Projects", Screen: ProjectsScreen },
  { id: "crm", label: "CRM", menu: "CRM", Screen: CrmScreen },
  { id: "agreements", label: "Agreements", menu: "CRM", Screen: AgreementsScreen },
  { id: "email", label: "Email", menu: "Email", Screen: EmailScreen },
  { id: "calls", label: "Calls", menu: "Calls", Screen: CallsScreen },
  { id: "hr", label: "HR", menu: "HR", Screen: HrScreen },
];

const MENU: Array<{ label: string; icon: LucideIcon }> = [
  { label: "Projects", icon: FolderKanban },
  { label: "My Tasks", icon: CheckSquare },
  { label: "Find leads", icon: UserSearch },
  { label: "CRM", icon: Handshake },
  { label: "Calls", icon: Phone },
  { label: "Email", icon: Mail },
  { label: "Social", icon: Megaphone },
  { label: "Calendar", icon: Calendar },
  { label: "Reports", icon: BarChart3 },
  { label: "HR", icon: UserCheck },
  { label: "AI", icon: Sparkles },
];

const NEXT_AFTER_MS = 6000;
/** Strong ease-out: the line starts at once and settles. */
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

const wantsLessMotion = (): boolean => {
  if (typeof window === "undefined") return true;
  if (document.documentElement.classList.contains("motion-reduced")) return true;
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
};

const ProductTour: React.FC = () => {
  const [active, setActive] = useState(0);
  /** Moves by itself until the visitor chooses a tab. */
  const [auto, setAuto] = useState(true);
  /** The pointer or the keyboard is on the tour: it waits. */
  const [resting, setResting] = useState(false);
  /** A screen fades in when it was chosen with the pointer or came by itself; never for the keyboard. */
  const [fade, setFade] = useState(false);
  const [lessMotion] = useState(wantsLessMotion);
  const [line, setLine] = useState({ left: 0, width: 0 });
  const list = useRef<HTMLDivElement>(null);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  /** Puts the line under the chosen tab, and keeps that tab in view when the tabs scroll sideways. */
  const place = useCallback(() => {
    const tab = tabs.current[active];
    const row = list.current;
    if (!tab || !row) return;
    setLine({ left: tab.offsetLeft, width: tab.offsetWidth });
    const right = tab.offsetLeft + tab.offsetWidth;
    if (tab.offsetLeft < row.scrollLeft) row.scrollLeft = tab.offsetLeft;
    else if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth;
  }, [active]);

  useLayoutEffect(place, [place]);
  useEffect(() => {
    window.addEventListener("resize", place);
    // The tabs are measured again once the font is in: its letters are a different width.
    void document.fonts?.ready.then(place);
    return () => window.removeEventListener("resize", place);
  }, [place]);

  const choose = (index: number, byKey = false) => {
    setAuto(false);
    setFade(!byKey);
    setActive(index);
    if (byKey) tabs.current[index]?.focus();
  };

  const next = () => {
    setFade(true);
    setActive((i) => (i + 1) % TABS.length);
  };

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    const last = TABS.length - 1;
    const to =
      event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (to === null) return;
    event.preventDefault();
    choose(to, true);
  };

  const current = TABS[active];
  const Screen = current.Screen;
  const running = auto && !lessMotion;

  return (
    <div
      className="border-t border-border bg-card text-left"
      onMouseEnter={() => setResting(true)}
      onMouseLeave={() => setResting(false)}
      onFocus={() => setResting(true)}
      onBlur={() => setResting(false)}
    >
      <div className="flex h-12 items-stretch justify-between gap-4 border-b border-border px-1 sm:px-5 lg:px-7">
        <div
          ref={list}
          role="tablist"
          aria-label="Product tour"
          className="relative flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {TABS.map((tab, index) => {
            const selected = index === active;
            return (
              <button
                key={tab.id}
                ref={(node) => { tabs.current[index] = node; }}
                type="button"
                role="tab"
                id={`tour-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls="tour-panel"
                tabIndex={selected ? 0 : -1}
                onClick={() => choose(index)}
                onKeyDown={(event) => onKeyDown(event, index)}
                className={cn(
                  "shrink-0 px-3 text-[13px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  selected ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </button>
            );
          })}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-0 h-0.5 overflow-hidden bg-foreground/15"
            style={{
              width: line.width,
              transform: `translateX(${line.left}px)`,
              transition: `transform 220ms ${EASE_OUT}, width 220ms ${EASE_OUT}`,
            }}
          >
            <span
              key={running ? `fill-${active}` : "full"}
              className="block h-full origin-left bg-foreground"
              style={running
                ? { animation: `landing-tour-progress ${NEXT_AFTER_MS}ms linear both`, animationPlayState: resting ? "paused" : "running" }
                : undefined}
              onAnimationEnd={running ? next : undefined}
            />
          </span>
        </div>
        <span className="hidden shrink-0 items-center text-xs text-muted-foreground sm:flex">Example data</span>
      </div>

      <div className="grid md:grid-cols-[176px_1fr]">
        <div className="hidden border-r border-border bg-surface-2 p-2 md:block" aria-hidden="true">
          {MENU.map((item) => (
            <div
              key={item.label}
              className={cn(
                "flex h-8 items-center gap-2 rounded-md px-2 text-[13px]",
                item.label === current.menu ? "bg-foreground/[0.06] font-medium text-foreground" : "text-muted-foreground",
              )}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </div>
          ))}
        </div>
        <div
          key={current.id}
          role="tabpanel"
          id="tour-panel"
          aria-labelledby={`tour-tab-${current.id}`}
          className={cn("min-h-[392px] min-w-0 p-4 sm:p-6", fade && "animate-in fade-in duration-200 ease-out")}
        >
          <Screen />
        </div>
      </div>
    </div>
  );
};

export default ProductTour;
