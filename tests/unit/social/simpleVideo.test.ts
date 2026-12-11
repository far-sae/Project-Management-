// The free simple video: a timeline worked out from pictures and words, with
// no canvas and no browser. Every number here is fixed so a change is seen.
import { describe, expect, it } from 'vitest';
import {
  CARD_FADE, MAX_PICTURES, MIN_CARD_SECONDS, PICTURE_FADE, VIDEO_LENGTHS,
  captionLines, cardState, cardsThatFit, chooseRecorderType, chooseVideoSize, coverRect, fitText,
  frameAt, pictureProblem, planSimpleVideo, shotState, simpleVideoFileName, textLayout, wrapText,
} from '@/lib/simpleVideo';

/** A made-up picture: only its size matters to the plan. */
const pic = (width = 1200, height = 1600) => ({ width, height });
/** Every letter is 10 wide at size 10, and grows with the size. */
const measure = (text: string, size = 10) => text.length * size;

describe('planSimpleVideo: pictures', () => {
  it('shares the time evenly between the pictures', () => {
    const plan = planSimpleVideo({ images: [pic(), pic(), pic()], hook: '', lines: [], seconds: 15 });
    expect(plan.seconds).toBe(15);
    expect(plan.shots.map((s) => [s.index, s.start])).toEqual([[0, 0], [1, 5], [2, 10]]);
    // Each picture stays on a little past its turn, so the next one can fade in over it.
    expect(plan.shots.map((s) => s.end)).toEqual([5 + PICTURE_FADE, 10 + PICTURE_FADE, 15]);
    expect(plan.shots.map((s) => s.fadeIn)).toEqual([0, PICTURE_FADE, PICTURE_FADE]);
  });

  it('shows one picture for the whole video', () => {
    const plan = planSimpleVideo({ images: [pic()], hook: 'Harbour Dental', lines: [], seconds: 8 });
    expect(plan.shots).toEqual([{ index: 0, start: 0, end: 8, fadeIn: 0, motion: plan.shots[0].motion }]);
  });

  it('keeps the fade short when a picture has little time', () => {
    const plan = planSimpleVideo({ images: [pic(), pic(), pic(), pic(), pic()], hook: '', lines: [], seconds: 8 });
    // 1.6 s each: a quarter of that is 0.4 s, less than the usual fade.
    expect(plan.shots[1].fadeIn).toBeCloseTo(0.4);
    expect(plan.shots[0].end).toBeCloseTo(1.6 + 0.4);
  });

  it('gives each picture a different gentle movement, all of them zoomed in enough to cover the frame', () => {
    const plan = planSimpleVideo({ images: [pic(), pic(), pic(), pic(), pic()], hook: '', lines: [], seconds: 30 });
    const motions = plan.shots.map((s) => JSON.stringify(s.motion));
    expect(new Set(motions).size).toBe(5);
    for (const { motion } of plan.shots) {
      expect(Math.min(motion.fromScale, motion.toScale)).toBeGreaterThanOrEqual(1);
      expect(Math.max(motion.fromScale, motion.toScale)).toBeLessThanOrEqual(1.2);
      for (const v of [motion.fromX, motion.toX, motion.fromY, motion.toY]) expect(Math.abs(v)).toBeLessThanOrEqual(1);
    }
  });

  it('refuses no pictures, too many pictures and a length it does not offer', () => {
    expect(() => planSimpleVideo({ images: [], hook: 'x', lines: [], seconds: 8 })).toThrow('Choose at least one picture.');
    expect(() => planSimpleVideo({ images: Array.from({ length: MAX_PICTURES + 1 }, () => pic()), hook: '', lines: [], seconds: 8 }))
      .toThrow('Choose up to 5 pictures.');
    expect(() => planSimpleVideo({ images: [pic()], hook: '', lines: [], seconds: 12 as never })).toThrow('Choose 8, 15, 20 or 30 seconds.');
  });

  it('offers 8, 15, 20 and 30 seconds', () => {
    expect(VIDEO_LENGTHS).toEqual([8, 15, 20, 30]);
  });
});

