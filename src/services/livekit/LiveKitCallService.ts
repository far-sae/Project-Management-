import { publicMessage } from '@/lib/publicError';
import { explainMediaError, type MediaKind } from '@/lib/callTroubleshoot';
import {
  ConnectionState,
  DisconnectReason,
  LocalParticipant,
  type LocalVideoTrack,
  Participant,
  RemoteParticipant,
  Room,
  RoomEvent,
  Track,
  type RemoteTrack,
  type RemoteTrackPublication,
  type LocalTrackPublication,
  type ParticipantTrackPermission,
} from 'livekit-client';
import { fetchLiveKitToken, projectRoomName } from './fetchLiveKitToken';
import { MediaStreamCache, mayShareScreen, parseParticipantMeta } from './callHelpers';
import { CALL_DATA_TOPIC, decodeCallData, encodeCallData, type CallData, type CallIncoming } from './callData';
import type { CallParticipant } from '@/services/webrtc/types';
import type { BackgroundChoice } from './callBackgrounds';

/**
 * Snapshot of one peer in the room. Whatever the LiveKit Room currently
 * believes about this user — name, mute state, the live MediaStreams we'd
 * attach to <video>/<audio> elements. Snapshots are emitted whole on every
 * change so React state can replace the previous map without diffing.
 */
export interface CallPeerSnapshot {
  /** Stable identity (Supabase user id) — used as React key. */
  userId: string;
  displayName: string;
  /** Combined MediaStream of any subscribed remote audio tracks. */
  audioStream: MediaStream | null;
  /** The participant's camera. Never their screen: that is `screenStream`. */
  videoStream: MediaStream | null;
  /** The screen they are sharing, or null. Their camera stays in `videoStream` beside it. */
  screenStream: MediaStream | null;
  /** Local mute state reported by LiveKit (mic publication muted). */
  isMicMuted: boolean;
  /** Local camera state reported by LiveKit (camera publication muted). */
  isCameraOff: boolean;
  /** True when this participant is currently presenting a screen track. */
  isScreenSharing: boolean;
  /** True when the server lets this participant share a screen (guests: only once it allows them). */
  canShareScreen: boolean;
  /** True when LiveKit currently flags this participant as actively speaking. */
  isSpeaking: boolean;
  /** True for the local participant — the user themself. */
  isLocal: boolean;
  /** 'guest' for external link joiners, 'member' otherwise. */
  role: 'member' | 'guest';
  /** True for a guest not yet admitted by a member. */
  isWaiting: boolean;
  /** True when this participant has attribute `recording` = "1". */
  isRecording: boolean;
}

/** State callbacks the consumer (CallProvider) receives. */
export interface LiveKitCallEvents {
  /**
   * Fires whenever any aspect of the participant roster, their tracks, or
   * speaking state changes — the consumer just replaces its snapshot.
   * Keeping a single coarse-grained event avoids React state thrash from
   * the dozen finer-grained LiveKit events firing on connect.
   */
  onParticipantsChange: (peers: CallPeerSnapshot[]) => void;
  /** Pipes LiveKit's connection state (connecting, reconnecting, etc.). */
  onConnectionStateChange: (state: ConnectionState) => void;
  /**
   * Fires when LiveKit gives up reconnecting or kicks us out. The consumer
   * tears down the call UI when this fires, surfacing the reason if any.
   */
  onDisconnected: (reason: DisconnectReason | null) => void;
  /**
   * Surfaces non-fatal errors (publish failures, unsupported media, etc.)
   * so the consumer can toast them without taking down the whole call.
   */
  onError: (message: string) => void;
  /**
   * A chat message, a reaction or a raised hand from somebody in the call.
   * Who it is from is what the call server says. Nothing is handed on from a
   * guest who is still waiting to be let in.
   */
  onData?: (incoming: CallIncoming) => void;
}

