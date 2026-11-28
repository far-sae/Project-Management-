// The check before joining a meeting: you see your own camera, choose whether
// the microphone and the camera are on, and then join. Nothing of you reaches
// the meeting before "Join now": the picture here is only on your own screen.
//
// Rung calls (1:1, and ringing a project) have no check: somebody is waiting
// on the other end. This is for meetings, which are joined and not rung.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Video, VideoOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { attachStream } from './CallTiles';
import type { MeetingJoinChoice, MeetingLobbyState } from './CallProvider';
import { CALL_BAR_BUTTON, CALL_BORDER, CALL_MUTED_TEXT, CALL_ROUND, CALL_ROUND_IDLE, CALL_ROUND_TOGGLED, CALL_STAGE, CALL_SURFACE } from './callTheme';

interface Props {
  lobby: MeetingLobbyState;
  onJoin: (choice: MeetingJoinChoice) => void;
  onCancel: () => void;
}

export const MeetingLobby: React.FC<Props> = ({ lobby, onJoin, onCancel }) => {
  const withVideo = lobby.mediaType === 'video';
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const micOnRef = useRef(true);
  const camOnRef = useRef(true);
  /** 'asking' until the browser has answered; then what it gave. */
  const [preview, setPreview] = useState<'asking' | 'both' | 'audio' | 'none'>('asking');

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) { setPreview('none'); return undefined; }
    void (async () => {
      let stream: MediaStream | null = null;
      let got: 'both' | 'audio' | 'none' = 'none';
      if (withVideo) {
        try {
          stream = await media.getUserMedia({ audio: true, video: true });
          got = 'both';
        } catch {
          stream = null;
        }
      }
      if (!stream) {
        try {
          stream = await media.getUserMedia({ audio: true });
          got = 'audio';
        } catch {
          stream = null;
        }
      }
      if (cancelled) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      // No camera was found for a meeting with video: it starts off, and the button says so. It can still be switched on to try in the meeting.
      if (withVideo && got === 'audio') {
        camOnRef.current = false;
        setCamOn(false);
      }
      if (stream) {
        streamRef.current = stream;
        stream.getAudioTracks().forEach((t) => { t.enabled = micOnRef.current; });
        stream.getVideoTracks().forEach((t) => { t.enabled = camOnRef.current; });
        attachStream(videoRef.current, stream);
      }
      setPreview(got);
    })();
    return () => {
      cancelled = true;
      stop();
    };
  }, [withVideo, stop]);

  // Escape leaves without joining, like any window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const toggleMic = () => {
    const next = !micOn;
    micOnRef.current = next;
    setMicOn(next);
    streamRef.current?.getAudioTracks().forEach((t) => { t.enabled = next; });
  };
  const toggleCam = () => {
    const next = !camOn;
    camOnRef.current = next;
    setCamOn(next);
    streamRef.current?.getVideoTracks().forEach((t) => { t.enabled = next; });
  };

  const join = () => {
    // The preview lets go of the camera first: on some devices a camera that is held cannot be opened again by the call.
    stop();
    onJoin({ micOn, camOn: withVideo && camOn });
  };
  const cancel = () => {
    stop();
    onCancel();
  };

  const showPicture = withVideo && preview === 'both' && camOn;
  const round = cn(CALL_ROUND, 'h-11 w-11');

  return (
    <div
      role="dialog" aria-modal="true" aria-label="Check before joining" aria-busy={preview === 'asking'}
      className={cn('fixed inset-0 z-[250] flex items-center justify-center overflow-y-auto p-4', CALL_STAGE)}
    >
      <div className="w-full max-w-md space-y-4">
        <div className="text-center">
          <h2 className="text-lg font-semibold">Ready to join?</h2>
          <p className={cn('truncate text-sm', CALL_MUTED_TEXT)}>{lobby.context.label}</p>
        </div>

        <div className={cn('relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border', CALL_BORDER, CALL_SURFACE)}>
          <video
            ref={videoRef} autoPlay playsInline muted aria-label="Your camera"
            className="absolute inset-0 h-full w-full scale-x-[-1] object-cover" style={{ display: showPicture ? 'block' : 'none' }}
          />
          {!showPicture && (
            <span className={cn('text-sm', CALL_MUTED_TEXT)}>
              {preview === 'asking' ? 'Looking for your camera…' : withVideo ? 'Camera off' : 'This meeting is sound only'}
            </span>
          )}
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-2">
            <button type="button" onClick={toggleMic} aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'} className={cn(round, micOn ? CALL_ROUND_IDLE : CALL_ROUND_TOGGLED)}>
              {micOn ? <Mic className="h-5 w-5" aria-hidden /> : <MicOff className="h-5 w-5" aria-hidden />}
            </button>
            {withVideo && (
              <button type="button" onClick={toggleCam} aria-label={camOn ? 'Turn camera off' : 'Turn camera on'} className={cn(round, camOn ? CALL_ROUND_IDLE : CALL_ROUND_TOGGLED)}>
                {camOn ? <Video className="h-5 w-5" aria-hidden /> : <VideoOff className="h-5 w-5" aria-hidden />}
              </button>
            )}
          </div>
        </div>

        {preview === 'none' && (
          <p role="status" className={cn('text-center text-sm', CALL_MUTED_TEXT)}>
            Your browser did not give this page your camera or microphone. You can still join, and switch them on in the meeting.
          </p>
        )}
        {preview !== 'none' && (
          <p className={cn('text-center text-xs', CALL_MUTED_TEXT)}>Only you see this picture. Nothing is sent before you join.</p>
        )}

        <div className="flex justify-center gap-2">
          <button type="button" onClick={cancel} className={cn(CALL_BAR_BUTTON, 'h-11 px-4 md:h-10')}>Cancel</button>
          <button
            type="button" onClick={join}
            className="inline-flex h-11 items-center justify-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 md:h-10"
          >
            Join now
          </button>
        </div>
      </div>
    </div>
  );
};

export default MeetingLobby;
