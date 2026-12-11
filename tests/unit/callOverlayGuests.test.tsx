import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { CallPeerSnapshot } from '@/services/livekit/LiveKitCallService';
import { INITIAL_CALL_STATE, type CallState } from '@/services/webrtc/types';

const h = vi.hoisted(() => ({
  call: null as unknown as {
    state: CallState;
    actions: Record<string, ReturnType<typeof vi.fn>>;
    canInviteGuests: boolean;
  },
  pipWindow: null as Window | null,
  recorder: {
    isRecording: false,
    liveTranscript: '',
    speechRecognitionAvailable: false,
    error: null,
    lastRecording: null,
    start: null as unknown as ReturnType<typeof vi.fn>,
    stop: null as unknown as ReturnType<typeof vi.fn>,
    reset: null as unknown as ReturnType<typeof vi.fn>,
  },
}));

vi.mock('@/hooks/useCall', () => ({ useCall: () => h.call }));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'me', displayName: 'Me', organizationId: 'org' } }),
}));
vi.mock('@/services/webrtc/BackgroundProcessor', () => ({
  isBackgroundEffectSupported: () => false,
}));
vi.mock('@/hooks/useMeetingRecorder', () => ({ useMeetingRecorder: () => h.recorder }));
vi.mock('@/hooks/usePipWindow', () => ({
  usePipWindow: () => ({
    pipWindow: h.pipWindow,
    support: 'none',
    openPip: vi.fn(),
    closePip: vi.fn(),
    recheck: vi.fn(),
  }),
}));
vi.mock('@/services/supabase/storage', () => ({ uploadFileWithProgress: vi.fn() }));
vi.mock('@/services/supabase/database', () => ({ insertProjectChatMessage: vi.fn() }));
vi.mock('@/services/ai/transcribeRecording', () => ({ MAX_TRANSCRIBE_BYTES: 25 * 1024 * 1024, transcribeRecording: vi.fn(), transcribeMeetingPieces: vi.fn() }));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
    warning: vi.fn(),
  }),
}));

import { CallOverlay } from '@/components/calling/CallOverlay';

function peer(p: Partial<CallPeerSnapshot> & { userId: string }): CallPeerSnapshot {
  return {
    displayName: p.userId,
    audioStream: null,
    videoStream: null,
    isMicMuted: false,
    isCameraOff: true,
    isScreenSharing: false,
    isSpeaking: false,
    isLocal: false,
    role: 'member',
    isWaiting: false,
    isRecording: false,
    ...p,
  };
}

const me = peer({ userId: 'me', displayName: 'Me', isLocal: true });
const alice = peer({ userId: 'alice', displayName: 'Alice' });
const waitingGina = peer({
  userId: 'guest:1',
  displayName: 'Gina',
  role: 'guest',
  isWaiting: true,
});

function setCall(state: Partial<CallState>, canInviteGuests = true) {
  h.call = {
    state: {
      ...INITIAL_CALL_STATE,
      status: 'connected',
      direction: 'outgoing',
      roomName: 'project:p1',
      context: { type: 'project', targetId: 'p1', label: 'Acme' },
      ...state,
    },
    actions: {
      startCall: vi.fn(),
      startMeeting: vi.fn(),
      acceptCall: vi.fn(),
      rejectCall: vi.fn(),
      hangUp: vi.fn(),
      toggleMute: vi.fn(),
      toggleCamera: vi.fn(),
      toggleScreenShare: vi.fn(async () => {}),
      setVideoEffect: vi.fn(async () => {}),
      inviteGuest: vi.fn(async () => {}),
      admitGuest: vi.fn(async () => {}),
      denyGuest: vi.fn(async () => {}),
      setRecordingFlag: vi.fn(async () => {}),
      sendChat: vi.fn(async () => true),
      sendReaction: vi.fn(async () => {}),
      setHandRaised: vi.fn(async () => {}),
    },
    canInviteGuests,
  };
}

beforeEach(() => {
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  h.pipWindow = null;
  h.recorder.isRecording = false;
  h.recorder.start = vi.fn(async () => ({ outcome: 'started' }));
  h.recorder.stop = vi.fn(async () => null);
  h.recorder.reset = vi.fn();
});
afterEach(cleanup);

