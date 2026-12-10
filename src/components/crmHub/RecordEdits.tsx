import React, { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { PencilLine } from 'lucide-react';
import { useOrganization } from '@/context/OrganizationContext';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { useHistoryNames } from '@/components/crmHub/CrmHistory';
import { usePagedList } from '@/hooks/usePagedList';
import { describeChange, whoDid, type ChangeRow } from '@/lib/crmHistory';
import { listRecordChanges } from '@/services/supabase/crmHub/history';

interface RecordEditsProps {
  organizationId: string;
  /** The lead or the company whose edits these are. */
  recordId: string;
  what: 'lead' | 'company';
}

const when = (date: Date): string => format(date, 'd MMM yyyy, HH:mm');
const WORDS = { pagesLabel: 'Pages of edits', nothingOn: (day: string) => `Nothing was changed on ${day}.` };

/**
 * Who edited this lead or this company: every change the database kept for
 * it (the change log of CRM settings, for one record), with who made it, when,
 * and what changed from what to what. Newest first, a page at a time, with a
 * day to choose. For the owner and admins, like the change log itself: for
 * anybody else it is not there and nothing is read.
 */
export const RecordEdits: React.FC<RecordEditsProps> = ({ organizationId, recordId, what }) => {
  const { isAdmin } = useOrganization();
  const names = useHistoryNames();
  const [rows, setRows] = useState<ChangeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    if (!isAdmin || !organizationId || !recordId) return;
    let alive = true;
    setLoading(true);
    setProblem(false);
    listRecordChanges(organizationId, recordId)
      .then((list) => { if (alive) setRows(list); })
      .catch(() => { if (alive) { setRows([]); setProblem(true); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [isAdmin, organizationId, recordId]);

  // A change that only touched fields nobody reads (and so has no line to show) is left out.
  const edits = useMemo(
    () => rows.map((row) => ({ row, lines: describeChange(row.changes, names) })).filter((e) => e.lines.length > 0),
    [rows, names],
  );
  const pages = usePagedList(edits, { key: recordId, at: (e) => e.row.changedAt });

  if (!isAdmin) return null;

  return (
    <section aria-label="Edits" className="overflow-hidden rounded-lg border border-border bg-background">
      {problem ? (
        <p role="alert" className="px-4 py-8 text-center text-sm text-destructive">The edits could not be loaded.</p>
      ) : loading && edits.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">Loading…</p>
      ) : edits.length === 0 ? (
        <div className="flex flex-col items-center gap-1 px-4 py-10 text-center">
          <PencilLine className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">Nobody has changed this {what} yet.</p>
          <p className="max-w-sm text-xs text-muted-foreground">When somebody edits it, you see here who did it, when, and what they changed. Changes are kept for 180 days.</p>
        </div>
      ) : (
        <ActivityPaged pages={pages} what={WORDS}>
          <ul className="divide-y divide-border/60">
            {pages.shown.map(({ row, lines }) => (
              <li key={row.id} data-edit className="px-4 py-3">
                <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className="text-sm font-medium text-foreground">Edited by {whoDid(row.changedBy, names)}</span>
                  <time dateTime={row.changedAt.toISOString()} className="text-xs tabular-nums text-muted-foreground">{when(row.changedAt)}</time>
                </p>
                <ul className="mt-1.5 space-y-0.5">
                  {lines.map((line) => <li key={line} className="break-words text-sm text-muted-foreground">{line}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        </ActivityPaged>
      )}
    </section>
  );
};

export default RecordEdits;
