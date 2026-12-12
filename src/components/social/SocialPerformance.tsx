// The top of the Analytics tab: how the posts on the workspace's own pages
// did (also the ones not made here), with the reels and short videos on their
// own, the kinds of post side by side, views over time, and the days and
// hours that do best. "From ads vs normal" shows the views that came from ads
// against the normal ones, only where a platform says which is which.
import React, { useMemo, useState } from 'react';
import { ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { StatStrip } from '@/components/common/StatStrip';
import { Button } from '@/components/ui/button';
import { Columns } from '@/components/social/Columns';
import { changeText, engagementOf, hasAdSplit, performance, percent, watchTime, type AdViews, type PerfPost, type PerfSnapshot } from '@/lib/socialPerformance';
import type { Span } from '@/lib/socialInsights';
import { cn } from '@/lib/utils';
import type { SocialAccount } from '@/types/social';
import { PLATFORM_NAME, isPlatform } from '../../../api/_social/shared/platforms';

export type PerformanceData = { posts: PerfPost[]; snapshots: PerfSnapshot[] };

interface Props {
  /** Null while loading, or when it could not be loaded (then `failed`). */
  data: PerformanceData | null;
  failed?: boolean;
  accounts: SocialAccount[];
  span: Span;
  platform: string;
  now: Date;
  /** Left out: no Refresh numbers button (only the people who manage social media have one). */
  onRefresh?: () => Promise<void>;
}

const CARD = 'rounded-lg border border-border bg-card';
const CARD_HEAD = 'border-b border-border px-4 py-2.5 text-sm font-semibold';
const EMPTY = 'px-4 py-6 text-sm text-muted-foreground';

const n = (value: number): string => Math.round(value).toLocaleString();
const views = (value: number): string => (Math.round(value) === 1 ? '1 view' : `${n(value)} views`);
const platformName = (p: string): string => (isPlatform(p) ? PLATFORM_NAME[p] : p || 'Other');
const hourLabel = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

/** "just now", "12 minutes ago", "3 hours ago", "on 21 Nov". */
function ago(at: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  return `on ${at.getDate()} ${at.toLocaleString('en-GB', { month: 'short' })}`;
}

/** "A", "A and B", "A, B and C". */
const names = (list: string[]): string => (list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

const ReelList: React.FC<{ label: string; reels: PerfPost[] }> = ({ label, reels }) => (
  <div className="min-w-0">
    <h4 className="px-4 pt-3 text-xs font-medium text-muted-foreground">{label}</h4>
    <ol aria-label={label} className="divide-y divide-border">
      {reels.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
          <span className="w-20 shrink-0 font-medium">{platformName(r.platform)}</span>
          <span className="min-w-0 flex-1 truncate" title={r.caption}>{r.caption || 'No caption'}</span>
          <span className="tabular-nums text-muted-foreground">
            {views(r.views)}{r.avgWatchSeconds > 0 && ` · ${watchTime(r.avgWatchSeconds)} watched on average`}
          </span>
          {r.url && (
            <a
              href={r.url} target="_blank" rel="noopener noreferrer"
              aria-label={`Open “${r.caption || 'this reel'}” on ${platformName(r.platform)}`}
              className="inline-flex items-center text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          )}
        </li>
      ))}
    </ol>
  </div>
);

/** "Ad 300 · Normal 700" under a post's views, when its platform said which is which. */
const AdLine: React.FC<{ post: PerfPost }> = ({ post }) => (hasAdSplit(post) ? (
  <span className="block text-xs font-normal text-muted-foreground">Ad {n(post.adViews ?? 0)} · Normal {n(post.organicViews ?? 0)}</span>
) : null);

/** One bar: the share from ads, then the normal views, the whole width being all the views. */
const AdBar: React.FC<{ ad: number; organic: number }> = ({ ad, organic }) => {
  const all = ad + organic;
  return (
    <span className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
      {ad > 0 && <span className="rounded-full bg-primary" style={{ width: `${(ad / all) * 100}%` }} title={`From ads: ${views(ad)}`} />}
      {organic > 0 && <span className="rounded-full bg-muted-foreground/40" style={{ width: `${(organic / all) * 100}%` }} title={`Normal: ${views(organic)}`} />}
    </span>
  );
};

const NO_SPLIT = 'This platform does not say which views came from ads.';

/** Views from ads against normal views: in total, and for each platform. */
const FromAds: React.FC<{ ads: AdViews }> = ({ ads }) => (
  <section aria-label="From ads vs normal" className={CARD}>
    <h3 className={CARD_HEAD}>From ads vs normal <span className="font-normal text-muted-foreground">· views from ads you run, against normal views</span></h3>
    {ads.any ? (
      <StatStrip className="rounded-none border-0" items={[
        { label: 'Views from ads', value: n(ads.adViews) },
        { label: 'Normal views', value: n(ads.organicViews) },
        { label: 'Share from ads', value: percent(ads.share), note: ads.posts === 1 ? 'Of 1 post that says it' : `Of ${n(ads.posts)} posts that say it` },
      ]} />
    ) : (
      <p className={EMPTY}>None of these platforms said which views came from ads in these days.</p>
    )}
    {ads.byPlatform.length > 0 && (
      <div className="overflow-x-auto border-t border-border">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead>
            <tr className="h-9 border-b border-border text-xs text-muted-foreground">
              <th scope="col" className="px-4 font-medium">Platform</th>
              <th scope="col" className="px-4 font-medium"><span className="sr-only">From ads and normal</span></th>
              <th scope="col" className="px-4 text-right font-medium">From ads</th>
              <th scope="col" className="px-4 text-right font-medium">Normal</th>
              <th scope="col" className="px-4 text-right font-medium">Share from ads</th>
            </tr>
          </thead>
          <tbody>
            {ads.byPlatform.map((row) => (
              <tr key={row.platform} aria-label={platformName(row.platform)} className="border-b border-border/60 last:border-0">
                <th scope="row" className="whitespace-nowrap px-4 py-2.5 font-medium">
                  {platformName(row.platform)}
                  {row.reported && row.posts < row.of && <span className="block text-xs font-normal text-muted-foreground">{n(row.posts)} of {n(row.of)} posts say it</span>}
                </th>
                {row.reported ? (
                  <>
                    <td className="w-2/5 px-4 py-2.5"><AdBar ad={row.adViews} organic={row.organicViews} /></td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{n(row.adViews)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{n(row.organicViews)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{percent(row.share)}</td>
                  </>
                ) : (
                  <td colSpan={4} className="px-4 py-2.5 text-muted-foreground">{NO_SPLIT}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
    {ads.any && (
      <p className="flex items-center gap-4 border-t border-border px-4 py-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-primary" aria-hidden />From ads</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-muted-foreground/40" aria-hidden />Normal</span>
      </p>
    )}
  </section>
);

export const SocialPerformance: React.FC<Props> = ({ data, failed = false, accounts, span, platform, now, onRefresh }) => {
  const [refreshing, setRefreshing] = useState(false);
  const p = useMemo(() => (data ? performance(data.posts, data.snapshots, span, platform, now) : null), [data, span, platform, now]);
  const reconnect = accounts.filter((a) => a.feedState === 'permission' && (!platform || a.provider === platform)).map((a) => a.displayName);

  const refresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try { await onRefresh(); } finally { setRefreshing(false); }
  };

  const top = p ? [...p.byWeekday].filter((d) => d.posts > 0).sort((a, b) => b.avgViews - a.avgViews)[0] : undefined;
  const topHour = p ? [...p.byHour].filter((h) => h.posts > 0).sort((a, b) => b.avgViews - a.avgViews)[0] : undefined;

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="How your posts did" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold">How your posts did</h3>
            <p className="text-xs text-muted-foreground">
              From your pages, also posts not made here.
              {p?.readAt && ` Brought up to date ${ago(p.readAt, now)}.`}
            </p>
          </div>
          {onRefresh && (
            <Button type="button" variant="outline" size="sm" onClick={() => void refresh()} disabled={refreshing}>
              {refreshing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden />}
              {refreshing ? 'Refreshing…' : 'Refresh numbers'}
            </Button>
          )}
        </div>

        {reconnect.length > 0 && (
          <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
            To see the numbers of {names(reconnect)}, connect {reconnect.length === 1 ? 'it' : 'them'} again on the Accounts tab.
          </p>
        )}

        {failed ? (
          <p className={cn(CARD, EMPTY)}>The numbers of your pages could not be loaded just now. Please try again later.</p>
        ) : !p ? (
          <p className={cn(CARD, EMPTY)}>Loading the numbers of your pages…</p>
        ) : !p.known ? (
          <p className={cn(CARD, EMPTY)}>
            No numbers from your pages yet. They are read every six hours once an account is connected.{onRefresh ? ' Press Refresh numbers to read them now.' : ''}
          </p>
        ) : !p.any ? (
          <p className={cn(CARD, EMPTY)}>None of your pages&apos; posts went out in these days. Choose other dates.</p>
        ) : (
          <StatStrip items={[
            { label: 'Total views', value: n(p.totals.views), note: p.totals.impressions > 0 ? `${n(p.totals.impressions)} impressions` : undefined, trend: changeText(p.totals.views, p.before.views, p.before.days) },
            { label: 'Total reach', value: n(p.totals.reach), note: 'People who saw a post', trend: changeText(p.totals.reach, p.before.reach, p.before.days) },
            { label: 'Engagement', value: n(p.totals.engagement), note: 'Likes, comments, shares and saves', trend: changeText(p.totals.engagement, p.before.engagement, p.before.days) },
            { label: 'Engagement rate', value: percent(p.totals.rate), note: 'Engagement for each person reached' },
            { label: 'Saved', value: n(p.totals.saves) },
            { label: 'Shared', value: n(p.totals.shares) },
            ...(p.totals.follows > 0 ? [{ label: 'New followers', value: n(p.totals.follows) }] : []),
          ]} />
        )}
      </section>

      {p?.any && (
        <>
          <section aria-label="Top posts" className={CARD}>
            <h3 className={CARD_HEAD}>Top posts <span className="font-normal text-muted-foreground">· the most views in these days</span></h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead>
                  <tr className="h-9 border-b border-border text-xs text-muted-foreground">
                    <th scope="col" className="px-4 font-medium">Post</th>
                    <th scope="col" className="px-4 font-medium">Platform</th>
                    <th scope="col" className="px-4 font-medium">Posted</th>
                    <th scope="col" className="px-4 text-right font-medium">Views</th>
                    <th scope="col" className="px-4 text-right font-medium">Engagement</th>
                    <th scope="col" className="px-4"><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody>
                  {p.top.map((post) => (
                    <tr key={post.id} className="border-b border-border/60 last:border-0">
                      <td className="max-w-[22rem] truncate px-4 py-2.5" title={post.caption}>{post.caption || 'No caption'}</td>
                      <td className="whitespace-nowrap px-4 py-2.5">{platformName(post.platform)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-muted-foreground">{post.postedAt ? post.postedAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—'}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{n(post.views > 0 ? post.views : post.reach)}<AdLine post={post} /></td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{n(engagementOf(post))}</td>
                      <td className="px-4 py-2.5 text-right">
                        {post.url && (
                          <a
                            href={post.url} target="_blank" rel="noopener noreferrer"
                            aria-label={`Open “${post.caption || 'this post'}” on ${platformName(post.platform)}`}
                            className="inline-flex items-center text-muted-foreground hover:text-foreground"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {!platform && p.byPlatform.length > 0 && (
            <section aria-label="By platform results" className={CARD}>
              <h3 className={CARD_HEAD}>By platform</h3>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="h-9 border-b border-border text-xs text-muted-foreground">
                    <th scope="col" className="px-4 font-medium">Platform</th>
                    <th scope="col" className="px-4 text-right font-medium">Posts</th>
                    <th scope="col" className="px-4 text-right font-medium">Views</th>
                    <th scope="col" className="px-4 text-right font-medium">Reach</th>
                    <th scope="col" className="px-4 text-right font-medium">Engagement</th>
                    <th scope="col" className="px-4 text-right font-medium">Engagement rate</th>
                  </tr>
                </thead>
                <tbody>
                  {p.byPlatform.map((row) => (
                    <tr key={row.platform} aria-label={platformName(row.platform)} className="border-b border-border/60 last:border-0">
                      <th scope="row" className="whitespace-nowrap px-4 py-2.5 font-medium">{platformName(row.platform)}</th>
                      <td className="px-4 py-2.5 text-right tabular-nums">{n(row.posts)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{n(row.views)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{n(row.reach)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{n(row.engagement)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{percent(row.rate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <FromAds ads={p.ads} />

          <section aria-label="Reels and short videos" className={CARD}>
            <h3 className={CARD_HEAD}>Reels and short videos</h3>
            {p.reels.count === 0 ? (
              <p className={EMPTY}>No reels or short videos went out in these days.</p>
            ) : (
              <>
                <StatStrip className="rounded-none border-0" items={[
                  { label: 'Reels posted', value: n(p.reels.count) },
                  { label: 'Reel views', value: n(p.reels.views) },
                  { label: 'Views per reel', value: n(p.reels.avgViews) },
                  { label: 'Average watch time', value: p.reels.avgWatchSeconds === null ? '—' : watchTime(p.reels.avgWatchSeconds), note: p.reels.avgWatchSeconds === null ? 'Not given by these platforms' : 'For one view' },
                  { label: 'Reel engagement rate', value: percent(p.reels.rate) },
                ]} />
                <div className={cn('grid border-t border-border', p.reels.weakest.length > 0 && 'lg:grid-cols-2 lg:divide-x lg:divide-border')}>
                  <ReelList label="Best reels" reels={p.reels.best} />
                  {p.reels.weakest.length > 0 && <ReelList label="Weakest reels" reels={p.reels.weakest} />}
                </div>
              </>
            )}
          </section>

          <section aria-label="By kind of post" className={CARD}>
            <h3 className={CARD_HEAD}>By kind of post</h3>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="h-9 border-b border-border text-xs text-muted-foreground">
                  <th scope="col" className="px-4 font-medium">Kind</th>
                  <th scope="col" className="px-4 text-right font-medium">Posts</th>
                  <th scope="col" className="px-4 text-right font-medium">Average views</th>
                  <th scope="col" className="px-4 text-right font-medium">Average engagement</th>
                  <th scope="col" className="px-4 text-right font-medium">Engagement rate</th>
                </tr>
              </thead>
              <tbody>
                {p.types.map((t) => (
                  <tr key={t.type || 'other'} aria-label={t.name} className="border-b border-border/60 last:border-0">
                    <th scope="row" className="whitespace-nowrap px-4 py-2.5 font-medium">{t.name}</th>
                    <td className="px-4 py-2.5 text-right tabular-nums">{n(t.posts)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{n(t.avgViews)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{n(t.avgEngagement)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{percent(t.rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">Where a platform gives no views, the people reached count instead.</p>
          </section>

          <div className={CARD}>
            <h3 className={CARD_HEAD}>Views over time <span className="font-normal text-muted-foreground">· {p.overTime.grouped === 'week' ? 'gained each week' : 'gained each day'}</span></h3>
            {p.overTime.any ? (
              <Columns
                label="Views over time" showEvery={Math.ceil(p.overTime.days.length / 10)}
                items={p.overTime.days.map((d) => ({ key: d.key, label: d.label, value: d.views, say: `${p.overTime.grouped === 'week' ? 'Week of ' : ''}${d.label}: ${views(d.views)}` }))}
              />
            ) : (
              <p className={EMPTY}>Views over time show once your pages have been read on two days or more.</p>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className={CARD}>
              <h3 className={CARD_HEAD}>Best days{top && <span className="font-normal text-muted-foreground"> · {top.label} gets the most views on average</span>}</h3>
              <Columns label="Best days" items={p.byWeekday.map((d) => ({ key: d.label, label: d.label, value: d.avgViews, say: `${d.label}: ${d.posts ? `${views(d.avgViews)} on average` : 'no posts'}` }))} />
            </div>
            <div className={CARD}>
              <h3 className={CARD_HEAD}>Best times{topHour && <span className="font-normal text-muted-foreground"> · {hourLabel(topHour.hour)} gets the most views on average</span>}</h3>
              <Columns label="Best times" showEvery={3} items={p.byHour.map((h) => ({ key: String(h.hour), label: String(h.hour), value: h.avgViews, say: `${hourLabel(h.hour)}: ${h.posts ? `${views(h.avgViews)} on average` : 'no posts'}` }))} />
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default SocialPerformance;
