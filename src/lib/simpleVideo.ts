// The free simple video, worked out on paper.
//
// When the paid AI video maker has no credit, a person can still make a short
// upright video in the browser: their own pictures (1 to 5) moving slowly
// (a gentle zoom or pan, the "Ken Burns" look) with their words on top: a
// short hook line first, then the caption lines one after another, each on a
// soft dark band so it is easy to read.
//
// Everything here is pure: no canvas, no DOM, no clock. It answers "what is on
// screen at second t?" so the drawing code (simpleVideoRender.ts) only has to
// paint it, and the tests can check every number.
import { fileProblem } from './socialCompose';

/** The lengths a person can choose, in seconds. */
export const VIDEO_LENGTHS = [8, 15, 20, 30] as const;
export type VideoLength = (typeof VIDEO_LENGTHS)[number];

export const MAX_PICTURES = 5;
export const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const PICTURE_ACCEPT = PICTURE_TYPES.join(',');
/** Bigger pictures take a lot of memory to draw and add nothing at 1080 wide. */
export const MAX_PICTURE_BYTES = 30 * 1024 * 1024;

/** How long one picture fades into the next, at most (seconds). */
export const PICTURE_FADE = 0.6;
/** How long words fade in and out, at most (seconds). */
export const CARD_FADE = 0.4;
/** The shortest time one piece of text stays on screen, so it can be read (seconds). */
export const MIN_CARD_SECONDS = 2.5;

/**
 * How one picture moves while it is on screen. `scale` is the zoom (1 = the
 * picture just covers the frame). `x` and `y` go from -1 to 1: how far to one
 * side the picture is moved, as a share of the room there is (see coverRect).
 */
export interface Motion {
  fromScale: number;
  toScale: number;
  fromX: number;
  toX: number;
  fromY: number;
  toY: number;
}

/** One picture's turn on screen. */
export interface PictureShot {
  /** Which picture (its place in `images`). */
  index: number;
  start: number;
  /** A little after the next picture starts, so that one can fade in over this one. */
  end: number;
  /** 0 for the first picture: it is there from the first frame. */
  fadeIn: number;
  motion: Motion;
}

/** One piece of text on screen: the hook or one caption line. */
export interface TextCard {
  kind: 'hook' | 'line';
  text: string;
  start: number;
  end: number;
  /** How long it takes to fade in (and out). */
  fade: number;
  /** False for the last card: it stays until the video ends. */
  fadeOut: boolean;
}

export interface SimpleVideoInput<TImage> {
  /** The pictures, already opened. Only their width and height are read here. */
  images: TImage[];
  hook: string;
  lines: string[];
  seconds: VideoLength;
}

export interface SimpleVideoPlan<TImage = { width: number; height: number }> {
  seconds: number;
  images: TImage[];
  shots: PictureShot[];
  texts: TextCard[];
  /** How many caption lines did not fit in the time and were left out. */
  left: number;
}

/** The five movements, used in turn: zoom in, pan right, zoom out, pan left, zoom in towards the top. */
const MOTIONS: Motion[] = [
  { fromScale: 1, toScale: 1.15, fromX: 0, toX: 0, fromY: 0, toY: 0 },
  { fromScale: 1.12, toScale: 1.12, fromX: -1, toX: 1, fromY: 0, toY: 0 },
  { fromScale: 1.15, toScale: 1, fromX: 0, toX: 0, fromY: 0.3, toY: 0 },
  { fromScale: 1.12, toScale: 1.12, fromX: 1, toX: -1, fromY: 0, toY: 0 },
  { fromScale: 1, toScale: 1.15, fromX: 0, toX: 0, fromY: 0, toY: -0.6 },
];

/** How many pieces of text (hook included) fit in a video of this length. */
export const cardsThatFit = (seconds: number): number => Math.max(1, Math.floor(seconds / MIN_CARD_SECONDS));