describe('planSimpleVideo: words', () => {
  it('shows the hook first, then each line, one after another, and the last stays to the end', () => {
    const plan = planSimpleVideo({
      images: [pic()], hook: 'Smile brighter this winter', lines: ['20% off whitening', 'Book at Harbour Dental'], seconds: 15,
    });
    expect(plan.texts.map((t) => [t.kind, t.text, t.start, t.end])).toEqual([
      ['hook', 'Smile brighter this winter', 0, 5],
      ['line', '20% off whitening', 5, 10],
      ['line', 'Book at Harbour Dental', 10, 15],
    ]);
    expect(plan.texts.every((t) => t.fade === CARD_FADE)).toBe(true);
    expect(plan.left).toBe(0);
  });

  it('leaves out empty words and trims the rest', () => {
    const plan = planSimpleVideo({ images: [pic()], hook: '   ', lines: ['', '  Kestrel Gym  ', ' '], seconds: 8 });
    expect(plan.texts.map((t) => [t.kind, t.text, t.start, t.end])).toEqual([['line', 'Kestrel Gym', 0, 8]]);
  });

  it('makes a video with no words at all', () => {
    expect(planSimpleVideo({ images: [pic()], hook: '', lines: [], seconds: 8 }).texts).toEqual([]);
  });

  it('keeps only the lines that fit, and says how many were left out', () => {
    expect(cardsThatFit(8)).toBe(3);
    expect(cardsThatFit(15)).toBe(6);
    expect(cardsThatFit(20)).toBe(8);
    expect(cardsThatFit(30)).toBe(12);
    const lines = ['One', 'Two', 'Three', 'Four'];
    const plan = planSimpleVideo({ images: [pic()], hook: 'Join Kestrel Gym', lines, seconds: 8 });
    expect(plan.texts.map((t) => t.text)).toEqual(['Join Kestrel Gym', 'One', 'Two']);
    expect(plan.left).toBe(2);
    // Each card is on for at least the shortest time.
    for (const t of plan.texts) expect(t.end - t.start).toBeGreaterThanOrEqual(MIN_CARD_SECONDS);
  });

  it('uses a shorter fade when a card is short', () => {
    const plan = planSimpleVideo({ images: [pic()], hook: 'a', lines: ['b', 'c'], seconds: 8 });
    expect(plan.texts[0].end).toBeCloseTo(8 / 3);
    expect(plan.texts[0].fade).toBeLessThanOrEqual(CARD_FADE);
    expect(plan.texts[0].fade).toBeGreaterThan(0);
  });
});

describe('shotState and cardState: one moment of the video', () => {
  const plan = planSimpleVideo({ images: [pic(), pic()], hook: 'Hook', lines: ['Line'], seconds: 8 });
  const [first, second] = plan.shots;

  it('moves a picture from its first place to its last', () => {
    expect(shotState(first, 0)).toEqual({ alpha: 1, scale: first.motion.fromScale, x: first.motion.fromX, y: first.motion.fromY });
    const end = shotState(first, first.end);
    expect(end?.scale).toBeCloseTo(first.motion.toScale);
    expect(end?.x).toBeCloseTo(first.motion.toX);
    expect(shotState(first, first.end + 0.01)).toBeNull();
  });

  it('fades the next picture in over the one before', () => {
    expect(shotState(second, second.start - 0.01)).toBeNull();
    expect(shotState(second, second.start)?.alpha).toBe(0);
    expect(shotState(second, second.start + PICTURE_FADE / 2)?.alpha).toBeCloseTo(0.5);
    expect(shotState(second, second.start + PICTURE_FADE)?.alpha).toBe(1);
  });

  it('fades words in with a small rise, and out again, but not the last card at the very end', () => {
    const [hook, line] = plan.texts;
    expect(cardState(hook, 0)).toEqual({ alpha: 0, rise: 1 });
    expect(cardState(hook, hook.fade)).toEqual({ alpha: 1, rise: 0 });
    expect(cardState(hook, hook.end - hook.fade / 2)?.alpha).toBeCloseTo(0.5);
    expect(cardState(hook, hook.end)).toBeNull();
    expect(cardState(line, 8 - 0.001)).toEqual({ alpha: 1, rise: 0 });
  });

  it('frameAt lists what is on screen, in drawing order', () => {
    const at = frameAt(plan, plan.shots[1].start + 0.1);
    expect(at.shots.map((s) => s.shot.index)).toEqual([0, 1]);
    expect(at.cards.map((c) => c.card.text)).toEqual(['Line']);
    expect(frameAt(plan, 0.5).cards.map((c) => c.card.text)).toEqual(['Hook']);
  });
});

