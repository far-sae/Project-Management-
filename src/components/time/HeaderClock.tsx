import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, PlayCircle, Timer } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useProjectChrome } from '@/context/ProjectChromeContext';
import { useOwnClock } from '@/hooks/useOwnClock';
import { ForgotClockOutForm } from '@/components/time/ForgotClockOutForm';
import { usePartOpen } from '@/hooks/usePartOpen';
import { alreadyOnClockMessage, clockStatusLabel, timeOnClock } from '@/lib/hrClock';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';

/** Redraws once in a while so the time on the clock moves on. */
function useMinuteTick(active: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, [active]);
}

/** Whether the signed-in person has the clock: somebody signed in, not a viewer (no shifts). Nothing around it (a screen in a test): no clock. */
function useHasClock(): boolean {
  let org: ReturnType<typeof useOrganization> | null = null;
  try {
    // Called once on every render, always: the try only catches a screen with no organisation around it.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    org = useOrganization();
  } catch {
    org = null;
  }
  let signedIn = false;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    signedIn = Boolean(useAuth().user);
  } catch {
    signedIn = false;
  }
  return signedIn && Boolean(org) && !org?.isViewer;
}

const Dot: React.FC<{ on: boolean }> = ({ on }) => (
  <span
    aria-hidden
    data-clock-dot={on ? 'on' : 'off'}
    className={cn('h-2 w-2 shrink-0 rounded-full', on ? 'bg-success' : 'bg-muted-foreground/40')}
  />
);

/** What the clock says for a shift that was left open, to a screen reader and on hover. */
export const FORGOT_LABEL = 'You did not clock out. Say when you stopped.';

type Clock = {
  openEntry: { clockedInAt: Date } | null;
  busy: boolean;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  /** Set when the open shift was left open: the person says when they stopped and why. */
  forgot: { timeZone: string; send: (stoppedAt: Date, reason: string) => Promise<void> } | null;
};

/** What the popover shows: since when, and Clock out; or Clock in; or, for a shift that was left open, when and why. */
const ClockPanel: React.FC<{ clock: Clock }> = ({ clock }) => {
  const { openEntry, busy, start, stop, forgot } = clock;
  if (openEntry && forgot) {
    return <ForgotClockOutForm entry={openEntry} timeZone={forgot.timeZone} onSend={forgot.send} />;
  }
  if (!openEntry) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => void start()} disabled={busy} className="h-9 w-full justify-start gap-2">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <PlayCircle className="h-4 w-4" aria-hidden />}
        Clock in
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-2 px-1 text-sm text-foreground">
        <Dot on />
        <span>{clockStatusLabel(openEntry)}</span>
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => void stop()} disabled={busy} className="h-9 w-full">
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
        Clock out
      </Button>
    </div>
  );
};

/** The clock itself, once it is known that the person has one. */
/**
 * pill: the button of a page's top row, from a tablet up (md). icon: the
 * phone's (below md), in the fixed bar on top of every page. both: a page
 * outside the app's frame (no phone bar), which needs the two.
 * Exactly one is seen on any screen: the pill and the phone bar never show at the same width.
 */
export type ClockVariant = 'pill' | 'icon' | 'both';

/** The classes that make the two never show at the same width (md is where the phone bar goes away). */
export const PILL_CLASS = 'hidden md:flex';
export const ICON_CLASS = 'flex md:hidden';

