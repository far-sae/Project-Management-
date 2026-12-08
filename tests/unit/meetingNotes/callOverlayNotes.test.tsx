// A recorded call, from the stop button to saved notes: the parts are written
// down in order with progress on screen, and the notes are kept where the call
// belongs (the project chat, or the lead's meeting).
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CallPeerSnapshot } from '@/services/livekit/LiveKitCallService';
import { INITIAL_CALL_STATE, type CallState } from '@/services/webrtc/types';

const h = vi.hoisted(() => ({
  call: null as unknown as { state: CallState; actions: Record<string, ReturnType<typeof vi.fn>>; canInviteGuests: boolean },
  recorder: {
    isRecording: true,
    liveTranscript: '',
    speechRecognitionAvailable: false,
    error: null,
    lastRecording: null,
    start: vi.fn(),
    stop: vi.fn(),
    reset: vi.fn(),
  },
  pieces: vi.fn(),
  single: vi.fn(),
  insert: vi.fn(async () => ({})),
  saveMeeting: vi.fn(async () => undefined),
  progress: null as null | ((done: number, total: number) => void),
}));

vi.mock('@/hooks/useCall', () => ({ useCall: () => h.call }));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'me', displayName: 'Sam', organizationId: 'org' } }),
}));
vi.mock('@/services/webrtc/BackgroundProcessor', () => ({ isBackgroundEffectSupported: () => false }));
vi.mock('@/hooks/useMeetingRecorder', () => ({ useMeetingRecorder: () => h.recorder }));
vi.mock('@/hooks/usePipWindow', () => ({
  usePipWindow: () => ({ pipWindow: null, support: 'none', openPip: vi.fn(), closePip: vi.fn(), recheck: vi.fn() }),
}));
vi.mock('@/services/supabase/storage', () => ({ uploadFileWithProgress: vi.fn(async () => ({ fileUrl: 'https://x/a.webm', fileId: 'f1' })) }));
vi.mock('@/services/supabase/database', () => ({ insertProjectChatMessage: h.insert }));
vi.mock('@/services/supabase/crmHub/meetings', () => ({ saveMeetingCallNotes: h.saveMeeting }));
vi.mock('@/services/ai/transcribeRecording', () => ({
  MAX_TRANSCRIBE_BYTES: 25 * 1024 * 1024,
  transcribeRecording: h.single,
  transcribeMeetingPieces: h.pieces,
}));
vi.mock('@/services/ai', () => ({ isAIEnabled: () => true, summarizeMeetingTranscript: vi.fn() }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() }) }));

import { CallOverlay } from '@/components/calling/CallOverlay';

function peer(p: Partial<CallPeerSnapshot> & { userId: string }): CallPeerSnapshot {
  return {
    displayName: p.userId, audioStream: null, videoStream: null, isMicMuted: false, isCameraOff: true, isScreenSharing: false,
    isSpeaking: false, isLocal: false, role: 'member', isWaiting: false, isRecording: false, ...p,
  } as CallPeerSnapshot;
}

function setCall(context: CallState['context']) {
  h.call = {
    state: {
      ...INITIAL_CALL_STATE, status: 'connected', direction: 'outgoing', roomName: 'project:p1', context,
      participants: [peer({ userId: 'me', displayName: 'Sam', isLocal: true }), peer({ userId: 'dana', displayName: 'Dana' })],
    },
    actions: Object.fromEntries(
      ['startCall', 'startMeeting', 'acceptCall', 'rejectCall', 'hangUp', 'toggleMute', 'toggleCamera', 'toggleScreenShare', 'setVideoEffect',
        'inviteGuest', 'admitGuest', 'denyGuest', 'setRecordingFlag', 'sendChat', 'sendReaction', 'setHandRaised'].map((k) => [k, vi.fn(async () => {})]),
    ),
    canInviteGuests: true,
  };
}

const blob = (s: string) => new Blob([s], { type: 'audio/webm' });

