// When a lead calls back, the app rings too: a window anywhere in the app with
// who is calling, Answer and Decline, then the call itself (mute, hang up).
// The phone provider's browser library is replaced by a small fake here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

type Handler = (...args: unknown[]) => void;

const h = vi.hoisted(() => {
  class Emitter {
    handlers = new Map<string, Handler[]>();
    on(event: string, fn: Handler) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
      return this;
    }
    emit(event: string, ...args: unknown[]) {
      for (const fn of this.handlers.get(event) ?? []) fn(...args);
    }
  }
  class FakeCall extends Emitter {
    customParameters: Map<string, string>;
    accept = vi.fn(() => undefined);
    reject = vi.fn(() => this.emit('reject'));
    disconnect = vi.fn(() => this.emit('disconnect'));
    mute = vi.fn();
    constructor(params: Record<string, string>) {
      super();
      this.customParameters = new Map(Object.entries(params));
    }
  }
  class FakeDevice extends Emitter {
    static made: FakeDevice[] = [];
    token: string;
    options: Record<string, unknown>;
    register = vi.fn(async () => undefined);
    updateToken = vi.fn((t: string) => { this.token = t; });
    destroy = vi.fn();
    audio = { incoming: vi.fn() };
    constructor(token: string, options: Record<string, unknown>) {
      super();
      this.token = token;
      this.options = options;
      FakeDevice.made.push(this);
    }
  }
  return {
    FakeCall,
    FakeDevice,
    linePass: vi.fn(),
    calling: { mayCall: true, setup: { configured: true, ready: true, problem: null as string | null, numbers: { US: true, GB: true } } },
    organization: { organizationId: 'org-1' } as { organizationId: string } | null,
    busy: false,
    stopRing: vi.fn(),
    startRing: vi.fn(),
    stopFlash: vi.fn(),
    startFlash: vi.fn(),
  };
});

vi.mock('@twilio/voice-sdk', () => ({ Device: h.FakeDevice }));
vi.mock('@/services/voice/client', () => ({ linePass: h.linePass }));
vi.mock('@/hooks/useCalling', () => ({ useCalling: () => h.calling }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ organization: h.organization }) }));
vi.mock('@/services/calling/incomingAlert', () => ({ startIncomingRing: h.startRing, startTitleFlash: h.startFlash, RING_TOTAL_SECONDS: 30 }));
vi.mock('@/services/voice/device', async (load) => ({ ...(await load<typeof import('@/services/voice/device')>()), lineBusy: () => h.busy }));

import { CallBackRinger, GONE_GRACE_MS } from '@/components/crmHub/CallBackRinger';

const ELENA = { callId: 'call-1', who: 'Elena Rossi', from: '+1 (415) 555-0132' };

/** The app is open and listening. */
async function listening() {
  render(<CallBackRinger />);
  await waitFor(() => expect(h.FakeDevice.made).toHaveLength(1));
  const device = h.FakeDevice.made[0];
  await waitFor(() => expect(device.register).toHaveBeenCalled());
  return device;
}

/** A call-back rings this browser. */
function rings(device: InstanceType<typeof h.FakeDevice>, params: Record<string, string> = ELENA) {
  const call = new h.FakeCall(params);
  act(() => device.emit('incoming', call));
  return call;
}

