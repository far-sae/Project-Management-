// The shared motion of the AI screens, so every one of them moves the same way.
//
//   <AiWorking label="Finding buyer groups" steps={[...]} at={1} />
//       While the AI works: a small spark that breathes, a light that runs
//       along the words, and (when given) the steps, ticked off one by one.
//   <AiReveal>{rows}</AiReveal>
//       What the AI found comes in one after another (a short rise and fade).
//       It adds a class and a delay to each child; it puts no element around
//       them, so it works inside a <ul>, a grid or a table body.
//   <AiWords text="..." />
//       A sentence the AI wrote appears word by word, once.
//
// Why it moves: an AI answer takes seconds to minutes and is seen now and
// then, not all day. The motion says "it is working" and lets the result
// arrive without a jump. Transform and opacity only; the curves and classes
// are in src/index.css (ai-rise-sm, ai-pop, ai-word, ai-sheen, ai-breathe).
// For somebody who asked for less motion everything only fades, and the
// light stands still.
import React from 'react';
import { Check, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';

interface WorkingProps {
  /** What is being done, in a few words (no dots at the end). */
  label: string;
  /** The steps of the work, in order. */
  steps?: string[];
  /** The step being done now (0 is the first). Steps before it are ticked. */
  at?: number;
  className?: string;
}

export const AiWorking: React.FC<WorkingProps> = ({ label, steps, at = 0, className }) => (
  <div role="status" aria-live="polite" className={cn('ai-rise-sm flex flex-col gap-3', className)}>
    <p className="flex items-center gap-2 text-sm font-medium">
      <Sparkles className="ai-breathe h-4 w-4 shrink-0 text-primary" aria-hidden />
      <span className="ai-sheen">{label}</span>
    </p>
    {steps && steps.length > 0 && (
      <ol className="flex flex-col gap-1.5 pl-6 text-sm">
        {steps.map((step, i) => {
          const state = i < at ? 'done' : i === at ? 'now' : 'next';
          return (
            <li
              key={step}
              data-state={state}
              aria-current={state === 'now' ? 'step' : undefined}
              className={cn('flex items-center gap-2', state === 'next' ? 'text-muted-foreground/60' : 'text-muted-foreground')}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
                {state === 'done' && <Check className="ai-pop h-3.5 w-3.5 text-success" />}
                {state === 'now' && <span className="ai-breathe h-1.5 w-1.5 rounded-full bg-primary" />}
                {state === 'next' && <span className="h-1 w-1 rounded-full bg-muted-foreground/40" />}
              </span>
              {state === 'now' ? <span className="ai-sheen">{step}</span> : <span>{step}</span>}
              {state === 'done' && <span className="sr-only">(done)</span>}
            </li>
          );
        })}
      </ol>
    )}
  </div>
);

interface RevealProps {
  children: React.ReactNode;
  /** The time between one child and the next, in milliseconds. */
  step?: number;
  /** After this many children the delay stops growing, so a long list does not keep people waiting. */
  max?: number;
}

export const AiReveal: React.FC<RevealProps> = ({ children, step = 45, max = 8 }) => {
  let shown = 0;
  return (
    <>
      {React.Children.map(children, (child) => {
        if (!React.isValidElement<{ className?: string; style?: React.CSSProperties }>(child)) return child;
        const delay = Math.min(shown, max) * step;
        shown += 1;
        return React.cloneElement(child, {
          className: cn(child.props.className, 'ai-rise-sm'),
          style: { ...child.props.style, animationDelay: `${delay}ms` },
        });
      })}
    </>
  );
};

/** Above this many words a text comes in as one piece. */
const WORDS_AT_MOST = 60;
/** All the words are in within about this long, however many there are. */
const WORDS_WITHIN_MS = 900;

export const AiWords: React.FC<{ text: string; className?: string }> = ({ text, className }) => {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length > WORDS_AT_MOST) return <span className={cn('ai-rise-sm inline-block', className)}>{text}</span>;
  const gap = Math.min(28, Math.floor(WORDS_WITHIN_MS / Math.max(words.length, 1)));
  return (
    <span aria-label={text} className={className}>
      {words.map((word, i) => (
        <React.Fragment key={i}>
          <span aria-hidden="true" className="ai-word" style={{ animationDelay: `${i * gap}ms` }}>{word}</span>
          {i < words.length - 1 ? ' ' : ''}
        </React.Fragment>
      ))}
    </span>
  );
};
