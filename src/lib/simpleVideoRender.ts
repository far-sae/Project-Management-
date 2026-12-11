// The free simple video, drawn and recorded in the browser.
//
// The plan (simpleVideo.ts) says what is on screen at each moment. Here it is
// painted on a <canvas> frame by frame, in real time, while MediaRecorder
// records the canvas (canvas.captureStream). Nothing is sent to a server and
// nothing is paid for. The tab must stay open while the video is made: a
// hidden tab draws only about one frame a second.
//
// renderSimpleVideo(plan, options) draws and records one plan.
// makeSimpleVideo(input) does it all from the chosen files: opens the
// pictures, plans, picks the size, records, and closes the pictures again.
import {
  TEXT_STYLE, chooseRecorderType, chooseVideoSize, coverRect, fitText, frameAt, planSimpleVideo, textLayout, textMaxWidth,
  type SimpleVideoPlan, type TextCard, type VideoLength,
} from './simpleVideo';

/** A picture ready to draw: an ImageBitmap or an <img>. */
export type DrawablePicture = (ImageBitmap | HTMLImageElement) & { width: number; height: number };

export interface SimpleVideoOutput {
  blob: Blob;
  /** The plain type of the file: video/mp4 or video/webm. */
  mime: 'video/mp4' | 'video/webm';
  seconds: number;
  /**
   * True when this browser could only make WebM. Instagram and TikTok may not
   * take it; the person should use Chrome or Safari.
   */
  webmOnly: boolean;
}

