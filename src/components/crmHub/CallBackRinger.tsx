import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneIncoming, PhoneOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/context/OrganizationContext';
import { useCalling } from '@/hooks/useCalling';
import { publicText } from '@/lib/publicError';
import { RING_TOTAL_SECONDS, startIncomingRing, startTitleFlash } from '@/services/calling/incomingAlert';
import { linePass } from '@/services/voice/client';
import { lineBusy } from '@/services/voice/device';
import { listenForCallBacks, type CallBack, type CallBackEvent } from '@/services/voice/incoming';

/**
 * When a lead calls one of the team's numbers back, the app rings too, on
 * whatever page the person is: a small window with who is calling, Answer and
 * Decline, then the call itself. It waits only for people who may place calls
 * from the CRM, once calling is on; for everybody else it is nothing.
 *
 * The app rings first, before any phone on the call-backs list. A call that
 * stops ringing here (taken elsewhere, the caller gave up, the app's turn is
 * over) says so for a moment before its window closes; should the same call
 * ring here again in that moment, it goes on in the same window.
 */

type Phase = 'ringing' | 'connecting' | 'live' | 'ended' | 'stopped';

type Shown = { call: CallBack; phase: Phase; problem: string | null; answeredAt: number | null; seconds: number };

/** How long a call that stopped ringing here keeps its window, in case it rings again with the next person. */
export const GONE_GRACE_MS = 4000;

const FAILED = 'The call could not be connected. Please try again.';

const clock = (seconds: number): string =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

