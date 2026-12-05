/**
 * Waiting for call-backs: one line per signed-in person who may call, open
 * for as long as the app is, that the server rings when a lead calls one of
 * the team's numbers back (together with the phones on the call-backs list).
 *
 * The provider's browser library is loaded only once the server has given a
 * pass, so a person who may not call never downloads it.
 */

import { lineProblem } from './device';

/** What happens to a call-back that rang here. */
export type CallBackEvent =
  /** Answered here: the two are talking. */
  | 'answered'
  /** It stopped ringing here without being answered here: the caller hung up, somebody else took it, this step of the ringing is over, or it was declined. */
  | 'gone'
  /** A call answered here is over. */
  | 'ended';

export interface CallBack {
  /** Our own id of the call: the same for each time it rings, and in each browser. */
  callId: string;
  /** The lead or company calling, or "" when the number is nobody's. */
  who: string;
  /** The caller's number, written for people. */
  from: string;
  answer(): void;
  /** Stops it ringing here only; the others keep ringing. */
  decline(): void;
  hangUp(): void;
  mute(on: boolean): void;
}

export type CallBackListener = {
  /** The pass to wait with, fresh from the server. A failure stops the waiting quietly. */
  pass: () => Promise<string>;
  /** A call-back rings here. Returns what to do with what happens to it next. */
  onCall: (call: CallBack) => (event: CallBackEvent, problem?: string) => void;
  /** True while this tab is placing a call of its own: a call-back then does not ring here. */
  busy?: () => boolean;
};

type SdkCall = {
  customParameters?: Map<string, string>;
  accept(): void;
  reject(): void;
  disconnect(): void;
  mute(on: boolean): void;
  on(event: string, fn: (...args: unknown[]) => void): unknown;
};

/** Starts waiting. Resolves to stop(), which hangs up nothing that is not over and lets the line go. */
export async function listenForCallBacks(l: CallBackListener): Promise<() => void> {
  const token = await l.pass();
  const { Device } = await import('@twilio/voice-sdk');
  const device = new Device(token, {
    // Asks before the tab is closed during a call.
    closeProtection: true,
    logLevel: import.meta.env.PROD ? 'silent' : 'error',
  });
  // The app's own ringtone is used: it is unlocked by the person's clicks, and also reaches a tab at the back.
  try {
    device.audio?.incoming(false);
  } catch {
    /* an older library: its own ringtone plays as well */
  }

  device.on('tokenWillExpire', () => {
    l.pass().then((fresh) => device.updateToken(fresh)).catch(() => undefined);
  });
  // A line that cannot be kept open is not something the person can do anything about: nothing is shown.
  device.on('error', () => undefined);

  device.on('incoming', (raw: unknown) => {
    const call = raw as SdkCall;
    const param = (name: string) => call.customParameters?.get(name) ?? '';
    if (l.busy?.()) {
      call.reject();
      return;
    }
    let answered = false;
    let over = false;
    const back: CallBack = {
      callId: param('callId'),
      who: param('who'),
      from: param('from'),
      answer: () => {
        answered = true;
        call.accept();
      },
      decline: () => call.reject(),
      hangUp: () => call.disconnect(),
      mute: (on) => call.mute(on),
    };
    const tell = l.onCall(back);
    const finish = (problem?: string) => {
      if (over) return;
      over = true;
      tell(answered ? 'ended' : 'gone', problem);
    };
    call.on('accept', () => {
      if (!over) tell('answered');
    });
    call.on('cancel', () => finish());
    call.on('reject', () => finish());
    call.on('disconnect', () => finish());
    call.on('error', (err: unknown) => finish(lineProblem(err)));
  });

  try {
    await device.register();
  } catch (err) {
    device.destroy();
    throw err;
  }
  return () => {
    try {
      device.destroy();
    } catch {
      /* already gone */
    }
  };
}
