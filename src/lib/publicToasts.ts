import { toast } from 'sonner';
import { publicNotice, publicText } from '@/lib/publicError';
import { isOutOfCredits, withTopUp } from '@/lib/outOfCredits';

/**
 * A safety net under every error and warning pop-up in the app.
 *
 * Most pop-ups are given a sentence that already went through publicMessage().
 * This catches the rest: whatever text reaches a pop-up of any kind, headline
 * or small print, is checked once more, so a raw database or network error
 * cannot appear on screen even from code that forgot to check it.
 */

let installed = false;

type Check = (text: string) => string;

/** The small print under a pop-up's headline is text a person reads too. */
function checked(options: unknown, check: Check): unknown {
  if (!options || typeof options !== 'object') return options;
  const description = (options as { description?: unknown }).description;
  return typeof description === 'string' ? { ...options, description: check(description) } : options;
}

export function installPublicToasts(): void {
  if (installed) return;
  installed = true;
  // Every kind: a notice or a success can carry the wrong words as easily as an error can.
  // An error is checked for everything. A success, a notice or a message mostly names what the
  // person just did ("Twilio deleted", "Done: Data migration"), so there only what is
  // unmistakably a raw error or a set-up message is taken out.
  for (const kind of ['error', 'warning', 'info', 'message', 'success'] as const) {
    const original = toast[kind];
    if (typeof original !== 'function') continue;
    const check: Check = kind === 'error' || kind === 'warning' ? (text) => publicText(text) : publicNotice;
    toast[kind] = ((message: unknown, options?: unknown, ...rest: unknown[]) => {
      const text = typeof message === 'string' ? check(message) : message;
      // Out of credits: the owner and admins get a Top up button with the sentence.
      const extra = kind === 'error' && isOutOfCredits(text) ? withTopUp(options) : options;
      const args = [text, ...(extra === undefined ? [] : [checked(extra, check)]), ...rest];
      return (original as (...a: unknown[]) => unknown)(...args);
    }) as typeof original;
  }
}
