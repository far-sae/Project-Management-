import React from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { TaskCalendarLogo } from '@/components/brand/TaskCalendarLogo';
import { ThemeSwitch } from '@/components/landing/ThemeSwitch';
import { TOUR, TourWindow, useTour } from '@/components/landing/ProductTour';
import { HUE } from '@/components/landing/palette';
import { cn } from '@/lib/utils';
import { FREE_PLAN_SUMMARY } from '@/types/subscription';

/**
 * The page around the sign-up, log-in and password forms, in the look of the
 * homepage: the form on the left, and on the right the product in its colour
 * box, with the same slow movement and the same light behind it.
 */
export const AuthShell: React.FC<{
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  /** Under the form: "Already have an account? Log in". */
  footer?: React.ReactNode;
}> = ({ title, subtitle, children, footer }) => {
  const tour = useTour();
  const hue = HUE[TOUR[tour.active].hue];

  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[minmax(0,36rem)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col px-5 pb-10 sm:px-10 lg:px-14">
        <header className="flex h-[4.5rem] shrink-0 items-center justify-between">
          <Link to="/" className="flex items-center gap-2" aria-label="TaskCalendar, to the homepage">
            <TaskCalendarLogo sizeClass="h-9 w-9" />
            <span className="text-xl font-semibold tracking-tight text-foreground">TaskCalendar</span>
          </Link>
          <ThemeSwitch />
        </header>

        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-6">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight text-foreground sm:text-4xl">{title}</h1>
          {subtitle && <p className="mt-3 text-base leading-relaxed text-muted-foreground">{subtitle}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-8 text-sm text-muted-foreground">{footer}</div>}
        </main>
      </div>

      {/* The right side: the colour box runs to the edge of the screen, the window hangs in it. Not shown on a phone. */}
      <aside className="relative hidden min-w-0 py-6 pr-6 lg:block" aria-label="What TaskCalendar is">
        <div className={cn('relative flex h-full flex-col justify-center overflow-hidden rounded-[2.5rem] p-10 transition-colors duration-500 xl:p-14', hue.wash)}>
          <p className="max-w-xl text-3xl font-semibold leading-[1.1] tracking-tight text-foreground xl:text-4xl">
            Win the client. Do the work.{' '}
            <span className={cn('transition-colors duration-500', hue.ink)}>Get paid.</span>
          </p>
          <ul className="mt-5 flex flex-col gap-2 text-sm text-foreground">
            {[FREE_PLAN_SUMMARY, 'No card needed', 'Projects, CRM, agreements, invoices, email, calls, social media and HR in one app'].map((point) => (
              <li key={point} className="flex items-start gap-2">
                <Check className={cn('mt-0.5 h-4 w-4 shrink-0', hue.ink)} aria-hidden />
                <span>{point}</span>
              </li>
            ))}
          </ul>

          <div className="relative mt-10 w-full" aria-hidden="true">
            <div className={cn('pointer-events-none absolute inset-x-8 inset-y-6 rounded-[3rem] blur-3xl transition-colors duration-500', hue.glow)} />
            <div className="relative [animation:landing-float_7s_ease-in-out_infinite]">
              <TourWindow tour={tour} />
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
};

/** The round, tall button of these pages. */
export const AUTH_BUTTON = 'h-12 w-full rounded-full text-base transition-[transform,background-color,border-color,color] duration-150 ease-out active:scale-[0.98]';
/** A text box of these pages: tall, round corners, an icon on the left. */
export const AUTH_INPUT = 'h-12 rounded-xl pl-10 text-base md:h-11';

/** One sentence under the form when it cannot go on. */
export const FormError: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-sm text-destructive-soft-foreground">
    {children}
  </p>
);

/** "or" between the form and Google. */
export const OrLine: React.FC = () => (
  <div className="flex items-center gap-3 text-xs text-muted-foreground" role="separator">
    <span className="h-px flex-1 bg-border" />
    or
    <span className="h-px flex-1 bg-border" />
  </div>
);

export default AuthShell;
