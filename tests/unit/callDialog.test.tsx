// The Call window on a lead or company: it rings the number from the browser,
// shows the call while it runs, and asks how it went afterwards.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NO_REASON_DETAIL, type VoiceSetup } from '../../api/_voice/shared/types';
import { setInternalsVisible } from '@/lib/publicError';
import { setCanTopUp } from '@/lib/outOfCredits';
import { MemoryRouter } from 'react-router-dom';
import { OUT_OF_CREDITS_MESSAGE } from '../../api/_credits/shared/actions';

const h = vi.hoisted(() => ({
  startCall: vi.fn(),
  endCall: vi.fn(),
  callResult: vi.fn(),
  openLine: vi.fn(),
  line: { hangUp: vi.fn(), mute: vi.fn(), press: vi.fn() },
  tell: null as null | ((event: 'ringing' | 'answered' | 'ended', problem?: string) => void),
}));

vi.mock('@/services/voice/client', () => ({
  startCall: h.startCall,
  endCall: h.endCall,
  callResult: h.callResult,
  errorSentence: (e: unknown) => (e instanceof Error && e.message ? e.message : 'The request could not be completed. Please try again.'),
}));
vi.mock('@/services/voice/device', () => ({ openLine: h.openLine }));

import { CallDialog, RESULT_TRIES, RESULT_WAIT_MS } from '@/components/crmHub/CallDialog';

const READY: VoiceSetup = { configured: true, ready: true, problem: null, numbers: { US: true, GB: true } };
const LEAD = '0d000000-0000-4000-8000-000000000001';

const show = (over: Partial<React.ComponentProps<typeof CallDialog>> = {}) => {
  const onOpenChange = vi.fn();
  const onLogged = vi.fn();
  render(
    <CallDialog open onOpenChange={onOpenChange} name="Elena Rossi" phone="07700 900123" target={{ contactId: LEAD }} setup={READY} onLogged={onLogged} {...over} />,
  );
  return { onOpenChange, onLogged };
};

const callButton = () => screen.getByRole('button', { name: 'Call' });

beforeEach(() => {
  h.startCall.mockReset().mockResolvedValue({ id: 'call-1', to: '+447700900123', display: '+44 7700 900123', country: 'GB', token: 'tok' });
  h.endCall.mockReset().mockResolvedValue(undefined);
  h.callResult.mockReset().mockResolvedValue({ final: false, status: 'ringing', sentence: null, detail: null });
  h.line.hangUp.mockReset().mockImplementation(() => h.tell?.('ended'));
  h.line.mute.mockReset();
  h.line.press.mockReset();
  h.openLine.mockReset().mockImplementation(async (_token: string, _id: string, on: typeof h.tell) => {
    h.tell = on;
    return h.line;
  });
});
afterEach(cleanup);

