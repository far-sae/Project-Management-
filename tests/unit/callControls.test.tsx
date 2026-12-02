// In-call controls and participant tiles: every control keeps its name, the
// end-call button is labelled on the call screen, and toggled states and the
// active speaker are marked.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('@/services/webrtc/mediaUtils', () => ({ isScreenShareSupported: () => true }));
vi.mock('@/services/webrtc/BackgroundProcessor', () => ({
  isBackgroundEffectSupported: () => true,
}));

import { CallControls } from '@/components/calling/CallControls';
import { ParticipantTile } from '@/components/calling/CallTiles';
import { ownBackground, rememberOwnBackground } from '@/services/livekit/callBackgrounds';
import type { CallPeerSnapshot } from '@/services/livekit/LiveKitCallService';

afterEach(cleanup);

beforeAll(() => {
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
});

function renderControls(overrides: Partial<React.ComponentProps<typeof CallControls>> = {}) {
  const props: React.ComponentProps<typeof CallControls> = {
    isMuted: false,
    isCameraOff: false,
    isScreenSharing: false,
    videoEffect: 'none',
    isApplyingEffect: false,
    mediaType: 'video',
    onToggleMute: vi.fn(),
    onToggleCamera: vi.fn(),
    onToggleScreenShare: vi.fn(),
    onChooseBackground: vi.fn(),
    onHangUp: vi.fn(),
    isRecording: false,
    onToggleRecording: vi.fn(),
    ...overrides,
  };
  render(<CallControls {...props} />);
  return props;
}

