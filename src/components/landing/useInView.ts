// True while an element is on the screen, false again once it has left it
// completely: a part of the homepage that should play each time the visitor
// scrolls back to it. (useInViewOnce is the one that plays once and stays.)
// Where the browser cannot watch scrolling it is true at once, so nothing ever
// stays hidden. `share` is how much must show before it counts as in.
import { useEffect, useRef, useState } from 'react';

export function useInView<T extends Element>(margin = '0px 0px -10% 0px', share = 0.2): { ref: React.RefObject<T>; seen: boolean } {
  const ref = useRef<T>(null);
  const canWatch = typeof IntersectionObserver !== 'undefined';
  const [seen, setSeen] = useState(!canWatch);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const watcher = new IntersectionObserver((entries) => {
      for (const e of entries) {
        // Gone from the screen: ready to play again. In far enough: play.
        if (!e.isIntersecting) setSeen(false);
        else if ((e.intersectionRatio ?? 1) >= share) setSeen(true);
      }
    }, { rootMargin: margin, threshold: [0, share] });
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [margin, share]);

  return { ref, seen };
}

export default useInView;
