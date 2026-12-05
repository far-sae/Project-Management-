// Upright bars without a chart library: the charts of the Analytics tab.
import React from 'react';
import { cn } from '@/lib/utils';

/** Upright bars, one for each item. The tallest fills the height; a hover or a screen reader gets the exact count. */
export const Columns: React.FC<{ label: string; items: Array<{ key: string; label: string; value: number; extra?: number; say: string }>; showEvery?: number }> = ({ label, items, showEvery = 1 }) => {
  const top = Math.max(1, ...items.map((i) => i.value + (i.extra ?? 0)));
  return (
    <ol aria-label={label} className="flex h-40 items-end gap-1 px-4 pb-2 pt-4">
      {items.map((item, i) => (
        <li key={item.key} aria-label={item.say} title={item.say} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
          <span className="flex w-full flex-1 flex-col justify-end">
            {(item.extra ?? 0) > 0 && <span className="w-full rounded-t-sm bg-destructive/70" style={{ height: `${((item.extra ?? 0) / top) * 100}%` }} />}
            <span className={cn('w-full bg-primary', (item.extra ?? 0) > 0 ? '' : 'rounded-t-sm', item.value === 0 && 'bg-transparent')} style={{ height: `${(item.value / top) * 100}%` }} />
          </span>
          <span className="h-4 truncate text-[10px] leading-4 text-muted-foreground" aria-hidden>{i % showEvery === 0 ? item.label : ''}</span>
        </li>
      ))}
    </ol>
  );
};
