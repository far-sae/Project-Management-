import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Loader2, PauseCircle, Play, Search, Trash2, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import type { EmailEnrollment, SequenceStepKind } from '@/lib/email/types';
import {
  matchesPeopleTab, PEOPLE_TABS, peopleTab, stepKindLabel, type PeopleTabValue,
} from '@/lib/email/sequenceView';
import { stopReasonLabel } from './EnrollmentTable';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';

/** People: pages only. */
const PAGE_WORDS = { pagesLabel: 'Pages of people', nothingOn: () => '' };

export interface PeopleStep {
  stepIndex: number;
  kind: SequenceStepKind;
  delayHours: number;
}

interface SequencePeopleProps {
  enrollments: EmailEnrollment[];
  steps: PeopleStep[];
  loading: boolean;
  /** Only an active sequence sends: on a draft or a paused one nobody is going anywhere. */
  sequenceIsSending: boolean;
  onPause: (ids: string[]) => Promise<void>;
  onResume: (ids: string[]) => Promise<void>;
  onRemove: (ids: string[]) => Promise<void>;
}

const statusBadge = (e: EmailEnrollment, sending: boolean) => {
  const where = peopleTab(e);
  switch (where) {
    case 'active':
      return sending
        ? <Badge className="bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30">Active</Badge>
        : <Badge variant="outline">Waiting for the sequence to start</Badge>;
    case 'paused':
      return <Badge className="bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30">Paused</Badge>;
    case 'finished':
      return <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">Finished</Badge>;
    default:
      return <Badge variant="secondary">{e.stopReason ? stopReasonLabel(e.stopReason) : 'Stopped'}</Badge>;
  }
};

/**
 * Everybody in one sequence, sorted into Apollo's tabs, with the three things
 * that can be done to many of them at once: pause, pick up, remove.
 */
export const SequencePeople: React.FC<SequencePeopleProps> = ({
  enrollments, steps, loading, sequenceIsSending, onPause, onResume, onRemove,
}) => {
  const [tab, setTab] = useState<PeopleTabValue>('all');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'pause' | 'resume' | 'remove' | null>(null);
  const [askRemove, setAskRemove] = useState(false);

  const counts = useMemo(() => {
    const out = {} as Record<PeopleTabValue, number>;
    for (const t of PEOPLE_TABS) out[t.value] = enrollments.filter((e) => matchesPeopleTab(e, t.value)).length;
    return out;
  }, [enrollments]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrollments.filter((e) => matchesPeopleTab(e, tab)
      && (!q || e.toEmail.toLowerCase().includes(q) || (e.toName ?? '').toLowerCase().includes(q)));
  }, [enrollments, tab, search]);
  // A page at a time, after the tab and the search; the tabs still count everybody.
  const pages = usePagedList(shown, { key: `${tab}|${search.trim().toLowerCase()}`, size: 25 });

  const stepOf = (index: number) => steps.find((s) => s.stepIndex === index);

  /** "Step 2 · Phone call": the step this person is on now. */
  const where = (e: EmailEnrollment): string => {
    if (e.status === 'completed') return 'All steps done';
    // current_step is the step they do NEXT; with nothing scheduled, the one
    // before it is still going (waiting in the queue, or a task not done yet).
    const index = e.nextDueAt === null && e.currentStep > 0 && (e.status === 'active' || e.status === 'paused')
      ? e.currentStep - 1
      : e.currentStep;
    const step = stepOf(index);
    if (!step) return `Step ${index + 1}`;
    return `Step ${index + 1} · ${stepKindLabel(step.kind)}`;
  };

  const when = (e: EmailEnrollment): string => {
    if (e.status === 'paused') return 'Paused';
    if (e.status !== 'active') return '—';
    if (e.nextDueAt) return e.nextDueAt.getTime() <= Date.now() ? 'Due now' : format(e.nextDueAt, 'MMM d, HH:mm');
    return 'Going out now';
  };

  const toggle = (id: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const allShownPicked = shown.length > 0 && shown.every((e) => picked.has(e.id));
  const pickAll = () => setPicked(allShownPicked ? new Set() : new Set(shown.map((e) => e.id)));

  const run = async (what: 'pause' | 'resume' | 'remove') => {
    const ids = enrollments.filter((e) => picked.has(e.id)).map((e) => e.id);
    if (ids.length === 0) return;
    setBusy(what);
    try {
      if (what === 'pause') await onPause(ids);
      else if (what === 'resume') await onResume(ids);
      else await onRemove(ids);
      setPicked(new Set());
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="People" className="flex flex-wrap gap-1 border-b border-border">
        {PEOPLE_TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => { setTab(t.value); setPicked(new Set()); }}
            className={cn(
              '-mb-px border-b-2 px-3 py-2 text-sm',
              tab === t.value ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label} <span className="tabular-nums">{counts[t.value]}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input
            aria-label="Search people"
            placeholder="Search name or email"
            className="pl-8"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{picked.size} picked</span>
          <Button size="sm" variant="outline" disabled={picked.size === 0 || busy !== null} onClick={() => void run('pause')}>
            {busy === 'pause' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <PauseCircle className="mr-1.5 h-4 w-4" />}Pause
          </Button>
          <Button size="sm" variant="outline" disabled={picked.size === 0 || busy !== null} onClick={() => void run('resume')}>
            {busy === 'resume' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Play className="mr-1.5 h-4 w-4" />}Pick up
          </Button>
          <Button size="sm" variant="outline" disabled={picked.size === 0 || busy !== null} onClick={() => setAskRemove(true)}>
            {busy === 'remove' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1.5 h-4 w-4" />}Remove
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="py-8 text-center text-muted-foreground"><Loader2 className="mx-auto h-6 w-6 animate-spin" /></div>
      ) : shown.length === 0 ? (
        <div className="py-12 text-center text-muted-foreground">
          <Users className="mx-auto mb-3 h-10 w-10 text-muted-foreground/60" />
          <p className="text-sm">Nobody here.</p>
        </div>
      ) : (
        <ActivityPaged pages={pages} what={PAGE_WORDS} dayPicker={false} inset={false}>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-secondary/40 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="w-8 px-3 py-2">
                    <input type="checkbox" aria-label="Pick everyone shown" checked={allShownPicked} onChange={pickAll} />
                  </th>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Person</th>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Status</th>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Current step</th>
                  <th scope="col" className="px-3 py-2 text-left font-medium">Next step</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pages.shown.map((e) => (
                  <tr key={e.id}>
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Pick ${e.toName || e.toEmail}`}
                        checked={picked.has(e.id)}
                        onChange={() => toggle(e.id)}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <p className="truncate font-medium">{e.toName || e.toEmail}</p>
                      {e.toName && <p className="truncate text-xs text-muted-foreground">{e.toEmail}</p>}
                    </td>
                    <td className="px-3 py-2">{statusBadge(e, sequenceIsSending)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{where(e)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{when(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ActivityPaged>
      )}

      <AlertDialog open={askRemove} onOpenChange={setAskRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {picked.size === 1 ? 'this person' : `${picked.size} people`}?</AlertDialogTitle>
            <AlertDialogDescription>
              They get no more steps from this sequence. This cannot be taken back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <AlertDialogAction onClick={() => void run('remove')}>Yes, remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default SequencePeople;
