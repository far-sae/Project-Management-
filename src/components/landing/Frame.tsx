import React from "react";
import { cn } from "@/lib/utils";

/**
 * The column the homepage is drawn in. Its two side lines run down the whole
 * page and each section closes with a line across, so the page reads as one
 * ruled sheet. No cards, no shadows: the lines do the separating.
 */
export const Frame: React.FC<{ className?: string; marks?: boolean; children: React.ReactNode }> = ({ className, marks, children }) => (
  <div className={cn("relative mx-auto w-full max-w-6xl border-border xl:border-x", className)}>
    {marks && (
      <>
        <Mark className="-left-[5px] -top-[5px]" />
        <Mark className="-right-[5px] -top-[5px]" />
      </>
    )}
    {children}
  </div>
);

/** A small cross where a line across meets a side line. */
const Mark: React.FC<{ className: string }> = ({ className }) => (
  <svg
    viewBox="0 0 9 9"
    aria-hidden="true"
    className={cn("pointer-events-none absolute z-10 hidden h-[9px] w-[9px] text-foreground/45 xl:block", className)}
  >
    <path d="M4.5 0v9M0 4.5h9" fill="none" stroke="currentColor" strokeWidth="1" />
  </svg>
);

/** The side padding every section shares, so text lines up down the page. */
export const PAD = "px-4 sm:px-8 lg:px-10";

/** A button that answers the press: it gives a little, at once. */
export const PRESS = "transition-[transform,background-color,border-color,color] duration-150 ease-out active:scale-[0.97]";
