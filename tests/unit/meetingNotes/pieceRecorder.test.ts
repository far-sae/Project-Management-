import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PieceRecorder, type RecorderLike } from '@/lib/meetingNotes/pieceRecorder';

/** A stand-in for the browser's MediaRecorder: each one makes its own file. */
class FakeRecorder implements RecorderLike {
  static made: FakeRecorder[] = [];
  state = 'inactive';
  mimeType = 'audio/webm;codecs=opus';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  timeslice: number | undefined;
  readonly n: number;
  constructor() {
    this.n = FakeRecorder.made.length;
    FakeRecorder.made.push(this);
  }
  start(timeslice?: number) {
    this.timeslice = timeslice;
    this.state = 'recording';
    // A complete file starts with its own header.
    this.ondataavailable?.({ data: new Blob([`HEADER-${this.n}|`]) });
  }
  stop() {
    this.state = 'inactive';
    // Like the browser: the last data and the stop arrive a moment later.
    setTimeout(() => {
      this.ondataavailable?.({ data: new Blob([`audio-${this.n}`]) });
      this.onstop?.();
    }, 5);
  }
}

let clockMs = 0;
beforeEach(() => {
  vi.useFakeTimers();
  FakeRecorder.made = [];
  clockMs = 1_000_000;
});
afterEach(() => vi.useRealTimers());

const advance = async (ms: number) => {
  clockMs += ms;
  await vi.advanceTimersByTimeAsync(ms);
};

function recorder(pieceSeconds = 600) {
  return new PieceRecorder({ create: () => new FakeRecorder(), pieceSeconds, now: () => clockMs });
}

describe('PieceRecorder', () => {
  it('starts a new, complete file every ten minutes instead of cutting one file', async () => {
    const r = recorder();
    r.start();
    expect(FakeRecorder.made).toHaveLength(1);
    await advance(600_000);
    expect(FakeRecorder.made).toHaveLength(2);
    // The old one was stopped properly, not cut.
    expect(FakeRecorder.made[0].state).toBe('inactive');
    expect(FakeRecorder.made[1].state).toBe('recording');
    await advance(600_000);
    await advance(125_000);
    const stopping = r.stop();
    await advance(10);
    const pieces = await stopping;

    expect(FakeRecorder.made).toHaveLength(3);
    expect(pieces.map((p) => p.index)).toEqual([0, 1, 2]);
    expect(pieces.map((p) => [p.startSec, p.endSec])).toEqual([[0, 600], [600, 1200], [1200, 1325]]);
    // Each part is its own file, with its own header and its own audio only.
    expect(await pieces[1].blob.text()).toBe('HEADER-1|audio-1');
    expect(pieces[2].blob.type).toBe('audio/webm;codecs=opus');
  });

  it('makes one part for a short meeting', async () => {
    const r = recorder();
    r.start();
    await advance(42_000);
    const stopping = r.stop();
    await advance(10);
    const pieces = await stopping;
    expect(pieces).toHaveLength(1);
    expect(pieces[0]).toMatchObject({ index: 0, startSec: 0, endSec: 42 });
  });

  it('keeps the parts already made when a new recorder cannot start', async () => {
    let made = 0;
    const r = new PieceRecorder({
      create: () => {
        made += 1;
        if (made === 2) throw new Error('no more');
        return new FakeRecorder();
      },
      now: () => clockMs,
    });
    r.start();
    await advance(600_000);
    expect(r.failed).toBe(true);
    const stopping = r.stop();
    await advance(10);
    const pieces = await stopping;
    expect(pieces).toHaveLength(1);
    expect(pieces[0].endSec).toBe(600);
  });

  it('stopping twice is harmless', async () => {
    const r = recorder();
    r.start();
    await advance(1000);
    const a = r.stop();
    const b = r.stop();
    await advance(10);
    expect((await a)).toHaveLength(1);
    expect((await b)).toHaveLength(1);
  });
});
