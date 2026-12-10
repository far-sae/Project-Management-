// The results of one campaign, shown when the campaign is opened in the list:
// its figures in words, what happened to each person, what happened when, and
// the people themselves, narrowed by what happened to them.
import { publicNote } from '@/lib/publicError';
import React, { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Loader2, MailWarning, Reply, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StackedBar } from '@/components/dashboards/StackedBar';
import {
  OUTCOMES, campaignFigures, campaignTimeline, filterRecipients, outcomeCounts, share, type Outcome,
} from '@/lib/email/campaignStats';
import type { EmailCampaign, EmailMessage, MessageStatus } from '@/lib/email/types';
import { cn } from '@/lib/utils';
import { countCampaignUnsubscribes } from '@/services/supabase/emailCampaignResults';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';

interface Props {
  campaign: EmailCampaign;
  /** The campaign's emails, one for each person. */
  messages: EmailMessage[];
  loading: boolean;
  /** Opens the full email that went to one person. */
  onView: (messageId: string) => void;
}

/** The lines of the chart over time, in the colours the page uses for them everywhere. */
const TIME_SERIES = [
  { key: 'sent', name: 'Sent', color: '#10b981' },
  { key: 'opened', name: 'Opened', color: '#8b5cf6' },
  { key: 'replied', name: 'Replied', color: '#3b82f6' },
  { key: 'bounced', name: 'Bounced', color: '#f59e0b' },
];

/** The people of a campaign: pages only, like every list of people. */
const PAGE_WORDS = { pagesLabel: 'Pages of people', nothingOn: () => '' };

const Figure: React.FC<{ label: string; value: React.ReactNode; note?: string; tone?: string; title?: string }> = ({ label, value, note, tone, title }) => (
  <div className="min-w-0 rounded-md border border-border bg-background px-3 py-2" title={title}>
    <dt className="truncate text-xs text-muted-foreground">{label}</dt>
    <dd className={cn('text-lg font-semibold tabular-nums text-foreground', tone)}>{value}</dd>
    {note && <dd className="truncate text-xs text-muted-foreground">{note}</dd>}
  </div>
);

const statusBadge = (status: MessageStatus) => {
  switch (status) {
    case 'sent':
      return <Badge className="border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">Sent</Badge>;
    case 'failed':
      return <Badge className="border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300">Failed</Badge>;
    case 'suppressed':
      return <Badge variant="secondary">Left out</Badge>;
    case 'sending':
      return <Badge className="border-blue-500/30 bg-blue-500/15 text-blue-700 dark:text-blue-300">Sending</Badge>;
    default:
      return <Badge variant="outline">Waiting</Badge>;
  }
};

/** A reply or a bounce is a fact about an email beside its being sent, so it is shown next to that, never in its place. */
const inboxBadge = (message: EmailMessage) => {
  if (message.bouncedAt) {
    return <Badge className="border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300"><MailWarning className="mr-1 h-3 w-3" />Bounced</Badge>;
  }
  if (message.repliedAt) {
    return <Badge className="border-blue-500/30 bg-blue-500/15 text-blue-700 dark:text-blue-300"><Reply className="mr-1 h-3 w-3" />Replied</Badge>;
  }
  return null;
};

