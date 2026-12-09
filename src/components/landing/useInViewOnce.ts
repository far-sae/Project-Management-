// True from the moment an element is scrolled into view, and for good after
// that: a part of the homepage comes in once, and does not play again every
// time the visitor scrolls past it. Where the browser cannot watch scrolling,
// it is true at once, so nothing ever stays hidden. `share` is how much of the
// element must show (0.15 is 15%): for a part that can be taller than the
// screen, ask for 0, or on a small screen it would never count as seen.
import { useEffect, useRef, useState } from 'react';

export function useInViewOnce<T extends Element>(margin = '0px 0px -15% 0px', share = 0.15): { ref: React.RefObject<T>; seen: boolean } {
  const ref = useRef<T>(null);
  const canWatch = typeof IntersectionObserver !== 'undefined';
  const [seen, setSeen] = useState(!canWatch);

  useEffect(() => {
    const el = ref.current;
    if (!el || seen || typeof IntersectionObserver === 'undefined') return;
    const watcher = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setSeen(true);
        watcher.disconnect();
      }
    }, { rootMargin: margin, threshold: share });
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [seen, margin, share]);

  return { ref, seen };
}

export default useInViewOnce;
