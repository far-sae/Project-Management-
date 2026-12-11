import { publicMessage } from '@/lib/publicError';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Loader2, RefreshCw, Mail, ChevronDown, ChevronRight, Send, Clock, CheckCircle2,
  AlertCircle, PauseCircle, FileEdit, Plus, Pause, Play, Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { ChartCard } from '@/components/dashboards/ChartCard';
import { StackedBar, type StackedDatum } from '@/components/dashboards/StackedBar';
import {
  deleteCampaign, listCampaigns, listMessages, pauseCampaign, resumeCampaign,
} from '@/services/supabase/email';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { EmailCampaign, EmailMessage, CampaignStatus } from '@/lib/email/types';
import { campaignFigures, campaignTotals, share, warmupSpam } from '@/lib/email/campaignStats';
import { Link } from 'react-router-dom';
import { useCredits } from '@/hooks/useCredits';
import { warmupStatus } from '@/services/email/warmup';
import type { WarmupStatus } from '../../../api/_warmup/shared/types';
import { cn } from '@/lib/utils';
import { useSendingState } from '@/hooks/useSendingState';
import { whyCampaignNotSending } from '@/lib/email/whyNotSending';
import { FullEmailDialog } from './FullEmailDialog';
import { NotSendingLine } from './NotSendingLine';
import { CampaignResults } from './CampaignResults';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';

interface CampaignsTabProps {
  orgId: string;
  workspaceId: string | null;
  /** The owner and admins: they can buy credits, so they are shown the way to. Everybody else is told to ask the owner. */
  canManageCredits?: boolean;
  /**
   * Opens the campaign composer.
   *
   * "Compose" used to be a tab of its own, which read as a peer of Campaigns
   * and Sequences — three places to write an email. It is not one: it is the
   * form that CREATES a campaign, carrying a campaign name, an audience and
   * sending controls. So it lives behind this button, where somebody looking
   * at their campaigns goes to make another.
   */
  onNewCampaign: () => void;
}

const POLL_MS = 15_000;

const PAGE_WORDS = { pagesLabel: 'Pages of campaigns', nothingOn: (day: string) => `No campaign was made on ${day}.` };

/** A campaign that is going out, or waiting to, has to be paused before it can be deleted. */
const canDelete = (c: EmailCampaign): boolean => c.status !== 'sending' && c.status !== 'scheduled';

/** How many campaigns the chart covers. Beyond this the bars are too narrow
 *  to compare, which is the only thing a reader does with them. */
const CHART_CAMPAIGNS = 10;

/**
 * The chart's colours, matched to the coloured counts on each row below it
 * rather than taken from the dashboard palette's slate shades. Four
 * overlapping series in five shades of grey is a chart nobody can read, and
 * green/violet/blue/amber is already what "sent", "opened", "replied" and
 * "bounced" look like everywhere else on this page.
 */
const SERIES = [
  { key: 'sent', name: 'Sent', color: '#10b981' },
  { key: 'opened', name: 'Opened', color: '#8b5cf6' },
  { key: 'replied', name: 'Replied', color: '#3b82f6' },
  { key: 'bounced', name: 'Bounced', color: '#f59e0b' },
];

/** Enough of the name to tell two campaigns apart on an axis tick. */
const axisLabel = (name: string): string =>
  name.length > 16 ? `${name.slice(0, 15)}…` : name;

const campaignStatusBadge = (status: CampaignStatus) => {
  switch (status) {
    case 'sending':
      return <Badge className="bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30"><Send className="w-3 h-3 mr-1" />Sending</Badge>;
    case 'scheduled':
      return <Badge className="bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30"><Clock className="w-3 h-3 mr-1" />Scheduled</Badge>;
    case 'sent':
      return <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"><CheckCircle2 className="w-3 h-3 mr-1" />Sent</Badge>;
    case 'failed':
      return <Badge className="bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30"><AlertCircle className="w-3 h-3 mr-1" />Failed</Badge>;
    case 'paused':
      return <Badge className="bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30"><PauseCircle className="w-3 h-3 mr-1" />Paused</Badge>;
    default:
      return <Badge variant="secondary"><FileEdit className="w-3 h-3 mr-1" />Draft</Badge>;
  }
};

