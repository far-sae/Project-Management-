import React from 'react';
import { cn } from '@/lib/utils';
import { HeaderClock } from '@/components/time/HeaderClock';

interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Buttons / selects on the right; wraps under the title on narrow screens. */
  actions?: React.ReactNode;
  /** The clock at the right end (a page with no AppHeader). Only one per page: see tests/unit/clockEverywhere.test.tsx. */
  clock?: boolean;
  className?: string;
}

/** Title row at the top of a page body: heading, one-line description, actions. */
export const PageHeader: React.FC<PageHeaderProps> = ({ title, description, actions, clock, className }) => (
  <div className={cn('flex flex-wrap items-end justify-between gap-x-4 gap-y-3', className)}>
    <div className="min-w-0 flex-1 basis-72">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
      {description && (
        <p className="mt-1 max-w-2xl text-pretty text-sm text-muted-foreground">{description}</p>
      )}
    </div>
    {(actions || clock) && <div className="flex flex-wrap items-center gap-2">{actions}{clock && <HeaderClock />}</div>}
  </div>
);

export default PageHeader;
