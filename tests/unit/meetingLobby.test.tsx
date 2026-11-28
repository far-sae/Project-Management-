// The check before joining a meeting: see your camera, choose microphone and
// camera on or off, then join. Nothing reaches the meeting before "Join now".
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MeetingLobby } from '@/components/calling/MeetingLobby';

interface FakeTrack { kind: string; enabled: boolean; stop: ReturnType<typeof vi.fn> }
const track = (kind: string): FakeTrack => ({ kind, enabled: true, stop: vi.fn() });
const streamOf = (tracks: FakeTrack[]) => ({
  getTracks: () => tracks, getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'), getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
});

const getUserMedia = vi.fn();
const onJoin = vi.fn();
const onCancel = vi.fn();
const PROJECT = { type: 'project' as const, targetId: 'p1', label: 'Harbour Dental website' };
let audio: FakeTrack;
let video: FakeTrack;

const show = (mediaType: 'audio' | 'video' = 'video') =>
  render(<MeetingLobby lobby={{ context: PROJECT, mediaType }} onJoin={onJoin} onCancel={onCancel} />);
/** The check is ready once the browser has answered the question about camera and microphone. */
const ready = async () => { await waitFor(() => expect(screen.getByRole('dialog', { name: 'Check before joining' }).getAttribute('aria-busy')).toBe('false')); };

beforeEach(() => {
  for (const fn of [getUserMedia, onJoin, onCancel]) fn.mockReset();
  audio = track('audio');
  video = track('video');
  getUserMedia.mockImplementation(async (wanted: { video?: boolean }) => streamOf(wanted.video ? [audio, video] : [audio]));
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
});
afterEach(cleanup);

describe('the check before joining a meeting', () => {
  it('says which meeting it is, and looks at the camera and microphone', async () => {
    show();
    await ready();
    expect(screen.getByRole('heading', { name: 'Ready to join?' })).toBeTruthy();
    expect(screen.getByText('Harbour Dental website')).toBeTruthy();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true, video: true });
  });

  it('joins with microphone and camera on when nothing was changed, and lets go of the camera first', async () => {
    show();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    expect(onJoin).toHaveBeenCalledWith({ micOn: true, camOn: true });
    // The preview must not hold the camera when the call asks for it.
    expect(video.stop).toHaveBeenCalled();
    expect(audio.stop).toHaveBeenCalled();
    expect(video.stop.mock.invocationCallOrder[0]).toBeLessThan(onJoin.mock.invocationCallOrder[0]);
  });

  it('joins with what was switched off', async () => {
    show();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Mute microphone' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn camera off' }));
    expect(audio.enabled).toBe(false);
    expect(video.enabled).toBe(false);
    expect(screen.getByText('Camera off')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unmute microphone' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    expect(onJoin).toHaveBeenCalledWith({ micOn: false, camOn: false });
  });

  it('can be left without joining, and lets go of the camera', async () => {
    show();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onJoin).not.toHaveBeenCalled();
    expect(video.stop).toHaveBeenCalled();
  });

  it('is left with the Escape key', async () => {
    show();
    await ready();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('still lets somebody join when the browser gives no camera or microphone', async () => {
    getUserMedia.mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
    show();
    await ready();
    expect(screen.getByText(/did not give this page your camera or microphone/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/NotAllowedError|Permission denied/);
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    expect(onJoin).toHaveBeenCalledWith({ micOn: true, camOn: true });
  });

  it('falls back to the microphone alone when there is no camera', async () => {
    getUserMedia.mockImplementation(async (wanted: { video?: boolean }) => {
      if (wanted.video) throw new DOMException('No camera', 'NotFoundError');
      return streamOf([audio]);
    });
    show();
    await ready();
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: true });
    expect(screen.getByText('Camera off')).toBeTruthy();
    // The camera button says it is off, and the meeting is joined without it: no error about a camera that is not there.
    expect(screen.getByRole('button', { name: 'Turn camera on' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    expect(onJoin).toHaveBeenCalledWith({ micOn: true, camOn: false });
  });

  it('asks for the microphone only, and has no camera button, in a meeting without video', async () => {
    show('audio');
    await ready();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(screen.queryByRole('button', { name: /camera/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    expect(onJoin).toHaveBeenCalledWith({ micOn: true, camOn: false });
  });

  it('lets go of the camera when it goes away for any other reason', async () => {
    const view = show();
    await ready();
    view.unmount();
    expect(video.stop).toHaveBeenCalled();
  });
});