/** The timeline of one video: which picture when, how it moves, which words when. */
export function planSimpleVideo<TImage>({ images, hook, lines, seconds }: SimpleVideoInput<TImage>): SimpleVideoPlan<TImage> {
  if (images.length === 0) throw new Error('Choose at least one picture.');
  if (images.length > MAX_PICTURES) throw new Error(`Choose up to ${MAX_PICTURES} pictures.`);
  if (!(VIDEO_LENGTHS as readonly number[]).includes(seconds)) throw new Error('Choose 8, 15, 20 or 30 seconds.');

  const slot = seconds / images.length;
  const fade = Math.min(PICTURE_FADE, slot / 4);
  const shots: PictureShot[] = images.map((_, index) => ({
    index,
    start: index * slot,
    end: index === images.length - 1 ? seconds : (index + 1) * slot + fade,
    fadeIn: index === 0 ? 0 : fade,
    motion: MOTIONS[index % MOTIONS.length],
  }));

  const hookText = hook.trim();
  const lineTexts = lines.map((l) => l.trim()).filter(Boolean);
  const all: Array<Pick<TextCard, 'kind' | 'text'>> = [
    ...(hookText ? [{ kind: 'hook' as const, text: hookText }] : []),
    ...lineTexts.map((text) => ({ kind: 'line' as const, text })),
  ];
  const shown = all.slice(0, cardsThatFit(seconds));
  const cardSlot = seconds / Math.max(1, shown.length);
  const cardFade = Math.min(CARD_FADE, cardSlot / 5);
  const texts: TextCard[] = shown.map((card, i) => ({
    ...card,
    start: i * cardSlot,
    end: i === shown.length - 1 ? seconds : (i + 1) * cardSlot,
    fade: cardFade,
    fadeOut: i < shown.length - 1,
  }));

  return { seconds, images, shots, texts, left: all.length - shown.length };
}

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 - 1e-9 ? 1 : v);
const lerp = (a: number, b: number, p: number): number => a + (b - a) * p;
/** Slow at both ends, so a movement starts and stops softly. */
const easeInOut = (p: number): number => (p <= 0 ? 0 : p >= 1 ? 1 : 0.5 - Math.cos(Math.PI * p) / 2);
const easeOut = (p: number): number => 1 - (1 - p) * (1 - p);

/** Where a picture is at second t, or null when it is not on screen. */
export function shotState(shot: PictureShot, t: number): { alpha: number; scale: number; x: number; y: number } | null {
  if (t < shot.start || t > shot.end) return null;
  const alpha = shot.fadeIn > 0 ? clamp01((t - shot.start) / shot.fadeIn) : 1;
  const p = easeInOut(clamp01((t - shot.start) / (shot.end - shot.start)));
  const { motion: m } = shot;
  return { alpha, scale: lerp(m.fromScale, m.toScale, p), x: lerp(m.fromX, m.toX, p), y: lerp(m.fromY, m.toY, p) };
}

/**
 * How a piece of text looks at second t, or null when it is not on screen.
 * `rise` goes from 1 to 0 as it fades in: the words move up a little into place.
 */
export function cardState(card: TextCard, t: number): { alpha: number; rise: number } | null {
  if (t < card.start || t > card.end || (card.fadeOut && t >= card.end)) return null;
  const fadeIn = clamp01((t - card.start) / card.fade);
  const fadeOut = card.fadeOut ? clamp01((card.end - t) / card.fade) : 1;
  return { alpha: Math.min(fadeIn, fadeOut), rise: 1 - easeOut(fadeIn) };
}

/** Everything on screen at second t, in the order to draw it (pictures first, the later picture on top). */
export function frameAt<TImage>(plan: SimpleVideoPlan<TImage>, t: number) {
  const shots = plan.shots.flatMap((shot) => {
    const state = shotState(shot, t);
    return state ? [{ shot, ...state }] : [];
  });
  const cards = plan.texts.flatMap((card) => {
    const state = cardState(card, t);
    return state ? [{ card, ...state }] : [];
  });
  return { shots, cards };
}

/**
 * Where to draw a picture so it covers the whole frame (cut at the sides, never
 * bars), zoomed by `scale`, and moved by `x`, `y` (-1 to 1). A move never shows
 * an edge of the picture, and never goes further than a tenth of the frame,
 * so a wide picture in a tall frame still moves gently.
 */
export function coverRect(imageW: number, imageH: number, frameW: number, frameH: number, scale: number, x: number, y: number) {
  const cover = Math.max(frameW / imageW, frameH / imageH) * scale;
  const dw = imageW * cover;
  const dh = imageH * cover;
  const roomX = Math.min((dw - frameW) / 2, frameW * 0.1);
  const roomY = Math.min((dh - frameH) / 2, frameH * 0.1);
  return { dx: (frameW - dw) / 2 - x * roomX, dy: (frameH - dh) / 2 - y * roomY, dw, dh };
}

/** Splits text into lines no wider than `maxWidth`. A word too long for one line is broken. Line breaks typed by the person are kept. */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (measure(tryLine) <= maxWidth) { line = tryLine; continue; }
      if (line) out.push(line);
      line = '';
      if (measure(word) <= maxWidth) { line = word; continue; }
      // One word wider than the line: break it letter by letter.
      let piece = '';
      for (const ch of Array.from(word)) {
        if (piece && measure(piece + ch) > maxWidth) { out.push(piece); piece = ''; }
        piece += ch;
      }
      line = piece;
    }
    if (line) out.push(line);
  }
  return out;
}

export interface FitOptions {
  maxWidth: number;
  maxLines: number;
  /** The size to try first. */
  size: number;
  /** The smallest size allowed. */
  minSize: number;
  /** The width of the text at this size. */
  measure: (text: string, size: number) => number;
}

