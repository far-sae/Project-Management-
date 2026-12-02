import React, { useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  PhoneOff,
  MonitorOff,
  Sparkles,
  Loader2,
  Disc,
  Square,
  Hand,
  Smile,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { isScreenShareSupported } from '@/services/webrtc/mediaUtils';
import { isBackgroundEffectSupported } from '@/services/webrtc/BackgroundProcessor';
import type { CallVideoEffect } from '@/services/webrtc/types';
import { CALL_REACTIONS } from '@/services/livekit/callData';
import { CallBackgroundPicker } from './CallBackgroundPicker';
import {
  CALL_ROUND,
  CALL_ROUND_DANGER,
  CALL_ROUND_IDLE,
  CALL_ROUND_TOGGLED,
} from './callTheme';

interface CallControlsProps {
  isMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  videoEffect: CallVideoEffect;
  isApplyingEffect: boolean;
  mediaType: 'audio' | 'video';
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
  /** A background was chosen: none, blur or a picture. */
  onChooseBackground: (effect: CallVideoEffect) => void;
  onHangUp: () => void;
  /** Compact layout for the small floating call — drops blur, screen share
   *  and record, and uses 36px buttons with a round end-call button. */
  compact?: boolean;
  /** When provided, shows a record/stop toggle that captures audio for AI
   *  notes. Hidden in compact mode. */
  isRecording?: boolean;
  onToggleRecording?: () => void;
  /** Set false to hide the screen-share button (e.g. guests). Default true. */
  allowScreenShare?: boolean;
  /** When provided, shows a "raise hand" toggle. Hidden in compact mode. */
  isHandRaised?: boolean;
  onToggleHand?: () => void;
  /** When provided, shows the quick reactions. Hidden in compact mode. */
  onReaction?: (emoji: string) => void;
}

// Most mobile browsers (iOS Safari, mobile Chrome on Android) do not implement
// navigator.mediaDevices.getDisplayMedia. Showing the button there leads to
// silent failures or, worse, broken renegotiation that drops the call.
const screenShareAvailable = isScreenShareSupported();
// Background-effect (segmentation + blur) needs canvas.captureStream and the
// MediaPipe runtime; older browsers lack one or both.
const backgroundEffectAvailable = isBackgroundEffectSupported();

export const CallControls: React.FC<CallControlsProps> = ({
  isMuted,
  isCameraOff,
  isScreenSharing,
  videoEffect,
  isApplyingEffect,
  mediaType,
  onToggleMute,
  onToggleCamera,
  onToggleScreenShare,
  onChooseBackground,
  onHangUp,
  compact = false,
  isRecording = false,
  onToggleRecording,
  allowScreenShare = true,
  isHandRaised = false,
  onToggleHand,
  onReaction,
}) => {
  const [pickingReaction, setPickingReaction] = useState(false);
  const [pickingBackground, setPickingBackground] = useState(false);
  // 48px round buttons on the call screen, 36px in the small floating call.
  const round = cn(CALL_ROUND, compact ? 'h-9 w-9' : 'h-12 w-12');
  const iconSize = compact ? 'h-4 w-4' : 'h-5 w-5';
  const effectOn = videoEffect !== 'none';

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-center',
        compact ? 'gap-1.5' : 'gap-3 px-4 pb-4 pt-3',
      )}
      role="toolbar"
      aria-label="Call controls"
    >
      {/* Mute */}
      <button
        type="button"
        onClick={onToggleMute}
        aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
        className={cn(round, isMuted ? CALL_ROUND_TOGGLED : CALL_ROUND_IDLE)}
      >
        {isMuted ? <MicOff className={iconSize} /> : <Mic className={iconSize} />}
      </button>

      {/* Camera (only for video calls) */}
      {mediaType === 'video' && (
        <button
          type="button"
          onClick={onToggleCamera}
          aria-label={isCameraOff ? 'Turn camera on' : 'Turn camera off'}
          className={cn(round, isCameraOff ? CALL_ROUND_TOGGLED : CALL_ROUND_IDLE)}
        >
          {isCameraOff ? <VideoOff className={iconSize} /> : <Video className={iconSize} />}
        </button>
      )}

      {/* Background (none, blur or a picture) — not in the small floating call. The choice opens above the button. */}
      {!compact && mediaType === 'video' && backgroundEffectAvailable && (
        <div className="relative">
          {pickingBackground && (
            <CallBackgroundPicker
              current={videoEffect}
              onChoose={(effect) => {
                setPickingBackground(false);
                onChooseBackground(effect);
              }}
              onClose={() => setPickingBackground(false)}
            />
          )}
          <button
            type="button"
            onClick={() => setPickingBackground((open) => !open)}
            disabled={isApplyingEffect}
            aria-label="Background effects"
            aria-expanded={pickingBackground}
            title="Blur your background or put a picture behind you"
            className={cn(
              round,
              effectOn || pickingBackground ? CALL_ROUND_TOGGLED : CALL_ROUND_IDLE,
              isApplyingEffect && 'cursor-progress',
            )}
          >
            {isApplyingEffect ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Sparkles className="h-5 w-5" />
            )}
          </button>
        </div>
      )}

      {/* Screen share — not in the small floating call */}
      {!compact && allowScreenShare && screenShareAvailable && (
        <button
          type="button"
          onClick={onToggleScreenShare}
          aria-label={isScreenSharing ? 'Stop screen sharing' : 'Share screen'}
          className={cn(round, isScreenSharing ? CALL_ROUND_TOGGLED : CALL_ROUND_IDLE)}
        >
          {isScreenSharing ? (
            <MonitorOff className="h-5 w-5" />
          ) : (
            <MonitorUp className="h-5 w-5" />
          )}
        </button>
      )}

      {/* Raise hand — call screen only */}
      {!compact && onToggleHand && (
        <button
          type="button"
          onClick={onToggleHand}
          aria-label={isHandRaised ? 'Lower hand' : 'Raise hand'}
          aria-pressed={isHandRaised}
          className={cn(round, isHandRaised ? CALL_ROUND_TOGGLED : CALL_ROUND_IDLE)}
          title={isHandRaised ? 'Lower hand' : 'Raise hand — show that you want to speak'}
        >
          <Hand className={iconSize} />
        </button>
      )}

      {/* Quick reactions — call screen only. The row opens above the button. */}
      {!compact && onReaction && (
        <div className="relative">
          {pickingReaction && (
            <div
              role="group"
              aria-label="Reactions"
              className="absolute bottom-full left-1/2 z-10 mb-2 flex -translate-x-1/2 gap-1 rounded-full border border-[#3a3a3a] bg-[#1c1c1c] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.4)]"
            >
              {CALL_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onReaction(emoji);
                    setPickingReaction(false);
                  }}
                  aria-label={`React with ${emoji}`}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full text-xl transition-colors hover:bg-[#3a3a3a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                >
                  <span aria-hidden>{emoji}</span>
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => setPickingReaction((open) => !open)}
            aria-label="Reactions"
            aria-expanded={pickingReaction}
            className={cn(round, pickingReaction ? CALL_ROUND_TOGGLED : CALL_ROUND_IDLE)}
            title="Send a quick reaction"
          >
            <Smile className={iconSize} />
          </button>
        </div>
      )}

      {/* Record (AI notes) — call screen only */}
      {!compact && onToggleRecording && (
        <button
          type="button"
          onClick={onToggleRecording}
          aria-label={isRecording ? 'Stop recording' : 'Record meeting'}
          aria-pressed={isRecording}
          className={cn(round, isRecording ? CALL_ROUND_DANGER : CALL_ROUND_IDLE)}
          title={isRecording ? 'Stop recording' : 'Record meeting (AI notes)'}
        >
          {isRecording ? (
            <Square className="h-4 w-4 fill-current" />
          ) : (
            <Disc className="h-5 w-5" />
          )}
        </button>
      )}

      {/* End call — a labelled pill on the call screen, round when compact */}
      <button
        type="button"
        onClick={onHangUp}
        aria-label="End call"
        className={cn(
          CALL_ROUND,
          CALL_ROUND_DANGER,
          compact ? 'h-9 w-9' : 'h-12 gap-2 px-5 text-sm font-semibold',
        )}
      >
        <PhoneOff className={iconSize} />
        {!compact && <span>End call</span>}
      </button>
    </div>
  );
};
