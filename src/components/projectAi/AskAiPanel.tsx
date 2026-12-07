// The "Ask AI" window: the person writes what they want done, the AI makes a
// plan, the plan is shown as a list of changes (each can be unticked), and
// only "Yes, do it" makes the ticked changes. Nothing changes before that.
import React, { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/context/AuthContext';
import { canTopUp, goToTopUp, isOutOfCredits } from '@/lib/outOfCredits';
import { actionTitle, applyPlan, localDay, resultSentence, type ApplyResult } from '@/lib/projectAi/applyPlan';
import { errorSentence } from '@/services/automation/client';
import { planProjectChanges } from '@/services/projectAi';
import type { ProjectAiAction, ProjectAiPlan } from '../../../api/_automation/shared/projectAi';
import { PROJECT_AI_REQUEST_MAX } from '../../../api/_automation/shared/projectAi';

type Stage = 'write' | 'planning' | 'plan' | 'applying' | 'done';

/** "Fri 11 Dec" */
function dayText(day: string | null | undefined): string {
  const d = localDay(day);
  if (!d) return 'no date';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
}

const PRIORITY: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High' };

/** The change in one line of words, and the details under it. */
function describe(a: ProjectAiAction): { head: string; details: string[] } {
  if (a.kind === 'create_task') {
    const details = [a.projectName, a.statusLabel, a.dueDate ? `due ${dayText(a.dueDate)}` : '', a.assignee ? `for ${a.assignee.name || a.assignee.email}` : 'nobody on it', `${PRIORITY[a.priority]} priority`];
    if (a.description) details.push(a.description);
    return { head: `New task: “${a.title}”`, details: details.filter(Boolean) };
  }
  if (a.kind === 'add_comment') return { head: `Comment on “${a.taskTitle}”`, details: [a.projectName, `“${a.text}”`] };
  const { changes: c, before: b } = a;
  const from = (v: string) => v || 'none';
  const details = [a.projectName];
  if (c.title !== undefined) details.push(`Name: ${b.title} → ${c.title}`);
  if (c.status !== undefined) details.push(`Status: ${b.statusLabel} → ${c.statusLabel ?? c.status}`);
  if (c.dueDate !== undefined) details.push(`Due: ${b.dueDate ? dayText(b.dueDate) : 'no date'} → ${dayText(c.dueDate)}`);
  if (c.assignee !== undefined) details.push(`Person: ${from(b.assignees.map((p) => p.displayName).join(', '))} → ${c.assignee.name || c.assignee.email}`);
  if (c.priority !== undefined) details.push(`Priority: ${PRIORITY[b.priority]} → ${PRIORITY[c.priority]}`);
  return { head: `Change “${a.taskTitle}”`, details };
}

type Props = { open: boolean; onOpenChange: (open: boolean) => void; projectIds: string[] };

export const AskAiPanel: React.FC<Props> = ({ open, onOpenChange, projectIds }) => {
  const { user } = useAuth();
  const [stage, setStage] = useState<Stage>('write');
  const [text, setText] = useState('');
  const [plan, setPlan] = useState<ProjectAiPlan | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [result, setResult] = useState<ApplyResult | null>(null);

  const chosen = useMemo(() => (plan?.actions ?? []).filter((a) => ticked.has(a.id)), [plan, ticked]);
  const busy = stage === 'planning' || stage === 'applying';

  const makePlan = async () => {
    const request = text.trim();
    if (!request || busy) return;
    setError(null);
    setStage('planning');
    try {
      const next = await planProjectChanges(request, projectIds);
      setPlan(next);
      setTicked(new Set(next.actions.map((a) => a.id)));
      setStage('plan');
    } catch (err) {
      setError(errorSentence(err));
      setStage('write');
    }
  };

  const toggle = (id: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const doIt = async () => {
    if (!plan || !user || chosen.length === 0 || busy) return;
    setStage('applying');
    const out = await applyPlan(
      chosen,
      { userId: user.userId, displayName: user.displayName || 'Someone', photoURL: user.photoURL || '', organizationId: plan.organizationId },
      undefined,
      (done, total) => setProgress({ done, total }),
    );
    setResult(out);
    setStage('done');
  };

  const startAgain = () => {
    setPlan(null);
    setResult(null);
    setError(null);
    setStage('write');
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Ask AI</DialogTitle>
          <DialogDescription>Say what you want done with your tasks. You see the plan first. Nothing changes until you say yes.</DialogDescription>
        </DialogHeader>

        {(stage === 'write' || stage === 'planning') && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="ask-ai-text">What should be done?</Label>
            <Textarea
              id="ask-ai-text"
              value={text}
              maxLength={PROJECT_AI_REQUEST_MAX}
              rows={4}
              disabled={stage === 'planning'}
              placeholder="For example: create 5 tasks for the website launch, due next Friday, give them to Dana"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void makePlan(); }}
            />
            {error && (
              <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
                <span>{error}</span>
                {isOutOfCredits(error) && canTopUp() && (
                  <Button type="button" size="sm" variant="outline" onClick={() => { onOpenChange(false); goToTopUp(); }}>Top up</Button>
                )}
              </div>
            )}
            <DialogFooter>
              <Button type="button" onClick={() => void makePlan()} disabled={!text.trim() || stage === 'planning'}>
                {stage === 'planning' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                {stage === 'planning' ? 'Making a plan…' : 'Plan it'}
              </Button>
            </DialogFooter>
          </div>
        )}

        {stage === 'plan' && plan && (
          <div className="flex min-w-0 flex-col gap-3">
            {plan.summary && <p className="text-sm text-foreground">{plan.summary}</p>}
            {plan.question && <p className="rounded-md border border-border bg-surface-2 p-3 text-sm font-medium text-foreground">{plan.question}</p>}
            {plan.actions.length > 0 ? (
              <ul aria-label="The changes" className="flex max-h-[45vh] flex-col gap-1 overflow-y-auto">
                {plan.actions.map((a) => {
                  const { head, details } = describe(a);
                  return (
                    <li key={a.id}>
                      <label className="flex cursor-pointer items-start gap-3 rounded-md p-2 hover:bg-surface-2">
                        <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={ticked.has(a.id)} onChange={() => toggle(a.id)} />
                        <span className="flex min-w-0 flex-col">
                          <span className="text-sm font-medium text-foreground">{head}</span>
                          <span className="break-words text-xs text-muted-foreground">{details.join(' · ')}</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : (
              !plan.question && <p className="text-sm text-muted-foreground">There is nothing to change.</p>
            )}
            {plan.notes.length > 0 && (
              <div className="text-xs text-muted-foreground">
                <p className="font-medium">Left out:</p>
                <ul className="list-disc pl-4">
                  {plan.notes.map((n) => <li key={n}>{n}</li>)}
                </ul>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={startAgain}>Cancel</Button>
              {plan.actions.length > 0 && (
                <Button type="button" onClick={() => void doIt()} disabled={chosen.length === 0}>Yes, do it</Button>
              )}
            </DialogFooter>
          </div>
        )}

        {stage === 'applying' && (
          <div className="flex flex-col gap-2" role="status">
            <p className="text-sm text-foreground">Doing {Math.min(progress.done + 1, progress.total)} of {progress.total}…</p>
            <Progress value={progress.total ? (progress.done / progress.total) * 100 : 0} />
          </div>
        )}

        {stage === 'done' && result && (
          <div className="flex flex-col gap-3">
            <p role="status" className={result.failed ? 'text-sm text-destructive' : 'text-sm text-foreground'}>{resultSentence(result)}</p>
            {result.failed && result.done.length > 0 && (
              <p className="text-xs text-muted-foreground">Done: {result.done.map((a) => `“${actionTitle(a)}”`).join(', ')}</p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => { setText(''); startAgain(); }}>Ask again</Button>
              <Button type="button" onClick={() => onOpenChange(false)}>Close</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