describe('CallOverlay — guests', () => {
  it('shows an admit banner for a waiting guest and admits on click', async () => {
    setCall({ participants: [me, alice, waitingGina] });
    render(<CallOverlay />);
    expect(screen.getByText('Gina (guest) wants to join')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Admit' }));
    });
    expect(h.call.actions.admitGuest).toHaveBeenCalledWith('guest:1');
  });

  it('denies a waiting guest on Deny', async () => {
    setCall({ participants: [me, alice, waitingGina] });
    render(<CallOverlay />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    });
    expect(h.call.actions.denyGuest).toHaveBeenCalledWith('guest:1');
  });

  it('disables Admit and Deny while the request runs', async () => {
    let finish: () => void = () => {};
    setCall({ participants: [me, alice, waitingGina] });
    h.call.actions.admitGuest = vi.fn(
      () => new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    render(<CallOverlay />);
    const admit = screen.getByRole('button', { name: 'Admit' }) as HTMLButtonElement;
    const deny = screen.getByRole('button', { name: 'Deny' }) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(admit);
    });
    expect(admit.disabled).toBe(true);
    expect(deny.disabled).toBe(true);
    await act(async () => {
      finish();
    });
  });

  it('does not render a waiting guest as a tile or count them', () => {
    setCall({ participants: [me, alice, waitingGina] });
    render(<CallOverlay />);
    expect(screen.queryByText('Gina')).toBeNull();
    expect(screen.getByText(/· 2 people/)).toBeTruthy();
  });

  it('labels an admitted guest tile with a "Guest" chip', () => {
    const gina = { ...waitingGina, isWaiting: false };
    setCall({ participants: [me, alice, gina] });
    render(<CallOverlay />);
    expect(screen.getByText('Gina')).toBeTruthy();
    expect(screen.getByText('Guest')).toBeTruthy();
    expect(screen.getByText(/· 3 people/)).toBeTruthy();
  });

  it('shows the Recording badge when a remote participant is recording', () => {
    setCall({ participants: [me, { ...alice, isRecording: true }] });
    render(<CallOverlay />);
    expect(screen.getByText('Recording')).toBeTruthy();
  });

  it('shows no Recording badge when nobody is recording', () => {
    setCall({ participants: [me, alice] });
    render(<CallOverlay />);
    expect(screen.queryByText('Recording')).toBeNull();
  });

  it('shows the Recording badge in the minimized box too', () => {
    setCall({ participants: [me, { ...alice, isRecording: true }] });
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: 'Minimize call' }));
    expect(screen.getByText('Recording')).toBeTruthy();
  });

  it('Invite guest calls actions.inviteGuest', async () => {
    setCall({ participants: [me, alice] });
    render(<CallOverlay />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Invite guest' }));
    });
    expect(h.call.actions.inviteGuest).toHaveBeenCalled();
  });

  it('hides Invite guest for view-only users', () => {
    setCall({ participants: [me, alice] }, false);
    render(<CallOverlay />);
    expect(screen.queryByRole('button', { name: 'Invite guest' })).toBeNull();
  });

  it('outgoing ring screen offers Invite guest and the admit banner', () => {
    setCall({
      status: 'ringing',
      participants: [me, waitingGina],
      remoteParticipant: { userId: 'p1', displayName: 'Acme' },
      remoteParticipants: [
        { userId: 'a', displayName: 'A' },
        { userId: 'b', displayName: 'B' },
      ],
    });
    render(<CallOverlay />);
    expect(screen.getByRole('button', { name: 'Invite guest' })).toBeTruthy();
    expect(screen.getByText('Gina (guest) wants to join')).toBeTruthy();
  });

  it('shows the admit prompt in the floating mini window too', async () => {
    h.pipWindow = window; // portal renders into this document's body
    setCall({ participants: [me, alice, waitingGina] });
    render(<CallOverlay />);
    expect(screen.getAllByText('Gina (guest) wants to join')).toHaveLength(2);
    const admits = screen.getAllByRole('button', { name: 'Admit' });
    await act(async () => {
      fireEvent.click(admits[admits.length - 1]);
    });
    expect(h.call.actions.admitGuest).toHaveBeenCalledWith('guest:1');
  });

  it('keeps the mini window free of admit prompts for view-only users', () => {
    h.pipWindow = window;
    setCall({ participants: [me, alice, waitingGina] }, false);
    render(<CallOverlay />);
    expect(screen.queryByText('Gina (guest) wants to join')).toBeNull();
  });

  it('flags the recording to the room when the member starts recording', async () => {
    setCall({ participants: [me, alice] });
    render(<CallOverlay />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Record meeting' }));
    });
    expect(h.call.actions.setRecordingFlag).toHaveBeenCalledWith(true);
  });
});

