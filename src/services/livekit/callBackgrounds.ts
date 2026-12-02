import type { CallVideoEffect } from '@/services/webrtc/types';

/**
 * What can be put behind a person on camera: nothing, a blur, one of the
 * pictures the site serves (public/call-backgrounds), or a picture of the
 * person's own. Their own picture is read in the browser and kept only for
 * this visit; it is never uploaded.
 */
export type CallBackground = { id: string; label: string; src: string };

export const CALL_BACKGROUNDS: CallBackground[] = [
  { id: 'soft-blue', label: 'Soft blue', src: '/call-backgrounds/soft-blue.jpg' },
  { id: 'sunset', label: 'Sunset', src: '/call-backgrounds/sunset.jpg' },
  { id: 'forest', label: 'Green hills', src: '/call-backgrounds/forest.jpg' },
  { id: 'studio', label: 'Grey studio', src: '/call-backgrounds/studio.jpg' },
  { id: 'night', label: 'Night lights', src: '/call-backgrounds/night.jpg' },
  { id: 'sand', label: 'Warm sand', src: '/call-backgrounds/sand.jpg' },
];

/** The choice that means "my own picture". */
export const OWN_BACKGROUND: CallVideoEffect = 'image:own';

/** Largest picture of one's own that is taken (bytes). */
export const OWN_BACKGROUND_MAX_BYTES = 8 * 1024 * 1024;

let own: string | null = null;

/** Keep (or forget, with null) the person's own picture for this visit. */
export function rememberOwnBackground(src: string | null): void {
  own = src;
}

export function ownBackground(): string | null {
  return own;
}

/** What the camera needs for a choice. */
export type BackgroundChoice = { mode: 'none' } | { mode: 'blur' } | { mode: 'image'; src: string };

/** The camera's part of a choice, or null when the picture is not known (any more). */
export function backgroundChoice(effect: CallVideoEffect): BackgroundChoice | null {
  if (effect === 'none') return { mode: 'none' };
  if (effect === 'blur') return { mode: 'blur' };
  if (effect === OWN_BACKGROUND) return own ? { mode: 'image', src: own } : null;
  const id = effect.slice('image:'.length);
  const found = CALL_BACKGROUNDS.find((b) => b.id === id);
  return found ? { mode: 'image', src: found.src } : null;
}

/** Said when a picture that was chosen cannot be found. */
export const BACKGROUND_GONE_MESSAGE = 'That picture is no longer here. Please choose it again.';
