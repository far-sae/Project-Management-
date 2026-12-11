import { publicMessage } from '@/lib/publicError';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { Handshake, Loader2, RefreshCw, Reply, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AiWords, AiWorking } from '@/components/common/AiMotion';
import { StatusPill } from '@/components/common/StatusPill';
import { useCredits } from '@/hooks/useCredits';
import { listReplies } from '@/services/supabase/emailReplies';
import { listLeadEmailReplies } from '@/services/supabase/crmHub/leadEmailReplies';
import { labelReplyWithAi, listReplyLabels, setReplyLabel, type ReplyLabelView, type ReplySource } from '@/services/replyLabels';
import { realReplies, type ReplyRow } from '@/lib/email/replies';
import { LeadReplyDialog } from '@/components/crmHub/LeadReplyDialog';
import { FullEmailDialog } from './FullEmailDialog';
import { ReplyLabelPill } from './ReplyLabelPill';
import { ReplyTranslator } from './ReplyTranslation';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';
import { isReplyLabel, REPLY_LABELS, REPLY_LABEL_WORDS, type ReplyLabel } from '../../../api/_automation/shared/replyLabels';

/**
 * Everyone who answered an email, newest first. Two lists that never mix:
 *
 *   * 'campaigns' (the Email area): answers to campaigns and sequences. A reply
 *     opens in full with the email of ours that it answers (FullEmailDialog).
 *     The words are kept for replies seen since migration 217; for an older one
 *     the window says which mailbox to read it in.
 *   * 'crm' (the CRM inbox): answers to the emails written on a lead's page
 *     (migration 236), opened in LeadReplyDialog.
 *
 * Each reply can carry one label (migration 276): Interested, Question, Not
 * now and so on. The AI gives it when the workspace switched that on (Email,
 * Settings) or when Label is pressed on one reply; a person can choose it by
 * hand, and that choice wins. An automatic answer is "Out of office" by itself
 * and is never read by the AI.
 *
 * Each reply can also be translated into the reader's language (migration
 * 280): Translate shows it under the reply's own words, which are always
 * kept (ReplyTranslation.tsx).
 *
 * Motion: this list is read all day, so nothing moves when it loads. Only a
 * label or a translation that is made in front of the person moves: "Reading
 * the reply" while the AI reads, then the pill lands and the quote comes in,
 * once.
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

/** The filter: every reply, one label, or the replies with no label yet. */
type LabelFilter = 'all' | 'none' | ReplyLabel;

const credits = (n: number): string => `${n} credit${n === 1 ? '' : 's'}`;
const SELECT = 'h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground disabled:opacity-60';