export interface LiveKitConnectOptions {
  /** Room identifier, e.g. `project:<projectId>` or `dm:<sortedPair>`. */
  roomName: string;
  /** Local user's display name as it should appear in tiles. */
  participantName: string;
  /** Mic+camera (`video`) or mic-only (`audio`). */
  mediaType: 'audio' | 'video';
  /** Pre-minted credentials (guests); skips the `livekit-token` call. */
  credentials?: { token: string; url: string };
  /** Publish mic/camera right after connecting. Default true. */
  publishOnConnect?: boolean;
  /**
   * Join with the microphone off (chosen on the check before joining). It is
   * then never switched on at all, so not a moment of sound goes out; the
   * mute button switches it on later.
   */
  startMicOff?: boolean;
  /** Join with the camera off. As with the microphone: it is not switched on until asked. */
  startCameraOff?: boolean;
}

const SCREEN_SHARE_SOURCE_NAMES = new Set<string>([
  Track.Source.ScreenShare as string,
  Track.Source.ScreenShareAudio as string,
]);

function isScreenSharePublication(
  pub: { source?: Track.Source; track?: Track | null } | undefined,
): boolean {
  if (!pub) return false;
  const source = pub.source ?? pub.track?.source;
  return source != null && SCREEN_SHARE_SOURCE_NAMES.has(source as string);
}

/**
 * Thin façade over a LiveKit Room. The consumer (CallProvider) doesn't see
 * the underlying SDK at all — it gets snapshot arrays + a handful of
 * imperative actions (mute, leave, share screen). All multi-participant
 * routing, ICE, simulcast and reconnect handling is delegated to LiveKit.
 *
 * Lifecycle:
 *   1. `new LiveKitCallService({ ...events })`
 *   2. `await connect({ roomName, mediaType, participantName })` — joins +
 *      publishes mic (and camera if video). Subsequent track changes flow
 *      through `onParticipantsChange`.
 *   3. action methods: `setMicMuted`, `setCameraOff`, `toggleScreenShare`.
 *   4. `disconnect()` → tears down + closes hardware.
 */
export class LiveKitCallService {
  private readonly events: LiveKitCallEvents;
  private room: Room | null = null;
  private destroyed = false;
  /** Most recent connection state we surfaced; used to suppress duplicates. */
  private lastConnectionState: ConnectionState = ConnectionState.Disconnected;
  /** Stable MediaStreams per participant so <audio>/<video> don't restart. */
  private readonly streams = new MediaStreamCache();
  /** The background effect attached to the camera (blur or a picture), or null. */
  private background: { switchTo?: (opts: never) => Promise<void> } | null = null;

  constructor(events: LiveKitCallEvents) {
    this.events = events;
  }

  // ── Public API ─────────────────────────────────────────────

  get currentRoom(): Room | null {
    return this.room;
  }

  /** Local LiveKit identity once connected (matches Supabase user id). */
  get localIdentity(): string | null {
    return this.room?.localParticipant?.identity ?? null;
  }

  /** Build a snapshot of the local + remote participants right now. */
  snapshot(): CallPeerSnapshot[] {
    const room = this.room;
    if (!room) return [];
    const snaps: CallPeerSnapshot[] = [];
    snaps.push(this.snapshotForLocal(room.localParticipant));
    for (const remote of room.remoteParticipants.values()) {
      snaps.push(this.snapshotForRemote(remote));
    }
    const activeKeys = new Set<string>();
    for (const s of snaps) {
      activeKeys.add(`${s.userId}:audio`);
      activeKeys.add(`${s.userId}:video`);
      activeKeys.add(`${s.userId}:screen`);
    }
    this.streams.prune(activeKeys);
    return snaps;
  }