export const CampaignResults: React.FC<Props> = ({ campaign, messages, loading, onView }) => {
  const figures = useMemo(() => campaignFigures(campaign), [campaign]);
  const counts = useMemo(() => outcomeCounts(messages), [messages]);
  const timeline = useMemo(() => campaignTimeline(messages), [messages]);
  const [outcome, setOutcome] = useState<Outcome | 'all'>('all');
  const [search, setSearch] = useState('');
  const shown = useMemo(() => filterRecipients(messages, outcome, search), [messages, outcome, search]);
  // A page at a time, after the chips and the search; the chips still count everybody.
  const pages = usePagedList(shown, { key: `${campaign.id}|${outcome}|${search.trim().toLowerCase()}`, size: 25 });

  const [unsubscribed, setUnsubscribed] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void countCampaignUnsubscribes(campaign.id).then((n) => { if (alive) setUnsubscribed(n); });
    return () => { alive = false; };
  }, [campaign.id]);

  const total = messages.length;
  const parts = OUTCOMES.filter((o) => counts[o.key] > 0);

  return (
    <div className="space-y-5 border-t border-border bg-secondary/20 p-4" aria-label={`Results of ${campaign.name}`} role="region">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-9">
        <Figure label="People" value={figures.people} note="in this campaign" />
        <Figure label="Sent" value={figures.sent} note={figures.people > 0 ? `${share(figures.sent / figures.people)} of the people` : undefined} tone="text-emerald-600 dark:text-emerald-400" />
        <Figure label="Delivered" value={figures.delivered} note={`${share(figures.sent > 0 ? figures.delivered / figures.sent : null)} of sent`} title="Sent, and did not come back." />
        <Figure label="Still to send" value={figures.stillToSend} note={figures.stillToSend > 0 ? 'not sent yet' : 'nothing waiting'} />
        <Figure label="Replied" value={figures.replied} note={`${share(figures.replyRate)} of sent`} tone="text-blue-600 dark:text-blue-400" />
        <Figure
          label="Opened" value={figures.opened} tone="text-violet-600 dark:text-violet-400"
          note={figures.openedAuto > 0 ? `${share(figures.openRate)} of sent · +${figures.openedAuto} automatic` : `${share(figures.openRate)} of sent`}
          title="An estimate. Mail programs that block pictures record nothing, and opens made by a mail program itself are not counted as a person reading."
        />
        <Figure label="Bounced" value={figures.bounced} note={`${share(figures.bounceRate)} of sent`} tone={figures.bounced > 0 ? 'text-amber-600 dark:text-amber-400' : undefined} />
        <Figure label="Failed" value={figures.failed} note="could not be sent" tone={figures.failed > 0 ? 'text-red-600 dark:text-red-400' : undefined} />
        <Figure
          label="Unsubscribed" value={unsubscribed === null ? '–' : unsubscribed}
          note={figures.leftOut > 0 ? `${figures.leftOut} left out before sending` : 'asked for no more email'}
        />
      </dl>

      {loading ? (
        <div className="py-8 text-center text-muted-foreground"><Loader2 className="mx-auto h-6 w-6 animate-spin" aria-label="Loading the people of this campaign" /></div>
      ) : total === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">No recipients queued.</p>
      ) : (
        <>
          <section aria-label="What happened to each person">
            <h4 className="mb-2 text-sm font-medium text-foreground">What happened to each person</h4>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={parts.map((o) => `${o.label} ${counts[o.key]}`).join(', ')}>
              {parts.map((o) => (
                <div key={o.key} style={{ width: `${(counts[o.key] / total) * 100}%`, backgroundColor: o.color }} title={`${o.label}: ${counts[o.key]}`} />
              ))}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {parts.map((o) => (
                <li key={o.key} className="inline-flex items-center gap-1.5" title={o.hint}>
                  <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: o.color }} />
                  <span className="text-foreground">{o.label}</span>
                  <span className="tabular-nums">{counts[o.key]} · {share(counts[o.key] / total)}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* One point is no line: with a single hour or day there is nothing to compare. */}
          {timeline.points.length > 1 && (
            <section aria-label="Over time">
              <h4 className="text-sm font-medium text-foreground">Over time</h4>
              <p className="mb-2 text-xs text-muted-foreground">
                What was sent, opened, replied to and bounced, by the {timeline.unit}. Replies often come days after the email.
              </p>
              <div className="h-56 rounded-md border border-border bg-background p-2">
                <StackedBar data={timeline.points.map((p) => ({ ...p }))} series={TIME_SERIES} stacked={false} />
              </div>
            </section>
          )}

          <section aria-label="People">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h4 className="mr-1 text-sm font-medium text-foreground">People</h4>
              <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
                {([{ key: 'all' as const, label: 'All', n: total }, ...OUTCOMES.filter((o) => counts[o.key] > 0).map((o) => ({ key: o.key, label: o.label, n: counts[o.key] }))]).map((chip) => (
                  <button
                    key={chip.key} type="button" onClick={() => setOutcome(chip.key)} aria-pressed={outcome === chip.key}
                    className={cn(
                      'inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      outcome === chip.key ? 'border-foreground bg-foreground text-background' : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {chip.label} <span className="tabular-nums">{chip.n}</span>
                  </button>
                ))}
              </div>
              <div className="relative ml-auto w-full sm:w-56">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <input
                  type="search" aria-label="Search the people of this campaign" placeholder="Search by email or name" value={search} onChange={(e) => setSearch(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>
            {shown.length === 0 ? (
              <p className="rounded-md border border-border bg-background px-4 py-6 text-center text-sm text-muted-foreground">Nobody matches.</p>
            ) : (
              <ActivityPaged pages={pages} what={PAGE_WORDS} dayPicker={false} inset={false}>
                <ul aria-label="People of this campaign" className="divide-y divide-border rounded-md border border-border bg-background">
                  {pages.shown.map((message) => (
                    <li key={message.id} className="flex items-center justify-between gap-3 px-4 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm">
                          {message.toName ? <>{message.toName} <span className="text-muted-foreground">· {message.toEmail}</span></> : message.toEmail}
                        </p>
                        {message.status === 'failed' && message.lastError && (
                          <p className="truncate text-xs text-red-600 dark:text-red-400">{publicNote(message.lastError, 'This email could not be sent.')}</p>
                        )}
                        {/* A bounce also puts the address on the "do not email" list, which is why it gets no later campaign either. */}
                        {message.bouncedAt && (
                          <p className="truncate text-xs text-muted-foreground">Added to the suppression list — won&apos;t be mailed again.</p>
                        )}
                        <p className="truncate text-xs text-muted-foreground">
                          {message.sentAt ? `Sent ${format(message.sentAt, 'MMM d, HH:mm')}` : 'Not sent yet'}
                          {message.repliedAt && ` · replied ${format(message.repliedAt, 'MMM d, HH:mm')}`}
                          {/* In words, because the count is what people misread: fifty loads is one person's mail program, not fifty readers. */}
                          {message.openedAt && (message.openWasPrefetch
                            ? ' · opened automatically by a mail client or scanner, not counted as a read'
                            : ` · opened ${format(message.openedAt, 'MMM d, HH:mm')}`)}
                          {message.openedAt && message.openCount > 1 && ` · loaded ${message.openCount} times`}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {inboxBadge(message)}
                        {statusBadge(message.status)}
                        <Button size="sm" variant="ghost" aria-label={`View the email to ${message.toEmail}`} onClick={() => onView(message.id)}>View</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </ActivityPaged>
            )}
          </section>
        </>
      )}
    </div>
  );
};

export default CampaignResults;
