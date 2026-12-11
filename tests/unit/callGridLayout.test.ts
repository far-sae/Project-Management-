import { describe, expect, it } from 'vitest';
import { bestGridLayout } from '@/components/calling/gridLayout';

const fits = (count: number, w: number, h: number, gap = 12) => {
  const l = bestGridLayout(count, w, h, gap);
  expect(l.cols * l.rows).toBeGreaterThanOrEqual(count);
  expect(l.cols * l.tileWidth + gap * (l.cols - 1)).toBeLessThanOrEqual(w);
  expect(l.rows * l.tileHeight + gap * (l.rows - 1)).toBeLessThanOrEqual(h);
  return l;
};

describe('bestGridLayout', () => {
  it('shows 3 people as 3 tiles side by side, not as a grid of 4 with a gap', () => {
    for (const [w, h] of [[1280, 520], [1200, 700], [1920, 900]]) {
      const l = fits(3, w, h);
      expect([l.cols, l.rows], `${w}x${h}`).toEqual([3, 1]);
      expect(Math.round(l.tileWidth / l.tileHeight * 100) / 100).toBeCloseTo(16 / 9, 1);
    }
    // On a tall phone screen: one under the other.
    expect(fits(3, 390, 700).cols).toBe(1);
  });

  it('fills whole rows when the tiles stay large: 4 as 2 by 2, 6 as 3 by 2', () => {
    expect(fits(4, 1280, 520)).toMatchObject({ cols: 2, rows: 2 });
    expect(fits(6, 1280, 700)).toMatchObject({ cols: 3, rows: 2 });
    expect(fits(6, 1920, 900)).toMatchObject({ cols: 3, rows: 2 });
  });

  it('keeps one shorter row when whole rows would make everybody tiny (5 people)', () => {
    expect(fits(5, 1280, 520)).toMatchObject({ cols: 3, rows: 2 });
  });

  it('puts 2 people side by side on a wide screen', () => {
    expect(fits(2, 1280, 600).cols).toBe(2);
  });

  it('stacks 2 people on a tall phone screen', () => {
    expect(fits(2, 390, 700).cols).toBe(1);
  });

  it('always fits, for any number of people and window size', () => {
    for (const count of [1, 2, 3, 4, 5, 6, 7, 9, 12, 16]) {
      for (const [w, h] of [[1280, 520], [800, 600], [390, 700], [1920, 900], [600, 300]]) {
        fits(count, w, h);
      }
    }
  });

  it('never returns negative sizes for a tiny or unmeasured stage', () => {
    const l = bestGridLayout(4, 0, 0, 12);
    expect(l.tileWidth).toBeGreaterThanOrEqual(0);
    expect(l.tileHeight).toBeGreaterThanOrEqual(0);
  });
});