/** One figure of a campaign in its row: the word for it, the number, and what the number is a share of. */
const RowFigure: React.FC<{ label: string; value: React.ReactNode; note?: string; tone?: string; title?: string }> = ({ label, value, note, tone, title }) => (
  <div className="min-w-[3.5rem]" title={title}>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className={cn('text-sm font-semibold tabular-nums', tone)}>
      {value}
      {note && <span className="ml-1 text-xs font-normal text-muted-foreground">{note}</span>}
    </dd>
  </div>
);

/** One figure of all campaigns together, above the list. */
const SummaryTile: React.FC<{ label: string; value: React.ReactNode; note: string; tone?: string }> = ({ label, value, note, tone }) => (
  <div className="rounded-lg border border-border bg-card px-4 py-3">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className={cn('mt-0.5 text-2xl font-semibold tabular-nums text-foreground', tone)}>{value}</dd>
    <dd className="text-xs text-muted-foreground">{note}</dd>
  </div>
);

/** One line under each campaign saying what its buttons will do. */
const CONTROL_HINT: Record<CampaignStatus, string> = {
  draft: 'Not started.',
  scheduled: 'Waiting for its start time. Pause keeps it from starting.',
  sending: 'Going out now. Pause stops the emails that are not sent yet.',
  paused: 'Paused. Nothing more goes out until you resume it.',
  sent: 'Finished.',
  failed: 'Stopped with errors.',
};

