import React, { useEffect, useState } from 'react';
import { Loader2, PlayCircle, Timer } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useOwnClock } from '@/hooks/useOwnClock';
import { alreadyOnClockMessage, clockStatusLabel } from '@/lib/hrClock';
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

function useClockActions() {
  const { openEntry, clockIn, clockOut, loading } = useOwnClock();
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    try {
      const result = await clockIn();
      if (result?.alreadyOpen) toast.info(alreadyOnClockMessage(result.entry.clockedInAt));
      else if (result) toast.success('Clocked in');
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
    } catch (e) {
      toast.error(publicMessage(e, 'Could not clock out. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return { openEntry, busy: busy || loading, start, stop };
}

type ClockActions = ReturnType<typeof useClockActions>;

const Dot: React.FC<{ on: boolean }> = ({ on }) => (
  <span
    aria-hidden
    data-clock-dot={on ? 'on' : 'off'}
    className={cn('h-2 w-2 shrink-0 rounded-full', on ? 'bg-success' : 'bg-muted-foreground/40')}
  />
);

/** The clock as a row: "On the clock · 2h 14m" and Clock out, or Clock in. */
const ClockRow: React.FC<{ clock: ClockActions; className?: string }> = ({ clock, className }) => {
  const { openEntry, busy, start, stop } = clock;
  const label = clockStatusLabel(openEntry);

  if (!openEntry) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={start}
        disabled={busy}
        className={cn('h-9 w-full justify-start gap-2', className)}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <PlayCircle className="h-4 w-4" aria-hidden />}
        Clock in
      </Button>
    );
  }

  return (
    <div
      className={cn(
        'flex h-9 w-full items-center gap-2 rounded-md border border-success/30 bg-success/10 pl-2.5 pr-1',
        className,
      )}
    >
      <Dot on />
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{label}</span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={stop}
        disabled={busy}
        className="h-7 shrink-0 px-2 text-xs"
      >
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
        Clock out
      </Button>
    </div>
  );
};

/** Folded away (the bar on a phone): an icon that says the same thing; a tap opens the clock. */
const ClockIcon: React.FC<{ clock: ClockActions; className?: string }> = ({ clock, className }) => {
  const { openEntry } = clock;
  const label = clockStatusLabel(openEntry);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          className={cn(
            'relative inline-flex h-9 w-9 items-center justify-center rounded-md text-foreground hover:bg-secondary',
            className,
          )}
        >
          <Timer className={cn('h-5 w-5', openEntry && 'text-success')} aria-hidden />
          {openEntry && (
            <span className="absolute right-1.5 top-1.5">
              <Dot on />
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-2">
        <ClockRow clock={clock} />
      </PopoverContent>
    </Popover>
  );
};

/**
 * The clock that is always in the menu. Starting and ending a shift take the
 * server's time; nothing here ends a shift but the person's own Clock out.
 */
export const SidebarClock: React.FC<{ compact?: boolean; className?: string }> = ({ compact = false, className }) => {
  const clock = useClockActions();
  useMinuteTick(!!clock.openEntry);
  return compact ? <ClockIcon clock={clock} className={className} /> : <ClockRow clock={clock} className={className} />;
};

export default SidebarClock;
