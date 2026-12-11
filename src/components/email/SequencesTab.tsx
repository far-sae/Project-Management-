import { publicMessage } from '@/lib/publicError';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import {
  Loader2, RefreshCw, Mail, Plus, Play, PauseCircle, AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { useAuth } from '@/context/AuthContext';
import {
  listSequences, listStepCounts, listEnrollmentCounts, listSequenceDeliveryCounts, createSequence,
  countStepsWaitingOnPausedMailbox, listSequenceStats, updateSequence,
  type SequenceStats,
} from '@/services/supabase/emailSequences';
import type { EmailSequence, SequenceStatus } from '@/lib/email/types';
import { percent } from '@/lib/email/sequenceView';
import { whySequenceNotSending } from '@/lib/email/whyNotSending';
import { useSendingState } from '@/hooks/useSendingState';
import { SequenceEditor } from './SequenceEditor';
import { NotSendingLine } from './NotSendingLine';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';

const PAGE_WORDS = { pagesLabel: 'Pages of sequences', nothingOn: (day: string) => `No sequence was made on ${day}.` };

interface SequencesTabProps {
  orgId: string;
  workspaceId: string | null;
}

const EMPTY_STATS: SequenceStats = {
  steps: 0, people: 0, active: 0, paused: 0, finished: 0, replied: 0, bounced: 0, unsubscribed: 0,
  stopped: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, repliedMessages: 0,
};

/**
 * The older counts, for a database that has not had 255: the list still
 * shows steps, people and replies rather than nothing at all.
 */
async function olderStats(ids: string[]): Promise<Record<string, SequenceStats>> {
  const [steps, people, delivery] = await Promise.all([
    listStepCounts(ids), listEnrollmentCounts(ids), listSequenceDeliveryCounts(ids),
  ]);
  const out: Record<string, SequenceStats> = {};
  for (const id of ids) {
    const p = people?.[id];
    const d = delivery?.[id];
    out[id] = {
      ...EMPTY_STATS,
      steps: steps?.[id] ?? 0,
      active: p?.active ?? 0,
      finished: p?.completed ?? 0,
      replied: p?.replied ?? 0,
      stopped: p?.stopped ?? 0,
      people: (p?.active ?? 0) + (p?.completed ?? 0) + (p?.replied ?? 0) + (p?.stopped ?? 0),
      sent: d?.sent ?? 0,
      delivered: d?.delivered ?? 0,
      repliedMessages: d?.replies ?? 0,
    };
  }
  return out;
}

const sequenceStatusBadge = (status: SequenceStatus) => {
  switch (status) {
    case 'active':
      return <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"><Play className="w-3 h-3 mr-1" />Active</Badge>;
    case 'paused':
      return <Badge className="bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30"><PauseCircle className="w-3 h-3 mr-1" />Paused</Badge>;
    case 'archived':
      return <Badge variant="outline">Archived</Badge>;
    default:
      return <Badge variant="secondary">Draft</Badge>;
  }
};

export const SequencesTab: React.FC<SequencesTabProps> = ({ orgId, workspaceId }) => {
  const { user } = useAuth();
  const [sequences, setSequences] = useState<EmailSequence[]>([]);
  /**
   * Steps queued behind a mailbox that cannot send. A follow-up is pinned to
   * the mailbox its thread started on, so unlike a campaign message it cannot
   * be picked up by another pool member — it waits, indefinitely and
   * correctly, and no other screen connects the two facts.
   */
  const [waiting, setWaiting] = useState(0);
  const [stats, setStats] = useState<Record<string, SequenceStats>>({});
  // The mailboxes and the sending hours, for the line that says why a sequence is not sending.
  const { state: sendingState } = useSendingState(orgId, workspaceId);
  /** The sequence whose switch is being thrown. */
  const [switching, setSwitching] = useState<string | null>(null);
  /** Open the editor with its check before going live already showing. */
  const [reviewOnOpen, setReviewOnOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showNewDialog, setShowNewDialog] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!orgId) { setSequences([]); setLoading(false); return; }
    if (silent) setRefreshing(true); else setLoading(true);
    try {
      const list = await listSequences(orgId, workspaceId);
      setSequences(list);
      const ids = list.map((s) => s.id);
      const [numbers, blocked] = await Promise.all([
        listSequenceStats(orgId, workspaceId),
        countStepsWaitingOnPausedMailbox(orgId, workspaceId),
      ]);
      setStats(numbers ?? await olderStats(ids));
      setWaiting(blocked);
    } catch (err) {
      toast.error(publicMessage(err, 'Failed to load sequences'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [orgId, workspaceId]);

  useEffect(() => { void load(); }, [load]);

  // What the search finds, newest first (as listSequences reads them), a page at a time,
  // with the day a sequence was made to choose.
  const term = search.trim().toLowerCase();
  const found = useMemo(() => sequences.filter((s) => s.name.toLowerCase().includes(term)), [sequences, term]);
  const pages = usePagedList(found, { key: `${orgId}|${workspaceId ?? ''}|${term}`, at: (s) => s.createdAt, size: 25 });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name || !orgId) return;
    setCreating(true);
    setCreateError(null);
    try {
      const sequence = await createSequence({
        organizationId: orgId,
        workspaceId,
        createdBy: user?.userId ?? null,
        name,
      });
      setShowNewDialog(false);
      setNewName('');
      await load(true);
      toast.success('Sequence created');
      // Straight into the editor: a new sequence is one empty step, and
      // there is nothing to look at on the list until it is written.
      setOpenId(sequence.id);
    } catch (err) {
      setCreateError(publicMessage(err, 'Failed to create sequence'));
    } finally {
      setCreating(false);
    }
  };

  /**
   * The switch on a row. Off pauses at once. On picks a paused sequence up
   * again; a draft is opened with its check before going live, because that
   * check is what stops a sequence going out with nobody able to send it.
   */
  const handleSwitch = async (sequence: EmailSequence, on: boolean) => {
    if (on && sequence.status !== 'paused') {
      setReviewOnOpen(true);
      setOpenId(sequence.id);
      return;
    }
    const status: SequenceStatus = on ? 'active' : 'paused';
    setSwitching(sequence.id);
    try {
      await updateSequence(sequence.id, { status });
      setSequences((prev) => prev.map((s) => (s.id === sequence.id ? { ...s, status } : s)));
      toast.success(on ? 'Sequence is on' : 'Sequence paused');
    } catch (err) {
      toast.error(publicMessage(err, 'Could not change the sequence'));
    } finally {
      setSwitching(null);
    }
  };

  if (openId) {
    return (
      <SequenceEditor
        sequenceId={openId}
        orgId={orgId}
        workspaceId={workspaceId}
        startReview={reviewOnOpen}
        onBack={() => { setOpenId(null); setReviewOnOpen(false); void load(true); }}
      />
    );
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle>Sequences</CardTitle>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => load(true)} disabled={refreshing}>
              {refreshing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
              Refresh
            </Button>
            <Button size="sm" onClick={() => { setNewName(''); setCreateError(null); setShowNewDialog(true); }}>
              <Plus className="w-4 h-4 mr-2" />New sequence
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {/*
            Not an error, and not something to fix here: these steps are fine
            and will go out the moment the mailbox does. The banner exists
            because without it the sequence simply looks stalled — the Accounts
            tab knows the mailbox is in trouble, and nothing connected that to
            the mail waiting on it.
          */}
          {waiting > 0 && (
            <div className="mb-4 flex items-start gap-2 rounded-lg border border-orange-500/30 bg-orange-500/10 p-3 text-sm text-orange-800 dark:text-orange-200">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>
                {waiting === 1 ? '1 follow-up is' : `${waiting} follow-ups are`} waiting on a
                mailbox that is paused or in error. A follow-up has to leave from the mailbox its
                conversation started on, so it cannot move to another one. Fix the mailbox under
                <strong className="font-medium"> Accounts</strong> and they send on their own —
                nothing is lost.
              </span>
            </div>
          )}
          <div className="mb-4 max-w-sm"><Input aria-label="Search sequences" placeholder="Search sequences…" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          {loading ? (
            <div className="text-center py-16 text-muted-foreground">
              <Loader2 className="w-10 h-10 mx-auto mb-4 animate-spin text-muted-foreground/60" />
              <p>Loading sequences...</p>
            </div>
          ) : sequences.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <Mail className="w-14 h-14 mx-auto mb-4 text-muted-foreground/60" />
              <p className="text-lg font-medium text-foreground">No sequences yet</p>
              <p className="text-sm">Create one to send a first message and the follow-ups after it.</p>
            </div>
          ) : (
            <ActivityPaged pages={pages} what={PAGE_WORDS} inset={false}>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-secondary/40 text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left font-medium">Name</th>
                      <th scope="col" className="px-3 py-2 text-left font-medium">Status</th>
                      {['Steps', 'Active', 'Paused', 'Finished', 'Bounced', 'Replied', 'Open rate', 'Click rate', 'Reply rate'].map((h) => (
                        <th key={h} scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">{h}</th>
                      ))}
                      <th scope="col" className="px-3 py-2 text-right font-medium">On</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pages.shown.map((sequence) => {
                      const n = stats[sequence.id] ?? EMPTY_STATS;
                      const delivered = n.delivered || n.sent;
                      // Only once its numbers are read: without them "nobody is in it" would be a guess.
                      const known = stats[sequence.id];
                      const why = known ? whySequenceNotSending(sequence, { total: known.people, active: known.active, paused: known.paused }, sendingState) : null;
                      return (
                        <tr
                          key={sequence.id}
                          className="cursor-pointer hover:bg-secondary/40"
                          onClick={() => setOpenId(sequence.id)}
                        >
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              className="text-left font-medium text-foreground hover:underline"
                              onClick={(e) => { e.stopPropagation(); setOpenId(sequence.id); }}
                            >
                              {sequence.name}
                            </button>
                            <p className="text-xs text-muted-foreground">Made {format(sequence.createdAt, 'MMM d, yyyy')}</p>
                            <NotSendingLine why={why} className="mt-1 max-w-md" />
                          </td>
                          <td className="px-3 py-2.5">{sequenceStatusBadge(sequence.status)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{n.steps}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{n.active}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{n.paused}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{n.finished}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{n.bounced}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{n.replied}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums" title="Opened by a person, out of the emails that arrived">{percent(n.opened, delivered)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{percent(n.clicked, delivered)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{percent(n.repliedMessages, delivered)}</td>
                          <td className="px-3 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                            <Switch
                              aria-label={`${sequence.name} on`}
                              checked={sequence.status === 'active'}
                              disabled={switching === sequence.id || sequence.status === 'archived'}
                              onCheckedChange={(on) => void handleSwitch(sequence, on)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </ActivityPaged>
          )}
        </CardContent>
      </Card>

      <Dialog open={showNewDialog} onOpenChange={(open) => { if (!open) setShowNewDialog(false); else setShowNewDialog(true); }}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>New sequence</DialogTitle>
            <DialogDescription>
              A first message and the follow-ups after it. It sends nothing until you write the
              steps and activate it.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            {createError && (
              <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md">
                <p className="text-sm text-red-700 dark:text-red-300">{createError}</p>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="seq-new-name">Name *</Label>
              <Input
                id="seq-new-name"
                value={newName}
                placeholder="Autumn outreach"
                onChange={(e) => setNewName(e.target.value)}
                required
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={creating || !newName.trim()}>
                {creating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plus className="w-4 h-4 mr-2" />}
                Create sequence
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default SequencesTab;
