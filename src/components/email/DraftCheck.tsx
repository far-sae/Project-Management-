// The check of an AI draft, shown with the draft (migration 280).
//
// After the AI writes an email, a second AI reading compares it with what the
// business really offers and flags the sentences the facts do not support.
// What a person sees is one small line: "Checked: nothing unsupported found",
// or "Check these 2 claims" with each sentence and why. They fix a sentence or
// keep it: nothing here changes the draft and nothing here stops a send.
//
//   const check = useDraftCheck(workspaceId);
//   await check.run({ subject, body, ticket });   // after the AI wrote a draft
//   <DraftCheckResult state={check.state} />
//
// Motion (the shared kit, AiMotion.tsx): an AI check takes a few seconds and
// happens now and then, so it says it is working ("Checking the claims") and
// the result arrives without a jump: the line rises in, the flagged sentences
// one after another. Somebody who asked for less motion gets a fade only.
import React, { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { AiReveal, AiWorking } from '@/components/common/AiMotion';
import { cn } from '@/lib/utils';
import { checkDraft, type DraftCheckView } from '@/services/drafts';

/** An AI draft and the ticket the server made for exactly these words. */
export interface DraftToCheck {
  subject: string;
  body: string;
  /** No ticket: the draft cannot be checked, and nothing is asked or shown. */
  ticket: string | null | undefined;
}

export type DraftCheckState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'done'; view: DraftCheckView }
  | { phase: 'failed' };

export function useDraftCheck(workspaceId: string | null): {
  state: DraftCheckState;
  run: (draft: DraftToCheck) => Promise<void>;
  clear: () => void;
} {
  const [state, setState] = useState<DraftCheckState>({ phase: 'idle' });
  // Only the newest draft's answer is shown: an older check that comes back late is dropped.
  const turn = useRef(0);

  const run = useCallback(async (draft: DraftToCheck) => {
    const mine = ++turn.current;
    if (!draft.ticket) { setState({ phase: 'idle' }); return; }
    setState({ phase: 'checking' });
    try {
      const view = await checkDraft(workspaceId, { subject: draft.subject, body: draft.body, ticket: draft.ticket });
      if (turn.current === mine) setState({ phase: 'done', view });
    } catch {
      // It never stands in the way: the draft is there, only unchecked.
      if (turn.current === mine) setState({ phase: 'failed' });
    }
  }, [workspaceId]);

  const clear = useCallback(() => { turn.current += 1; setState({ phase: 'idle' }); }, []);

  return { state, run, clear };
}

interface ResultProps {
  state: DraftCheckState;
  /** False when the page shows the checking step itself (as one of several steps). */
  working?: boolean;
  className?: string;
}

const LINE = 'flex items-start gap-2 text-xs';

export const DraftCheckResult: React.FC<ResultProps> = ({ state, working = true, className }) => {
  if (state.phase === 'idle') return null;
  if (state.phase === 'checking') return working ? <AiWorking label="Checking the claims" className={className} /> : null;
  if (state.phase === 'failed') {
    return (
      <p role="status" className={cn(LINE, 'text-muted-foreground', className)}>
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        This draft could not be checked just now. Read it with care.
      </p>
    );
  }

  const view = state.view;
  if (view.status === 'off') return null;
  if (view.status === 'no_facts') {
    return (
      <p role="status" className={cn(LINE, 'ai-rise-sm text-muted-foreground', className)}>
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>
          Not checked. Add what your business offers in{' '}
          <Link to="/email?tab=settings" className="font-medium text-foreground underline underline-offset-2">Email, Settings</Link>
          {' '}to have drafts checked.
        </span>
      </p>
    );
  }
  if (view.claims.length === 0) {
    return (
      <p role="status" className={cn(LINE, 'ai-rise-sm text-muted-foreground', className)}>
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
        Checked: nothing unsupported found
      </p>
    );
  }

  const n = view.claims.length;
  return (
    <div role="status" className={cn('ai-rise-sm rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40', className)}>
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        {n === 1 ? 'Check this claim' : `Check these ${n} claims`}
      </p>
      <ul className="mt-2 flex flex-col gap-2">
        <AiReveal>
          {view.claims.map((claim) => (
            // The sentence is the draft's own text: shown as text, never as markup.
            <li key={claim.quote} className="text-xs">
              <p className="text-pretty break-words text-foreground">“{claim.quote}”</p>
              <p className="text-pretty text-muted-foreground">{claim.reason}</p>
            </li>
          ))}
        </AiReveal>
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">
        Your facts do not show these. You decide: change a sentence or keep it. Nothing is changed for you.
      </p>
    </div>
  );
};

export default DraftCheckResult;
