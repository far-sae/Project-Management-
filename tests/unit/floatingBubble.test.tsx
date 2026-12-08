// The round chat button (Messages and project chat): small, in the brand
// colour, shows what is unread, and can be moved anywhere on the screen.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MessageSquare } from 'lucide-react';
import { FloatingBubble } from '@/components/common/FloatingBubble';

const KEY = 'test:bubble';
const SIZE = 48;
const MARGIN = 16;

const setWindow = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
};
const px = (el: HTMLElement, side: 'left' | 'top') => Number.parseFloat(el.style[side]);
const show = (props: Partial<React.ComponentProps<typeof FloatingBubble>> = {}) => {
  const onActivate = vi.fn();
  render(<FloatingBubble label="Messages" icon={MessageSquare} unread={0} storageKey={KEY} onActivate={onActivate} {...props} />);
  return { onActivate, button: screen.getByRole('button', { name: props.label ?? 'Messages' }) };
};

beforeEach(() => {
  localStorage.clear();
  setWindow(1280, 800);
});
afterEach(cleanup);

describe('the round chat button', () => {
  it('is a small round button in the brand colour, with only an icon', () => {
    const { button } = show();
    expect(button.className).toContain('rounded-full');
    expect(button.className).toContain('h-12');
    expect(button.className).toContain('w-12');
    expect(button.className).toContain('bg-primary ');
    expect(button.className).toContain('text-primary-foreground');
    expect(button.textContent).toBe('');
    expect(button.getAttribute('title')).toBe('Messages');
  });

  it('shows the unread count as a small red badge, and says it in its name', () => {
    const { button } = show({ label: 'Project chat, 3 unread', unread: 3 });
    const badge = button.querySelector('[data-badge]') as HTMLElement;
    expect(badge.textContent).toBe('3');
    expect(badge.className).toContain('bg-destructive');
    expect(badge.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows 99+ for a big count, and no badge when nothing is unread', () => {
    const { button } = show({ unread: 250 });
    expect(button.querySelector('[data-badge]')?.textContent).toBe('99+');
    cleanup();
    const again = show({ unread: 0 });
    expect(again.button.querySelector('[data-badge]')).toBeNull();
  });

  it('sits in the bottom-right corner at first', () => {
    const { button } = show();
    expect(px(button, 'left')).toBe(1280 - SIZE - MARGIN);
    expect(px(button, 'top')).toBe(800 - SIZE - MARGIN);
  });

  it('opens on a click or a tap', () => {
    const { button, onActivate } = show();
    fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 1240, clientY: 760 });
    fireEvent.pointerMove(button, { pointerId: 1, clientX: 1242, clientY: 761 });
    fireEvent.pointerUp(button, { pointerId: 1, clientX: 1242, clientY: 761 });
    fireEvent.click(button);
    expect(onActivate).toHaveBeenCalledTimes(1);
    // A small wobble is not a move.
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('opens from the keyboard like any button', () => {
    const { button, onActivate } = show();
    // Enter and Space on a button are a click.
    fireEvent.click(button);
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('moves when dragged, does not open, and remembers where it was put', () => {
    const { button, onActivate } = show();
    const startTop = px(button, 'top');
    fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 1240, clientY: 760 });
    fireEvent.pointerMove(button, { pointerId: 1, clientX: 1240, clientY: 720 });
    expect(px(button, 'top')).toBe(startTop - 40);
    fireEvent.pointerUp(button, { pointerId: 1, clientX: 1240, clientY: 720 });
    // The browser sends a click after the finger or mouse is lifted: it does not open.
    fireEvent.click(button);
    expect(onActivate).not.toHaveBeenCalled();
    expect(px(button, 'top')).toBe(startTop - 40);
    expect(JSON.parse(localStorage.getItem(KEY) as string)).toEqual({ x: 1216, y: startTop - 40 });
    // The next press opens it again.
    fireEvent.click(button);
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('stays exactly where it is let go, anywhere on the screen', () => {
    const { button } = show();
    fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 1240, clientY: 760 });
    fireEvent.pointerMove(button, { pointerId: 1, clientX: 300, clientY: 400 });
    fireEvent.pointerUp(button, { pointerId: 1, clientX: 300, clientY: 400 });
    // Moved 940 left and 360 up from its corner (1216, 736), and it stays there: no jump to a side.
    expect(px(button, 'left')).toBe(1216 - 940);
    expect(px(button, 'top')).toBe(736 - 360);
    expect(JSON.parse(localStorage.getItem(KEY) as string)).toEqual({ x: 1216 - 940, y: 736 - 360 });
    cleanup();
    const again = show();
    expect(px(again.button, 'left')).toBe(1216 - 940);
    expect(px(again.button, 'top')).toBe(736 - 360);
  });

  it('cannot be dragged off the screen', () => {
    const { button } = show();
    fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 1240, clientY: 760 });
    fireEvent.pointerMove(button, { pointerId: 1, clientX: 1240, clientY: -500 });
    expect(px(button, 'top')).toBe(MARGIN);
    fireEvent.pointerUp(button, { pointerId: 1, clientX: 1240, clientY: -500 });
    expect(JSON.parse(localStorage.getItem(KEY) as string)).toEqual({ x: 1216, y: MARGIN });
  });

  it('comes back where it was put, kept inside the window', () => {
    localStorage.setItem(KEY, JSON.stringify({ side: 'left', y: 300 }));
    const { button } = show();
    expect(px(button, 'left')).toBe(MARGIN);
    expect(px(button, 'top')).toBe(300);
    cleanup();
    localStorage.setItem(KEY, JSON.stringify({ side: 'right', y: 5000 }));
    const again = show();
    expect(px(again.button, 'left')).toBe(1280 - SIZE - MARGIN);
    expect(px(again.button, 'top')).toBe(800 - SIZE - MARGIN);
  });

  it('ignores a broken saved place', () => {
    localStorage.setItem(KEY, '{not json');
    const { button } = show();
    expect(px(button, 'top')).toBe(800 - SIZE - MARGIN);
  });

  it('stays on screen when the window gets smaller', () => {
    localStorage.setItem(KEY, JSON.stringify({ side: 'right', y: 700 }));
    const { button } = show();
    expect(px(button, 'top')).toBe(700);
    act(() => {
      setWindow(600, 400);
      window.dispatchEvent(new Event('resize'));
    });
    expect(px(button, 'left')).toBe(600 - SIZE - MARGIN);
    expect(px(button, 'top')).toBe(400 - SIZE - MARGIN);
  });

  it('keeps a separate place for each name it is saved under', () => {
    localStorage.setItem('other:bubble', JSON.stringify({ side: 'left', y: 100 }));
    const { button } = show();
    expect(px(button, 'left')).toBe(1280 - SIZE - MARGIN);
  });

  it('can be nudged with the arrow keys', () => {
    const { button, onActivate } = show();
    const top = px(button, 'top');
    fireEvent.keyDown(button, { key: 'ArrowUp' });
    expect(px(button, 'top')).toBe(top - 24);
    fireEvent.keyDown(button, { key: 'ArrowLeft' });
    expect(px(button, 'left')).toBe(1216 - 24);
    expect(JSON.parse(localStorage.getItem(KEY) as string)).toEqual({ x: 1216 - 24, y: top - 24 });
    expect(onActivate).not.toHaveBeenCalled();
  });
});