const lasted = (seconds: number): string => {
  if (seconds < 60) return `${seconds} s`;
  return seconds % 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${Math.floor(seconds / 60)} min`;
};

/** Rings and flashes the tab until stopped. A browser that will not play sound yet still shows the window. */
function startAlerts(label: string): () => void {
  const stops: Array<() => void> = [];
  const ring = () => {
    try {
      stops.push(startIncomingRing());
    } catch {
      /* no sound allowed yet: the window and the tab title still say it */
    }
  };
  ring();
  // The ringtone lasts so long; a call can ring longer.
  const again = window.setInterval(ring, RING_TOTAL_SECONDS * 1000);
  try {
    stops.push(startTitleFlash(`${label} is calling…`));
  } catch {
    /* the title stays as it is */
  }
  return () => {
    window.clearInterval(again);
    for (const stop of stops) {
      try {
        stop();
      } catch {
        /* already quiet */
      }
    }
  };
}

export const CallBackRinger: React.FC = () => {
  const { organization } = useOrganization();
  const { mayCall, setup } = useCalling();
  const organizationId = organization?.organizationId ?? null;
  const waits = Boolean(mayCall && setup.ready && organizationId);

  const [shown, setShown] = useState<Shown | null>(null);
  /** The same, for the line's events, which arrive outside React. */
  const current = useRef<Shown | null>(null);
  const graceTimer = useRef<number | null>(null);
  const [muted, setMuted] = useState(false);

  const show = useCallback((next: Shown | null) => {
    current.current = next;
    setShown(next);
  }, []);
  const clearGrace = () => {
    if (graceTimer.current !== null) window.clearTimeout(graceTimer.current);
    graceTimer.current = null;
  };

  const onCall = useCallback((call: CallBack) => {
    const now = current.current;
    // The same call ringing again, with the next person on the list: it goes on in the same window.
    const again = now?.phase === 'stopped' && Boolean(call.callId) && now.call.callId === call.callId;
    if (now && !again && now.phase !== 'ended' && now.phase !== 'stopped') {
      // One call at a time here. The others still ring for it.
      call.decline();
      return () => undefined;
    }
    clearGrace();
    setMuted(false);
    show({ call, phase: 'ringing', problem: null, answeredAt: null, seconds: 0 });
    return (event: CallBackEvent, problem?: string) => {
      const mine = current.current;
      if (!mine || mine.call !== call) return;
      if (event === 'answered') {
        show({ ...mine, phase: 'live', answeredAt: Date.now() });
        return;
      }
      if (event === 'ended' || (problem && mine.phase === 'connecting')) {
        const seconds = mine.answeredAt ? Math.round((Date.now() - mine.answeredAt) / 1000) : 0;
        show({ ...mine, phase: 'ended', seconds, problem: problem ? publicText(problem, FAILED) : null });
        return;
      }
      // Gone without being answered here. Declined here: the window goes. Otherwise it waits a moment.
      if (mine.phase === 'stopped') return;
      show({ ...mine, phase: 'stopped' });
      clearGrace();
      graceTimer.current = window.setTimeout(() => {
        graceTimer.current = null;
        if (current.current?.call === call && current.current.phase === 'stopped') show(null);
      }, GONE_GRACE_MS);
    };
  }, [show]);

  // The line this browser waits on, for as long as the app is open.
  useEffect(() => {
    if (!waits || !organizationId) return;
    let alive = true;
    let stop: (() => void) | null = null;
    listenForCallBacks({ pass: () => linePass(organizationId).then((p) => p.token), onCall, busy: lineBusy })
      .then((s) => {
        if (alive) stop = s;
        else s();
      })
      // Refused (a team that may not call) or the line could not be opened: nothing rings here, and nothing is shown.
      .catch(() => undefined);
    return () => {
      alive = false;
      stop?.();
    };
  }, [waits, organizationId, onCall]);

  useEffect(() => () => clearGrace(), []);

  const phase = shown?.phase ?? null;
  const label = shown ? shown.call.who || shown.call.from || 'A caller' : '';

  // Ringing out loud, and in the tab's title.
  useEffect(() => {
    if (phase !== 'ringing') return;
    return startAlerts(label);
  }, [phase, label]);

  // The clock of a call that was answered.
  const [, tick] = useState(0);
  useEffect(() => {
    if (phase !== 'live') return;
    const timer = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(timer);
  }, [phase]);

  if (!shown) return null;
  const { call } = shown;
  const seconds = shown.answeredAt ? Math.max(0, Math.round((Date.now() - shown.answeredAt) / 1000)) : 0;

  const answer = () => {
    show({ ...shown, phase: 'connecting' });
    call.answer();
  };
  const decline = () => {
    clearGrace();
    show(null);
    call.decline();
  };

  return (
    <div
      role="alertdialog"
      aria-live="assertive"
      aria-label={`Call back from ${label}`}
      className="fixed bottom-4 left-4 right-4 z-[300] flex flex-col items-center gap-4 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-[0_12px_32px_rgba(0,0,0,0.10)] animate-in fade-in slide-in-from-bottom-4 duration-200 motion-reduce:animate-none sm:bottom-6 sm:left-auto sm:right-6 sm:w-[340px]"
    >
      <span aria-hidden className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-soft text-primary-soft-foreground">
        <PhoneIncoming className="h-6 w-6" />
      </span>
      <div className="w-full min-w-0 text-center">
        <p className="truncate text-base font-semibold text-foreground" title={label}>{label}</p>
        <p className="truncate text-sm text-muted-foreground">
          {call.who && call.from ? `Call back · ${call.from}` : 'Call back'}
        </p>
      </div>

      {(phase === 'connecting' || phase === 'live') && (
        <p role="status" aria-live="polite" className="text-2xl font-semibold tabular-nums">
          {phase === 'connecting' ? 'Connecting…' : clock(seconds)}
        </p>
      )}
      {phase === 'live' && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <span aria-hidden className="size-2 rounded-full bg-destructive" />Recording
        </p>
      )}
      {phase === 'stopped' && <p className="text-sm text-muted-foreground">Stopped ringing.</p>}
      {phase === 'ended' && (
        shown.problem
          ? <p role="alert" className="text-center text-sm text-destructive">{shown.problem}</p>
          : <p className="text-sm font-medium">{shown.answeredAt ? `Call ended. ${lasted(shown.seconds)}.` : 'Call ended.'}</p>
      )}

      <div className="flex w-full flex-wrap gap-2">
        {phase === 'ringing' && (
          <>
            <Button type="button" variant="destructive" className="h-11 flex-1" onClick={decline}>
              <PhoneOff aria-hidden />Decline
            </Button>
            <Button type="button" className="h-11 flex-1 bg-success text-success-foreground hover:bg-success/90" onClick={answer}>
              <Phone aria-hidden />Answer
            </Button>
          </>
        )}
        {(phase === 'connecting' || phase === 'live') && (
          <>
            <Button
              type="button"
              variant="outline"
              className="h-11 flex-1"
              aria-pressed={muted}
              disabled={phase !== 'live'}
              onClick={() => { const next = !muted; call.mute(next); setMuted(next); }}
            >
              {muted ? <MicOff aria-hidden /> : <Mic aria-hidden />}{muted ? 'Unmute' : 'Mute'}
            </Button>
            <Button type="button" variant="destructive" className="h-11 flex-1" onClick={() => call.hangUp()}>
              <PhoneOff aria-hidden />Hang up
            </Button>
          </>
        )}
        {phase === 'ended' && (
          <Button type="button" variant="outline" className="h-11 flex-1" onClick={() => show(null)}>Close</Button>
        )}
      </div>
    </div>
  );
};

export default CallBackRinger;