export const RepliesTab: React.FC<Props> = ({ orgId, workspaceId, source = 'campaigns' }) => {
  const words = WORDS[source];
  const labelSource: ReplySource = source === 'crm' ? 'crm' : 'campaign';
  const [rows, setRows] = useState<ReplyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState('');
  /** The reply that is open in full, or null. */
  const [reading, setReading] = useState<ReplyRow | null>(null);
  /** The label of each reply that has one, by reply id. */
  const [labels, setLabels] = useState<Map<string, ReplyLabelView>>(new Map());
  /** Replies whose label was made while this list was open: only those move. */
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  /** The reply the AI is reading now, or whose hand label is being saved. */
  const [busy, setBusy] = useState<{ id: string; how: 'ai' | 'hand' } | null>(null);
  const [filter, setFilter] = useState<LabelFilter>('all');
  const { credits: wallet } = useCredits();
  const cost = wallet?.costs.ai_short;

  const load = useCallback(async () => {
    if (!orgId) { setRows([]); setLoading(false); return; }
    setLoading(true);
    setProblem('');
    try {
      const found = await (source === 'crm' ? listLeadEmailReplies(orgId, workspaceId) : listReplies(orgId, workspaceId));
      setRows(found);
      // The labels are an extra: a list without them is still the list.
      setLabels(await listReplyLabels(labelSource, found.map((r) => r.id)).catch(() => new Map<string, ReplyLabelView>()));
    } catch (err) {
      setProblem(publicMessage(err, 'The replies could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [orgId, workspaceId, source, labelSource]);

  useEffect(() => { void load(); }, [load]);

  /** An automatic answer is "Out of office" without anybody reading it. */
  const labelOf = useCallback((row: ReplyRow): ReplyLabel | null => (row.automatic ? 'out_of_office' : (labels.get(row.id)?.label ?? null)), [labels]);

  const keep = (view: ReplyLabelView) => {
    setLabels((old) => new Map(old).set(view.replyId, view));
    setFresh((old) => new Set(old).add(view.replyId));
  };

  /** The Label button: the AI reads this one reply. */
  const labelWithAi = async (row: ReplyRow) => {
    if (busy) return;
    setBusy({ id: row.id, how: 'ai' });
    try {
      keep(await labelReplyWithAi(workspaceId, labelSource, row.id));
    } catch (err) {
      toast.error(publicMessage(err, 'The reply could not be labelled. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  /** A label chosen by hand: it wins over the AI's and is kept. */
  const labelByHand = async (row: ReplyRow, value: string) => {
    if (busy || !isReplyLabel(value)) return;
    setBusy({ id: row.id, how: 'hand' });
    try {
      keep(await setReplyLabel(workspaceId, labelSource, row.id, value));
    } catch (err) {
      toast.error(publicMessage(err, 'The label could not be saved. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const real = realReplies(rows);
  const listed = useMemo(
    () => (filter === 'all' ? rows : rows.filter((row) => (filter === 'none' ? labelOf(row) === null : labelOf(row) === filter))),
    [rows, filter, labelOf],
  );
  // Newest first (as they are read), a page at a time, with the day an answer came to choose.
  const pages = usePagedList(listed, { key: `${orgId}|${workspaceId ?? ''}|${source}|${filter}`, at: (row) => row.at, size: 25 });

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
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-2">
            <p className="text-xs tabular-nums text-muted-foreground">
              {real} repl{real === 1 ? 'y' : 'ies'}
              {rows.length > real && `, and ${rows.length - real} automatic answer${rows.length - real === 1 ? '' : 's'}`}
            </p>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Label
              <select
                aria-label="Show replies with the label"
                className={SELECT}
                value={filter}
                onChange={(e) => setFilter(e.target.value as LabelFilter)}
              >
                <option value="all">All replies</option>
                {REPLY_LABELS.map((l) => <option key={l} value={l}>{REPLY_LABEL_WORDS[l]}</option>)}
                <option value="none">No label yet</option>
              </select>
            </label>
          </div>
          {listed.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">{filter === 'none' ? 'Every reply has a label.' : 'No reply has this label.'}</p>
          ) : (
            <ActivityPaged pages={pages} what={PAGE_WORDS}>
              <ul className="divide-y divide-border">
                {pages.shown.map((row) => {
                  const view = row.automatic ? undefined : labels.get(row.id);
                  const moved = fresh.has(row.id);
                  const working = busy?.id === row.id;
                  return (
                    <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                          <span className="truncate">{row.who}</span>
                          {row.automatic && <StatusPill tone="muted">Automatic answer</StatusPill>}
                          {view && <ReplyLabelPill label={view.label} landed={moved} byPerson={view.setBy === 'person'} />}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {row.who !== row.address && <>{row.address} · </>}
                          answered {row.answered}{row.subject ? `: “${row.subject}”` : ''}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {row.mailbox ? <>Read it in {row.mailbox}.</> : <>The mailbox it arrived in has been removed.</>}
                        </p>
                        {/* Their own words, cut out of the reply: plain text, never HTML. */}
                        {view?.label === 'interested' && view.quote && (
                          <p className="mt-1 text-pretty text-xs text-foreground">
                            <span className="font-medium">Why this lead is hot: </span>
                            “{moved ? <AiWords text={view.quote} /> : view.quote}”
                          </p>
                        )}
                        {view?.suppressedAt && <p className="mt-1 text-xs text-muted-foreground">Added to the do-not-email list.</p>}
                        {working && busy?.how === 'ai' && <AiWorking label="Reading the reply" className="mt-2" />}
                        {/* The reply in the reader's language, under its own words. Short AI work, paid once for a reply. */}
                        {!row.automatic && <ReplyTranslator workspaceId={workspaceId} source={labelSource} replyId={row.id} who={row.who} className="mt-1" />}
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <time dateTime={row.at.toISOString()} className="mr-1 text-xs tabular-nums text-muted-foreground">
                          {format(row.at, 'd MMM yyyy, HH:mm')}
                        </time>
                        {!row.automatic && (
                          <>
                            {!view && (
                              <Button
                                size="sm" variant="outline" disabled={busy !== null}
                                aria-label={`Label the reply from ${row.who} with AI`}
                                title={cost !== undefined ? `The AI reads this reply. Uses ${credits(cost)}.` : 'The AI reads this reply.'}
                                onClick={() => void labelWithAi(row)}
                              >
                                <Sparkles aria-hidden />Label
                              </Button>
                            )}
                            {/* By hand: it costs nothing, and it wins over the AI's label. */}
                            <select
                              aria-label={view ? `Change the label of the reply from ${row.who}` : `Choose a label for the reply from ${row.who}`}
                              className={SELECT}
                              value=""
                              disabled={busy !== null}
                              onChange={(e) => void labelByHand(row, e.target.value)}
                            >
                              <option value="" disabled>{view ? 'Change label' : 'Choose label'}</option>
                              {REPLY_LABELS.map((l) => <option key={l} value={l}>{REPLY_LABEL_WORDS[l]}</option>)}
                            </select>
                            <Button size="sm" variant="outline" aria-label={`Read the reply from ${row.who}`} onClick={() => setReading(row)}>
                              Read
                            </Button>
                          </>
                        )}
                        {/* A person decides: this only opens the lead with the deal window ready. */}
                        {view?.label === 'interested' && row.contactId && (
                          <Button asChild size="sm">
                            <Link to={`/crm/contacts/${row.contactId}?deal=hot`}><Handshake aria-hidden />Open a deal</Link>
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
                  );
                })}
              </ul>
            </ActivityPaged>
          )}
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
