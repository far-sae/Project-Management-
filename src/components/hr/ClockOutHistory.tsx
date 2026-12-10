import React, { useEffect, useMemo, useState } from 'react';
import { History } from 'lucide-react';
import { StatusPill } from '@/components/common/StatusPill';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';
import { NameSearch, NOBODY_FOUND, nameMatches } from '@/components/common/NameSearch';
import { REQUEST_MARK } from '@/lib/clockOutRequest';
import { shortDayText, timeInZone } from '@/lib/companyTime';
import { shortDuration } from '@/lib/hrClock';
import { listDecidedClockOutRequests, type ClockOutRequest } from '@/services/supabase/clockOutRequests';

interface ClockOutHistoryProps {
  organizationId: string;
  /** The company's time zone: every time is on its clock. */
  timeZone: string;
  /** In a workspace: whether a person belongs to it. Left out: everybody. */
  inScope?: (userId: string) => boolean;
  /** Changes when a request was decided in the box above: the list is read again. */
  reloadKey?: number;
}

const nameOf = (r: ClockOutRequest) => r.userName?.trim() || 'Someone';
const WORDS = { pagesLabel: 'Pages of decided clock-outs', nothingOn: (day: string) => `No clock-out was decided on ${day}.` };

/**
 * The clock-outs that were decided. Once a request is approved it leaves the
 * box of things to decide (ClockOutRequestsBox); here it stays to be read:
 * who forgot to clock out, what they said, and who approved or declined it,
 * and when. Newest decision first, a page at a time, with a day to choose.
 * Not there while nothing was decided.
 */
export const ClockOutHistory: React.FC<ClockOutHistoryProps> = ({ organizationId, timeZone, inScope, reloadKey = 0 }) => {
  const [all, setAll] = useState<ClockOutRequest[]>([]);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    listDecidedClockOutRequests(organizationId)
      .then((list) => { if (alive) setAll(list); })
      // Not this person's to read, or it could not be loaded: the list stays away.
      .catch(() => { if (alive) setAll([]); });
    return () => { alive = false; };
  }, [organizationId, reloadKey]);

  const decided = useMemo(
    () => all
      .filter((r) => r.decidedAt !== null && (!inScope || inScope(r.userId)))
      .sort((a, b) => (b.decidedAt as Date).getTime() - (a.decidedAt as Date).getTime()),
    [all, inScope],
  );
  // A name typed in the box: only that person's clock-outs, then a page at a time.
  const found = useMemo(() => decided.filter((r) => nameMatches(query, nameOf(r))), [decided, query]);
  const pages = usePagedList(found, { key: `${organizationId}|${query}`, at: (r) => r.decidedAt as Date });

  if (decided.length === 0) return null;

  return (
    <section aria-label="Decided clock-outs" className="rounded-lg border border-border">
      <div className="flex items-center gap-2 border-b border-border/60 px-4 py-2.5">
        <History className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-semibold text-foreground">Decided clock-outs</h2>
        <span className="text-xs tabular-nums text-muted-foreground">{decided.length}</span>
      </div>
      <p className="border-b border-border/60 px-4 py-2 text-xs text-muted-foreground">
        The forgotten clock-outs that were approved or declined, and who decided each one.
      </p>
      <div className="border-b border-border/60 px-4 py-2">
        <NameSearch value={query} onChange={setQuery} />
      </div>
      {found.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">{NOBODY_FOUND}</p>
      ) : (
      <ActivityPaged pages={pages} what={WORDS}>
        <ul className="divide-y divide-border/60">
          {pages.shown.map((r) => {
            const when = r.decidedAt as Date;
            const approved = r.status === 'approved';
            const sameDay = shortDayText(r.statedOutAt, timeZone) === shortDayText(r.clockedInAt, timeZone);
            const otherTime = approved && r.finalOutAt !== null && r.finalOutAt.getTime() !== r.statedOutAt.getTime();
            return (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1 basis-64 space-y-1">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                    <span>{nameOf(r)}</span>
                    <span className="tabular-nums text-muted-foreground">{shortDayText(r.clockedInAt, timeZone)}</span>
                  </p>
                  <p className="tabular-nums text-muted-foreground">
                    Clocked in {timeInZone(r.clockedInAt, timeZone)}, said they stopped at {timeInZone(r.statedOutAt, timeZone)}
                    {sameDay ? '' : ` on ${shortDayText(r.statedOutAt, timeZone)}`}
                    {' '}({shortDuration((r.statedOutAt.getTime() - r.clockedInAt.getTime()) / 1000)}).
                  </p>
                  {otherTime && r.finalOutAt && (
                    <p className="tabular-nums text-foreground">
                      The shift ends at {timeInZone(r.finalOutAt, timeZone)}, the time {r.decidedByName?.trim() || 'the person who approved it'} set.
                    </p>
                  )}
                  <p className="whitespace-pre-wrap break-words text-foreground">{r.reason}</p>
                  <p className="tabular-nums text-muted-foreground">
                    {approved ? 'Approved' : 'Declined'}
                    {r.decidedByName?.trim() ? ` by ${r.decidedByName.trim()}` : ''} on {shortDayText(when, timeZone)} at {timeInZone(when, timeZone)}
                    {r.decisionNote ? <>: <span className="text-foreground">{r.decisionNote}</span></> : '.'}
                  </p>
                </div>
                <StatusPill tone={REQUEST_MARK[r.status].tone} title={REQUEST_MARK[r.status].hint}>{REQUEST_MARK[r.status].label}</StatusPill>
              </li>
            );
          })}
        </ul>
      </ActivityPaged>
      )}
    </section>
  );
};

export default ClockOutHistory;
