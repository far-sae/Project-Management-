import React, { useEffect, useMemo, useState } from 'react';
import { CheckCheck } from 'lucide-react';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';
import { NameSearch, NOBODY_FOUND, nameMatches } from '@/components/common/NameSearch';
import { shortDayText, timeInZone } from '@/lib/companyTime';
import { listDoneTimeFixRequests, type DoneTimeFixRequest } from '@/services/supabase/myHr';

interface TimeFixHistoryProps {
  organizationId: string;
  /** The company's time zone: every time is on its clock. */
  timeZone: string;
  /** A person's name from their id: the one who asked, and the one who marked it done. */
  nameOf: (userId: string) => string;
  /** In a workspace: whether a person belongs to it. Left out: everybody. */
  inScope?: (userId: string) => boolean;
  /** Changes when an ask was marked done in the box above: the list is read again. */
  reloadKey?: number;
}

const WORDS = { pagesLabel: 'Pages of fixed times', nothingOn: (day: string) => `No time was fixed on ${day}.` };

/**
 * The asks to fix a time (from My HR, "Ask to fix") that were marked done.
 * Once marked done an ask leaves the box of things to do (TimeFixRequestsBox);
 * here it stays to be read: who asked, for which day, what they wrote, and
 * who marked it done and when. Newest first, a page at a time, with a day to
 * choose. Not there while nothing was done.
 */
export const TimeFixHistory: React.FC<TimeFixHistoryProps> = ({ organizationId, timeZone, nameOf, inScope, reloadKey = 0 }) => {
  const [all, setAll] = useState<DoneTimeFixRequest[]>([]);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    listDoneTimeFixRequests(organizationId)
      .then((list) => { if (alive) setAll(list); })
      // Not this person's to read, or it could not be loaded: the list stays away.
      .catch(() => { if (alive) setAll([]); });
    return () => { alive = false; };
  }, [organizationId, reloadKey]);

  const done = useMemo(
    () => all
      .filter((r) => !inScope || inScope(r.userId))
      .sort((a, b) => b.resolvedAt.getTime() - a.resolvedAt.getTime()),
    [all, inScope],
  );
  // A name typed in the box: only that person's asks, then a page at a time.
  const found = useMemo(() => done.filter((r) => nameMatches(query, nameOf(r.userId))), [done, query, nameOf]);
  const pages = usePagedList(found, { key: `${organizationId}|${query}`, at: (r) => r.resolvedAt });

  if (done.length === 0) return null;

  return (
    <section aria-label="Fixed times" className="rounded-lg border border-border">
      <div className="flex items-center gap-2 border-b border-border/60 px-4 py-2.5">
        <CheckCheck className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-semibold text-foreground">Fixed times</h2>
        <span className="text-xs tabular-nums text-muted-foreground">{done.length}</span>
      </div>
      <p className="border-b border-border/60 px-4 py-2 text-xs text-muted-foreground">
        The asks to fix a clock-in or clock-out time that were put right, and who marked each one done.
      </p>
      <div className="border-b border-border/60 px-4 py-2">
        <NameSearch value={query} onChange={setQuery} />
      </div>
      {found.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">{NOBODY_FOUND}</p>
      ) : (
      <ActivityPaged pages={pages} what={WORDS}>
        <ul className="divide-y divide-border/60">
          {pages.shown.map((r) => (
            <li key={r.id} className="space-y-1 px-4 py-3 text-sm">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                <span>{nameOf(r.userId)}</span>
                <span className="tabular-nums text-muted-foreground">{shortDayText(new Date(`${r.workDate}T12:00:00Z`), timeZone)}</span>
              </p>
              <p className="whitespace-pre-wrap break-words text-foreground">{r.note}</p>
              <p className="tabular-nums text-muted-foreground">
                Marked done{r.resolvedBy ? ` by ${nameOf(r.resolvedBy)}` : ''} on {shortDayText(r.resolvedAt, timeZone)} at {timeInZone(r.resolvedAt, timeZone)}.
              </p>
            </li>
          ))}
        </ul>
      </ActivityPaged>
      )}
    </section>
  );
};

export default TimeFixHistory;
