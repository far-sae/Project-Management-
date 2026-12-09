// True from the moment an element is scrolled into view, and for good after
// that: a part of the homepage comes in once, and does not play again every
// time the visitor scrolls past it. Where the browser cannot watch scrolling,
// it is true at once, so nothing ever stays hidden.
import { useEffect, useRef, useState } from 'react';

export function useInViewOnce<T extends Element>(margin = '0px 0px -15% 0px'): { ref: React.RefObject<T>; seen: boolean } {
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
    }, { rootMargin: margin, threshold: 0.15 });
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [seen, margin]);

  return { ref, seen };
}

export default useInViewOnce;