/** The biggest size (from `size` down to `minSize`) at which the text fits in `maxLines`; cut with … if even the smallest is too big. */
export function fitText(text: string, { maxWidth, maxLines, size, minSize, measure }: FitOptions): { size: number; lines: string[] } {
  for (let s = size; s > minSize; s -= 2) {
    const lines = wrapText(text, maxWidth, (t) => measure(t, s));
    if (lines.length <= maxLines) return { size: s, lines };
  }
  const lines = wrapText(text, maxWidth, (t) => measure(t, minSize));
  if (lines.length <= maxLines) return { size: minSize, lines };
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last && measure(`${last}…`, minSize) > maxWidth) {
    const space = last.lastIndexOf(' ');
    last = space > 0 ? last.slice(0, space) : Array.from(last).slice(0, -1).join('');
  }
  kept[maxLines - 1] = `${last.trimEnd()}…`;
  return { size: minSize, lines: kept };
}

/** Sizes of the words, as a share of the frame's width. */
export const TEXT_STYLE = {
  hook: { size: 0.085, minSize: 0.055, maxLines: 3, weight: 800, middle: 0.4 },
  line: { size: 0.065, minSize: 0.045, maxLines: 3, weight: 600, middle: 0.72 },
} as const;

/** The space at each side of the band, and inside the band at each side of the words, as a share of the frame's width. */
const BAND_MARGIN = 0.06;
const BAND_PADDING = 0.05;

/** The widest the words may be in a frame this wide. */
export const textMaxWidth = (frameW: number): number => frameW * (1 - 2 * BAND_MARGIN - 2 * BAND_PADDING);

/**
 * Where the dark band and each line go. The hook sits a little above the
 * middle, caption lines in the lower part. `lineYs` are the middles of the
 * lines. `textWidth` (the widest line) makes the band hug the words.
 */
export function textLayout(kind: TextCard['kind'], lineCount: number, size: number, frameW: number, frameH: number, textWidth?: number) {
  const lineHeight = size * 1.2;
  const fullW = frameW * (1 - 2 * BAND_MARGIN);
  const w = textWidth === undefined ? fullW : Math.min(fullW, textWidth + 2 * frameW * BAND_PADDING);
  const h = lineCount * lineHeight + size;
  const y = frameH * TEXT_STYLE[kind].middle - h / 2;
  const lineYs = Array.from({ length: lineCount }, (_, i) => y + size / 2 + lineHeight * (i + 0.5));
  return { band: { x: (frameW - w) / 2, y, w, h, radius: size * 0.35 }, lineYs };
}

/**
 * A caption as short lines for the screen: one per line typed and one per
 * sentence. Hashtags and links are left out: they are for the post, not the video.
 */
export function captionLines(caption: string): string[] {
  return caption
    .split('\n')
    .map((line) => line
      .replace(/(https?:\/\/|www\.)\S+/gi, ' ')
      .split(/\s+/)
      .filter((word) => !/^#[\p{L}_][\p{L}\p{N}_]*$/u.test(word))
      .join(' '))
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((line) => line.trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line));
}

/** Why a chosen file cannot be one of the pictures, or null when it can. */
export function pictureProblem(file: { type: string; size: number }): string | null {
  if (!(PICTURE_TYPES as readonly string[]).includes(file.type)) return 'Choose a JPG, PNG or WebP picture.';
  const basic = fileProblem(file);
  if (basic) return basic;
  if (file.size > MAX_PICTURE_BYTES) return 'This picture is larger than 30 MB. Choose a smaller one.';
  return null;
}

/**
 * 1080 x 1920 on a strong computer, else 720 x 1280: the video is drawn live,
 * and a slow device drops frames at the bigger size. `cores` is
 * navigator.hardwareConcurrency, `memory` navigator.deviceMemory (in GB; only
 * some browsers tell it).
 */
export function chooseVideoSize({ cores, memory }: { cores: number | undefined; memory: number | undefined }) {
  const strong = (cores ?? 0) >= 8 && (memory === undefined || memory >= 8);
  return strong ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
}

/** The recording types to try, best first: social platforms want MP4 with H.264. */
export const RECORDER_TYPES = [
  'video/mp4;codecs=avc1',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const;

/**
 * The best type this browser can record (pass MediaRecorder.isTypeSupported).
 * `mime` is the plain type for the file; `webmOnly` is true when only WebM is
 * possible, which some platforms refuse. Null when nothing can be recorded.
 */
export function chooseRecorderType(isSupported: (type: string) => boolean): { recorderType: string; mime: 'video/mp4' | 'video/webm'; webmOnly: boolean } | null {
  for (const type of RECORDER_TYPES) {
    let ok = false;
    try { ok = isSupported(type); } catch { ok = false; }
    if (ok) {
      const mime = type.startsWith('video/mp4') ? 'video/mp4' : 'video/webm';
      return { recorderType: type, mime, webmOnly: mime === 'video/webm' };
    }
  }
  return null;
}

/** A file name from the hook: "smile-brighter-this-winter.mp4". */
export function simpleVideoFileName(hook: string, mime: string): string {
  const slug = hook.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return `${slug || 'simple-video'}.${mime.includes('webm') ? 'webm' : 'mp4'}`;
}
