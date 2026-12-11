// Find leads → Results: what became of the people each saved search found
// (a buyer group is a saved search too): how many it found, how many were
// emailed, answered, were marked interested, met and Won, the credits its
// searches used, and what a meeting and a Won deal cost in credits.
//
// Each search has one word for how it is doing, by plain rules that are
// written under the table (api/_prospect/shared/groups.ts). A weak search gets
// a suggestion to pause it; only the person pauses.
//
// It only reads, so it is free. A count that is not known is a dash, never a
// nought. Nothing here moves: it is a table people come back to.
import React, { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Lightbulb, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { SetupHint } from '@/components/common/SetupHint';
import { StatusPill, type StatusTone } from '@/components/common/StatusPill';
import { Button } from '@/components/ui/button';
import { publicMessage, publicText } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { errorSentence, groupResults } from '@/services/prospects/client';
import { updateLeadSearch } from '@/services/supabase/crmHub/leadSearches';
import { BOARD_LEADS_SHOWN, STATE_HINT, STATE_WORDS, WEAK_AFTER_EMAILED, type GroupResult, type GroupResults as Board, type GroupState } from '../../../../api/_prospect/shared/groups';

const BOX = 'rounded-lg border border-border bg-card';
const TONE: Record<GroupState, StatusTone> = { new: 'muted', growing: 'info', working: 'success', stopped: 'neutral' };
const COLUMNS = ['People found', 'Emailed', 'Replied', 'Interested', 'Meetings', 'Won', 'Credits used', 'Credits per meeting', 'Credits per Won'];

/** A number as it is shown, or a dash when it is not known. */
const shownNumber = (n: number | null): string => (n === null ? '—' : n.toLocaleString('en-GB', { maximumFractionDigits: 1 }));

interface Props {
  workspaceId: string;
  /** The view is in front: it reads again each time it is opened. */
  active: boolean;
}

export const GroupResults: React.FC<Props> = ({ workspaceId, active }) => {
  const [board, setBoard] = useState<Board | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pausing, setPausing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setProblem(null);
    try {
      setBoard(await groupResults(workspaceId));
    } catch (err) {
      setProblem(publicText(errorSentence(err)));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  // Another workspace: nothing of the one before stays on screen.
  useEffect(() => { setBoard(null); }, [workspaceId]);
  useEffect(() => { if (active) void load(); }, [active, load]);

  const pause = async (group: GroupResult) => {
    setPausing(group.id);
    try {
      await updateLeadSearch(group.id, { autoEnabled: false });
      toast.success(`“${group.name}” no longer runs by itself. You can switch it on again on the Search tab.`);
      await load();
    } catch (err) {
      toast.error(publicMessage(err, 'The search could not be paused. Please try again.'));
    } finally {
      setPausing(null);
    }
  };

  if (problem && !board) return <p role="alert" className={cn(BOX, 'px-4 py-6 text-center text-sm text-destructive')}>{problem}</p>;
  if (!board) {
    return <div className="py-12 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label="Reading the results" /></div>;
  }
  if (board.groups.length === 0) {
    return (
      <p className={cn(BOX, 'border-dashed px-4 py-12 text-center text-sm text-muted-foreground')}>
        No saved search yet. Save a search on the Search tab, or save a buyer group, and what it brings shows here.
      </p>
    );
  }

  return (
    <section aria-label="Results of each saved search" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">What became of the people each saved search found. Looking at this is free.</p>
        <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void load()}>
          {loading ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}Read again
        </Button>
      </div>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      {!board.tracked && (
        <p className="text-xs text-muted-foreground">
          <SetupHint other="Emails, replies, meetings and Won deals for each search show here soon. Until then you see how many people each search found.">
            The database cannot say yet which saved search found a lead: run supabase/crm_setup.sql (migration 275) in the Supabase SQL editor, then reload. Until then only the people found are shown.
          </SetupHint>
        </p>
      )}
      {board.partial && <p className="text-xs text-muted-foreground">There are many people here. The counts are of the newest {BOARD_LEADS_SHOWN.toLocaleString('en-GB')}.</p>}

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[64rem] text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">Saved search</th>
              {COLUMNS.map((name) => <th key={name} scope="col" className="px-3 py-2 text-right font-medium">{name}</th>)}
            </tr>
          </thead>
          <tbody>
            {board.groups.map((g) => (
              <React.Fragment key={g.id}>
                <tr className={cn('align-top', g.suggestPause ? '' : 'border-b border-border last:border-b-0')}>
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    <span className="block font-medium text-foreground">{g.name}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span title={STATE_HINT[g.state]}><StatusPill tone={TONE[g.state]}>{STATE_WORDS[g.state]}</StatusPill></span>
                      {g.lastRunAt && <span>Last run {format(new Date(g.lastRunAt), 'd MMM yyyy')}</span>}
                    </span>
                  </th>
                  {[g.leads, g.emailed, g.replied, g.interested, g.meetings, g.won, g.credits, g.perMeeting, g.perWon].map((n, i) => (
                    <td key={COLUMNS[i]} className="px-3 py-2 text-right tabular-nums text-foreground">{shownNumber(n)}</td>
                  ))}
                </tr>
                {g.suggestPause && (
                  <tr className="border-b border-border last:border-b-0">
                    <td colSpan={COLUMNS.length + 1} className="px-3 pb-3">
                      <div className="flex flex-wrap items-center gap-3 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-soft-foreground">
                        <Lightbulb className="h-4 w-4 shrink-0" aria-hidden />
                        <p className="min-w-0 flex-1"><span className="font-medium">Suggestion:</span> {g.suggestPause}</p>
                        <Button type="button" size="sm" variant="outline" aria-label={`Pause ${g.name}`} disabled={pausing !== null} onClick={() => void pause(g)}>
                          {pausing === g.id && <Loader2 className="animate-spin" aria-hidden />}Pause
                        </Button>
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-xs text-muted-foreground sm:grid-cols-[max-content_minmax(0,1fr)]">
        <dt className="font-medium text-foreground">Growing</dt><dd>It runs every day and finds new people. Nobody it found has answered yet.</dd>
        <dt className="font-medium text-foreground">Working</dt><dd>It runs every day, and somebody it found has answered: a reply, a meeting or a Won deal.</dd>
        <dt className="font-medium text-foreground">Stopped</dt><dd>It does not run by itself. Switch it on under Saved searches on the Search tab.</dd>
        <dt className="font-medium text-foreground">Not started</dt><dd>It was saved and has not searched yet.</dd>
        <dt className="font-medium text-foreground">Suggestion</dt><dd>Shown when {WEAK_AFTER_EMAILED} or more of its people were emailed and nobody answered. Nothing is paused unless you press Pause.</dd>
        <dt className="font-medium text-foreground">Credits used</dt><dd>What its daily runs, and searches made from it on the Search tab, used. A dash means not known, not nought.</dd>
      </dl>
    </section>
  );
};

export default GroupResults;
