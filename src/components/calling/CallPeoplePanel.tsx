// The list of people in a call, opened from the top bar of the call screen:
// who is there, whose microphone and camera are on, who is showing their
// screen, and (for somebody who may let guests in) who is waiting to join.
import React from 'react';
import { Hand, Link2, Mic, MicOff, MonitorUp, Users, Video, VideoOff, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CallPeerSnapshot } from '@/services/livekit/LiveKitCallService';
import type { GuestDecision } from './GuestAdmitBanners';
import { CALL_BAR_BUTTON, CALL_BORDER, CALL_HAIRLINE, CALL_MUTED_TEXT, CALL_SURFACE } from './callTheme';

interface Props {
  /** Everybody who is in the call (never a guest who is still waiting). */
  people: CallPeerSnapshot[];
  /** Guests who asked to join and were not let in yet. */
  waiting: CallPeerSnapshot[];
  /** Identities whose admit or deny is on its way. */
  busy: Record<string, boolean>;
  /** Who has a hand raised, by identity. */
  hands?: string[];
  /** Whether this person may let guests in. */
  canAdmit: boolean;
  onDecide: (identity: string, decision: GuestDecision) => void;
  /** Copies a link for a guest. Left out for somebody who may not invite. */
  onInvite?: () => void;
  /** Copies the link people on the project open to join. Left out where the call has none. */
  onCopyTeamLink?: () => void;
  inviting?: boolean;
  onClose: () => void;
  className?: string;
}

const nameOf = (p: CallPeerSnapshot): string => p.displayName?.trim() || 'Someone';
const labelOf = (p: CallPeerSnapshot): string => `${nameOf(p)}${p.isLocal ? ' (you)' : p.role === 'guest' ? ' (guest)' : ''}`;

const SMALL_BUTTON = 'inline-flex h-8 shrink-0 items-center justify-center rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:pointer-events-none disabled:opacity-50';

export const CallPeoplePanel: React.FC<Props> = ({ people, waiting, busy, hands = [], canAdmit, onDecide, onInvite, onCopyTeamLink, inviting = false, onClose, className }) => {
  // Yourself first, then the others as they are in the call.
  const inCall = [...people.filter((p) => p.isLocal), ...people.filter((p) => !p.isLocal)];
  const asking = canAdmit ? waiting : [];

  return (
    <aside aria-label="People in the call" className={cn('flex min-h-0 flex-col overflow-hidden rounded-xl border text-white', CALL_BORDER, CALL_SURFACE, className)}>
      <div className={cn('flex h-12 shrink-0 items-center gap-2 border-b pl-4 pr-2', CALL_HAIRLINE)}>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">People</h2>
        <button
          type="button" onClick={onClose} aria-label="Close the list of people" title="Close"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-white transition-colors hover:bg-[#3a3a3a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-2">
        {asking.length > 0 && (
          <section>
            <p className={cn('px-2 pb-1 text-xs font-medium', CALL_MUTED_TEXT)}>Waiting to join ({asking.length})</p>
            <ul aria-label={`Waiting to join (${asking.length})`} className="space-y-1">
              {asking.map((g) => (
                <li key={g.userId} aria-label={labelOf(g)} className="flex items-center gap-2 rounded-md px-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate text-sm">{nameOf(g)} <span className={CALL_MUTED_TEXT}>(guest)</span></span>
                  <button
                    type="button" disabled={!!busy[g.userId]} onClick={() => onDecide(g.userId, 'admit')} aria-label={`Admit ${nameOf(g)}`}
                    className={cn(SMALL_BUTTON, 'bg-primary text-primary-foreground hover:bg-primary/90')}
                  >
                    Admit
                  </button>
                  <button
                    type="button" disabled={!!busy[g.userId]} onClick={() => onDecide(g.userId, 'deny')} aria-label={`Deny ${nameOf(g)}`}
                    className={cn(SMALL_BUTTON, 'text-white hover:bg-[#3a3a3a]')}
                  >
                    Deny
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <p className={cn('px-2 pb-1 text-xs font-medium', CALL_MUTED_TEXT)}>In the call ({inCall.length})</p>
          <ul aria-label={`In the call (${inCall.length})`} className="space-y-0.5">
            {inCall.map((p) => (
              <li key={p.userId} aria-label={labelOf(p)} className="flex min-h-[2.75rem] items-center gap-2.5 rounded-md px-2 py-1.5">
                <span
                  aria-hidden
                  className={cn(
                    'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#3a3a3a] text-xs font-semibold uppercase',
                    p.isSpeaking && !p.isMicMuted && 'ring-2 ring-[#22c55e]',
                  )}
                >
                  {nameOf(p).charAt(0)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    {nameOf(p)}
                    {p.isLocal && <span className={CALL_MUTED_TEXT}> (you)</span>}
                    {!p.isLocal && p.role === 'guest' && <span className={CALL_MUTED_TEXT}> (guest)</span>}
                  </span>
                  {(p.isScreenSharing || (p.isSpeaking && !p.isMicMuted)) && (
                    <span className={cn('flex items-center gap-1 truncate text-xs', CALL_MUTED_TEXT)}>
                      {p.isScreenSharing && <><MonitorUp className="h-3 w-3 shrink-0" aria-hidden />Showing their screen</>}
                      {p.isScreenSharing && p.isSpeaking && !p.isMicMuted && ' · '}
                      {p.isSpeaking && !p.isMicMuted && 'Speaking'}
                    </span>
                  )}
                </span>
                {hands.includes(p.userId) && <Hand role="img" aria-label="Hand raised" className="h-4 w-4 shrink-0 text-[#facc15]" />}
                {p.isMicMuted
                  ? <MicOff role="img" aria-label="Microphone off" className={cn('h-4 w-4 shrink-0', CALL_MUTED_TEXT)} />
                  : <Mic role="img" aria-label="Microphone on" className="h-4 w-4 shrink-0" />}
                {p.isCameraOff
                  ? <VideoOff role="img" aria-label="Camera off" className={cn('h-4 w-4 shrink-0', CALL_MUTED_TEXT)} />
                  : <Video role="img" aria-label="Camera on" className="h-4 w-4 shrink-0" />}
              </li>
            ))}
          </ul>
        </section>
      </div>

      {(onInvite || onCopyTeamLink) && (
        <div className={cn('shrink-0 space-y-2 border-t p-2', CALL_HAIRLINE)}>
          {onCopyTeamLink && (
            <button
              type="button" onClick={onCopyTeamLink} aria-label="Copy a link for the team"
              title="Anybody on this project opens the link and joins. Nobody is rung."
              className={cn(CALL_BAR_BUTTON, 'w-full px-3')}
            >
              <Users className="h-4 w-4" aria-hidden />Copy a link for the team
            </button>
          )}
          {onInvite && (
          <button
            type="button" onClick={onInvite} disabled={inviting} aria-label="Copy a link to invite a guest"
            title="The link works for 24 hours. A guest waits until somebody lets them in."
            className={cn(CALL_BAR_BUTTON, 'w-full px-3')}
          >
            <Link2 className="h-4 w-4" aria-hidden />Copy a link for a guest
          </button>
          )}
        </div>
      )}
    </aside>
  );
};

export default CallPeoplePanel;
