import { toast } from 'sonner';
import { publicText } from '@/lib/publicError';

/**
 * A safety net under every error and warning pop-up in the app.
 *
 * Most pop-ups are given a sentence that already went through publicMessage().
 * This catches the rest: whatever text reaches a pop-up of any kind, headline
 * or small print, is checked once more, so a raw database or network error
 * cannot appear on screen even from code that forgot to check it.
 */

let installed = false;

/** The small print under a pop-up's headline is text a person reads too. */
function checked(options: unknown): unknown {
  if (!options || typeof options !== 'object') return options;
  const description = (options as { description?: unknown }).description;
  return typeof description === 'string' ? { ...options, description: publicText(description) } : options;
}

export function installPublicToasts(): void {
  if (installed) return;
  installed = true;
  // Every kind: a notice or a success can carry the wrong words as easily as an error can.
  for (const kind of ['error', 'warning', 'info', 'message', 'success'] as const) {
    const original = toast[kind];
    if (typeof original !== 'function') continue;
    toast[kind] = ((message: unknown, options?: unknown, ...rest: unknown[]) => {
      const args = [typeof message === 'string' ? publicText(message) : message, ...(options === undefined ? [] : [checked(options)]), ...rest];
      return (original as (...a: unknown[]) => unknown)(...args);
    }) as typeof original;
  }
}