describe('Call controls', () => {
  it('offers mute, camera, backgrounds, share screen, record and a labelled End call', () => {
    const props = renderControls();
    expect(screen.getByRole('toolbar', { name: 'Call controls' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mute microphone' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn camera off' }));
    fireEvent.click(screen.getByRole('button', { name: 'Background effects' }));
    fireEvent.click(screen.getByRole('button', { name: 'Share screen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Record meeting' }));
    const end = screen.getByRole('button', { name: 'End call' });
    expect(end.textContent).toBe('End call');
    fireEvent.click(end);
    expect(props.onToggleMute).toHaveBeenCalledTimes(1);
    expect(props.onToggleCamera).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'Background' })).toBeTruthy();
    expect(props.onToggleScreenShare).toHaveBeenCalledTimes(1);
    expect(props.onToggleRecording).toHaveBeenCalledTimes(1);
    expect(props.onHangUp).toHaveBeenCalledTimes(1);
  });

  it('names each control by what pressing it will do once it is toggled', () => {
    renderControls({
      isMuted: true,
      isCameraOff: true,
      isScreenSharing: true,
      videoEffect: 'blur',
      isRecording: true,
    });
    expect(screen.getByRole('button', { name: 'Unmute microphone' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn camera on' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop screen sharing' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Stop recording' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('marks the background button while a blur or a picture is on', () => {
    renderControls();
    const plain = screen.getByRole('button', { name: 'Background effects' }).className;
    cleanup();
    renderControls({ videoEffect: 'blur' });
    const blurred = screen.getByRole('button', { name: 'Background effects' }).className;
    cleanup();
    renderControls({ videoEffect: 'image:sunset' });
    expect(blurred).not.toBe(plain);
    expect(screen.getByRole('button', { name: 'Background effects' }).className).toBe(blurred);
  });

  it('looks different when muted than when not', () => {
    renderControls();
    const live = screen.getByRole('button', { name: 'Mute microphone' }).className;
    cleanup();
    renderControls({ isMuted: true });
    const muted = screen.getByRole('button', { name: 'Unmute microphone' }).className;
    expect(muted).not.toBe(live);
  });

  it('keeps only mute, camera and a round End call in the small floating call', () => {
    renderControls({ compact: true });
    expect(screen.getByRole('button', { name: 'Mute microphone' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn camera off' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Background effects' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record meeting' })).toBeNull();
    expect(screen.getByRole('button', { name: 'End call' }).textContent).toBe('');
  });

  it('has no camera or blur button on a voice call', () => {
    renderControls({ mediaType: 'audio' });
    expect(screen.queryByRole('button', { name: /camera/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /background/i })).toBeNull();
  });

  it('hides Share screen when it is not allowed (guests)', () => {
    renderControls({ allowScreenShare: false });
    expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
  });
});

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

describe('Call controls — background', () => {
  it('shows no effect, blur and the ready-made pictures, and marks the one in use', () => {
    renderControls({ videoEffect: 'image:sunset' });
    fireEvent.click(screen.getByRole('button', { name: 'Background effects' }));
    const panel = screen.getByRole('dialog', { name: 'Background' });
    for (const name of ['No effect', 'Blur', 'Soft blue', 'Sunset', 'Green hills', 'Grey studio', 'Night lights', 'Warm sand']) {
      expect(within(panel).getByRole('button', { name })).toBeTruthy();
    }
    expect(within(panel).getByLabelText('Your own picture')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Sunset' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(panel).getByRole('button', { name: 'Blur' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('gives the choice and closes', () => {
    const onChooseBackground = vi.fn();
    renderControls({ onChooseBackground });
    fireEvent.click(screen.getByRole('button', { name: 'Background effects' }));
    fireEvent.click(screen.getByRole('button', { name: 'Night lights' }));
    expect(onChooseBackground).toHaveBeenCalledWith('image:night');
    expect(screen.queryByRole('dialog', { name: 'Background' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Background effects' }));
    fireEvent.click(screen.getByRole('button', { name: 'Blur' }));
    expect(onChooseBackground).toHaveBeenLastCalledWith('blur');
  });

  it('takes a picture of your own, kept in the browser', async () => {
    rememberOwnBackground(null);
    const onChooseBackground = vi.fn();
    renderControls({ onChooseBackground });
    fireEvent.click(screen.getByRole('button', { name: 'Background effects' }));
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'garden.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Your own picture'), { target: { files: [file] } });
    await waitFor(() => expect(onChooseBackground).toHaveBeenCalledWith('image:own'));
    expect(ownBackground()).toMatch(/^data:image\/png;base64,/);
    rememberOwnBackground(null);
  });

  it('refuses a file that is not a picture', () => {
    const onChooseBackground = vi.fn();
    renderControls({ onChooseBackground });
    fireEvent.click(screen.getByRole('button', { name: 'Background effects' }));
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('Your own picture'), { target: { files: [file] } });
    expect(screen.getByRole('alert').textContent).toBe('Choose a picture (JPG, PNG or WebP) smaller than 8 MB.');
    expect(onChooseBackground).not.toHaveBeenCalled();
  });
});

describe('Call controls — raise hand and reactions', () => {
  it('raises the hand, and says "Lower hand" once it is up', () => {
    const onToggleHand = vi.fn();
    renderControls({ onToggleHand });
    const button = screen.getByRole('button', { name: 'Raise hand' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(onToggleHand).toHaveBeenCalledTimes(1);
    cleanup();
    renderControls({ onToggleHand, isHandRaised: true });
    expect(screen.getByRole('button', { name: 'Lower hand' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('opens the reactions, sends the one that is picked and closes them again', () => {
    const onReaction = vi.fn();
    renderControls({ onReaction });
    expect(screen.queryByRole('group', { name: 'Reactions' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reactions' }));
    const row = screen.getByRole('group', { name: 'Reactions' });
    expect(row.querySelectorAll('button')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'React with 👏' }));
    expect(onReaction).toHaveBeenCalledWith('👏');
    expect(screen.queryByRole('group', { name: 'Reactions' })).toBeNull();
  });

  it('has neither where they are not given, nor in the small floating call', () => {
    renderControls();
    expect(screen.queryByRole('button', { name: 'Raise hand' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reactions' })).toBeNull();
    cleanup();
    renderControls({ compact: true, onToggleHand: vi.fn(), onReaction: vi.fn() });
    expect(screen.queryByRole('button', { name: 'Raise hand' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reactions' })).toBeNull();
  });
});

describe('Participant tile', () => {
  it('shows the name, and marks a muted microphone', () => {
    render(<ParticipantTile snap={peer({ userId: 'a', displayName: 'Alice', isMicMuted: true })} />);
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByLabelText('Alice is muted')).toBeTruthy();
    expect(screen.getByLabelText("Alice's camera is off")).toBeTruthy();
  });

  it('rings the person who is speaking', () => {
    render(<ParticipantTile snap={peer({ userId: 'a', displayName: 'Alice', isSpeaking: true })} />);
    expect(screen.getByTestId('speaking-ring')).toBeTruthy();
  });

  it('shows no ring when they are quiet, for yourself, or when rings are off', () => {
    const { rerender } = render(<ParticipantTile snap={peer({ userId: 'a', displayName: 'Alice' })} />);
    expect(screen.queryByTestId('speaking-ring')).toBeNull();
    rerender(
      <ParticipantTile snap={peer({ userId: 'me', displayName: 'Me', isSpeaking: true, isLocal: true })} />,
    );
    expect(screen.queryByTestId('speaking-ring')).toBeNull();
    rerender(
      <ParticipantTile
        snap={peer({ userId: 'a', displayName: 'Alice', isSpeaking: true })}
        showSpeakingRing={false}
      />,
    );
    expect(screen.queryByTestId('speaking-ring')).toBeNull();
  });

  it('labels guests and people who are sharing their screen', () => {
    render(
      <ParticipantTile
        snap={peer({ userId: 'g', displayName: 'Gina', role: 'guest', isScreenSharing: true })}
      />,
    );
    expect(screen.getByText('Guest')).toBeTruthy();
    expect(screen.getByText('Sharing')).toBeTruthy();
  });
});
