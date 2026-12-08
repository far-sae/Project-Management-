// A small round button that floats over the page: the closed "Messages" chat
// and the closed project chat. Icon only, in the brand colour (blue in light
// mode, orange in dark mode), with the unread count as a red badge on its
// corner. It can be dragged anywhere with a mouse or a finger; a short press
// still opens it. The place is remembered per person.
import React from 'react';
import { useDraggablePosition } from '@/hooks/useDraggablePosition';
import { cn } from '@/lib/utils';

export const BUBBLE_SIZE = 48;

interface FloatingBubbleProps {
  /** Said by screen readers and shown as the tooltip, e.g. "Project chat, 2 unread". */
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  unread: number;
  /** Where its place is remembered (localStorage); null to not remember it. */
  storageKey: string | null;
  onActivate: () => void;
  /** Stacking level, e.g. z-40. Below dialogs (z-50). */
  zClassName?: string;
}

export const FloatingBubble: React.FC<FloatingBubbleProps> = ({ label, icon: Icon, unread, storageKey, onActivate, zClassName = 'z-40' }) => {
  const { left, top, dragging, handlers, consumeClick } = useDraggablePosition({ storageKey, size: BUBBLE_SIZE });
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => {
        if (consumeClick()) return;
        onActivate();
      }}
      {...handlers}
      style={{ left, top }}
      className={cn(
        'pointer-events-auto fixed inline-flex h-12 w-12 touch-none select-none items-center justify-center rounded-full',
        'bg-primary text-primary-foreground shadow-[0_6px_20px_rgba(0,0,0,0.18)] hover:bg-primary/90',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        dragging
          ? 'cursor-grabbing'
          : 'cursor-pointer transition-[left,top,background-color] duration-200 ease-out motion-reduce:transition-none',
        zClassName,
      )}
    >
      <span aria-hidden className="inline-flex"><Icon className="h-5 w-5" /></span>
      {unread > 0 && (
        <span
          data-badge
          aria-hidden="true"
          className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-destructive px-[5px] text-center text-xs font-semibold leading-[18px] text-destructive-foreground tabular-nums ring-2 ring-background"
        >
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  );
};

export default FloatingBubble;
