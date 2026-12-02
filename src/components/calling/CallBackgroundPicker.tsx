import React, { useEffect, useState } from 'react';
import { Ban, ImagePlus, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CallVideoEffect } from '@/services/webrtc/types';
import {
  CALL_BACKGROUNDS,
  OWN_BACKGROUND,
  OWN_BACKGROUND_MAX_BYTES,
  ownBackground,
  rememberOwnBackground,
} from '@/services/livekit/callBackgrounds';

export const NOT_A_PICTURE_MESSAGE = 'Choose a picture (JPG, PNG or WebP) smaller than 8 MB.';
const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const tile =
  'group relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-md border border-[#3a3a3a] bg-[#2a2a2a] text-white transition-[border-color,box-shadow] hover:border-[#737373] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80';
const chosenTile = 'border-white ring-2 ring-white';

/**
 * The choice of what is behind you on camera, opened from the call controls:
 * no effect, blur, the ready-made pictures, or a picture of your own (read here
 * in the browser and never uploaded).
 */
export const CallBackgroundPicker: React.FC<{
  current: CallVideoEffect;
  onChoose: (effect: CallVideoEffect) => void;
  onClose: () => void;
}> = ({ current, onChoose, onClose }) => {
  const [problem, setProblem] = useState<string | null>(null);
  const [own, setOwn] = useState<string | null>(() => ownBackground());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (!PICTURE_TYPES.includes(file.type) || file.size > OWN_BACKGROUND_MAX_BYTES) {
      setProblem(NOT_A_PICTURE_MESSAGE);
      return;
    }
    setProblem(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      rememberOwnBackground(reader.result);
      setOwn(reader.result);
      onChoose(OWN_BACKGROUND);
    };
    reader.onerror = () => setProblem(NOT_A_PICTURE_MESSAGE);
    reader.readAsDataURL(file);
  };

  const option = (effect: CallVideoEffect, label: string, body: React.ReactNode) => (
    <li key={effect} className="list-none">
      <button
        type="button"
        aria-label={label}
        aria-pressed={current === effect}
        title={label}
        onClick={() => onChoose(effect)}
        className={cn(tile, current === effect && chosenTile)}
      >
        {body}
      </button>
    </li>
  );

  return (
    <div
      role="dialog"
      aria-label="Background"
      className={cn(
        'z-20 rounded-xl border border-[#3a3a3a] bg-[#1c1c1c] p-3 text-white shadow-[0_12px_32px_rgba(0,0,0,0.4)]',
        // Above the button on a wide screen; across the bottom on a phone.
        'fixed inset-x-4 bottom-24 sm:absolute sm:inset-x-auto sm:bottom-full sm:left-1/2 sm:mb-2 sm:w-80 sm:-translate-x-1/2',
      )}
    >
      <p className="mb-2 text-sm font-semibold">Background</p>
      <ul className="grid grid-cols-3 gap-2">
        {option('none', 'No effect', <Ban className="h-5 w-5 text-[#a3a3a3]" aria-hidden />)}
        {option(
          'blur',
          'Blur',
          <>
            <span aria-hidden className="absolute inset-0 bg-[linear-gradient(135deg,#6b7280,#9ca3af,#4b5563)] blur-[3px]" />
            <Sparkles className="relative h-5 w-5" aria-hidden />
          </>,
        )}
        {CALL_BACKGROUNDS.map((b) =>
          option(
            `image:${b.id}`,
            b.label,
            <img src={b.src} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />,
          ),
        )}
        {own &&
          option(
            OWN_BACKGROUND,
            'Your picture',
            <img src={own} alt="" className="absolute inset-0 h-full w-full object-cover" />,
          )}
        <li className="list-none">
          <label className={cn(tile, 'cursor-pointer flex-col gap-0.5 text-xs text-[#d4d4d4] focus-within:ring-2 focus-within:ring-white/80')}>
            <ImagePlus className="h-5 w-5" aria-hidden />
            <span>Add</span>
            <input
              type="file"
              accept={PICTURE_TYPES.join(',')}
              aria-label="Your own picture"
              className="sr-only"
              onChange={(e) => {
                onFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
        </li>
      </ul>
      {problem ? (
        <p role="alert" className="mt-2 text-xs text-[#fda29b]">{problem}</p>
      ) : (
        <p className="mt-2 text-xs text-[#a3a3a3]">Your own picture stays on this computer.</p>
      )}
    </div>
  );
};