/** The smallest piece of MediaRecorder used here, so a test can pass its own. */
export interface RecorderLike {
  state: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((event: unknown) => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}
export interface RecorderClass {
  new (stream: MediaStream, options: { mimeType: string; videoBitsPerSecond: number }): RecorderLike;
  isTypeSupported(type: string): boolean;
}

export interface RenderOptions {
  width: number;
  height: number;
  fps?: number;
  /** Called on each frame with how much is done, 0 to 1. */
  onProgress?: (done: number) => void;
  /** Abort it to stop: the promise then fails with an AbortError. */
  signal?: AbortSignal;
  /** Draw on this canvas (so the person can watch it being made); a hidden one is used otherwise. */
  canvas?: HTMLCanvasElement;
  /** For tests: the recorder, the clock and how the next frame is waited for. */
  recorder?: RecorderClass;
  now?: () => number;
  nextFrame?: (draw: () => void) => () => void;
}

export const NO_RECORDING_MESSAGE = 'This browser cannot make videos. Please use Chrome or Safari.';
export const EMPTY_VIDEO_MESSAGE = 'The video came out empty. Please try again.';
export const WEBM_ONLY_MESSAGE = 'This browser can only make a WebM video; Instagram and TikTok may not take it. Use Chrome or Safari for an MP4.';

const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const fontFor = (kind: TextCard['kind'], size: number) => `${TEXT_STYLE[kind].weight} ${Math.round(size)}px ${FONT_STACK}`;

const aborted = () => new DOMException('The video was stopped.', 'AbortError');

/** The next frame: on screen at the screen's pace, in a hidden tab by a timer (rAF stops there). */
function defaultNextFrame(fps: number) {
  return (draw: () => void) => {
    if (typeof document !== 'undefined' && !document.hidden && typeof requestAnimationFrame === 'function') {
      const id = requestAnimationFrame(draw);
      return () => cancelAnimationFrame(id);
    }
    const id = setTimeout(draw, 1000 / fps);
    return () => clearTimeout(id);
  };
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draws and records one plan. Resolves with the video when it is done. */
export async function renderSimpleVideo(plan: SimpleVideoPlan<DrawablePicture>, options: RenderOptions): Promise<SimpleVideoOutput> {
  const { width, height, fps = 30, onProgress, signal } = options;
  if (signal?.aborted) throw aborted();

  const Recorder = options.recorder ?? (typeof MediaRecorder === 'undefined' ? undefined : (MediaRecorder as unknown as RecorderClass));
  const canvas = options.canvas ?? document.createElement('canvas');
  if (!Recorder || typeof canvas.captureStream !== 'function') throw new Error(NO_RECORDING_MESSAGE);
  const type = chooseRecorderType((t) => Recorder.isTypeSupported(t));
  if (!type) throw new Error(NO_RECORDING_MESSAGE);

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(NO_RECORDING_MESSAGE);

  // The words are measured once, at the start: size, lines and band for each card.
  const maxWidth = textMaxWidth(width);
  const cardLayouts = new Map(plan.texts.map((card) => {
    const style = TEXT_STYLE[card.kind];
    const measure = (text: string, size: number) => { ctx.font = fontFor(card.kind, size); return ctx.measureText(text).width; };
    const fit = fitText(card.text, { maxWidth, maxLines: style.maxLines, size: style.size * width, minSize: style.minSize * width, measure });
    const widest = Math.max(0, ...fit.lines.map((l) => measure(l, fit.size)));
    return [card, { ...fit, layout: textLayout(card.kind, fit.lines.length, fit.size, width, height, widest) }] as const;
  }));

  const draw = (t: number) => {
    const frame = frameAt(plan, t);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    for (const { shot, alpha, scale, x, y } of frame.shots) {
      const picture = plan.images[shot.index];
      const r = coverRect(picture.width, picture.height, width, height, scale, x, y);
      ctx.globalAlpha = alpha;
      ctx.drawImage(picture, r.dx, r.dy, r.dw, r.dh);
    }
    for (const { card, alpha, rise } of frame.cards) {
      const fitted = cardLayouts.get(card);
      if (!fitted) continue;
      const lift = rise * height * 0.02;
      const { band, lineYs } = fitted.layout;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      roundedRect(ctx, band.x, band.y + lift, band.w, band.h, band.radius);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = fontFor(card.kind, fitted.size);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      fitted.lines.forEach((line, i) => ctx.fillText(line, width / 2, lineYs[i] + lift));
    }
    ctx.globalAlpha = 1;
  };

  const now = options.now ?? (() => performance.now());
  const nextFrame = options.nextFrame ?? defaultNextFrame(fps);
  const stream = canvas.captureStream(fps);
  const chunks: Blob[] = [];
  let cancelFrame: (() => void) | null = null;

  try {
    return await new Promise<SimpleVideoOutput>((resolve, reject) => {
      let recorder: RecorderLike;
      try {
        recorder = new Recorder(stream, { mimeType: type.recorderType, videoBitsPerSecond: width >= 1080 ? 8_000_000 : 5_000_000 });
      } catch {
        reject(new Error(NO_RECORDING_MESSAGE));
        return;
      }
      let stopped = false;
      let finished = false;

      const onAbort = () => {
        stopped = true;
        cancelFrame?.();
        if (recorder.state !== 'inactive') recorder.stop();
        reject(aborted());
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      recorder.ondataavailable = (event) => { if (event.data && event.data.size > 0) chunks.push(event.data); };
      recorder.onerror = () => {
        stopped = true;
        cancelFrame?.();
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('The video could not be made. Please try again.'));
      };
      recorder.onstop = () => {
        signal?.removeEventListener('abort', onAbort);
        if (!finished) return; // stopped by the person or by an error: already answered
        const blob = new Blob(chunks, { type: type.mime });
        if (blob.size === 0) reject(new Error(EMPTY_VIDEO_MESSAGE));
        else resolve({ blob, mime: type.mime, seconds: plan.seconds, webmOnly: type.webmOnly });
      };

      // The first frame is on the canvas before recording starts, so the video never begins black.
      draw(0);
      recorder.start(1000);
      const startedAt = now();

      const tick = () => {
        if (stopped) return;
        const t = (now() - startedAt) / 1000;
        if (t >= plan.seconds) {
          draw(plan.seconds);
          onProgress?.(1);
          // One more frame, so the last picture is in the recording, then stop.
          cancelFrame = nextFrame(() => {
            if (stopped) return;
            finished = true;
            stopped = true;
            recorder.stop();
          });
          return;
        }
        draw(t);
        onProgress?.(t / plan.seconds);
        cancelFrame = nextFrame(tick);
      };
      cancelFrame = nextFrame(tick);
    });
  } finally {
    cancelFrame = null;
    stream.getTracks().forEach((track) => track.stop());
  }
}

/** Picture sides above this are made smaller when opened: they only take memory at 1080 wide. */
const MAX_PICTURE_SIDE = 2400;
const PICTURE_OPEN_FAILED = 'A picture could not be opened. Please choose another one.';

/** Opens a chosen picture for drawing, turned the right way up and not larger than needed. */
export async function openPicture(file: Blob): Promise<DrawablePicture> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const big = Math.max(bitmap.width, bitmap.height);
      if (big <= MAX_PICTURE_SIDE) return bitmap;
      const ratio = MAX_PICTURE_SIDE / big;
      const smaller = await createImageBitmap(bitmap, {
        resizeWidth: Math.round(bitmap.width * ratio), resizeHeight: Math.round(bitmap.height * ratio), resizeQuality: 'high',
      });
      bitmap.close();
      return smaller;
    } catch {
      // Some browsers cannot open every picture this way: try an <img> below.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img as DrawablePicture;
  } catch {
    throw new Error(PICTURE_OPEN_FAILED);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface MakeSimpleVideoInput {
  pictures: File[];
  hook: string;
  lines: string[];
  seconds: VideoLength;
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
  /** Draw on this canvas, so the person can watch the video being made. */
  canvas?: HTMLCanvasElement;
}

/** Makes the whole video from the chosen files. The pictures are closed again afterwards. */
export async function makeSimpleVideo({ pictures, hook, lines, seconds, onProgress, signal, canvas }: MakeSimpleVideoInput): Promise<SimpleVideoOutput> {
  const opened: DrawablePicture[] = [];
  try {
    for (const file of pictures) {
      if (signal?.aborted) throw aborted();
      opened.push(await openPicture(file));
    }
    const plan = planSimpleVideo({ images: opened, hook, lines, seconds });
    const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number });
    const size = chooseVideoSize({ cores: nav?.hardwareConcurrency, memory: nav?.deviceMemory });
    return await renderSimpleVideo(plan, { ...size, fps: 30, onProgress, signal, canvas });
  } finally {
    for (const picture of opened) if ('close' in picture && typeof picture.close === 'function') picture.close();
  }
}
