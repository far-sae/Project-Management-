// The free simple video's drawing and recording, with a made-up canvas,
// recorder and clock (the test browser has none of them).
import { describe, expect, it, vi } from 'vitest';
import { planSimpleVideo } from '@/lib/simpleVideo';
import {
  EMPTY_VIDEO_MESSAGE, NO_RECORDING_MESSAGE, renderSimpleVideo,
  type DrawablePicture, type RecorderClass, type RecorderLike,
} from '@/lib/simpleVideoRender';

function setup({ supported = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9'], empty = false } = {}) {
  const log: string[] = [];
  const track = { stop: vi.fn() };
  const ctx = {
    globalAlpha: 1, fillStyle: '', font: '10px x', textAlign: '', textBaseline: '',
    fillRect: vi.fn(), drawImage: vi.fn(() => log.push('draw')), fillText: vi.fn(),
    beginPath: vi.fn(), moveTo: vi.fn(), arcTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
    measureText(text: string) { return { width: text.length * Number(/(\d+)px/.exec(this.font)?.[1] ?? 10) * 0.5 }; },
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx, captureStream: vi.fn(() => ({ getTracks: () => [track] })) } as unknown as HTMLCanvasElement;
  const made: Array<{ options: { mimeType: string; videoBitsPerSecond: number }; recorder: RecorderLike }> = [];
  class FakeRecorder implements RecorderLike {
    state = 'inactive';
    ondataavailable: RecorderLike['ondataavailable'] = null;
    onstop: RecorderLike['onstop'] = null;
    onerror: RecorderLike['onerror'] = null;
    constructor(_stream: MediaStream, options: { mimeType: string; videoBitsPerSecond: number }) { made.push({ options, recorder: this }); }
    static isTypeSupported(type: string) { return supported.includes(type); }
    start() { this.state = 'recording'; log.push('start'); }
    stop() {
      this.state = 'inactive';
      log.push('stop');
      if (!empty) this.ondataavailable?.({ data: new Blob(['frames'], { type: 'video/whatever' }) });
      this.onstop?.();
    }
  }
  let clock = 0;
  let queue: Array<() => void> = [];
  const nextFrame = (fn: () => void) => { queue.push(fn); return () => { queue = queue.filter((f) => f !== fn); }; };
  /** Moves the clock on by `ms` and draws the waiting frame, as many times as asked. */
  const run = (frames: number, ms = 100) => {
    for (let i = 0; i < frames && queue.length; i += 1) {
      clock += ms;
      const next = queue;
      queue = [];
      next.forEach((fn) => fn());
    }
  };
  const picture = { width: 1200, height: 1600 } as DrawablePicture;
  const plan = planSimpleVideo({ images: [picture, picture], hook: 'Smile brighter this winter', lines: ['Book at Harbour Dental'], seconds: 8 });
  const options = { width: 720, height: 1280, fps: 30, canvas, recorder: FakeRecorder as unknown as RecorderClass, now: () => clock, nextFrame };
  return { log, track, ctx, canvas, made, run, plan, options, queued: () => queue.length };
}

describe('renderSimpleVideo', () => {
  it('draws the whole timeline, records MP4 and stops the stream', async () => {
    const s = setup();
    const progress: number[] = [];
    const done = renderSimpleVideo(s.plan, { ...s.options, onProgress: (p) => progress.push(p) });
    s.run(200);
    const video = await done;
    expect(video.mime).toBe('video/mp4');
    expect(video.webmOnly).toBe(false);
    expect(video.seconds).toBe(8);
    expect(video.blob.type).toBe('video/mp4');
    expect(video.blob.size).toBeGreaterThan(0);
    expect(s.made[0].options).toEqual({ mimeType: 'video/mp4;codecs=avc1', videoBitsPerSecond: 5_000_000 });
    expect(s.canvas.width).toBe(720);
    expect(s.canvas.height).toBe(1280);
    // A picture is on the canvas before recording starts.
    expect(s.log.indexOf('draw')).toBeLessThan(s.log.indexOf('start'));
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((p, i) => i === 0 || p >= progress[i - 1])).toBe(true);
    expect(s.ctx.fillText).toHaveBeenCalledWith('Book at Harbour Dental', 360, expect.any(Number));
    expect(s.track.stop).toHaveBeenCalled();
    expect(s.queued()).toBe(0);
  });

  it('says when only WebM could be made', async () => {
    const s = setup({ supported: ['video/webm;codecs=vp8'] });
    const done = renderSimpleVideo(s.plan, s.options);
    s.run(200);
    const video = await done;
    expect(video).toMatchObject({ mime: 'video/webm', webmOnly: true });
    expect(video.blob.type).toBe('video/webm');
  });

  it('stops when asked, and draws no more', async () => {
    const s = setup();
    const stop = new AbortController();
    const done = renderSimpleVideo(s.plan, { ...s.options, signal: stop.signal });
    s.run(5);
    stop.abort();
    await expect(done).rejects.toMatchObject({ name: 'AbortError' });
    expect(s.made[0].recorder.state).toBe('inactive');
    expect(s.track.stop).toHaveBeenCalled();
    expect(s.queued()).toBe(0);
  });

  it('says so plainly when the browser cannot record', async () => {
    const s = setup({ supported: [] });
    await expect(renderSimpleVideo(s.plan, s.options)).rejects.toThrow(NO_RECORDING_MESSAGE);
  });

  it('says so when the recording came out empty', async () => {
    const s = setup({ empty: true });
    const done = renderSimpleVideo(s.plan, s.options);
    s.run(200);
    await expect(done).rejects.toThrow(EMPTY_VIDEO_MESSAGE);
    expect(s.track.stop).toHaveBeenCalled();
  });
});