beforeEach(() => {
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  h.recorder.isRecording = true;
  h.recorder.stop = vi.fn(async () => ({
    audioBlob: blob('whole'),
    startedAt: '2026-12-08T10:00:00.000Z',
    durationSec: 1500,
    transcript: '',
    pieces: [
      { index: 0, startSec: 0, endSec: 600, blob: blob('a') },
      { index: 1, startSec: 600, endSec: 1200, blob: blob('b') },
      { index: 2, startSec: 1200, endSec: 1500, blob: blob('c') },
    ],
    piecesComplete: true,
  }));
  let release: (v: unknown) => void = () => undefined;
  h.pieces.mockImplementation((_pieces: unknown, opts: { onProgress: (d: number, t: number) => void }) => {
    h.progress = opts.onProgress;
    return new Promise((resolve) => { release = resolve; });
  });
  (h as unknown as { release: () => void }).release = () =>
    release({ transcript: '[0:00]\nSam: hi\n\n[part missing 10:00–20:00]\n\n[20:00]\nDana: bye', missing: 1, total: 3, firstError: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('CallOverlay: notes of a recorded meeting', () => {
  it('writes the transcript from the parts, with progress, and marks a missing part', async () => {
    setCall({ type: 'project', targetId: 'p1', label: 'Acme launch' });
    render(<CallOverlay />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop recording' })); });

    expect(h.pieces).toHaveBeenCalledTimes(1);
    expect((h.pieces.mock.calls[0] as unknown[])[0]).toHaveLength(3);
    expect(h.single).not.toHaveBeenCalled();

    await act(async () => { h.progress?.(2, 3); });
    expect(screen.getByRole('status').textContent).toBe('Writing the transcript… 2 of 3');

    await act(async () => { (h as unknown as { release: () => void }).release(); });
    await waitFor(() => expect((screen.getByLabelText('Transcript') as HTMLTextAreaElement).value).toContain('[part missing 10:00–20:00]'));
    expect(screen.getByText(/One part of the recording could not be written/)).toBeTruthy();
  });

  it('a project call saves its notes to the project chat', async () => {
    setCall({ type: 'project', targetId: 'p1', label: 'Acme launch', taskId: 't1' });
    render(<CallOverlay />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop recording' })); });
    await act(async () => { (h as unknown as { release: () => void }).release(); });
    h.insert.mockClear();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save to project chat' })); });
    await waitFor(() => expect(h.insert).toHaveBeenCalledTimes(1));
    const sent = (h.insert.mock.calls[0] as unknown as [{ projectId: string; taskId: string; body: string }])[0];
    expect(sent.projectId).toBe('p1');
    expect(sent.taskId).toBe('t1');
    const card = JSON.parse(sent.body);
    expect(card).toMatchObject({ _kind: 'meeting_notes', title: 'Acme launch', participants: ['Sam', 'Dana'], durationSec: 1500 });
    expect(card.transcript).toContain('Dana: bye');
  });

  it('a meeting with a lead saves its notes on the meeting', async () => {
    setCall({ type: 'meeting', targetId: 'm1', label: 'Intro with Priya Nair', roomName: 'crm:w:m1' });
    render(<CallOverlay />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop recording' })); });
    await act(async () => { (h as unknown as { release: () => void }).release(); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save to the meeting' })); });
    await waitFor(() => expect(h.saveMeeting).toHaveBeenCalledTimes(1));
    expect(h.saveMeeting.mock.calls[0]).toEqual(['m1', expect.objectContaining({ title: 'Intro with Priya Nair' })]);
  });

  it('a recording that could not be made in parts is written down as one file', async () => {
    setCall({ type: 'dm', targetId: 'dana', label: 'Dana' });
    h.recorder.stop = vi.fn(async () => ({ audioBlob: blob('whole'), startedAt: null, durationSec: 30, transcript: '', pieces: [], piecesComplete: false }));
    h.single.mockResolvedValue('Sam: short call');
    render(<CallOverlay />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop recording' })); });
    await waitFor(() => expect(h.single).toHaveBeenCalledTimes(1));
    expect(h.pieces).not.toHaveBeenCalled();
    // A one-to-one call has nowhere to keep notes: download only.
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
  });
});
