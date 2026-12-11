import React from 'react';
import {
  Maximize2,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  Video,
  VideoOff,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { isScreenShareSupported } from '@/services/webrtc/mediaUtils';
import { pickMiniMainTile } from '@/services/livekit/callHelpers';
import type { CallPeerSnapshot } from '@/services/livekit/LiveKitCallService';
import { ParticipantTile } from './CallTiles';
import { GuestAdmitBanners, type GuestDecision } from './GuestAdmitBanners';
import {
  CALL_MUTED_TEXT,
  CALL_RECORDING_BADGE,
  CALL_ROUND,
  CALL_ROUND_DANGER,
  CALL_ROUND_IDLE,
  CALL_ROUND_TOGGLED,
  CALL_STAGE,
} from './callTheme';

interface MiniCallViewProps {
  participants: CallPeerSnapshot[];
  isMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  mediaType: 'audio' | 'video';
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onStopSharing: () => void;
  /** Starts sharing the screen from the small window. Left out: no Share screen button. */
  onStartSharing?: () => void;
  /** Whether this browser can share a screen (most phones cannot). Worked out when left out. */
  canShareScreen?: boolean;
  onHangUp: () => void;
  onBackToCall: () => void;
  /** Someone in the call is recording — shows the shared "Recording" badge. */
  isRecording?: boolean;
  /** Guests waiting to be let in (empty when the user can't admit). */
  waitingGuests?: CallPeerSnapshot[];
  /** Identities whose admit/deny request is in flight. */
  guestBusy?: Record<string, boolean>;
  onGuestDecision?: (identity: string, decision: GuestDecision) => void;
}

/** 36px round control. */
const btn = cn(CALL_ROUND, 'h-9 w-9');

/**
 * Compact call UI rendered into the floating (picture-in-picture) window.
 * Video only — remote audio keeps playing from the main page, so this view
 * must never render <audio> elements.
 */
export const MiniCallView: React.FC<MiniCallViewProps> = ({
  participants,
  isMuted,
  isCameraOff,
  isScreenSharing,
  mediaType,
  onToggleMute,
  onToggleCamera,
  onStopSharing,
  onStartSharing,
  canShareScreen = isScreenShareSupported(),
  onHangUp,
  onBackToCall,
  isRecording = false,
  waitingGuests = [],
  guestBusy = {},
  onGuestDecision,
}) => {
  const main = pickMiniMainTile(participants);
  // The big tile shows somebody else's screen when they share one. Your own
  // screen is never shown here: it would only mirror what you are looking at.
  const mainIsScreen = Boolean(main?.isScreenSharing && !main.isLocal);
  // Everyone else, small, by their camera. When the big tile is a screen, the
  // person sharing it is here as well, so their face stays visible.
  const others = mainIsScreen && main
    ? [main, ...participants.filter((p) => p.userId !== main.userId)]
    : participants.filter((p) => p.userId !== main?.userId);

  return (
    <div className={cn('flex h-screen w-screen flex-col gap-1.5 p-1.5', CALL_STAGE)}>
      <div data-testid="mini-main-tile" className="relative min-h-0 flex-1">
        {main ? (
          <ParticipantTile snap={main} compact screen={mainIsScreen} className="h-full w-full" />
        ) : (
          <div className={cn('flex h-full items-center justify-center text-xs', CALL_MUTED_TEXT)}>
            Waiting…
          </div>
        )}
        {isRecording && (
          <span
            className={cn(
              CALL_RECORDING_BADGE,
              'pointer-events-none absolute left-1.5 top-1.5 z-[3] h-5 px-2 text-xs',
            )}
          >
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            Recording
          </span>
        )}
      </div>

      {onGuestDecision && (
        <GuestAdmitBanners
          guests={waitingGuests}
          busy={guestBusy}
          onDecide={onGuestDecision}
          compact
          className="shrink-0"
        />
      )}

      {others.length > 0 && (
        // A shared screen needs the room more than the faces do.
        <div data-testid="mini-strip" className={cn('flex shrink-0 gap-1.5 overflow-x-auto', mainIsScreen ? 'h-12' : 'h-14')}>
          {others.map((p) => (
            <ParticipantTile
              key={p.userId}
              snap={p}
              compact
              tiny
              showSpeakingRing
              className="h-full w-20 shrink-0"
            />
          ))}
        </div>
      )}

      <div className="flex shrink-0 items-center justify-center gap-2 py-0.5">
        <button
          type="button"
          className={cn(btn, isMuted ? CALL_ROUND_TOGGLED : CALL_ROUND_IDLE)}
          onClick={onToggleMute}
          aria-label={isMuted ? 'Unmute' : 'Mute'}
        >
          {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
        {mediaType === 'video' && (
          <button
            type="button"
            className={cn(btn, isCameraOff ? CALL_ROUND_TOGGLED : CALL_ROUND_IDLE)}
            onClick={onToggleCamera}
            aria-label={isCameraOff ? 'Turn camera on' : 'Turn camera off'}
          >
            {isCameraOff ? <VideoOff className="h-4 w-4" /> : <Video className="h-4 w-4" />}
          </button>
        )}
        {isScreenSharing ? (
          <button
            type="button"
            className={cn(btn, CALL_ROUND_TOGGLED)}
            onClick={onStopSharing}
            aria-label="Stop sharing"
          >
            <MonitorOff className="h-4 w-4" />
          </button>
        ) : onStartSharing && canShareScreen ? (
          <button
            type="button"
            className={cn(btn, CALL_ROUND_IDLE)}
            onClick={onStartSharing}
            aria-label="Share screen"
          >
            <MonitorUp className="h-4 w-4" />
          </button>
        ) : null}
        <button
          type="button"
          className={cn(btn, CALL_ROUND_DANGER)}
          onClick={onHangUp}
          aria-label="Hang up"
        >
          <PhoneOff className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={cn(btn, CALL_ROUND_IDLE)}
          onClick={onBackToCall}
          aria-label="Back to call"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
