// The backgrounds a person can choose for their camera: none, blur, a ready-made
// picture, or a picture of their own that stays in their browser.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CALL_BACKGROUNDS, OWN_BACKGROUND, backgroundChoice, ownBackground, rememberOwnBackground } from '@/services/livekit/callBackgrounds';

describe('call backgrounds', () => {
  it('has ready-made pictures, each a file the site serves', () => {
    expect(CALL_BACKGROUNDS.length).toBeGreaterThanOrEqual(6);
    for (const b of CALL_BACKGROUNDS) {
      expect(b.src).toMatch(/^\/call-backgrounds\/[a-z-]+\.jpg$/);
      expect(existsSync(join(process.cwd(), 'public', b.src))).toBe(true);
      expect(b.label.length).toBeGreaterThan(0);
    }
    expect(new Set(CALL_BACKGROUNDS.map((b) => b.id)).size).toBe(CALL_BACKGROUNDS.length);
  });

  it('turns a choice into what the camera needs', () => {
    const first = CALL_BACKGROUNDS[0]!;
    expect(backgroundChoice('none')).toEqual({ mode: 'none' });
    expect(backgroundChoice('blur')).toEqual({ mode: 'blur' });
    expect(backgroundChoice(`image:${first.id}`)).toEqual({ mode: 'image', src: first.src });
    expect(backgroundChoice('image:nothing-like-this')).toBeNull();
  });

  it('keeps your own picture for this visit only', () => {
    rememberOwnBackground(null);
    expect(ownBackground()).toBeNull();
    expect(backgroundChoice(OWN_BACKGROUND)).toBeNull();
    rememberOwnBackground('data:image/png;base64,AAAA');
    expect(backgroundChoice(OWN_BACKGROUND)).toEqual({ mode: 'image', src: 'data:image/png;base64,AAAA' });
  });
});
