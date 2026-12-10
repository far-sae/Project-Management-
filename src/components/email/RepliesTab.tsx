import { publicMessage } from '@/lib/publicError';
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { Loader2, RefreshCw, Reply } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/common/StatusPill';
import { listReplies } from '@/services/supabase/emailReplies';
import { listLeadEmailReplies } from '@/services/supabase/crmHub/leadEmailReplies';
import { realReplies, type ReplyRow } from '@/lib/email/replies';
import { LeadReplyDialog } from '@/components/crmHub/LeadReplyDialog';
import { FullEmailDialog } from './FullEmailDialog';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';

/**
 * Everyone who answered an email, newest first. Two lists that never mix:
 *
 *   * 'campaigns' (the Email area): answers to campaigns and sequences. A reply
 *     opens in full with the email of ours that it answers (FullEmailDialog).
 *     The words are kept for replies seen since migration 217; for an older one
 *     the window says which mailbox to read it in.
 *   * 'crm' (the CRM inbox): answers to the emails written on a lead's page
 *     (migration 236), opened in LeadReplyDialog.
 */

export type RepliesSource = 'campaigns' | 'crm';

interface Props {
  orgId: string;
  workspaceId: string | null;
  /** Which answers to list. The Email area's (campaigns and sequences) when left out. */
  source?: RepliesSource;
}

const PAGE_WORDS = { pagesLabel: 'Pages of replies', nothingOn: (day: string) => `No reply came on ${day}.` };

const WORDS: Record<RepliesSource, { title: string; about: string; none: string; noneHow: string }> = {
  campaigns: {
    title: 'Replies from every mailbox',
    about:
      'People who answered your campaigns and sequences, newest first: open one to read what they wrote, with the email of yours that they answered. Answers to emails written on a lead’s page are in the CRM inbox.',
    none: 'No replies yet.',
    noneHow: 'A reply shows here when a mailbox with its inbox connected sees an answer to an email it sent. Connect the inbox on the Accounts tab if you have not.',
  },
  crm: {
    title: 'Answers to your lead emails',
    about: 'People who answered an email you wrote on their lead page, newest first: open one to read what they wrote, with your email.',
    none: 'No answers yet.',
    noneHow: 'When a lead answers an email you wrote on their page, the answer shows here and on their timeline.',
  },
};

export const RepliesTab: React.FC<Props> = ({ orgId, workspaceId, source = 'campaigns' }) => {
  const words = WORDS[source];
  const [rows, setRows] = useState<ReplyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState('');
  /** The reply that is open in full, or null. */
  const [reading, setReading] = useState<ReplyRow | null>(null);

  const load = useCallback(async () => {
    if (!orgId) { setRows([]); setLoading(false); return; }
    setLoading(true);
    setProblem('');
    try {
      setRows(await (source === 'crm' ? listLeadEmailReplies(orgId, workspaceId) : listReplies(orgId, workspaceId)));
    } catch (err) {
      setProblem(publicMessage(err, 'The replies could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [orgId, workspaceId, source]);

  useEffect(() => { void load(); }, [load]);

  const real = realReplies(rows);
  // Newest first (as they are read), a page at a time, with the day an answer came to choose.
  const pages = usePagedList(rows, { key: `${orgId}|${workspaceId ?? ''}|${source}`, at: (row) => row.at, size: 25 });

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{words.title}</h2>
          <p className="mt-1 text-pretty text-xs text-muted-foreground">{words.about}</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
          Refresh
        </Button>
      </div>

      {problem ? (
        <p role="alert" className="px-4 py-8 text-center text-sm text-destructive">{problem}</p>
      ) : loading && rows.length === 0 ? (
        <p role="status" className="px-4 py-8 text-center text-sm text-muted-foreground">Loading replies…</p>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-1 px-4 py-12 text-center">
          <Reply className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">{words.none}</p>
          <p className="max-w-md text-xs text-muted-foreground">{words.noneHow}</p>
        </div>
      ) : (
        <>
          <p className="border-b border-border px-4 py-2 text-xs tabular-nums text-muted-foreground">
            {real} repl{real === 1 ? 'y' : 'ies'}
            {rows.length > real && `, and ${rows.length - real} automatic answer${rows.length - real === 1 ? '' : 's'}`}
          </p>
          <ActivityPaged pages={pages} what={PAGE_WORDS}>
            <ul className="divide-y divide-border">
              {pages.shown.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                      <span className="truncate">{row.who}</span>
                      {row.automatic && <StatusPill tone="muted">Automatic answer</StatusPill>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {row.who !== row.address && <>{row.address} · </>}
                      answered {row.answered}{row.subject ? `: “${row.subject}”` : ''}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {row.mailbox ? <>Read it in {row.mailbox}.</> : <>The mailbox it arrived in has been removed.</>}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <time dateTime={row.at.toISOString()} className="text-xs tabular-nums text-muted-foreground">
                      {format(row.at, 'd MMM yyyy, HH:mm')}
                    </time>
                    {!row.automatic && (
                      <Button size="sm" variant="outline" aria-label={`Read the reply from ${row.who}`} onClick={() => setReading(row)}>
                        Read
                      </Button>
                    )}
                    {row.contactId ? (
                      <Button asChild size="sm" variant="outline">
                        <Link to={`/crm/contacts/${row.contactId}`}>Open lead</Link>
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Not a lead in the CRM</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </ActivityPaged>
        </>
      )}

      {source === 'crm' ? (
        <LeadReplyDialog open={reading !== null} onOpenChange={(open) => { if (!open) setReading(null); }} reply={reading} />
      ) : (
        <FullEmailDialog
          open={reading !== null}
          onOpenChange={(open) => { if (!open) setReading(null); }}
          messageId={reading?.messageId ?? null}
          replyEventId={reading?.id ?? null}
          reply={reading ? { who: reading.who, address: reading.address, at: reading.at, mailbox: reading.mailbox } : undefined}
        />
      )}
    </section>
  );
};

export default RepliesTab;