describe('call window', () => {
  it('shows the number it will ring and that the call is recorded', () => {
    show();
    expect(screen.getByRole('heading', { name: 'Call Elena Rossi' })).toBeTruthy();
    expect((screen.getByLabelText('Number') as HTMLInputElement).value).toBe('07700 900123');
    expect(screen.getByText('Rings +44 7700 900123, United Kingdom.')).toBeTruthy();
    expect(screen.getByText(/This call is recorded/)).toBeTruthy();
    expect(callButton().hasAttribute('disabled')).toBe(false);
  });

  it('places the call, follows it, and saves how it went to the timeline', async () => {
    const { onOpenChange, onLogged } = show();
    fireEvent.click(callButton());
    await waitFor(() => expect(h.openLine).toHaveBeenCalled());
    expect(h.startCall).toHaveBeenCalledWith({ contactId: LEAD, to: '+447700900123', country: 'GB' });
    expect(h.openLine.mock.calls[0].slice(0, 2)).toEqual(['tok', 'call-1']);
    // The line is told which country is rung, so the right ringing tone is played while it rings.
    expect(h.openLine.mock.calls[0][3]).toBe(h.startCall.mock.results[0] ? (await h.startCall.mock.results[0].value).country : undefined);

    act(() => h.tell?.('ringing'));
    expect(screen.getByRole('status').textContent).toBe('Ringing…');
    act(() => h.tell?.('answered'));
    expect(screen.getByRole('status').textContent).toBe('00:00');
    expect(screen.getByText('Recording')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    expect(h.line.mute).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Keypad' }));
    fireEvent.click(screen.getByRole('button', { name: 'Press 1' }));
    expect(h.line.press).toHaveBeenCalledWith('1');

    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
    expect(h.line.hangUp).toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain('Call ended.');

    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Send the quote on Friday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to timeline' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(h.endCall).toHaveBeenCalledTimes(1);
    expect(h.endCall).toHaveBeenCalledWith('call-1', expect.objectContaining({ outcome: 'connected', note: 'Send the quote on Friday', answered: true }));
    expect(onLogged).toHaveBeenCalled();
  });

  it('says so when nobody answered', async () => {
    show();
    fireEvent.click(callButton());
    await waitFor(() => expect(h.openLine).toHaveBeenCalled());
    act(() => h.tell?.('ringing'));
    act(() => h.tell?.('ended'));
    expect(screen.getByRole('status').textContent).toBe('The call was not answered.');
    fireEvent.click(screen.getByRole('button', { name: 'Save to timeline' }));
    await waitFor(() => expect(h.endCall).toHaveBeenCalledWith('call-1', expect.objectContaining({ outcome: 'no_answer', answered: false, seconds: 0 })));
  });

  it('cannot be closed by accident while a call is running', async () => {
    const { onOpenChange } = show();
    fireEvent.click(callButton());
    await waitFor(() => expect(h.openLine).toHaveBeenCalled());
    act(() => h.tell?.('answered'));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(h.line.hangUp).not.toHaveBeenCalled();
  });

  it('still logs the call when the window is closed without saving', async () => {
    const { onOpenChange } = show();
    fireEvent.click(callButton());
    await waitFor(() => expect(h.openLine).toHaveBeenCalled());
    act(() => h.tell?.('ended'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(h.endCall).toHaveBeenCalledWith('call-1', { seconds: 0, answered: false }));
  });

  it('hangs up even when pressed before the line is open', async () => {
    let release: (v: unknown) => void = () => undefined;
    h.startCall.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    show();
    fireEvent.click(callButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Hang up' }));
    await act(async () => { release({ id: 'call-1', to: '+447700900123', display: '+44 7700 900123', country: 'GB', token: 'tok' }); });
    expect(h.openLine).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('The call was not answered.');
  });

  it('will not ring a number it must not, and says why', () => {
    show({ phone: '+33 1 42 68 53 00' });
    expect(screen.getByText('Calls can go to United States and United Kingdom numbers only.')).toBeTruthy();
    expect(callButton().hasAttribute('disabled')).toBe(true);
  });

  it('asks for the country when the number does not show it', () => {
    show({ phone: '555 0132' });
    expect(screen.getByText('Choose the country of this number, or write it with +1 or +44.')).toBeTruthy();
    expect(screen.getByLabelText('Country')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Number'), { target: { value: '+1 415 555 0132' } });
    expect(screen.getByText('Rings +1 (415) 555-0132, United States.')).toBeTruthy();
    expect(screen.queryByLabelText('Country')).toBeNull();
  });

  it('shows what is missing while calling is not set up, with the phone app as a way out', () => {
    const problem = "Calling is not set up yet: TWILIO_AUTH_TOKEN is missing in Vercel's environment variables.";
    show({ setup: { configured: true, ready: false, problem, numbers: { US: false, GB: false } } });
    expect(screen.getByRole('alert').textContent).toContain(problem);
    expect(screen.getByRole('link', { name: 'Use my phone app instead' }).getAttribute('href')).toBe('tel:07700 900123');
    expect(callButton().hasAttribute('disabled')).toBe(true);
  });

  it('says when the team has no number to call that country from, and where to buy one', () => {
    show({ setup: { ...READY, numbers: { US: true, GB: false } } });
    expect(screen.getByRole('alert').textContent).toContain('Your team has no United Kingdom number yet. Buy one in Calls → Phone numbers.');
    expect(callButton().hasAttribute('disabled')).toBe(true);
    // No button to buy one unless the page can open the phone numbers.
    expect(screen.queryByRole('button', { name: 'Buy a number' })).toBeNull();
  });

  it('opens the phone numbers from the call window when the page can', () => {
    const onBuyNumber = vi.fn();
    show({ setup: { ...READY, numbers: { US: true, GB: false } }, onBuyNumber });
    fireEvent.click(screen.getByRole('button', { name: 'Buy a number' }));
    expect(onBuyNumber).toHaveBeenCalledTimes(1);
  });

  it("says when the team's number of that country is paused, with a way to top up", () => {
    setCanTopUp(true);
    render(
      <MemoryRouter>
        <CallDialog open onOpenChange={vi.fn()} name="Elena Rossi" phone="07700 900123" target={{ contactId: LEAD }} setup={{ ...READY, numbers: { US: true, GB: false }, paused: { US: false, GB: true } }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Your United Kingdom number is paused until the monthly credits are paid. Top up to use it again.');
    expect(screen.getByRole('link', { name: 'Top up' })).toBeTruthy();
    expect(callButton().hasAttribute('disabled')).toBe(true);
  });

  it("shows the server's reason when it refuses to start the call", async () => {
    h.startCall.mockRejectedValue(new Error('Only the owner and admins can place calls.'));
    show();
    fireEvent.click(callButton());
    expect((await screen.findByRole('alert')).textContent).toBe('Only the owner and admins can place calls.');
    expect(h.openLine).not.toHaveBeenCalled();
    expect(callButton()).toBeTruthy();
  });

  it('says the team is out of credits, with a Top up link for the owner and admins and who to ask for the rest', async () => {
    h.startCall.mockRejectedValue(new Error(OUT_OF_CREDITS_MESSAGE));
    setCanTopUp(true);
    render(<MemoryRouter><CallDialog open onOpenChange={vi.fn()} name="Elena Rossi" phone="07700 900123" target={{ contactId: LEAD }} setup={READY} onLogged={vi.fn()} /></MemoryRouter>);
    fireEvent.click(callButton());
    expect((await screen.findByRole('alert')).textContent).toBe(OUT_OF_CREDITS_MESSAGE);
    expect(screen.getByRole('link', { name: 'Top up' }).getAttribute('href')).toBe('/settings?tab=subscription');
    expect(h.openLine).not.toHaveBeenCalled();
    cleanup();
    setCanTopUp(false);
    show();
    fireEvent.click(callButton());
    await screen.findByRole('alert');
    expect(screen.queryByRole('link', { name: 'Top up' })).toBeNull();
    expect(screen.getByText('Ask the owner of your team to top up.')).toBeTruthy();
  });

  it('goes back to the start, and logs nothing, when the line fails before the other phone rings', async () => {
    const { onOpenChange } = show();
    fireEvent.click(callButton());
    await waitFor(() => expect(h.openLine).toHaveBeenCalled());
    act(() => h.tell?.('ended', 'Allow the microphone for this site in your browser, then call again.'));
    expect(screen.getByRole('alert').textContent).toBe('Allow the microphone for this site in your browser, then call again.');
    // It can be tried again straight away, and closing it leaves nothing on the timeline.
    expect(callButton().hasAttribute('disabled')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(h.endCall).not.toHaveBeenCalled();
  });

  it('keeps the reason the line gave when the provider refuses the site', async () => {
    const reason = 'The phone provider did not accept this site. Check TWILIO_API_KEY_SID and TWILIO_API_KEY_SECRET in Vercel, redeploy, then reload this page.';
    h.openLine.mockImplementation(async (_token: string, _id: string, on: NonNullable<typeof h.tell>) => {
      on('ended', reason);
      throw new Error('AccessTokenInvalid');
    });
    show();
    fireEvent.click(callButton());
    expect((await screen.findByRole('alert')).textContent).toBe(reason);
    expect(callButton()).toBeTruthy();
    expect(h.endCall).not.toHaveBeenCalled();
  });

  it('shows why a call that had started dropped, and still logs it', async () => {
    show();
    fireEvent.click(callButton());
    await waitFor(() => expect(h.openLine).toHaveBeenCalled());
    act(() => h.tell?.('ringing'));
    act(() => h.tell?.('ended', 'The call could not be connected. Please try again.'));
    expect(screen.getByRole('alert').textContent).toBe('The call could not be connected. Please try again.');
    expect(screen.getByRole('status').textContent).toBe('The call was not answered.');
    fireEvent.click(screen.getByRole('button', { name: 'Save to timeline' }));
    await waitFor(() => expect(h.endCall).toHaveBeenCalledWith('call-1', expect.objectContaining({ answered: false })));
  });
});

describe('why a call was not answered', () => {
  const GEO = "Phone provider error 13227: Dial: Geo Permission configuration is not permitting call. Calls to this country are switched off in the provider's account: open Voice, Settings, Geo permissions there and allow the country.";
  const endUnanswered = async (rang = true) => {
    show();
    fireEvent.click(callButton());
    await waitFor(() => expect(h.openLine).toHaveBeenCalled());
    vi.useFakeTimers();
    if (rang) act(() => h.tell?.('ringing'));
    act(() => h.tell?.('ended'));
  };
  const wait = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

  beforeEach(() => setInternalsVisible(true));
  afterEach(() => { vi.useRealTimers(); setInternalsVisible(true); });

  it('says nobody answered within the ringing time, once the phone provider has reported', async () => {
    h.callResult.mockResolvedValue({ final: true, status: 'no_answer', sentence: 'Nobody answered within 30 seconds.', detail: null });
    await endUnanswered();
    expect(screen.getByRole('status').textContent).toBe('The call was not answered.');
    await wait(RESULT_WAIT_MS + 10);
    expect(h.callResult).toHaveBeenCalledWith('call-1');
    expect(screen.getByRole('status').textContent).toBe('Nobody answered within 30 seconds.');
    // Settled: it does not keep asking.
    await wait(RESULT_WAIT_MS * 3);
    expect(h.callResult).toHaveBeenCalledTimes(1);
  });

  it('says the line was busy, and picks that as how it went', async () => {
    h.callResult.mockResolvedValue({ final: true, status: 'busy', sentence: 'The line was busy.', detail: null });
    await endUnanswered();
    await wait(RESULT_WAIT_MS + 10);
    expect(screen.getByRole('status').textContent).toBe('The line was busy.');
    vi.useRealTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Save to timeline' }));
    await waitFor(() => expect(h.endCall).toHaveBeenCalledWith('call-1', expect.objectContaining({ outcome: 'busy' })));
  });

  it('tells the person who runs the site why the phone provider refused the call', async () => {
    h.callResult.mockResolvedValue({ final: true, status: 'failed', sentence: 'The phone company did not connect this call.', detail: GEO });
    // The provider hangs up at once: the other phone never rang.
    await endUnanswered(false);
    await wait(RESULT_WAIT_MS + 10);
    expect(screen.getByRole('status').textContent).toBe('The phone company did not connect this call.');
    expect(screen.getByText(GEO)).toBeTruthy();
  });

  it("drops the line's own 'try again' once the real reason is known: trying again would not help", async () => {
    h.callResult.mockResolvedValue({ final: true, status: 'failed', sentence: 'The phone company did not connect this call.', detail: GEO });
    show();
    fireEvent.click(callButton());
    await waitFor(() => expect(h.openLine).toHaveBeenCalled());
    vi.useFakeTimers();
    act(() => h.tell?.('ringing'));
    act(() => h.tell?.('ended', 'The call could not be connected. Please try again.'));
    expect(screen.getByRole('alert').textContent).toBe('The call could not be connected. Please try again.');
    await wait(RESULT_WAIT_MS + 10);
    expect(screen.getByRole('status').textContent).toBe('The phone company did not connect this call.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('tells everybody else only that it did not connect', async () => {
    setInternalsVisible(false);
    h.callResult.mockResolvedValue({ final: true, status: 'failed', sentence: 'The phone company did not connect this call.', detail: GEO });
    await endUnanswered();
    await wait(RESULT_WAIT_MS + 10);
    expect(screen.getByRole('status').textContent).toBe('The phone company did not connect this call.');
    expect(screen.queryByText(/13227|Geo permissions/)).toBeNull();
  });

  it('looks again while the report, or the reason for a refusal, is still on its way', async () => {
    h.callResult
      .mockResolvedValueOnce({ final: false, status: 'ringing', sentence: null, detail: null })
      .mockResolvedValueOnce({ final: true, status: 'failed', sentence: 'The phone company did not connect this call.', detail: NO_REASON_DETAIL })
      .mockResolvedValue({ final: true, status: 'failed', sentence: 'The phone company did not connect this call.', detail: GEO });
    await endUnanswered();
    await wait(RESULT_WAIT_MS + 10);
    expect(screen.getByRole('status').textContent).toBe('The call was not answered.');
    await wait(RESULT_WAIT_MS + 10);
    expect(screen.getByText(NO_REASON_DETAIL)).toBeTruthy();
    await wait(RESULT_WAIT_MS + 10);
    expect(screen.getByText(GEO)).toBeTruthy();
    await wait(RESULT_WAIT_MS * 3);
    expect(h.callResult).toHaveBeenCalledTimes(3);
  });

  it('gives up quietly when the report never comes', async () => {
    h.callResult.mockRejectedValueOnce(new Error('Failed to fetch'));
    await endUnanswered();
    await wait(RESULT_WAIT_MS * (RESULT_TRIES + 3));
    expect(screen.getByRole('status').textContent).toBe('The call was not answered.');
    expect(screen.queryByRole('alert')).toBeNull();
    h.callResult.mockClear();
  });

  it('does not ask about a call that was answered', async () => {
    show();
    fireEvent.click(callButton());
    await waitFor(() => expect(h.openLine).toHaveBeenCalled());
    vi.useFakeTimers();
    act(() => h.tell?.('ringing'));
    act(() => h.tell?.('answered'));
    act(() => h.tell?.('ended'));
    await wait(RESULT_WAIT_MS * 3);
    expect(h.callResult).not.toHaveBeenCalled();
  });
});

describe('the dialer', () => {
  const WS = '0a000000-0000-4000-8000-000000000001';
  const dial = (over: Partial<React.ComponentProps<typeof CallDialog>> = {}) => show({ name: '', phone: '', target: { workspaceId: WS }, ...over });
  const press = (...keys: string[]) => {
    for (const key of keys) fireEvent.click(screen.getByRole('button', { name: key === '+' ? 'Dial plus' : `Dial ${key}` }));
  };
  const field = () => screen.getByLabelText('Number') as HTMLInputElement;

  beforeEach(() => {
    h.startCall.mockResolvedValue({ id: 'call-9', to: '+14155550199', display: '+1 (415) 555-0199', country: 'US', token: 'tok', contact: null });
  });

  it('starts empty, with a pad to press the number on', () => {
    dial();
    expect(screen.getByRole('heading', { name: 'Dial a number' })).toBeTruthy();
    expect(field().value).toBe('');
    expect(screen.getByText('Type a United Kingdom or United States number, or press the keys.')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Dial pad' })).toBeTruthy();
    expect(callButton().hasAttribute('disabled')).toBe(true);
    // Nothing to take back yet.
    expect(screen.getByRole('button', { name: 'Delete the last digit' }).hasAttribute('disabled')).toBe(true);
  });

  it('builds the number from the keys, takes a digit back, and says where it will ring', () => {
    dial();
    press('+', '1', '4', '1', '5', '5', '5', '5', '0', '1', '9', '9', '9');
    expect(field().value).toBe('+141555501999');
    fireEvent.click(screen.getByRole('button', { name: 'Delete the last digit' }));
    expect(field().value).toBe('+14155550199');
    expect(screen.getByText('Rings +1 (415) 555-0199, United States.')).toBeTruthy();
    expect(callButton().hasAttribute('disabled')).toBe(false);
  });

  it('places the call for the workspace, with no lead or company', async () => {
    dial();
    fireEvent.change(field(), { target: { value: '+1 415 555 0199' } });
    fireEvent.click(callButton());
    await waitFor(() => expect(h.startCall).toHaveBeenCalledWith({ workspaceId: WS, to: '+14155550199', country: 'US' }));
    act(() => h.tell?.('ringing'));
    act(() => h.tell?.('answered'));
    expect(screen.getByText('Recording')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
    // The number is nobody's, so there is no timeline to save to: the note stays with the call.
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.endCall).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Save to timeline' })).toBeNull();
  });

  it('places the call with the Enter key', async () => {
    dial();
    fireEvent.change(field(), { target: { value: '+44 20 7946 0958' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    await waitFor(() => expect(h.startCall).toHaveBeenCalledWith({ workspaceId: WS, to: '+442079460958', country: 'GB' }));
  });

  it('says whose number it is when the number belongs to a lead, and saves to their timeline', async () => {
    h.startCall.mockResolvedValue({ id: 'call-9', to: '+442079460958', display: '+44 20 7946 0958', country: 'GB', token: 'tok', contact: { id: LEAD, name: 'Elena Rossi' } });
    dial();
    fireEvent.change(field(), { target: { value: '+44 20 7946 0958' } });
    fireEvent.click(callButton());
    await screen.findByRole('heading', { name: 'Call Elena Rossi' });
    expect(screen.getByText('This is Elena Rossi’s number. The call goes on their timeline.')).toBeTruthy();
    act(() => h.tell?.('ringing'));
    fireEvent.click(screen.getByRole('button', { name: 'Hang up' }));
    expect(await screen.findByRole('button', { name: 'Save to timeline' })).toBeTruthy();
  });

  it('asks for the country of a number written the local way', () => {
    dial();
    // Seven digits could be a number of either country.
    press('5', '5', '5', '0', '1', '3', '2');
    expect(screen.getByText('Choose the country of this number, or write it with +1 or +44.')).toBeTruthy();
    expect(screen.getByLabelText('Country')).toBeTruthy();
    expect(callButton().hasAttribute('disabled')).toBe(true);
  });

  it('rings a number again that is handed to it', () => {
    dial({ phone: '+1 (415) 555-0199' });
    expect(field().value).toBe('+1 (415) 555-0199');
    expect(callButton().hasAttribute('disabled')).toBe(false);
  });

  it('has no dial pad on a lead’s own call window', () => {
    show();
    expect(screen.queryByRole('group', { name: 'Dial pad' })).toBeNull();
  });
});

describe('what a person who does not run the site reads', () => {
  it('is told calling is not switched on, never which server setting is missing', async () => {
    const { setInternalsVisible } = await import('@/lib/publicError');
    setInternalsVisible(false);
    try {
      show({ setup: { configured: true, ready: false, problem: "Calling is not set up yet: TWILIO_AUTH_TOKEN is missing in Vercel's environment variables.", numbers: { US: false, GB: false } } });
      const alert = screen.getByRole('alert').textContent ?? '';
      expect(alert).toContain('This is not switched on yet. Please contact support.');
      expect(alert).not.toMatch(/TWILIO|Vercel/);
    } finally {
      setInternalsVisible(true);
    }
  });
});
