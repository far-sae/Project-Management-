import { publicMessage } from '@/lib/publicError';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { DisconnectReason } from 'livekit-client';
import { toast } from 'sonner';
import { MessageSquare, Mic, MicOff, Video, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CallControls } from '@/components/calling/CallControls';
import { CallChatPanel } from '@/components/calling/CallChatPanel';
import { CallSignals } from '@/components/calling/CallSignals';
import { useCallData } from '@/hooks/useCallData';
import {
  ParticipantTile,
  ScreenShareStage,
  RemoteAudioSink,
  attachStream,
} from '@/components/calling/CallTiles';
import { joinAsGuest, GuestApiError } from '@/services/livekit/guestApi';
import {
  LiveKitCallService,
  type CallPeerSnapshot,
} from '@/services/livekit/LiveKitCallService';
import { anyoneRecording, pickScreenSharer, visiblePeers } from '@/services/livekit/callHelpers';
import { BACKGROUND_GONE_MESSAGE, backgroundChoice } from '@/services/livekit/callBackgrounds';
import type { CallVideoEffect } from '@/services/webrtc/types';
import {
  CALL_BAR_BUTTON,
  CALL_HAIRLINE,
  CALL_MUTED_TEXT,
  CALL_RECORDING_BADGE,
  CALL_ROUND,
  CALL_ROUND_IDLE,
  CALL_ROUND_TOGGLED,
  CALL_STAGE,
  CALL_SURFACE,
} from '@/components/calling/callTheme';
import { cn } from '@/lib/utils';

type Phase =
  | 'form'
  | 'waiting'
  | 'in-call'
  | 'ended'
  | 'denied'
  | 'timeout'
  | 'expired'
  | 'error';

const WAIT_TIMEOUT_MS = 10 * 60 * 1000;
const NO_MEMBER_GRACE_MS = 5000;
const MAX_NAME = 60;

/** DISPLAY ONLY — the server re-verifies the signature. Never trust this. */
function decodeInviteForDisplay(token: string): { label: string; inviterName: string } {
  try {
    const part = token.split('.')[0] ?? '';
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    const p = JSON.parse(new TextDecoder().decode(bytes)) as {
      label?: unknown;
      inviterName?: unknown;
    };
    return {
      label: typeof p.label === 'string' ? p.label.slice(0, 120) : '',
      inviterName: typeof p.inviterName === 'string' ? p.inviterName.slice(0, 120) : '',
    };
  } catch {
    return { label: '', inviterName: '' };
  }
}

const TERMINAL_COPY: Record<'ended' | 'denied' | 'timeout' | 'expired', string> = {
  ended: 'The meeting has ended.',
  denied: "You weren't let into the call.",
  timeout: 'No one let you in.',
  expired: 'This link has expired — ask for a new one.',
};