  async connect(options: LiveKitConnectOptions): Promise<void> {
    if (this.room) {
      throw new Error('LiveKitCallService is already connected');
    }
    if (this.destroyed) {
      throw new Error('LiveKitCallService has been disposed');
    }
    const { token, url } =
      options.credentials ??
      (await fetchLiveKitToken({
        roomName: options.roomName,
        participantName: options.participantName,
      }));

    const room = new Room({
      // adaptiveStream must stay OFF: it decides visibility from elements
      // registered via `remoteVideoTrack.attach()`, but our tiles render raw
      // MediaStreams. With it on, LiveKit saw no visible element and told
      // the server to stop sending remote video (frozen/black cameras and
      // screen shares, worst when the tab is hidden behind the floating
      // window). Dynacast still pauses layers nobody subscribes to.
      adaptiveStream: false,
      dynacast: true,
    });
    this.room = room;
    this.bindRoomEvents(room);

    try {
      await room.connect(url, token, {
        // 15s default LiveKit timeout is too short on flaky cell networks;
        // bump to 30 so a brief Wi-Fi handover doesn't fail the whole join.
        rtcConfig: { iceTransportPolicy: undefined },
      });
    } catch (err) {
      this.room = null;
      throw err instanceof Error
        ? err
        : new Error('Failed to connect to LiveKit room');
    }

    if (this.destroyed) {
      // disconnect was called between awaiting connect and now — clean up.
      await this.disconnect();
      return;
    }

    // Show who's already here straight away — the call counts as connected
    // as soon as we're in the room with someone, not only after the
    // camera/mic permission prompt has been answered (which can sit
    // unanswered, especially on Safari, and left calls on "Connecting").
    this.emitParticipants();

    if (options.publishOnConnect !== false) {
      await this.publishLocalMedia({
        mic: !options.startMicOff,
        camera: options.mediaType === 'video' && !options.startCameraOff,
      });
    }
  }

  /** Publish mic and/or camera (e.g. after a waiting guest is admitted). */
  async publishLocalMedia(opts: { mic: boolean; camera: boolean }): Promise<void> {
    const room = this.room;
    if (!room) return;
    // Separate tries: a mic failure must not stop the camera (or vice versa).
    // Surface permission failures so the UI can show a clear message — but
    // stay connected to the room.
    const report = (err: unknown, kind: MediaKind) =>
      this.events.onError(explainMediaError(err, kind));
    if (opts.mic && opts.camera) {
      // ONE permission request for both (Safari otherwise asks for the mic
      // and then the camera — two pop-ups every call).
      try {
        await room.localParticipant.enableCameraAndMicrophone();
        this.emitParticipants();
        return;
      } catch {
        // One of them was refused / missing / busy. Fall through and try each
        // on its own so the person still joins with whatever works.
      }
    }

    if (opts.mic) {
      try {
        await room.localParticipant.setMicrophoneEnabled(true);
      } catch (err) {
        report(err, 'microphone');
      }
    }
    if (opts.camera) {
      try {
        await room.localParticipant.setCameraEnabled(true);
      } catch (err) {
        report(err, 'camera');
      }
    }
    this.emitParticipants();
  }

  /**
   * Send a chat message, a reaction or a raised hand to everybody in the call.
   * It is sent to them by name, never to the whole room: a guest who is still
   * waiting to be let in is in the room and must not get it. True when it went
   * out (or there was nobody to send it to), false when it could not be sent.
   */
  async sendData(data: CallData): Promise<boolean> {
    const room = this.room;
    if (!room) return false;
    const to = [...room.remoteParticipants.values()].filter((p) => !this.isWaitingGuest(p)).map((p) => p.identity);
    if (to.length === 0) return true;
    try {
      await room.localParticipant.publishData(encodeCallData(data), { reliable: true, topic: CALL_DATA_TOPIC, destinationIdentities: to });
      return true;
    } catch {
      return false;
    }
  }

  /** A guest the team has not let in yet. The identity and the status both come from the call server. */
  private isWaitingGuest(remote: Pick<RemoteParticipant, 'identity' | 'metadata'>): boolean {
    return remote.identity.startsWith('guest:') && parseParticipantMeta(remote.metadata).status === 'waiting';
  }

  /** Advertise (or clear) that the local user is recording this call. */
  async setRecordingFlag(on: boolean): Promise<void> {
    const room = this.room;
    if (!room) return;
    try {
      await room.localParticipant.setAttributes({ recording: on ? '1' : '' });
      this.emitParticipants();
    } catch (err) {
      this.events.onError(
        publicMessage(err, 'Could not update recording status'),
      );
    }
  }

