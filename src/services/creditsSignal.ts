// "Something that may cost credits just happened": the places that show the
// balance read it again, at once and once more a few seconds later (a call or
// an email is charged by the server a moment after it ends).
const listeners = new Set<() => void>();
const timers: number[] = [];

/** Read again 0.8 seconds from now and 6 seconds from now. Several in a row count as one. */
export function creditsChanged(): void {
  if (typeof window === 'undefined') return;
  while (timers.length) window.clearTimeout(timers.pop());
  const tell = () => { for (const listener of [...listeners]) listener(); };
  timers.push(window.setTimeout(tell, 800), window.setTimeout(tell, 6000));
}

/** Called each time the balance should be read again. Returns how to stop listening. */
export function onCreditsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
