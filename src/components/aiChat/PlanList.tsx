// The plan of an answer: every change the agents want to make, as a list with
// ticks. Deleting is red and starts unticked. Nothing changes until "Yes, do
// it"; then each change shows what happened, with a link to what was made.
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { agentOf } from '../../../api/_automation/shared/aiChat';
import { EstimateTag } from '@/components/payroll/EstimateTag';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { resultWords } from '@/lib/aiChat/apply';
import type { ItemResult, PlanItem } from '@/lib/aiChat/types';
import { cn } from '@/lib/utils';
import { MediaCost } from './MediaCost';

type Props = {
  items: PlanItem[];
  /** Set once the changes were made. */
  results: ItemResult[] | null;
  /** The person said "Not now". */
  dismissed: boolean;
  /** Viewers and people who may not change things see the plan, without the button. */
  canApply: boolean;
  onApply: (items: PlanItem[], onProgress: (done: number) => void) => Promise<void> | void;
  onDismiss: () => void;
};

export const PlanList: React.FC<Props> = ({ items, results, dismissed, canApply, onApply, onDismiss }) => {
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(items.filter((i) => !i.danger).map((i) => i.id)));
  const [progress, setProgress] = useState<{ busy: boolean; done: number }>({ busy: false, done: 0 });
  const chosen = useMemo(() => items.filter((i) => ticked.has(i.id)), [items, ticked]);
  const byId = useMemo(() => new Map((results ?? []).map((r) => [r.id, r])), [results]);

  const toggle = (id: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const apply = async () => {
    if (chosen.length === 0 || progress.busy) return;
    setProgress({ busy: true, done: 0 });
    try {
      await onApply(chosen, (done) => setProgress({ busy: true, done }));
    } finally {
      setProgress({ busy: false, done: 0 });
    }
  };

  if (results) {
    return (
      <div className="ai-rise rounded-2xl bg-foreground/[0.04] p-4">
        <p role="status" className="mb-2 text-sm font-medium text-foreground">{resultWords(results)}</p>
        <ul className="space-y-1.5">
          {results.map((r) => {
            const item = items.find((i) => i.id === r.id);
            if (!item) return null;
            return (
              <li key={r.id} className="flex items-start gap-2 text-sm">
                {r.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />}
                <span className="min-w-0">
                  <span className="block text-foreground">{item.head}</span>
                  {item.kind === 'create_pay_run' && <EstimateTag state={item.filing} className="my-0.5" />}
                  <span className={cn('block text-xs', r.ok ? 'text-muted-foreground' : 'text-destructive')}>
                    {r.message}
                    {r.link && (
                      <>
                        {' '}
                        <Link to={r.link.to} className="font-medium text-primary underline-offset-4 hover:underline">{r.link.label}</Link>
                      </>
                    )}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <div className="ai-rise rounded-2xl bg-foreground/[0.04] p-4">
      <p className="mb-2 text-sm font-medium text-foreground">The plan{items.length > 1 ? ` (${items.length} changes)` : ''}</p>
      <ul aria-label="The changes" className="flex flex-col gap-1">
        {items.map((item) => {
          const r = byId.get(item.id);
          return (
            <li key={item.id}>
              <label className={cn('flex cursor-pointer items-start gap-3 rounded-xl p-2.5 transition-colors duration-150', item.danger ? 'bg-destructive/[0.07]' : '[@media(hover:hover)]:hover:bg-foreground/[0.05]')}>
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0 accent-primary"
                  checked={ticked.has(item.id)}
                  disabled={dismissed || progress.busy || !canApply}
                  onChange={() => toggle(item.id)}
                />
                <span className="flex min-w-0 flex-col">
                  <span className={cn('flex items-center gap-1.5 text-sm font-medium', item.danger ? 'text-destructive' : 'text-foreground')}>
                    <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: agentOf(item.agent).color }} title={`${agentOf(item.agent).name} agent`} aria-hidden />
                    {item.danger && <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                    {item.head}
                  </span>
                  {/* A pay run's tax is the team's own estimate: the label is the page's, not the AI's words. */}
                  {item.kind === 'create_pay_run' && <EstimateTag state={item.filing} className="my-0.5" />}
                  {item.details.length > 0 && <span className="break-words text-xs text-muted-foreground">{item.details.join(' · ')}</span>}
                  {/* A reel or a picture costs credits: what it costs is said before the yes, from the team's own prices. */}
                  {item.kind === 'make_media' && <MediaCost kind={item.media} seconds={item.seconds} className="mt-0.5" />}
                  {r && !r.ok && <span className="text-xs text-destructive">{r.message}</span>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {progress.busy && (
        <div className="mt-2 flex flex-col gap-1" role="status">
          <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 motion-safe:animate-spin" aria-hidden /> Doing it…</p>
          <Progress value={chosen.length ? (progress.done / chosen.length) * 100 : 0} />
        </div>
      )}
      {dismissed ? (
        <p className="mt-2 text-xs text-muted-foreground">Not done. Nothing was changed.</p>
      ) : canApply ? (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" className="rounded-full px-4 transition-[background-color,transform] duration-150 ease-out active:scale-[0.97]" onClick={onDismiss} disabled={progress.busy}>Not now</Button>
          <Button type="button" size="sm" className="rounded-full px-4 transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97]" onClick={() => void apply()} disabled={chosen.length === 0 || progress.busy}>
            {progress.busy && <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden />}
            Yes, do it
          </Button>
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">You can only look at things in this team, so nothing can be changed.</p>
      )}
    </div>
  );
};
