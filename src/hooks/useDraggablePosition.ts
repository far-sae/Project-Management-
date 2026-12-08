// Where a small floating button (the round chat buttons) sits on the screen.
// It can be dragged with a mouse or a finger and nudged with the arrow keys;
// when let go it stays exactly where it was put, and the place is remembered in
// this browser. It is always kept inside the window, also after the window gets
// smaller.
import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A remembered place: how far from the left and from the top, in px. Places
 * saved before the button could stand anywhere only say which side.
 */
export interface BubbleSpot {
  x?: number;
  side?: 'left' | 'right';
  y: number;
}

interface Options {
  /** Where the place is remembered (localStorage). Null: not remembered. */
  storageKey: string | null;
  /** Width and height of the button, in px. */
  size?: number;
  /** Space kept between the button and the edge of the window, in px. */
  margin?: number;
}

/** Below this many px a press is a click, not a drag. */
const DRAG_THRESHOLD = 5;
/** How far one arrow key moves the button up or down, in px. */
const NUDGE = 24;
/** How long after a drag the click the browser sends is ignored, in ms. */
const CLICK_GUARD_MS = 500;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

function readSpot(key: string | null): BubbleSpot | null {
  if (!key) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BubbleSpot>;
    if (typeof parsed.y !== 'number' || !Number.isFinite(parsed.y)) return null;
    if (typeof parsed.x === 'number' && Number.isFinite(parsed.x)) return { x: parsed.x, y: parsed.y };
    if (parsed.side === 'left' || parsed.side === 'right') return { side: parsed.side, y: parsed.y };
  } catch {
    /* a broken or blocked store: the button starts in its corner */
  }
  return null;
}

function writeSpot(key: string | null, spot: BubbleSpot): void {
  if (!key) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(spot));
  } catch {
    /* storage unavailable: the place holds for this visit only */
  }
}

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

export interface DraggablePosition {
  left: number;
  top: number;
  dragging: boolean;
  handlers: {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => void;
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
  };
  /** True (once) for the click that follows a drag: that click must not open anything. */
  consumeClick: () => boolean;
}

export function useDraggablePosition({ storageKey, size = 48, margin = 16 }: Options): DraggablePosition {
  const [store, setStore] = useState(() => ({ key: storageKey, spot: readSpot(storageKey) }));
  // Another person (or another button) signed in: read their place, with no flash.
  if (store.key !== storageKey) setStore({ key: storageKey, spot: readSpot(storageKey) });
  const spot = store.key === storageKey ? store.spot : readSpot(storageKey);

  const [view, setView] = useState(viewport);
  useEffect(() => {
    const onResize = () => setView(viewport());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const press = useRef<{ pointerId: number | undefined; startX: number; startY: number; x: number; y: number; moved: boolean } | null>(null);
  const clickGuardUntil = useRef(0);

  const minX = margin;
  const maxX = view.width - size - margin;
  const minY = margin;
  const maxY = view.height - size - margin;
  const restLeft = spot?.x !== undefined
    ? clamp(spot.x, minX, maxX)
    : spot?.side === 'left' ? minX : Math.max(minX, maxX);
  const restTop = clamp(spot?.y ?? maxY, minY, maxY);

  const save = useCallback((next: BubbleSpot) => {
    setStore({ key: storageKey, spot: next });
    writeSpot(storageKey, next);
  }, [storageKey]);

  const finish = (e: React.PointerEvent<HTMLElement>, keep: boolean) => {
    const p = press.current;
    if (!p || (p.pointerId !== undefined && e.pointerId !== undefined && p.pointerId !== e.pointerId)) return;
    press.current = null;
    try {
      if (p.pointerId !== undefined) e.currentTarget.releasePointerCapture?.(p.pointerId);
    } catch {
      /* the capture was already gone */
    }
    if (!p.moved) return;
    setDrag(null);
    clickGuardUntil.current = Date.now() + CLICK_GUARD_MS;
    // It stays where it was let go: no jump to a side.
    if (keep) save({ x: clamp(p.x, minX, maxX), y: clamp(p.y, minY, maxY) });
  };

  const handlers: DraggablePosition['handlers'] = {
    onPointerDown: (e) => {
      // Only the main mouse button (a finger or pen press is button 0 as well).
      if (typeof e.button === 'number' && e.button > 0) return;
      clickGuardUntil.current = 0;
      press.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, x: restLeft, y: restTop, moved: false };
      try {
        if (e.pointerId !== undefined) e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        /* no capture: the drag still works while the pointer is over the button */
      }
    },
    onPointerMove: (e) => {
      const p = press.current;
      if (!p || (p.pointerId !== undefined && e.pointerId !== undefined && p.pointerId !== e.pointerId)) return;
      const dx = e.clientX - p.startX;
      const dy = e.clientY - p.startY;
      if (!p.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      p.moved = true;
      const x = clamp(restLeft + dx, minX, maxX);
      const y = clamp(restTop + dy, minY, maxY);
      p.x = x;
      p.y = y;
      setDrag({ x, y });
    },
    onPointerUp: (e) => finish(e, true),
    onPointerCancel: (e) => finish(e, true),
    onKeyDown: (e) => {
      let next: BubbleSpot | null = null;
      if (e.key === 'ArrowUp') next = { x: restLeft, y: clamp(restTop - NUDGE, minY, maxY) };
      else if (e.key === 'ArrowDown') next = { x: restLeft, y: clamp(restTop + NUDGE, minY, maxY) };
      else if (e.key === 'ArrowLeft') next = { x: clamp(restLeft - NUDGE, minX, maxX), y: restTop };
      else if (e.key === 'ArrowRight') next = { x: clamp(restLeft + NUDGE, minX, maxX), y: restTop };
      if (!next) return;
      e.preventDefault();
      save(next);
    },
  };

  const consumeClick = () => {
    if (Date.now() < clickGuardUntil.current) {
      clickGuardUntil.current = 0;
      return true;
    }
    return false;
  };

  return {
    left: drag ? drag.x : restLeft,
    top: drag ? drag.y : restTop,
    dragging: drag !== null,
    handlers,
    consumeClick,
  };
}