export const GuestJoin: React.FC = () => {
  const { token = '' } = useParams<{ token: string }>();
  const info = useMemo(() => decodeInviteForDisplay(token), [token]);

  const [phase, setPhase] = useState<Phase>('form');
  const [name, setName] = useState('');
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [hasPreview, setHasPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [peers, setPeers] = useState<CallPeerSnapshot[]>([]);
  const [videoEffect, setVideoEffect] = useState<CallVideoEffect>('none');
  const [isApplyingEffect, setIsApplyingEffect] = useState(false);

  const mountedRef = useRef(true);
  const phaseRef = useRef<Phase>('form');
  const svcRef = useRef<LiveKitCallService | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const micOnRef = useRef(true);
  const camOnRef = useRef(true);
  const publishedRef = useRef(false);

  // Chat, quick reactions and raised hands of the call. A guest is known to the call server by the identity it gave them.
  const extras = useCallData(() => svcRef.current, { id: peers.find((p) => p.isLocal)?.userId ?? null, name: name.trim() });
  const extrasRef = useRef(extras);
  extrasRef.current = extras;
  const [chatOpen, setChatOpen] = useState(false);
  // What others wrote while the chat was shut: the number on its button.
  const [chatSeen, setChatSeen] = useState(0);
  const fromOthers = extras.chat.filter((m) => !m.mine).length;
  useEffect(() => {
    if (chatOpen || fromOthers < chatSeen) setChatSeen(fromOthers);
  }, [chatOpen, fromOthers, chatSeen]);
  const unreadChat = chatOpen ? 0 : Math.max(0, fromOthers - chatSeen);

  const go = useCallback((next: Phase) => {
    phaseRef.current = next;
    if (mountedRef.current) setPhase(next);
  }, []);

  const stopPreview = useCallback(() => {
    previewStreamRef.current?.getTracks().forEach((t) => t.stop());
    previewStreamRef.current = null;
    if (previewVideoRef.current) previewVideoRef.current.srcObject = null;
  }, []);

  const teardownService = useCallback(() => {
    const svc = svcRef.current;
    svcRef.current = null;
    if (svc) void svc.disconnect().catch(() => {});
  }, []);

  /** Move to a terminal phase and release the connection. */
  const finish = useCallback(
    (next: Phase, msg = '') => {
      teardownService();
      // Nothing of the call's chat is kept once it is over.
      extrasRef.current.reset();
      if (mountedRef.current) setErrorMsg(msg);
      go(next);
    },
    [go, teardownService],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPreview();
      teardownService();
    };
  }, [stopPreview, teardownService]);

  // Camera/mic preview while on the form.
  useEffect(() => {
    if (phase !== 'form') return;
    let cancelled = false;
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia) return;
    (async () => {
      let stream: MediaStream | null = null;
      try {
        stream = await md.getUserMedia({ audio: true, video: true });
      } catch {
        try {
          stream = await md.getUserMedia({ audio: true });
        } catch {
          stream = null;
        }
      }
      if (!stream) return;
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      previewStreamRef.current = stream;
      setHasPreview(true);
      stream.getAudioTracks().forEach((t) => (t.enabled = micOnRef.current));
      stream.getVideoTracks().forEach((t) => (t.enabled = camOnRef.current));
      attachStream(previewVideoRef.current, stream);
    })();
    return () => {
      cancelled = true;
      stopPreview();
    };
  }, [phase, stopPreview]);

  const toggleMicPreview = () => {
    const next = !micOn;
    micOnRef.current = next;
    setMicOn(next);
    previewStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = next));
  };
  const toggleCamPreview = () => {
    const next = !camOn;
    camOnRef.current = next;
    setCamOn(next);
    previewStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = next));
  };

  const chooseBackground = async (next: CallVideoEffect) => {
    const svc = svcRef.current;
    if (!svc || isApplyingEffect) return;
    const choice = backgroundChoice(next);
    if (!choice) {
      toast.error(BACKGROUND_GONE_MESSAGE);
      return;
    }
    setIsApplyingEffect(true);
    try {
      // First enable downloads the segmentation model (~1–2s).
      await svc.setBackground(choice);
      if (mountedRef.current) setVideoEffect(next);
    } catch (err) {
      toast.error(publicMessage(err, 'Could not change the background'));
    } finally {
      if (mountedRef.current) setIsApplyingEffect(false);
    }
  };

  const trimmed = name.trim();

  const onAskToJoin = async () => {
    if (!trimmed || submitting) return;
    setSubmitting(true);
    // Release the camera before LiveKit opens it again.
    stopPreview();
    setHasPreview(false);
    try {
      const res = await joinAsGuest(token, trimmed);
      if (!mountedRef.current) return;
      publishedRef.current = false;
      const svc: LiveKitCallService = new LiveKitCallService({
        onData: (incoming) => {
          if (mountedRef.current && svcRef.current === svc) extrasRef.current.take(incoming);
        },
        onParticipantsChange: (list) => {
          if (!mountedRef.current || svcRef.current !== svc) return;
          setPeers(list);
          extrasRef.current.peersChanged(visiblePeers(list).filter((p) => !p.isLocal).map((p) => p.userId));
          const local = list.find((p) => p.isLocal);
          if (phaseRef.current === 'waiting' && local && !local.isWaiting) {
            go('in-call');
          }
        },
        onConnectionStateChange: () => {},
        onDisconnected: (reason) => {
          if (!mountedRef.current || svcRef.current !== svc) return;
          const cur = phaseRef.current;
          if (cur === 'waiting') {
            if (reason === DisconnectReason.PARTICIPANT_REMOVED) finish('denied');
            else finish('error', 'The connection was lost.');
          } else if (cur === 'in-call') {
            finish('ended');
          }
        },
        onError: () => {},
      });
      svcRef.current = svc;
      go('waiting');
      try {
        await svc.connect({
          roomName: '',
          participantName: trimmed,
          mediaType: 'video',
          credentials: { token: res.token, url: res.url },
          publishOnConnect: false,
        });
      } catch {
        if (mountedRef.current && svcRef.current === svc) {
          finish('error', 'Could not connect to the call.');
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof GuestApiError && err.code === 'INVITE_EXPIRED') {
        finish('expired');
      } else {
        finish('error', publicMessage(err, 'Something went wrong.'));
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  // Waiting: give up after 10 minutes.
  useEffect(() => {
    if (phase !== 'waiting') return;
    const t = window.setTimeout(() => finish('timeout'), WAIT_TIMEOUT_MS);
    return () => window.clearTimeout(t);
  }, [phase, finish]);

  // Admitted: publish per preview toggles.
  useEffect(() => {
    if (phase !== 'in-call' || publishedRef.current) return;
    publishedRef.current = true;
    void svcRef.current
      ?.publishLocalMedia({ mic: micOnRef.current, camera: camOnRef.current })
      .catch(() => {});
  }, [phase]);

  // In call: end if no team member is left for 5s.
  const hasMember = peers.some((p) => p.role === 'member' && !p.isLocal);
  useEffect(() => {
    if (phase !== 'in-call' || hasMember) return;
    const t = window.setTimeout(() => finish('ended'), NO_MEMBER_GRACE_MS);
    return () => window.clearTimeout(t);
  }, [phase, hasMember, finish]);

  // Every state outside the call itself is one centred card.
  const shell = (children: React.ReactNode) => (
    <div className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <div className="w-full max-w-md rounded-lg border border-border bg-card p-5 sm:p-6">
        {children}
      </div>
    </div>
  );

  if (phase === 'ended' || phase === 'denied' || phase === 'timeout' || phase === 'expired') {
    return shell(
      <p className="text-center text-base font-medium" role="status">
        {TERMINAL_COPY[phase]}
      </p>,
    );
  }

  if (phase === 'error') {
    return shell(
      <div className="flex flex-col items-center gap-4 text-center" role="alert">
        <p className="text-base font-medium">{errorMsg || 'Something went wrong.'}</p>
        <Button size="lg" className="w-full" onClick={() => finish('form')}>
          Try again
        </Button>
      </div>,
    );
  }

  if (phase === 'waiting') {
    return shell(
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="text-base font-medium" role="status">
          {peers.some((p) => p.role === 'member' && !p.isLocal)
            ? 'Waiting for someone to let you in…'
            : 'Waiting for the host to join…'}
        </p>
        <Button variant="outline" size="lg" className="w-full" onClick={() => finish('form')}>
          Cancel
        </Button>
      </div>,
    );
  }

  if (phase === 'in-call') {
    const shown = visiblePeers(peers);
    const recording = anyoneRecording(peers);
    const local = peers.find((p) => p.isLocal);
    // Somebody else's screen before your own, which you never see back (see ScreenShareStage).
    const sharer = pickScreenSharer(shown);
    return (
      // While a screen is shared the page is exactly one screen tall, so the shared screen fills what is left.
      <div className={cn('relative flex flex-col', sharer ? 'h-[100dvh]' : 'min-h-screen', CALL_STAGE)}>
        {recording && (
          <div
            role="status"
            aria-live="polite"
            className={cn(CALL_RECORDING_BADGE, 'absolute left-3 top-3 z-10 h-6 px-2.5 text-xs')}
          >
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            Recording
          </div>
        )}
        {sharer ? (
          <div className="flex min-h-0 flex-1 p-3">
            <ScreenShareStage sharer={sharer} peers={shown} onStopSharing={() => void svcRef.current?.toggleScreenShare()} />
          </div>
        ) : (
          <div className="grid flex-1 auto-rows-fr grid-cols-1 gap-3 p-3 sm:grid-cols-2">
            {shown.map((p) => (
              <ParticipantTile
                key={p.userId}
                snap={p}
                className="min-h-[160px]"
              />
            ))}
          </div>
        )}
        {shown.filter((p) => !p.isLocal).map((p) => (
          <RemoteAudioSink key={`a-${p.userId}`} snap={p} />
        ))}
        {/* Who wants to speak, and the quick reactions. Below the Recording mark, which has the corner. */}
        <CallSignals people={shown} hands={extras.hands} reactions={extras.reactions} handsClassName="left-3 top-11" />
        <button
          type="button"
          onClick={() => setChatOpen((open) => !open)}
          aria-label={unreadChat > 0 ? `Chat, ${unreadChat} new` : 'Chat'}
          aria-pressed={chatOpen}
          title="Write to everybody in the call"
          className={cn(CALL_BAR_BUTTON, 'absolute right-3 top-3 z-20 px-3', chatOpen && 'bg-[#3a3a3a]')}
        >
          <MessageSquare className="h-4 w-4" aria-hidden />
          Chat
          {unreadChat > 0 && (
            <span aria-hidden className="min-w-[18px] rounded-full bg-destructive px-[5px] text-center text-xs font-semibold leading-[18px] text-destructive-foreground tabular-nums">
              {unreadChat > 99 ? '99+' : unreadChat}
            </span>
          )}
        </button>
        {chatOpen && (
          <CallChatPanel
            messages={extras.chat}
            onSend={extras.sendChat}
            onClose={() => setChatOpen(false)}
            className="absolute bottom-24 right-3 top-14 z-30 w-[min(20rem,calc(100%-1.5rem))]"
          />
        )}
        <div className={cn('border-t', CALL_HAIRLINE)}>
        <CallControls
          isMuted={local?.isMicMuted ?? !micOn}
          isCameraOff={local?.isCameraOff ?? !camOn}
          isScreenSharing={local?.isScreenSharing ?? false}
          videoEffect={videoEffect}
          isApplyingEffect={isApplyingEffect}
          mediaType="video"
          // Offered once the call lets guests share (the server says so in the guest's permissions).
          allowScreenShare={local?.canShareScreen ?? false}
          onToggleMute={() => void svcRef.current?.setMicMuted(!(local?.isMicMuted ?? false))}
          onToggleCamera={() => void svcRef.current?.setCameraOff(!(local?.isCameraOff ?? false))}
          onToggleScreenShare={() => void svcRef.current?.toggleScreenShare()}
          onChooseBackground={(effect) => void chooseBackground(effect)}
          onHangUp={() => finish('ended')}
          isHandRaised={!!local && extras.hands.includes(local.userId)}
          onToggleHand={() => void extras.setHandRaised(!(local && extras.hands.includes(local.userId)))}
          onReaction={(emoji) => void extras.sendReaction(emoji)}
        />
        </div>
      </div>
    );
  }

  // form
  const previewButton = cn(CALL_ROUND, 'h-9 w-9');
  return shell(
    <div className="flex flex-col gap-4">
      <div className="space-y-1 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">
          {info.label || 'Join call'}
        </h1>
        {info.inviterName && (
          <p className="text-sm text-muted-foreground">Invited by {info.inviterName}</p>
        )}
      </div>
      <div
        className={cn(
          'relative flex aspect-video items-center justify-center overflow-hidden rounded-[10px]',
          CALL_SURFACE,
        )}
      >
        <video
          ref={previewVideoRef}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 h-full w-full object-cover scale-x-[-1]"
          style={{ display: hasPreview && camOn ? 'block' : 'none' }}
        />
        {!(hasPreview && camOn) && (
          <span className={cn('text-sm', CALL_MUTED_TEXT)}>Camera off</span>
        )}
        <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-2">
          <button
            type="button"
            className={cn(previewButton, micOn ? CALL_ROUND_IDLE : CALL_ROUND_TOGGLED)}
            aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
            onClick={toggleMicPreview}
          >
            {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
          </button>
          <button
            type="button"
            className={cn(previewButton, camOn ? CALL_ROUND_IDLE : CALL_ROUND_TOGGLED)}
            aria-label={camOn ? 'Turn camera off' : 'Turn camera on'}
            onClick={toggleCamPreview}
          >
            {camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
          </button>
        </div>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="guest-name" className="text-sm font-medium">Your name</label>
        <Input
          id="guest-name"
          value={name}
          maxLength={MAX_NAME}
          autoComplete="name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void onAskToJoin();
          }}
        />
      </div>
      <Button
        size="lg"
        className="w-full"
        disabled={!trimmed || submitting}
        onClick={() => void onAskToJoin()}
      >
        Ask to join
      </Button>
      <p className="text-center text-xs text-muted-foreground">This call may be recorded.</p>
    </div>,
  );
};

export default GuestJoin;
