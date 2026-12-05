import React from 'react';
import { NOT_ON_YET_MESSAGE } from '@/lib/publicError';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';

/** What the people who run the site read next to a set-up hint, so they know a customer does not see it. */
export const ONLY_YOU_MARK = 'Only you see this';

/** The mark itself, for a hint that is a block of its own: put it inside the block. */
export const OnlyYouMark: React.FC = () => (
  <span className="mr-1.5 inline-block whitespace-nowrap rounded border border-border bg-muted px-1 py-px align-baseline text-[0.625rem] font-medium uppercase leading-4 tracking-wide text-muted-foreground">
    {ONLY_YOU_MARK}
  </span>
);

/**
 * Words about how the site is set up (which file to run, which setting to add).
 * The people who run the site read them, with a mark that says only they do;
 * everybody else reads one neutral sentence, because none of it is theirs to
 * act on.
 */
export const SetupHint: React.FC<{
  /** The set-up instructions. */
  children: React.ReactNode;
  /** What everybody else reads instead. */
  other?: React.ReactNode;
  /** False where the hint is a block of its own: the mark would sit outside it. */
  mark?: boolean;
}> = ({ children, other = NOT_ON_YET_MESSAGE, mark = true }) => {
  if (!useInternalsVisible()) return <>{other}</>;
  if (!mark) return <>{children}</>;
  return (
    <>
      <OnlyYouMark />
      {children}
    </>
  );
};