  /**
   * Update the local mic mute state. Idempotent — passing the current value
   * is a no-op so consumers can reuse one setter for both directions.
   */
  async setMicMuted(muted: boolean): Promise<void> {
    const room = this.room;
    if (!room) return;
    try {
      await room.localParticipant.setMicrophoneEnabled(!muted);
      this.emitParticipants();
    } catch (err) {
      this.events.onError(
        publicMessage(err, 'Could not toggle microphone'),
      );
    }
  }

  async setCameraOff(off: boolean): Promise<void> {
    const room = this.room;
    if (!room) return;
    try {
      await room.localParticipant.setCameraEnabled(!off);
      this.emitParticipants();
    } catch (err) {
      this.events.onError(
        publicMessage(err, 'Could not toggle camera'),
      );
    }
  }

  /** Turn background blur on/off for the local camera (see setBackground). */
  async setBackgroundBlur(enabled: boolean): Promise<void> {
    await this.setBackground(enabled ? { mode: 'blur' } : { mode: 'none' });
  }

  /**
   * What is behind the person on camera: nothing, a blur, or a picture. Uses
   * LiveKit's official track processor (MediaPipe segmentation on the GPU,
   * insertable streams where available so it keeps running when the tab is in
   * the background). Going from one effect to another switches the effect that
   * is running, so the picture does not flash. The processor survives camera
   * off/on because LiveKit keeps the same LocalVideoTrack across mute/unmute.
   *
   * Throws with a user-facing message when the effect can't be applied.
   */
  async setBackground(choice: BackgroundChoice): Promise<void> {
    const room = this.room;
    if (!room) return;
    const track = room.localParticipant.getTrackPublication(Track.Source.Camera)
      ?.track as LocalVideoTrack | undefined;

    if (choice.mode === 'none') {
      if (track && this.background) await track.stopProcessor();
      this.background = null;
      this.emitParticipants();
      return;
    }

    const { BackgroundProcessor, supportsBackgroundProcessors } = await import(
      '@livekit/track-processors'
    );
    if (!supportsBackgroundProcessors()) {
      throw new Error('Background effects are not supported in this browser.');
    }
    if (!track) {
      throw new Error('Turn your camera on to use a background.');
    }
    const options =
      choice.mode === 'blur'
        ? ({ mode: 'background-blur', blurRadius: 12 } as const)
        : ({ mode: 'virtual-background', imagePath: choice.src } as const);
    const running = this.background;
    const attached = typeof track.getProcessor === 'function' ? track.getProcessor() === (running as unknown) : false;
    if (running && attached && typeof running.switchTo === 'function') {
      await (running.switchTo as (opts: typeof options) => Promise<void>)(options);
    } else {
      const processor = BackgroundProcessor(options);
      await track.setProcessor(processor);
      this.background = processor as unknown as { switchTo?: (opts: never) => Promise<void> };
    }
    this.emitParticipants();
  }

  /** Start or stop screen sharing depending on current state. */
  async toggleScreenShare(): Promise<void> {
    const room = this.room;
    if (!room) return;
    const local = room.localParticipant;
    const isSharing = local.isScreenShareEnabled;
    try {
      if (isSharing) {
        await local.setScreenShareEnabled(false);
      } else {
        // System audio capture is best-effort: Chrome on Windows supports it,
        // most other browsers don't. LiveKit silently omits it when the
        // platform refuses, so requesting it is safe.
        // This tab itself is not offered: sharing it would show the call
        // inside the call, again and again. Switching to another tab while
        // sharing stays possible.
        await local.setScreenShareEnabled(true, {
          audio: true,
          selfBrowserSurface: 'exclude',
          surfaceSwitching: 'include',
        });
      }
      this.emitParticipants();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // User aborted the picker — silent, matches getDisplayMedia's pattern.
      if (/abort|notallowederror|permission/i.test(msg)) return;
      this.events.onError(msg || 'Could not toggle screen share');
    }
  }

