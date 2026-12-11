// What one agent did for a message, step by step: what it read, what it
// answered, what it plans to change and what it left out. Opens from the
// right when its card is pressed; Escape or the close button shuts it.
import React, { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { AlertCircle, Check, Loader2, Trash2, X } from 'lucide-react';
import { agentOf } from '../../../api/_automation/shared/aiChat';
import { EstimateTag } from '@/components/payroll/EstimateTag';
import { Button } from '@/components/ui/button';
import type { AgentRun } from '@/lib/aiChat/run';
import { cn } from '@/lib/utils';
import { AgentAvatar } from './AgentAvatar';
import { stateText } from './AgentCard';

export const AgentPanel: React.FC<{ run: AgentRun; onClose: () => void }> = ({ run, onClose }) => {
  const def = agentOf(run.agent);
  const reduce = useReducedMotion();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const working = run.status === 'reading' || run.status === 'thinking' || run.status === 'waiting';

  return (
    <motion.aside
      role="dialog"
      aria-modal="false"
      aria-label={`What the ${def.name} agent did`}
      // It comes in from the right, where it lives; for less motion it only fades.
      initial={reduce ? { opacity: 0 } : { opacity: 0, transform: 'translateX(28px)' }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, transform: 'translateX(0px)' }}
      transition={{ duration: reduce ? 0.15 : 0.26, ease: [0.23, 1, 0.32, 1] }}
      className="fixed inset-y-0 right-0 z-40 flex w-full flex-col bg-background shadow-2xl sm:inset-y-2 sm:right-2 sm:w-[400px] sm:rounded-3xl"
    >
      <header className="flex items-start gap-3 p-4 pb-2">
        <AgentAvatar agent={run.agent} working={working} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">{def.name} agent</p>
          <p className="text-xs text-muted-foreground">{def.line}</p>
        </div>
        <Button ref={closeRef} type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </Button>
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">What it did</h3>
          <ol className="space-y-1.5">
            {run.steps.map((s, i) => (
              <li key={i} className="flex items-start gap-2 text-sm">
                {s.state === 'working' ? (
                  <Loader2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground motion-safe:animate-spin" aria-hidden />
                ) : s.state === 'failed' ? (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
                ) : (
                  <Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: def.color }} aria-hidden />
                )}
                <span className={cn(s.state === 'failed' ? 'text-destructive' : 'text-foreground')}>{s.text}</span>
              </li>
            ))}
            {run.steps.length === 0 && <li className="text-sm text-muted-foreground">{stateText(run)}</li>}
          </ol>
        </section>

        {(run.reply || run.question || run.error) && (
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Its answer</h3>
            {run.reply && <p className="whitespace-pre-wrap text-sm text-foreground">{run.reply}</p>}
            {run.question && <p className="mt-2 rounded-xl bg-foreground/[0.05] p-2.5 text-sm font-medium text-foreground">{run.question}</p>}
            {run.error && <p className="text-sm text-destructive">{run.error}</p>}
          </section>
        )}

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">What it plans to change</h3>
          {run.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{run.status === 'done' ? 'Nothing. It only answered.' : 'Not yet.'}</p>
          ) : (
            <ul className="space-y-2">
              {run.items.map((item) => (
                <li key={item.id} className={cn('rounded-xl p-2.5', item.danger ? 'bg-destructive/[0.08]' : 'bg-foreground/[0.04]')}>
                  <p className={cn('flex items-center gap-1.5 text-sm font-medium', item.danger ? 'text-destructive' : 'text-foreground')}>
                    {item.danger && <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                    {item.head}
                  </p>
                  {item.kind === 'create_pay_run' && <EstimateTag state={item.filing} className="my-0.5" />}
                  {item.details.length > 0 && <p className="break-words text-xs text-muted-foreground">{item.details.join(' · ')}</p>}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted-foreground">Nothing changes until you press “Yes, do it”.</p>
        </section>

        {run.notes.length > 0 && (
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Left out</h3>
            <ul className="list-disc space-y-1 pl-4 text-sm text-muted-foreground">
              {run.notes.map((n) => <li key={n}>{n}</li>)}
            </ul>
          </section>
        )}
      </div>
    </motion.aside>
  );
};