export const CampaignsTab: React.FC<CampaignsTabProps> = ({
  orgId, workspaceId, onNewCampaign, canManageCredits = false,
}) => {
  const [campaigns, setCampaigns] = useState<EmailCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  /** The one email that is open in full (email_messages.id), or null. */
  const [viewing, setViewing] = useState<string | null>(null);
  const [messagesByCampaign, setMessagesByCampaign] = useState<Record<string, EmailMessage[]>>({});
  const [messagesLoading, setMessagesLoading] = useState<Record<string, boolean>>({});
  /** The campaign being paused, resumed or deleted, so its buttons wait. */
  const [changingId, setChangingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<EmailCampaign | null>(null);
  /** The campaigns ticked to be deleted together. */
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [askMany, setAskMany] = useState(false);
  /** While several campaigns are being deleted: how many are done. */
  const [manyDone, setManyDone] = useState<number | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!orgId) { setCampaigns([]); setLoading(false); return; }
    if (silent) setRefreshing(true); else setLoading(true);
    try {
      // Excludes kind 'sequence' at the query — the hidden campaign behind a
      // sequence step is not a campaign anybody composed, and one row per step
      // per sequence would be this list's usefulness gone. See listCampaigns.
      const list = await listCampaigns(orgId, workspaceId);
      setCampaigns(list);
    } catch (err) {
      toast.error(publicMessage(err, 'Failed to load campaigns'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [orgId, workspaceId]);

  useEffect(() => { void load(); }, [load]);

  /**
   * The last ten campaigns, oldest first so the axis reads left to right —
   * `listCampaigns` returns newest first, which is right for the list and
   * backwards for a chart.
   *
   * `openedPrefetchCount` is deliberately absent. It is not added to
   * `openedCount` (that would report a campaign to sixty iPhone users as
   * sixty reads), and it is not a fifth series either: it is a caveat on one
   * of the four, which the row below states per campaign and the subtitle
   * states here. A bar for it would invite exactly the comparison it exists
   * to prevent.
   */
  const totals = useMemo(() => campaignTotals(campaigns), [campaigns]);

  // What landed in spam is measured by the warm-up service. When it is not connected, or cannot
  // be read, the page says "not measured" and nothing else is held up.
  const [warmup, setWarmup] = useState<WarmupStatus | null>(null);
  useEffect(() => {
    if (!orgId) { setWarmup(null); return; }
    let alive = true;
    void warmupStatus(orgId, workspaceId).then((s) => { if (alive) setWarmup(s); }).catch(() => { if (alive) setWarmup(null); });
    return () => { alive = false; };
  }, [orgId, workspaceId]);
  const spam = useMemo(() => warmupSpam(warmup), [warmup]);

  // Emails wait in the queue while the team cannot pay for one (once refusing for credits is on).
  const { credits } = useCredits();
  const outOfCredits = Boolean(credits && credits.enforced && !credits.unlimited && credits.balance < (credits.costs.email_sent ?? 0.1));
  // The mailboxes and the sending hours, for the line that says why a campaign is not sending.
  const { state: sendingState, refresh: refreshSendingState } = useSendingState(orgId, workspaceId);

  const chartData = useMemo<StackedDatum[]>(
    () => campaigns.slice(0, CHART_CAMPAIGNS).reverse().map((c) => ({
      label: axisLabel(c.name),
      sent: c.sentCount,
      opened: c.openedCount,
      replied: c.repliedCount,
      bounced: c.bouncedCount,
    })),
    [campaigns],
  );

  // Poll while any campaign is actively sending so counts and per-recipient
  // status keep moving without the user manually refreshing.
  useEffect(() => {
    const hasSending = campaigns.some((c) => c.status === 'sending');
    if (!hasSending) return;
    const interval = setInterval(() => { void load(true); refreshSendingState(); }, POLL_MS);
    return () => clearInterval(interval);
  }, [campaigns, load, refreshSendingState]);

  const change = async (campaign: EmailCampaign, work: () => Promise<void>) => {
    setChangingId(campaign.id);
    try {
      await work();
      await load(true);
    } catch (err) {
      toast.error(publicMessage(err, 'That did not work. Try again.'));
    } finally {
      setChangingId(null);
    }
  };

  const handlePause = (campaign: EmailCampaign) => change(campaign, async () => {
    if (await pauseCampaign(campaign.id)) toast.success('Paused. Emails already on their way may still go out.');
    else toast.error('This campaign is no longer going out, so there is nothing to pause.');
  });

  const handleResume = (campaign: EmailCampaign) => change(campaign, async () => {
    if (await resumeCampaign(campaign)) toast.success('Resumed. The emails not sent yet go out again.');
    else toast.error('This campaign is not paused any more.');
  });

  const handleDelete = (campaign: EmailCampaign) => change(campaign, async () => {
    await deleteCampaign(campaign.id);
    toast.success('Campaign deleted');
    setConfirmDelete(null);
    setTicked((old) => { const next = new Set(old); next.delete(campaign.id); return next; });
    if (expandedId === campaign.id) setExpandedId(null);
  });

  /** The ticked campaigns that are still on the list and may be deleted. */
  const chosen = useMemo(() => campaigns.filter((c) => ticked.has(c.id) && canDelete(c)), [campaigns, ticked]);
  const deletable = useMemo(() => campaigns.filter(canDelete), [campaigns]);
  const countWords = (n: number) => (n === 1 ? '1 campaign' : `${n} campaigns`);
  // Newest first (as listCampaigns reads them), a page at a time, with the day a campaign was made to choose.
  // The figures above the list and the chart still count every campaign.
  const pages = usePagedList(campaigns, { key: `${orgId}|${workspaceId ?? ''}`, at: (c) => c.createdAt });

  /**
   * Deletes the ticked campaigns, one after the other. It stops at the first
   * one that cannot be deleted and says how far it came: what was deleted
   * stays deleted, and the rest stay ticked to try again.
   */
  const deleteMany = async () => {
    const ids = chosen.map((c) => c.id);
    if (ids.length === 0) return;
    setManyDone(0);
    const gone: string[] = [];
    let stopped: unknown = null;
    for (const id of ids) {
      try {
        await deleteCampaign(id);
        gone.push(id);
        setManyDone(gone.length);
      } catch (err) {
        stopped = err;
        break;
      }
    }
    // Off the list at once; the quiet read after it brings the chart and the counts in line.
    setCampaigns((list) => list.filter((c) => !gone.includes(c.id)));
    setTicked((old) => new Set([...old].filter((id) => !gone.includes(id))));
    if (expandedId && gone.includes(expandedId)) setExpandedId(null);
    setManyDone(null);
    setAskMany(false);
    if (stopped) toast.error(`${gone.length} of ${ids.length} campaigns were deleted. ${publicMessage(stopped, 'One could not be deleted. Please try again.')}`);
    else toast.success(gone.length === 1 ? 'Campaign deleted' : `${gone.length} campaigns deleted.`);
    if (gone.length > 0) void load(true);
  };

  const toggleExpand = async (campaign: EmailCampaign) => {
    if (expandedId === campaign.id) { setExpandedId(null); return; }
    setExpandedId(campaign.id);
    if (messagesByCampaign[campaign.id]) return;
    setMessagesLoading((m) => ({ ...m, [campaign.id]: true }));
    try {
      const messages = await listMessages(campaign.id);
      setMessagesByCampaign((m) => ({ ...m, [campaign.id]: messages }));
    } catch (err) {
      toast.error(publicMessage(err, 'Failed to load recipients'));
    } finally {
      setMessagesLoading((m) => ({ ...m, [campaign.id]: false }));
    }
  };

  return (
    <div className="space-y-6">
      {/* All campaigns together. The rates are of the emails that were sent. */}
      {!loading && campaigns.length > 0 && (
        <dl aria-label="All campaigns together" className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <SummaryTile label="Campaigns" value={totals.campaigns} note={`${totals.active} active · ${totals.paused} paused`} />
          <SummaryTile label="Delivered" value={totals.delivered} note={`of ${totals.sent} sent`} tone="text-emerald-600 dark:text-emerald-400" />
          <SummaryTile label="Replies" value={totals.replied} note={`${share(totals.replyRate)} of sent`} tone="text-blue-600 dark:text-blue-400" />
          <SummaryTile label="Opened" value={totals.opened} note={`${share(totals.openRate)} of sent · an estimate`} tone="text-violet-600 dark:text-violet-400" />
          <SummaryTile label="Bounced" value={totals.bounced} note={`${share(totals.bounceRate)} of sent · not charged`} tone={totals.bounced > 0 ? 'text-amber-600 dark:text-amber-400' : undefined} />
          <SummaryTile label="Failed" value={totals.failed} note="could not be sent · not charged" tone={totals.failed > 0 ? 'text-red-600 dark:text-red-400' : undefined} />
          <SummaryTile
            label="Not sent" value={totals.waiting}
            note={[
              totals.waiting === 0 ? 'nothing is waiting' : outOfCredits ? 'your team is out of credits' : 'waiting for their turn',
              ...(totals.onHold > 0 ? [`${totals.onHold} more in paused campaigns and drafts`] : []),
            ].join(' · ')}
            tone={outOfCredits && totals.waiting > 0 ? 'text-red-600 dark:text-red-400' : undefined}
          />
          <SummaryTile
            label="Spam (warm-up)" value={spam ? spam.spam : '–'}
            note={spam
              ? `${spam.percent}% of ${spam.sent} warm-up emails, last ${spam.days} days`
              : warmup && !warmup.linked ? 'not measured: warm-up is not connected' : 'not measured'}
            tone={spam && spam.percent >= 10 ? 'text-red-600 dark:text-red-400' : undefined}
          />
        </dl>
      )}
      {/* Shown whatever these campaigns are doing: the follow-ups of sequences wait for credits too. */}
      {!loading && outOfCredits && (
        <p role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-foreground">
          <span>
            Your team is out of credits.{' '}
            {totals.waiting > 0
              ? `${totals.waiting} ${totals.waiting === 1 ? 'email is' : 'emails are'} waiting. They go out when your team has credits again.`
              : 'Emails are not sent until your team has credits again.'}
            {!canManageCredits && ' Ask the owner of your team to top up.'}
          </span>
          {canManageCredits && <Button asChild size="sm" variant="outline"><Link to="/settings?tab=subscription">Top up</Link></Button>}
        </p>
      )}

      {/* One campaign is not a comparison, and a chart of a single bar says
          less than the row underneath it already does — so below two, there
          is nothing here at all. */}
      {!loading && chartData.length > 1 && (
        <ChartCard
          title="Recent campaigns"
          subtitle={`Last ${chartData.length} campaigns. Opens are an estimate and exclude the ones that looked automatic.`}
          bodyHeight="h-64"
        >
          {/* Side by side, not stacked: a message that was opened was also
              sent, so a stack would give the bar a height that counts it
              twice. */}
          <StackedBar data={chartData} series={SERIES} stacked={false} />
        </ChartCard>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle>Campaigns</CardTitle>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => load(true)} disabled={refreshing}>
              {refreshing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
              Refresh
            </Button>
            <Button size="sm" onClick={onNewCampaign}>
              <Plus className="w-4 h-4 mr-2" />New campaign
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-center py-16 text-muted-foreground">
              <Loader2 className="w-10 h-10 mx-auto mb-4 animate-spin text-muted-foreground/60" />
              <p>Loading campaigns...</p>
            </div>
          ) : campaigns.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <Mail className="w-14 h-14 mx-auto mb-4 text-muted-foreground/60" />
              <p className="text-lg font-medium text-foreground">No campaigns yet</p>
              <p className="text-sm">Compose one from the Compose tab to see it here.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {deletable.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox" className="h-4 w-4 accent-primary" aria-label="Select every campaign"
                      checked={chosen.length === deletable.length}
                      onChange={(e) => setTicked(e.target.checked ? new Set(deletable.map((c) => c.id)) : new Set())}
                    />
                    <span className="text-muted-foreground">{chosen.length > 0 ? `${chosen.length} selected` : 'Select all'}</span>
                  </label>
                  {chosen.length > 0 && (
                    <>
                      <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => setAskMany(true)}>
                        <Trash2 className="w-4 h-4 mr-2" />Delete {countWords(chosen.length)}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setTicked(new Set())}>Clear</Button>
                    </>
                  )}
                </div>
              )}
              <ActivityPaged pages={pages} what={PAGE_WORDS} inset={false}>
                <div className="space-y-3 py-3">
                  {pages.shown.map((campaign) => {
                    const expanded = expandedId === campaign.id;
                    const messages = messagesByCampaign[campaign.id] ?? [];
                    const figures = campaignFigures(campaign);
                    const why = whyCampaignNotSending({ status: campaign.status, accountId: campaign.accountId, scheduledAt: campaign.scheduledAt, queuedCount: figures.stillToSend }, sendingState);
                    return (
                      <div key={campaign.id} data-campaign={campaign.id} className="border border-border rounded-lg overflow-hidden">
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => toggleExpand(campaign)}
                          onKeyDown={(e) => { if (e.key === 'Enter') toggleExpand(campaign); }}
                          className="flex flex-col gap-3 p-4 bg-secondary/40 hover:bg-secondary/70 cursor-pointer lg:flex-row lg:items-center lg:justify-between lg:gap-4"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {canDelete(campaign) && (
                              <input
                                type="checkbox" className="h-4 w-4 shrink-0 accent-primary" aria-label={`Select ${campaign.name}`}
                                checked={ticked.has(campaign.id)}
                                // The row around it opens the campaign when pressed: a tick is not that.
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                                onChange={() => setTicked((old) => { const next = new Set(old); if (next.has(campaign.id)) next.delete(campaign.id); else next.add(campaign.id); return next; })}
                              />
                            )}
                            {expanded ? <ChevronDown className="w-4 h-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground" />}
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-medium text-foreground truncate">{campaign.name}</p>
                                <Badge variant="outline" className="capitalize">{campaign.kind}</Badge>
                                {campaignStatusBadge(campaign.status)}
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                Created {format(campaign.createdAt, 'MMM d, yyyy')}
                              </p>
                            </div>
                          </div>
                          {/* In words. These are the counters kept on the campaign, shown before
                              its people are loaded, so the row never waits for the list below.
                              Opened and its automatic part are two numbers, never one: the
                              second says how much to trust the first. A reply is a fact; an
                              open is a signal, so replies come first. */}
                          <dl className="flex shrink-0 flex-wrap items-start gap-x-5 gap-y-2 pl-7 lg:pl-0">
                            <RowFigure label="Sent" value={figures.sent} note={`of ${figures.people}`} tone="text-emerald-600 dark:text-emerald-400" />
                            <RowFigure label="Replied" value={figures.replied} note={share(figures.replyRate)} tone="text-blue-600 dark:text-blue-400" />
                            <RowFigure
                              label="Opened" value={figures.opened} tone="text-violet-600 dark:text-violet-400"
                              note={figures.openedAuto > 0 ? `${share(figures.openRate)} · +${figures.openedAuto} auto` : share(figures.openRate)}
                              title={
                                figures.openedAuto > 0
                                  ? `Opened by a person (estimate). A further ${figures.openedAuto} were opened automatically — Apple Mail and most security scanners load images without anybody reading the message — and are not counted here.`
                                  : 'Opened (estimate — clients that block images record nothing, so this is a floor)'
                              }
                            />
                            <RowFigure label="Bounced" value={figures.bounced} note={share(figures.bounceRate)} tone={figures.bounced > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'} />
                            {figures.failed > 0 && <RowFigure label="Failed" value={figures.failed} tone="text-red-600 dark:text-red-400" title="Could not be sent" />}
                            {figures.leftOut > 0 && <RowFigure label="Left out" value={figures.leftOut} tone="text-muted-foreground" title={'On the "do not email" list, so nothing was sent to them'} />}
                            {figures.stillToSend > 0 && <RowFigure label="Still to send" value={figures.stillToSend} />}
                          </dl>
                        </div>
                        {/* How far it has got, while there is still something to send. */}
                        {figures.stillToSend > 0 && figures.people > 0 && (
                          <div
                            role="progressbar" aria-label={`${campaign.name}: ${Math.round(figures.progress * 100)}% sent`}
                            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(figures.progress * 100)} className="h-1 w-full bg-muted"
                          >
                            <div className="h-full bg-emerald-500" style={{ width: `${figures.progress * 100}%` }} />
                          </div>
                        )}
                        {/* Outside the row above, which opens the campaign when pressed. */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2">
                          {/* Why it is not sending, with the fix; when it is going out (or the reason is not known), what its buttons do. */}
                          {why ? <NotSendingLine why={why} className="min-w-0 flex-1" /> : <p className="text-xs text-muted-foreground">{CONTROL_HINT[campaign.status]}</p>}
                          <div className="flex items-center gap-2">
                            {(campaign.status === 'sending' || campaign.status === 'scheduled') && (
                              <Button size="sm" variant="outline" disabled={changingId === campaign.id} onClick={() => void handlePause(campaign)}>
                                {changingId === campaign.id ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Pause className="w-4 h-4 mr-2" />}
                                Pause
                              </Button>
                            )}
                            {campaign.status === 'paused' && (
                              <Button size="sm" variant="outline" disabled={changingId === campaign.id} onClick={() => void handleResume(campaign)}>
                                {changingId === campaign.id ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Play className="w-4 h-4 mr-2" />}
                                Resume
                              </Button>
                            )}
                            {campaign.status !== 'sending' && campaign.status !== 'scheduled' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-destructive hover:text-destructive"
                                disabled={changingId === campaign.id}
                                onClick={() => setConfirmDelete(campaign)}
                              >
                                <Trash2 className="w-4 h-4 mr-2" />
                                Delete
                              </Button>
                            )}
                          </div>
                        </div>
                        {expanded && (
                          <CampaignResults campaign={campaign} messages={messages} loading={!!messagesLoading[campaign.id]} onView={setViewing} />
                        )}
                      </div>
                    );
                  })}
                </div>
              </ActivityPaged>
            </div>
          )}
        </CardContent>
      </Card>

      <FullEmailDialog open={viewing !== null} onOpenChange={(open) => { if (!open) setViewing(null); }} messageId={viewing} />

      <AlertDialog open={askMany} onOpenChange={(open) => { if (!open && manyDone === null) setAskMany(false); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {countWords(chosen.length)}?</AlertDialogTitle>
            <AlertDialogDescription>
              {chosen.length === 1 ? 'The campaign and the record of its emails are' : 'The campaigns and the record of their emails are'} removed, with their opens and replies.
              Emails already sent stay sent, and people who unsubscribed stay unsubscribed. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={manyDone !== null}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={manyDone !== null}
              onClick={(e) => { e.preventDefault(); void deleteMany(); }}
            >
              {manyDone !== null && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {manyDone !== null ? `Deleting ${Math.min(manyDone + 1, chosen.length)} of ${chosen.length}…` : `Delete ${countWords(chosen.length)}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!confirmDelete} onOpenChange={(open) => { if (!open && !changingId) setConfirmDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{confirmDelete?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              The campaign and the record of its emails are removed, with their opens and replies. Emails already
              sent stay sent, and people who unsubscribed stay unsubscribed. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!changingId}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={!!changingId}
              onClick={(e) => { e.preventDefault(); if (confirmDelete) void handleDelete(confirmDelete); }}
            >
              Delete campaign
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default CampaignsTab;
