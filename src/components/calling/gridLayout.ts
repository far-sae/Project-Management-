/**
 * Best-fit video grid (the Meet / Teams approach): try every column count
 * and keep the one that gives the biggest 16:9 tiles that still fit the
 * stage in both directions. Nobody gets cut off, whatever the window size.
 *
 * Whole rows are preferred: 3 people are 3 tiles side by side, not two on top
 * and one below (which reads as a grid of 4 with a gap), as long as the tiles
 * stay at least FULL_ROWS_SHARE of the biggest size. Otherwise (5 people on a
 * wide screen, say) the biggest tiles win and the last row is shorter.
 */
export const FULL_ROWS_SHARE = 0.6;
/** Two whole-row layouts this close in size count as the same size. */
export const NEARLY_AS_BIG = 0.9;
export interface GridLayout {
  cols: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
}

export function bestGridLayout(
  count: number,
  width: number,
  height: number,
  gap: number,
  aspect = 16 / 9,
): GridLayout {
  const n = Math.max(1, Math.floor(count));
  let best: GridLayout = { cols: 1, rows: n, tileWidth: 0, tileHeight: 0 };
  let bestFull: GridLayout | null = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const maxW = (width - gap * (cols - 1)) / cols;
    const maxH = (height - gap * (rows - 1)) / rows;
    if (maxW <= 0 || maxH <= 0) continue;
    const tileWidth = Math.floor(Math.min(maxW, maxH * aspect));
    const tileHeight = Math.floor(tileWidth / aspect);
    const layout = { cols, rows, tileWidth, tileHeight };
    if (tileWidth > best.tileWidth) best = layout;
    // Every row full: no empty place at the end. On a wide stage, a layout with more
    // columns wins when its tiles are nearly as big (3 side by side, not 3 stacked).
    if (n % cols === 0) {
      const wide = width >= height;
      if (!bestFull || tileWidth > bestFull.tileWidth || (wide && tileWidth >= bestFull.tileWidth * NEARLY_AS_BIG)) bestFull = layout;
    }
  }
  if (bestFull && bestFull.tileWidth >= best.tileWidth * FULL_ROWS_SHARE) return bestFull;
  return best;
}