describe('coverRect', () => {
  it('fills a tall frame with a wide picture, centred', () => {
    // 2000x1000 into 1080x1920: scaled by 1.92 to 3840x1920, centred.
    expect(coverRect(2000, 1000, 1080, 1920, 1, 0, 0)).toEqual({ dx: -1380, dy: 0, dw: 3840, dh: 1920 });
  });

  it('zooms and moves to one side without showing an edge', () => {
    const r = coverRect(1080, 1920, 1080, 1920, 1.1, 1, -1);
    expect(r.dw).toBeCloseTo(1188);
    expect(r.dh).toBeCloseTo(2112);
    // x = 1: the picture's right edge meets the frame's right edge.
    expect(r.dx + r.dw).toBeCloseTo(1080);
    // y = -1: its top edge meets the frame's top edge.
    expect(r.dy).toBeCloseTo(0);
  });
});

describe('wrapText and fitText', () => {
  it('breaks words onto lines that fit', () => {
    expect(wrapText('Book your free trial at Kestrel Gym', 120, (s) => measure(s))).toEqual(['Book your', 'free trial', 'at Kestrel', 'Gym']);
  });

  it('breaks a word longer than the line', () => {
    expect(wrapText('Supercalifragilistic', 80, (s) => measure(s))).toEqual(['Supercal', 'ifragili', 'stic']);
  });

  it('keeps line breaks the person typed, and gives nothing for empty words', () => {
    expect(wrapText('Open\nnow', 500, (s) => measure(s))).toEqual(['Open', 'now']);
    expect(wrapText('   ', 500, (s) => measure(s))).toEqual([]);
  });

  it('makes the words smaller until they fit the lines allowed', () => {
    const fit = fitText('Smile brighter this winter', { maxWidth: 250, maxLines: 2, size: 20, minSize: 10, measure });
    // At 20: 12 letters a line, three lines. At 16: 15 letters a line, two lines.
    expect(fit).toEqual({ size: 16, lines: ['Smile brighter', 'this winter'] });
  });

  it('cuts the words with … when even the smallest size is too big', () => {
    const fit = fitText('one two three four five six seven eight nine ten', { maxWidth: 100, maxLines: 2, size: 20, minSize: 10, measure });
    expect(fit.size).toBe(10);
    expect(fit.lines).toHaveLength(2);
    expect(fit.lines[1].endsWith('…')).toBe(true);
    for (const line of fit.lines) expect(measure(line, 10)).toBeLessThanOrEqual(100);
  });
});

describe('textLayout', () => {
  it('puts the hook a little above the middle and the lines in the lower part, on a band with room around the words', () => {
    const hook = textLayout('hook', 2, 80, 1080, 1920);
    const line = textLayout('line', 1, 60, 1080, 1920);
    expect(hook.band.y + hook.band.h / 2).toBeLessThan(1920 / 2);
    expect(line.band.y).toBeGreaterThan(1920 / 2);
    // Two lines of 80 with line height 1.2, and padding of half a line above and below.
    expect(hook.lineYs).toHaveLength(2);
    expect(hook.lineYs[1] - hook.lineYs[0]).toBeCloseTo(96);
    expect(hook.band.h).toBeCloseTo(2 * 96 + 80);
    // Inside the frame, with a margin at each side.
    expect(hook.band.x).toBeGreaterThan(0);
    expect(hook.band.x + hook.band.w).toBeLessThan(1080);
    expect(line.band.y + line.band.h).toBeLessThan(1920);
  });
});