describe('CallOverlay grid with 3 or more people', () => {
  const bob = peer({ userId: 'bob', displayName: 'Bob' });
  let restore: () => void = () => undefined;
  beforeEach(() => {
    const proto = HTMLElement.prototype;
    const w = Object.getOwnPropertyDescriptor(proto, 'clientWidth');
    const hgt = Object.getOwnPropertyDescriptor(proto, 'clientHeight');
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 1280 });
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 520 });
    restore = () => {
      if (w) Object.defineProperty(proto, 'clientWidth', w);
      if (hgt) Object.defineProperty(proto, 'clientHeight', hgt);
    };
  });
  afterEach(() => restore());

  it('shows 3 people as 3 tiles side by side, with no empty fourth place', () => {
    setCall({ participants: [me, alice, bob] });
    render(<CallOverlay />);
    const grid = screen.getByTestId('call-grid');
    expect(grid.getAttribute('data-cols')).toBe('3');
    const rows = Array.from(grid.children);
    expect(rows.map((r) => r.children.length)).toEqual([3]);
    const tile = rows[0].children[0] as HTMLElement;
    const w = parseInt(tile.style.width, 10);
    const h = parseInt(tile.style.height, 10);
    // Three tiles and the gaps fit across the stage, and one row fits its height.
    expect(w * 3 + 24).toBeLessThanOrEqual(1280);
    expect(h).toBeLessThanOrEqual(520);
    expect(screen.getByText('Bob')).toBeTruthy();
  });
});

describe('CallOverlay — the people of the call', () => {
  it('says how many are in the call, and opens the list of them', () => {
    setCall({ participants: [me, alice, waitingGina] });
    render(<CallOverlay />);
    // The guest who is waiting is not in the call, so is not counted with the people.
    const button = screen.getByRole('button', { name: 'People in the call, 2, 1 waiting' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('complementary', { name: 'People in the call' })).toBeNull();
    fireEvent.click(button);
    const panel = screen.getByRole('complementary', { name: 'People in the call' });
    expect(within(panel).getByRole('listitem', { name: 'Me (you)' })).toBeTruthy();
    expect(within(panel).getByRole('listitem', { name: 'Alice' })).toBeTruthy();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(panel).getByRole('button', { name: 'Close the list of people' }));
    expect(screen.queryByRole('complementary', { name: 'People in the call' })).toBeNull();
  });

  it('lets a waiting guest in from the list', async () => {
    setCall({ participants: [me, alice, waitingGina] });
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: /^People in the call/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Admit Gina' }));
    });
    expect(h.call.actions.admitGuest).toHaveBeenCalledWith('guest:1');
  });

  it('does not tell a viewer that somebody is waiting, or offer them a link', () => {
    setCall({ participants: [me, alice, waitingGina] }, false);
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: 'People in the call, 2' }));
    const panel = screen.getByRole('complementary', { name: 'People in the call' });
    expect(within(panel).queryByText(/Waiting to join/)).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Copy a link to invite a guest' })).toBeNull();
  });
});