beforeEach(() => {
  h.FakeDevice.made = [];
  h.linePass.mockReset().mockResolvedValue({ token: 'pass-1', seconds: 3600 });
  h.calling = { mayCall: true, setup: { configured: true, ready: true, problem: null, numbers: { US: true, GB: true } } };
  h.organization = { organizationId: 'org-1' };
  h.busy = false;
  h.startRing.mockReset().mockReturnValue(h.stopRing);
  h.stopRing.mockReset();
  h.startFlash.mockReset().mockReturnValue(h.stopFlash);
  h.stopFlash.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('waiting for call-backs', () => {
  it('waits with one line of its own, rings with the app\'s own ringtone, and lets go when the app closes', async () => {
    const view = render(<CallBackRinger />);
    await waitFor(() => expect(h.FakeDevice.made).toHaveLength(1));
    const device = h.FakeDevice.made[0];
    expect(h.linePass).toHaveBeenCalledWith('org-1');
    expect(device.token).toBe('pass-1');
    await waitFor(() => expect(device.register).toHaveBeenCalledTimes(1));
    // The library's own ringtone cannot play in a tab at the back; the app's own one is used.
    expect(device.audio.incoming).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    view.unmount();
    expect(device.destroy).toHaveBeenCalled();
  });

  it('asks for a fresh pass before the old one runs out', async () => {
    const device = await listening();
    h.linePass.mockResolvedValue({ token: 'pass-2', seconds: 3600 });
    act(() => device.emit('tokenWillExpire', device));
    await waitFor(() => expect(device.updateToken).toHaveBeenCalledWith('pass-2'));
  });

  it('does not wait for calls when the person may not call, or calling is not on', async () => {
    h.calling = { ...h.calling, mayCall: false };
    const first = render(<CallBackRinger />);
    h.calling = { mayCall: true, setup: { configured: true, ready: false, problem: null, numbers: { US: false, GB: false } } };
    first.rerender(<CallBackRinger />);
    await new Promise((r) => setTimeout(r, 20));
    expect(h.linePass).not.toHaveBeenCalled();
    expect(h.FakeDevice.made).toHaveLength(0);
  });

  it('shows nothing when the server gives no pass (a team that may not call)', async () => {
    h.linePass.mockRejectedValue(new Error('Calling is not switched on for this organisation.'));
    render(<CallBackRinger />);
    await waitFor(() => expect(h.linePass).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(h.FakeDevice.made).toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a call-back rings', () => {
  it('shows who is calling with Answer and Decline, rings, and flashes the tab', async () => {
    const device = await listening();
    rings(device);
    const box = screen.getByRole('alertdialog', { name: 'Call back from Elena Rossi' });
    expect(box.textContent).toContain('Elena Rossi');
    expect(box.textContent).toContain('+1 (415) 555-0132');
    expect(screen.getByRole('button', { name: 'Answer' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeTruthy();
    expect(h.startRing).toHaveBeenCalled();
    expect(h.startFlash).toHaveBeenCalledWith('Elena Rossi is calling…');
  });

  it('names the caller by their number when they are nobody\'s lead', async () => {
    const device = await listening();
    rings(device, { callId: 'call-2', who: '', from: '+44 20 7946 0958' });
    expect(screen.getByRole('alertdialog', { name: 'Call back from +44 20 7946 0958' })).toBeTruthy();
  });

  it('still shows the window when the browser will not play the ringtone', async () => {
    h.startRing.mockImplementation(() => { throw new Error('NotAllowedError: play() failed'); });
    const device = await listening();
    rings(device);
    expect(screen.getByRole('button', { name: 'Answer' })).toBeTruthy();
  });

  it('answers: the call, its clock, mute and hang up, then that it ended', async () => {
    const device = await listening();
    const call = rings(device);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    expect(call.accept).toHaveBeenCalled();
    expect(h.stopRing).toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('Connecting…');
    act(() => call.emit('accept', call));
    expect(screen.getByRole('status').textContent).toBe('00:00');
    expect(screen.getByText('Recording')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    expect(call.mute).toHaveBeenCalledWith(true);
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
    expect(call.disconnect).toHaveBeenCalled();
    expect(screen.getByText(/Call ended\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('says so in plain words when the microphone is refused', async () => {
    const device = await listening();
    const call = rings(device);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    act(() => call.emit('error', { code: 31208, message: 'Permission denied' }));
    expect(screen.getByRole('alert').textContent).toBe('Allow the microphone for this site in your browser, then call again.');
  });

  it('declines: this browser stops ringing, the others keep ringing', async () => {
    const device = await listening();
    const call = rings(device);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(call.reject).toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(h.stopRing).toHaveBeenCalled();
    expect(h.stopFlash).toHaveBeenCalled();
  });

  it('stops ringing when the caller hangs up or somebody else took it, and closes a moment later', async () => {
    const device = await listening();
    const call = rings(device);
    vi.useFakeTimers();
    act(() => call.emit('cancel'));
    expect(h.stopRing).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull();
    act(() => { vi.advanceTimersByTime(GONE_GRACE_MS + 10); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('keeps the window when the same call rings again with the next person on the list', async () => {
    const device = await listening();
    const first = rings(device);
    vi.useFakeTimers();
    act(() => first.emit('cancel'));
    act(() => { vi.advanceTimersByTime(GONE_GRACE_MS / 2); });
    const again = rings(device);
    act(() => { vi.advanceTimersByTime(GONE_GRACE_MS); });
    expect(screen.getByRole('alertdialog', { name: 'Call back from Elena Rossi' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    expect(again.accept).toHaveBeenCalled();
    expect(first.accept).not.toHaveBeenCalled();
  });

  it('turns away a second call while one is in progress, and any while a call is being placed', async () => {
    const device = await listening();
    const first = rings(device);
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    act(() => first.emit('accept', first));
    const second = rings(device, { callId: 'call-2', who: 'Harbour Dental', from: '+1 (415) 555-0177' });
    expect(second.reject).toHaveBeenCalled();
    expect(screen.queryByText('Harbour Dental')).toBeNull();

    cleanup();
    h.FakeDevice.made = [];
    h.busy = true;
    const other = await listening();
    const third = rings(other);
    expect(third.reject).toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