describe('captionLines', () => {
  it('splits a caption into short lines: by line and by sentence, without hashtags or links', () => {
    const caption = 'Winter whitening is here! 20% off until 31 December.\nBook today at Harbour Dental.\n\n#smile #dentist https://example.com/book';
    expect(captionLines(caption)).toEqual(['Winter whitening is here!', '20% off until 31 December.', 'Book today at Harbour Dental.']);
  });

  it('keeps a word that only starts with #1 in the middle of a sentence', () => {
    expect(captionLines('We are #1 in town')).toEqual(['We are #1 in town']);
  });

  it('gives nothing for an empty caption', () => {
    expect(captionLines('  \n #gym ')).toEqual([]);
  });
});

describe('pictureProblem', () => {
  it('takes JPG, PNG and WebP pictures', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp']) expect(pictureProblem({ type, size: 500_000 })).toBeNull();
  });
  it('refuses other files, empty files and very large pictures', () => {
    expect(pictureProblem({ type: 'image/gif', size: 100 })).toBe('Choose a JPG, PNG or WebP picture.');
    expect(pictureProblem({ type: 'video/mp4', size: 100 })).toBe('Choose a JPG, PNG or WebP picture.');
    expect(pictureProblem({ type: 'image/png', size: 0 })).toBe('This file is empty.');
    expect(pictureProblem({ type: 'image/png', size: 31 * 1024 * 1024 })).toBe('This picture is larger than 30 MB. Choose a smaller one.');
  });
});

describe('chooseVideoSize', () => {
  it('makes 1080 x 1920 on a strong computer and 720 x 1280 otherwise', () => {
    expect(chooseVideoSize({ cores: 8, memory: 8 })).toEqual({ width: 1080, height: 1920 });
    expect(chooseVideoSize({ cores: 12, memory: undefined })).toEqual({ width: 1080, height: 1920 });
    expect(chooseVideoSize({ cores: 4, memory: 8 })).toEqual({ width: 720, height: 1280 });
    expect(chooseVideoSize({ cores: 8, memory: 4 })).toEqual({ width: 720, height: 1280 });
    expect(chooseVideoSize({ cores: undefined, memory: undefined })).toEqual({ width: 720, height: 1280 });
  });
});

describe('chooseRecorderType', () => {
  const only = (...types: string[]) => (type: string) => types.includes(type);

  it('prefers MP4 with H.264, as social platforms want', () => {
    expect(chooseRecorderType(only('video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9')))
      .toEqual({ recorderType: 'video/mp4;codecs=avc1', mime: 'video/mp4', webmOnly: false });
  });
  it('takes plain MP4 next', () => {
    expect(chooseRecorderType(only('video/mp4', 'video/webm;codecs=vp8')))
      .toEqual({ recorderType: 'video/mp4', mime: 'video/mp4', webmOnly: false });
  });
  it('falls back to WebM and says so', () => {
    expect(chooseRecorderType(only('video/webm;codecs=vp9', 'video/webm;codecs=vp8')))
      .toEqual({ recorderType: 'video/webm;codecs=vp9', mime: 'video/webm', webmOnly: true });
    expect(chooseRecorderType(only('video/webm;codecs=vp8')))
      .toEqual({ recorderType: 'video/webm;codecs=vp8', mime: 'video/webm', webmOnly: true });
    expect(chooseRecorderType(only('video/webm')))
      .toEqual({ recorderType: 'video/webm', mime: 'video/webm', webmOnly: true });
  });
  it('gives null when the browser cannot record at all', () => {
    expect(chooseRecorderType(only())).toBeNull();
  });
});

describe('simpleVideoFileName', () => {
  it('names the file after the hook, with the right ending', () => {
    expect(simpleVideoFileName('Smile brighter this winter!', 'video/mp4')).toBe('smile-brighter-this-winter.mp4');
    expect(simpleVideoFileName('', 'video/webm')).toBe('simple-video.webm');
    expect(simpleVideoFileName('A'.repeat(100), 'video/mp4')).toBe(`${'a'.repeat(40)}.mp4`);
  });
});