const HeaderClockInner: React.FC<{ variant: ClockVariant }> = ({ variant }) => {
  const { openEntry, clockIn, clockOut, loading, forgot, sendForgotten, timeZone } = useOwnClock();
  const { project } = useProjectChrome();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  useMinuteTick(!!openEntry);

  const start = async () => {
    setBusy(true);
    try {
      // On a project page the shift notes the project, as the project's own clock did.
      const result = await clockIn(project ? { projectId: project.projectId, projectName: project.name } : {});
      if (result?.alreadyOpen) toast.info(alreadyOnClockMessage(result.entry.clockedInAt));
      else if (result) toast.success('Clocked in');
      setOpen(false);
    } catch (e) {
      toast.error(publicMessage(e, 'Could not clock in. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      await clockOut();
      toast.success('Clocked out');
      setOpen(false);
    } catch (e) {
      toast.error(publicMessage(e, 'Could not clock out. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  // A shift that was left open is not ended with Clock out (that would count the hours up to now).
  const leftOpen = Boolean(openEntry && forgot && sendForgotten);
  const clock: Clock = {
    openEntry, busy: busy || loading, start, stop,
    forgot: leftOpen
      ? {
          timeZone: timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          send: async (stoppedAt, reason) => {
            await sendForgotten(stoppedAt, reason);
            setOpen(false);
          },
        }
      : null,
  };
  const label = leftOpen ? FORGOT_LABEL : clockStatusLabel(openEntry);
  const panelClass = leftOpen ? 'w-80 max-w-[calc(100vw-1.5rem)] p-3' : 'w-60 p-2';
  const elapsed = openEntry ? timeOnClock(openEntry.clockedInAt) : '';

  return (
    <>
      {/* From a tablet up: a small button, or the green dot and the time with Clock out behind it. */}
      {variant !== 'icon' && (
      <div data-clock="pill" className={PILL_CLASS}>
        {!openEntry ? (
          <Button type="button" variant="outline" size="sm" onClick={() => void start()} disabled={clock.busy} className="h-8 gap-1.5 rounded-full px-3">
            {clock.busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <PlayCircle className="h-4 w-4" aria-hidden />}
            Clock in
          </Button>
        ) : (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button
                type="button" aria-label={label} title={label}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-medium tabular-nums text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  leftOpen ? 'border-warning/50 bg-warning-soft hover:bg-warning-soft/70' : 'border-success/30 bg-success/10 hover:bg-success/15',
                )}
              >
                {leftOpen ? <AlertTriangle className="h-4 w-4 text-warning" aria-hidden /> : <Dot on />}
                {leftOpen ? 'Did not clock out' : (
                  // The words say what the time is of; on a narrow bar the green dot and the time are enough.
                  <span><span className="hidden lg:inline">On the clock · </span>{elapsed}</span>
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className={panelClass}>
              <ClockPanel clock={clock} />
            </PopoverContent>
          </Popover>
        )}
      </div>
      )}

      {/* On a phone: an icon that says the same thing; a tap opens the clock. */}
      {variant !== 'pill' && (
      <div data-clock="icon" className={ICON_CLASS}>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button" aria-label={label} title={label}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-md text-foreground hover:bg-secondary"
            >
              <Timer className={cn('h-5 w-5', openEntry && (leftOpen ? 'text-warning' : 'text-success'))} aria-hidden />
              {openEntry && (
                <span className="absolute right-1.5 top-1.5">
                  {leftOpen ? <span aria-hidden data-clock-dot="forgot" className="block h-2 w-2 rounded-full bg-warning" /> : <Dot on />}
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className={panelClass}>
            <ClockPanel clock={clock} />
          </PopoverContent>
        </Popover>
      </div>
      )}
    </>
  );
};

/**
 * The clock, on every signed-in page: the pill in each page's top row
 * (AppHeader, PageHeader with `clock`, the CRM's top row and a few pages of
 * their own), and the icon in the phone bar (Sidebar). Starting
 * and ending a shift take the server's time; nothing here ends a shift but
 * the person's own Clock out. A shift that was left open (the person went
 * home without clocking out) asks when they stopped and why, and sends that
 * to the owner and HR for approval. A viewer has no shifts. On a project page the
 * owner's switch "Clock in and out" (Team page, "Pages") still decides.
 */
export const HeaderClock: React.FC<{ variant?: ClockVariant }> = ({ variant = 'pill' }) => {
  const has = useHasClock();
  const partOpen = usePartOpen();
  const { project } = useProjectChrome();
  if (!has) return null;
  if (project && !partOpen('project_clock')) return null;
  return <HeaderClockInner variant={variant} />;
};

export default HeaderClock;
