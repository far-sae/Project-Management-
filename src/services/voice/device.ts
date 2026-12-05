/**
 * The phone line itself: the provider's browser library, loaded only when a
 * call is actually placed (it is large, and most visits never call anyone).
 */

import { startRingback, type RingCountry } from './ringback';

export type LineEvent = 'ringing' | 'answered' | 'ended';

export interface Line {
  hangUp(): void;
  mute(on: boolean): void;
  /** Keypad tones, for "press 1 for sales". */
  press(digits: string): void;
}

export const MICROPHONE_MESSAGE = 'Allow the microphone for this site in your browser, then call again.';
export const LINE_FAILED_MESSAGE = 'The call could not be connected. Please try again.';
export const SETTINGS_MESSAGE =
  'The phone provider did not accept this site. Check TWILIO_API_KEY_SID and TWILIO_API_KEY_SECRET in Vercel, redeploy, then reload this page.';

const isMicrophoneProblem = (err: unknown): boolean => {
  const e = err as { name?: string; code?: number; message?: string } | null;
  const text = `${e?.name ?? ''} ${e?.message ?? ''}`.toLowerCase();
  // 31208: the person refused the microphone; 31201 / 31402: none could be opened.
  return e?.code === 31208 || e?.code === 31201 || e?.code === 31402 || text.includes('notallowed') || text.includes('permission') || text.includes('microphone');
};

/**
 * The provider refusing the pass itself (not this call): 20101 invalid, 20102 / 20103 a wrong
 * account or key in it, 31202 a signature that does not match, 31204 a pass it cannot read.
 */
const isSettingsProblem = (err: unknown): boolean =>
  [20101, 20102, 20103, 31202, 31204].includes((err as { code?: number } | null)?.code ?? 0);

/** The sentence for a line that failed. */
export const lineProblem = (err: unknown): string =>
  isSettingsProblem(err) ? SETTINGS_MESSAGE : isMicrophoneProblem(err) ? MICROPHONE_MESSAGE : LINE_FAILED_MESSAGE;

/** Calls this tab is placing right now. While there is one, a call-back does not ring here. */
let openLines = 0;
export const lineBusy = (): boolean => openLines > 0;

/**
 * Places the call the server prepared (`callId`) with its short-lived `token`.
 * `on` is told when the other phone rings, when it is answered, and once when
 * the call is over (with a sentence when it ended because something failed).
 *
 * While the other phone rings the caller hears a ringing tone. When the other
 * side's phone company sends none (common for United States numbers), the
 * tone of `country` is played here, so "Ringing" is never silent.
 */
export async function openLine(
  token: string,
  callId: string,
  on: (event: LineEvent, problem?: string) => void,
  country: RingCountry = 'US',
  ring: (country: RingCountry) => () => void = startRingback,
): Promise<Line> {
  const { Device } = await import('@twilio/voice-sdk');
  // The library's own console lines are for building the app, not for the live site.
  const device = new Device(token, { closeProtection: true, logLevel: import.meta.env.PROD ? 'silent' : 'error' });
  let over = false;
  openLines += 1;
  /** Stops our own ringing tone, when it is playing. */
  let quiet: (() => void) | null = null;
  const stopRinging = () => {
    quiet?.();
    quiet = null;
  };
  const finish = (problem?: string) => {
    if (over) return;
    over = true;
    openLines = Math.max(0, openLines - 1);
    stopRinging();
    try {
      device.destroy();
    } catch {
      /* already gone */
    }
    on('ended', problem);
  };

  device.on('error', (err: unknown) => finish(lineProblem(err)));

  let call: Awaited<ReturnType<typeof device.connect>>;
  try {
    // Only the id goes to the provider: the number to ring is on the server's own record of this call.
    call = await device.connect({ params: { callId } });
  } catch (err) {
    finish(lineProblem(err));
    throw err;
  }
  call.on('ringing', (hasEarlyMedia?: boolean) => {
    // The library plays the other side's own ringing when there is some. When there is none, play ours.
    if (!hasEarlyMedia && !quiet && !over) quiet = ring(country);
    on('ringing');
  });
  call.on('accept', () => {
    stopRinging();
    on('answered');
  });
  call.on('disconnect', () => finish());
  call.on('cancel', () => finish());
  call.on('reject', () => finish());
  call.on('error', (err: unknown) => finish(lineProblem(err)));

  return {
    hangUp: () => {
      try {
        call.disconnect();
      } finally {
        finish();
      }
    },
    mute: (muted) => call.mute(muted),
    press: (digits) => call.sendDigits(digits),
  };
}
