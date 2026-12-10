// One agent at work on a message: a live card. Its line changes as it works
// ("Reading your projects…", "Writing the plan…") and the steps it finished
// appear under it. Pressing it opens what it did, step by step.
import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AlertCircle, Check, ChevronRight } from 'lucide-react';
import { agentOf } from '../../../api/_automation/shared/aiChat';
import type { AgentRun } from '@/lib/aiChat/run';
import { cn } from '@/lib/utils';
import { AgentAvatar, WorkingDots } from './AgentAvatar';

/** What the card says now. */
export function stateText(run: AgentRun): string {
  if (run.status === 'waiting') return 'Getting ready…';
  if (run.status === 'failed') return run.error ?? 'Could not finish';
  const working = [...run.steps].reverse().find((s) => s.state === 'working');
  if (working) return working.text;
  return run.steps.at(-1)?.text ?? 'Done';
}

export const AgentCard: React.FC<{ run: AgentRun; onOpen: () => void }> = ({ run, onOpen }) => {
  const def = agentOf(run.agent);
  const reduce = useReducedMotion();
  const working = run.status === 'waiting' || run.status === 'reading' || run.status === 'thinking';
  const done = run.steps.filter((s) => s.state !== 'working').slice(-3);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${def.name} agent: ${stateText(run)}. Show what it did`}
      className={cn(
        'group flex w-full min-w-0 items-start gap-3 rounded-2xl p-3.5 text-left transition-[background-color,transform] duration-200 ease-out active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-64',
        run.status === 'failed' ? 'bg-destructive/[0.08]' : 'bg-foreground/[0.04] [@media(hover:hover)]:hover:bg-foreground/[0.075]',
      )}
    >
      <AgentAvatar agent={run.agent} working={working} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center gap-1 text-sm font-medium text-foreground">
          {def.name}
          <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
        </span>
        <span className={cn('flex items-center gap-1.5 text-xs', run.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')} aria-live="polite">
          <span className="truncate">{stateText(run)}</span>
          {working && <WorkingDots />}
        </span>
        <ul className="flex flex-col gap-0.5" aria-label={`${def.name}: steps`}>
          <AnimatePresence initial={false}>
            {done.map((s, i) => (
              <motion.li
                key={`${s.text}-${run.steps.indexOf(s)}-${i}`}
                initial={reduce ? false : { opacity: 0, transform: 'translateY(4px)' }}
                animate={{ opacity: 1, transform: 'translateY(0px)' }}
                transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                {s.state === 'failed' ? <AlertCircle className="h-3 w-3 shrink-0 text-destructive" aria-hidden /> : <Check className="h-3 w-3 shrink-0" style={{ color: def.color }} aria-hidden />}
                <span className="truncate">{s.text}</span>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </span>
    </button>
  );
};