describe('CallOverlay — the check before joining', () => {
  const lobby = { context: { type: 'project' as const, targetId: 'p1', label: 'Acme' }, mediaType: 'video' as const };

  it('shows the check for a meeting somebody asked to join, and joins with what was chosen', async () => {
    setCall({ status: 'idle', roomName: null, context: null });
    const closeLobby = vi.fn();
    Object.assign(h.call, { lobby });
    Object.assign(h.call.actions, { closeLobby });
    render(<CallOverlay />);
    const check = screen.getByRole('dialog', { name: 'Check before joining' });
    expect(within(check).getByText('Acme')).toBeTruthy();
    fireEvent.click(within(check).getByRole('button', { name: 'Mute microphone' }));
    fireEvent.click(within(check).getByRole('button', { name: 'Join now' }));
    expect(h.call.actions.startMeeting).toHaveBeenCalledWith(lobby.context, 'video', { micOn: false, camOn: true });
  });

  it('closes the check without joining', () => {
    setCall({ status: 'idle', roomName: null, context: null });
    const closeLobby = vi.fn();
    Object.assign(h.call, { lobby });
    Object.assign(h.call.actions, { closeLobby });
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(closeLobby).toHaveBeenCalledTimes(1);
    expect(h.call.actions.startMeeting).not.toHaveBeenCalled();
  });

  it('shows nothing when no call is on and nobody asked to join', () => {
    setCall({ status: 'idle', roomName: null, context: null });
    render(<CallOverlay />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('CallOverlay — chat, raised hands and reactions', () => {
  const from = (id: string, text: string, mine = false) => ({ id, fromId: mine ? 'me' : 'alice', fromName: mine ? 'Me' : 'Alice', text, at: 1, mine });

  it('says on the Chat button how much others wrote while it was shut, and opens the chat', () => {
    setCall({ participants: [me, alice] });
    Object.assign(h.call, { chat: [from('1', 'Hello'), from('2', 'Are you there?'), from('3', 'Yes', true)] });
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: 'Chat, 2 new' }));
    const panel = screen.getByRole('complementary', { name: 'Chat of the call' });
    expect(within(panel).getByText('Are you there?')).toBeTruthy();
    // Open, it has nothing new.
    expect(screen.getByRole('button', { name: 'Chat' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('sends what is written in the chat', async () => {
    setCall({ participants: [me, alice] });
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
    fireEvent.change(screen.getByLabelText('Message to everybody in the call'), { target: { value: 'Hello all' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    });
    expect(h.call.actions.sendChat).toHaveBeenCalledWith('Hello all');
  });

  it('shows one panel at a time: the chat takes the place of the people', () => {
    setCall({ participants: [me, alice] });
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: /^People in the call/ }));
    expect(screen.getByRole('complementary', { name: 'People in the call' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
    expect(screen.queryByRole('complementary', { name: 'People in the call' })).toBeNull();
    expect(screen.getByRole('complementary', { name: 'Chat of the call' })).toBeTruthy();
  });

  it('raises and lowers my hand from the controls', () => {
    setCall({ participants: [me, alice] });
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: 'Raise hand' }));
    expect(h.call.actions.setHandRaised).toHaveBeenCalledWith(true);
    cleanup();
    setCall({ participants: [me, alice] });
    Object.assign(h.call, { hands: ['me'] });
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: 'Lower hand' }));
    expect(h.call.actions.setHandRaised).toHaveBeenCalledWith(false);
  });

  it('says who has a hand raised, in sight on the call screen', () => {
    setCall({ participants: [me, alice] });
    Object.assign(h.call, { hands: ['alice'] });
    render(<CallOverlay />);
    expect(screen.getByText('Alice has a hand raised')).toBeTruthy();
    cleanup();
    setCall({ participants: [me, alice] });
    Object.assign(h.call, { hands: ['me', 'alice'] });
    render(<CallOverlay />);
    expect(screen.getByText('You, Alice have a hand raised')).toBeTruthy();
  });

  it('sends a reaction, and shows the ones that are on screen', () => {
    setCall({ participants: [me, alice] });
    Object.assign(h.call, { reactions: [{ id: 'r1', fromId: 'alice', fromName: 'Alice', emoji: '👏', at: 1 }] });
    render(<CallOverlay />);
    expect(within(screen.getByRole('list', { name: 'Reactions' })).getByRole('listitem').textContent).toContain('Alice');
    fireEvent.click(screen.getByRole('button', { name: 'Reactions' }));
    fireEvent.click(screen.getByRole('button', { name: 'React with 👍' }));
    expect(h.call.actions.sendReaction).toHaveBeenCalledWith('👍');
  });
});

describe('CallOverlay — a link for the team', () => {
  it('copies the project’s meeting link from the list of people', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    setCall({ participants: [me, alice] });
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: /^People in the call/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy a link for the team' }));
    });
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/project/p1?meeting=1`);
  });

  it('offers no team link in a 1:1 call', () => {
    setCall({ participants: [me, alice], roomName: 'dm:a__b', context: { type: 'dm', targetId: 'alice', label: 'Alice' } });
    render(<CallOverlay />);
    fireEvent.click(screen.getByRole('button', { name: /^People in the call/ }));
    expect(screen.queryByRole('button', { name: 'Copy a link for the team' })).toBeNull();
  });
});
