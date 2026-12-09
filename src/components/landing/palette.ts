// The colours of the homepage. Each area of the product has one, the way a
// folder has a colour: its tile, its screen and its card all wear it. The
// values are in src/index.css (--lp-*), once for light and once for dark.
// The class names are written out in full so Tailwind finds them.

export type Hue = 'violet' | 'blue' | 'teal' | 'amber' | 'green' | 'pink' | 'orange' | 'indigo';

export interface HueClasses {
  /** A full background in the colour, for a small mark with white inside. */
  solid: string;
  /** A light background in the colour, for a chip or a small tile. */
  soft: string;
  /** A very light background in the colour, for a large area. */
  wash: string;
  /** Text and icons in the colour. */
  ink: string;
  /** A border in the colour. */
  line: string;
  /** A border in the colour, shown when the pointer is on it. */
  hoverLine: string;
  /** The colour as light: behind something, blurred, so it seems to shine from there. */
  glow: string;
}

export const HUE: Record<Hue, HueClasses> = {
  violet: {
    solid: 'bg-[hsl(var(--lp-violet))]', soft: 'bg-[hsl(var(--lp-violet)/0.14)]', wash: 'bg-[hsl(var(--lp-violet)/0.08)]',
    ink: 'text-[hsl(var(--lp-violet))]', glow: 'bg-[hsl(var(--lp-violet)/0.5)]', line: 'border-[hsl(var(--lp-violet)/0.55)]', hoverLine: '[@media(hover:hover)]:hover:border-[hsl(var(--lp-violet)/0.55)]',
  },
  blue: {
    solid: 'bg-[hsl(var(--lp-blue))]', soft: 'bg-[hsl(var(--lp-blue)/0.14)]', wash: 'bg-[hsl(var(--lp-blue)/0.08)]',
    ink: 'text-[hsl(var(--lp-blue))]', glow: 'bg-[hsl(var(--lp-blue)/0.5)]', line: 'border-[hsl(var(--lp-blue)/0.55)]', hoverLine: '[@media(hover:hover)]:hover:border-[hsl(var(--lp-blue)/0.55)]',
  },
  teal: {
    solid: 'bg-[hsl(var(--lp-teal))]', soft: 'bg-[hsl(var(--lp-teal)/0.14)]', wash: 'bg-[hsl(var(--lp-teal)/0.08)]',
    ink: 'text-[hsl(var(--lp-teal))]', glow: 'bg-[hsl(var(--lp-teal)/0.5)]', line: 'border-[hsl(var(--lp-teal)/0.55)]', hoverLine: '[@media(hover:hover)]:hover:border-[hsl(var(--lp-teal)/0.55)]',
  },
  amber: {
    solid: 'bg-[hsl(var(--lp-amber))]', soft: 'bg-[hsl(var(--lp-amber)/0.16)]', wash: 'bg-[hsl(var(--lp-amber)/0.09)]',
    ink: 'text-[hsl(var(--lp-amber))]', glow: 'bg-[hsl(var(--lp-amber)/0.5)]', line: 'border-[hsl(var(--lp-amber)/0.6)]', hoverLine: '[@media(hover:hover)]:hover:border-[hsl(var(--lp-amber)/0.6)]',
  },
  green: {
    solid: 'bg-[hsl(var(--lp-green))]', soft: 'bg-[hsl(var(--lp-green)/0.14)]', wash: 'bg-[hsl(var(--lp-green)/0.08)]',
    ink: 'text-[hsl(var(--lp-green))]', glow: 'bg-[hsl(var(--lp-green)/0.5)]', line: 'border-[hsl(var(--lp-green)/0.55)]', hoverLine: '[@media(hover:hover)]:hover:border-[hsl(var(--lp-green)/0.55)]',
  },
  pink: {
    solid: 'bg-[hsl(var(--lp-pink))]', soft: 'bg-[hsl(var(--lp-pink)/0.14)]', wash: 'bg-[hsl(var(--lp-pink)/0.08)]',
    ink: 'text-[hsl(var(--lp-pink))]', glow: 'bg-[hsl(var(--lp-pink)/0.5)]', line: 'border-[hsl(var(--lp-pink)/0.55)]', hoverLine: '[@media(hover:hover)]:hover:border-[hsl(var(--lp-pink)/0.55)]',
  },
  orange: {
    solid: 'bg-[hsl(var(--lp-orange))]', soft: 'bg-[hsl(var(--lp-orange)/0.14)]', wash: 'bg-[hsl(var(--lp-orange)/0.08)]',
    ink: 'text-[hsl(var(--lp-orange))]', glow: 'bg-[hsl(var(--lp-orange)/0.5)]', line: 'border-[hsl(var(--lp-orange)/0.55)]', hoverLine: '[@media(hover:hover)]:hover:border-[hsl(var(--lp-orange)/0.55)]',
  },
  indigo: {
    solid: 'bg-[hsl(var(--lp-indigo))]', soft: 'bg-[hsl(var(--lp-indigo)/0.14)]', wash: 'bg-[hsl(var(--lp-indigo)/0.08)]',
    ink: 'text-[hsl(var(--lp-indigo))]', glow: 'bg-[hsl(var(--lp-indigo)/0.5)]', line: 'border-[hsl(var(--lp-indigo)/0.55)]', hoverLine: '[@media(hover:hover)]:hover:border-[hsl(var(--lp-indigo)/0.55)]',
  },
};

/** The width the words of the page keep to. The colours behind them run from edge to edge. */
export const WRAP = 'mx-auto w-full max-w-[90rem] px-5 sm:px-8 lg:px-12';

/** A round button that answers the press: it gives a little, at once. */
export const PILL = 'rounded-full px-6 transition-[transform,background-color,border-color,color] duration-150 ease-out active:scale-[0.97]';