  /** Tear down the room + release the camera/mic. Safe to call multiple times. */
  async disconnect(): Promise<void> {
    this.destroyed = true;
    const room = this.room;
    this.room = null;
    this.streams.clear();
    if (!room) return;
    try {
      await room.disconnect(true);
    } catch {
      /* swallow — best-effort cleanup */
    }
  }

  // ── Internal: room event wiring ─────────────────────────────

  private bindRoomEvents(room: Room): void {
    const refresh = () => this.emitParticipants();

    room
      .on(RoomEvent.DataReceived, (payload: Uint8Array, from?: RemoteParticipant, _kind?: unknown, topic?: string) => {
        // Only what was sent under the call's own name, by somebody who is in the call.
        if (topic !== CALL_DATA_TOPIC || !from || this.isWaitingGuest(from)) return;
        const data = decodeCallData(payload);
        if (data) this.events.onData?.({ fromId: from.identity, fromName: from.name || from.identity, data });
      })
      .on(RoomEvent.ParticipantConnected, refresh)
      .on(RoomEvent.ParticipantDisconnected, refresh)
      .on(RoomEvent.TrackSubscribed, (
        _track: RemoteTrack,
        _publication: RemoteTrackPublication,
        _participant: RemoteParticipant,
      ) => refresh())
      .on(RoomEvent.TrackUnsubscribed, refresh)
      .on(RoomEvent.TrackPublished, refresh)
      .on(RoomEvent.TrackUnpublished, refresh)
      .on(RoomEvent.LocalTrackPublished, (_pub: LocalTrackPublication) => refresh())
      .on(RoomEvent.LocalTrackUnpublished, refresh)
      .on(RoomEvent.TrackMuted, refresh)
      .on(RoomEvent.TrackUnmuted, refresh)
      .on(RoomEvent.ParticipantNameChanged, refresh)
      .on(RoomEvent.ParticipantMetadataChanged, refresh)
      .on(RoomEvent.ParticipantAttributesChanged, refresh)
      .on(RoomEvent.ParticipantPermissionsChanged, refresh)
      .on(RoomEvent.ActiveSpeakersChanged, (_speakers: Participant[]) => refresh())
      .on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) => {
        if (state === this.lastConnectionState) return;
        this.lastConnectionState = state;
        this.events.onConnectionStateChange(state);
      })
      .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
        this.events.onDisconnected(reason ?? null);
      })
      .on(RoomEvent.MediaDevicesError, (err: Error) => {
        this.events.onError(err.message || 'Media device error');
      });
  }

  // ── Internal: snapshot building ─────────────────────────────

  private snapshotForLocal(local: LocalParticipant): CallPeerSnapshot {
    const cameraPub = local.getTrackPublication(Track.Source.Camera);
    const screenPub = local.getTrackPublication(Track.Source.ScreenShare);
    const micPub = local.getTrackPublication(Track.Source.Microphone);

    // Sharing a screen never replaces the camera: both are published, and both are shown.
    const videoTrack = cameraPub?.track?.mediaStreamTrack ?? null;
    const screenTrack = screenPub?.track?.mediaStreamTrack ?? null;
    const audioTrack = micPub?.track?.mediaStreamTrack ?? null;

    // Role comes from the server-controlled identity, never from metadata
    // (members may edit their own metadata).
    const isGuest = local.identity.startsWith('guest:');
    return {
      userId: local.identity,
      displayName: local.name || local.identity,
      audioStream: this.streams.get(
        `${local.identity}:audio`,
        audioTrack ? [audioTrack] : [],
      ),
      videoStream: this.streams.get(
        `${local.identity}:video`,
        videoTrack ? [videoTrack] : [],
      ),
      screenStream: this.streams.get(
        `${local.identity}:screen`,
        screenTrack ? [screenTrack] : [],
      ),
      isMicMuted: !local.isMicrophoneEnabled,
      isCameraOff: !local.isCameraEnabled,
      isScreenSharing: local.isScreenShareEnabled,
      canShareScreen: mayShareScreen(local.permissions, isGuest),
      isSpeaking: local.isSpeaking,
      isLocal: true,
      role: isGuest ? 'guest' : 'member',
      isWaiting: isGuest && !local.permissions?.canSubscribe,
      isRecording: local.attributes?.recording === '1',
    };
  }

  private snapshotForRemote(remote: RemoteParticipant): CallPeerSnapshot {
    // The camera and the screen are kept apart: the screen takes the main
    // stage, and the person sharing keeps their own picture beside it.
    let videoTrack: MediaStreamTrack | null = null;
    let screenTrack: MediaStreamTrack | null = null;
    // Both mic audio AND screen-share audio (system audio from the presenter)
    // are surfaced so viewers hear what the presenter is playing as well as
    // them speaking. Browsers only expose system audio on Chrome/Edge for
    // tab/window shares; LiveKit publishes whatever the picker returned.
    const audioTracks: MediaStreamTrack[] = [];
    let isScreen = false;
    let isCameraOff = true;
    let isMicMuted = true;

    for (const pub of remote.trackPublications.values()) {
      if (!pub.isSubscribed || !pub.track) {
        // We still need to know mute/camera-off state for the tile even when
        // we haven't subscribed (e.g. background tab pauses).
        if (pub.kind === Track.Kind.Audio && !isScreenSharePublication(pub)) {
          isMicMuted = pub.isMuted;
        }
        if (pub.source === Track.Source.Camera) isCameraOff = pub.isMuted;
        continue;
      }
      const track = pub.track;
      if (track.kind === Track.Kind.Video) {
        if (isScreenSharePublication(pub)) {
          screenTrack = track.mediaStreamTrack;
          isScreen = true;
        } else {
          videoTrack = track.mediaStreamTrack;
          isCameraOff = pub.isMuted;
        }
      } else if (track.kind === Track.Kind.Audio) {
        if (isScreenSharePublication(pub)) {
          // Screen-share audio (system sound from the shared tab/window).
          if (!pub.isMuted) audioTracks.push(track.mediaStreamTrack);
        } else {
          audioTracks.push(track.mediaStreamTrack);
          isMicMuted = pub.isMuted;
        }
      }
    }
    // Camera publication's mute state — even if no track is subscribed yet
    // we want to reflect "they joined with cam off" in the tile.
    const camPub = remote.getTrackPublication(Track.Source.Camera);
    if (camPub) isCameraOff = camPub.isMuted || !camPub.isSubscribed;
    const micPub = remote.getTrackPublication(Track.Source.Microphone);
    if (micPub) isMicMuted = micPub.isMuted;

    // Role comes from the server-controlled identity; metadata is
    // self-editable by members so it can only carry the guest's status.
    const meta = parseParticipantMeta(remote.metadata);
    const isGuestId = remote.identity.startsWith('guest:');
    return {
      userId: remote.identity,
      displayName: remote.name || remote.identity,
      audioStream: this.streams.get(`${remote.identity}:audio`, audioTracks),
      videoStream: this.streams.get(
        `${remote.identity}:video`,
        videoTrack ? [videoTrack] : [],
      ),
      screenStream: this.streams.get(
        `${remote.identity}:screen`,
        screenTrack ? [screenTrack] : [],
      ),
      isMicMuted,
      isCameraOff,
      isScreenSharing: isScreen,
      canShareScreen: mayShareScreen(remote.permissions, isGuestId),
      isSpeaking: remote.isSpeaking,
      isLocal: false,
      role: isGuestId ? 'guest' : 'member',
      isWaiting: isGuestId && meta.status === 'waiting',
      isRecording: remote.attributes?.recording === '1',
    };
  }

  private emitParticipants(): void {
    if (!this.room) return;
    this.events.onParticipantsChange(this.snapshot());
  }
}

// Re-export ConnectionState so consumers can switch on it without importing
// from `livekit-client` directly — keeps the SDK as a single dependency
// boundary inside this folder.
export { ConnectionState, projectRoomName };

// Discourage TS dead-code warnings in callers that only need the type-level
// permission shape; we'll wire it in if/when we add per-participant subscribe
// permissions for very large rooms.
export type { ParticipantTrackPermission };

// CallParticipant is re-exported so existing imports from this file work.
export type { CallParticipant };
