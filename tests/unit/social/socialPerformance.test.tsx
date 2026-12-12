// The top of the Analytics tab: how the posts on the workspace's pages did,
// with the reels and short videos on their own, as a person reads it.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SocialAccount } from '@/types/social';
import type { PerfPost, PerfSnapshot } from '@/lib/socialPerformance';
import { watchTime, percent } from '@/lib/socialPerformance';
import { SocialAnalytics } from '@/components/social/SocialAnalytics';

const NOW = new Date('2026-11-23T15:30:00');
const account = (id: string, provider: SocialAccount['provider'], displayName: string, over: Partial<SocialAccount> = {}): SocialAccount => ({
  id, organizationId: 'org', workspaceId: 'ws', provider, displayName, externalAccountId: 'ext', status: 'connected', lastError: null, createdAt: new Date('2026-11-01'), ...over,
});
const ACCOUNTS = [account('ig', 'instagram', 'Harbour Dental'), account('tt', 'tiktok', 'harbourdental')];

const perf = (id: string, over: Partial<PerfPost> = {}): PerfPost => ({
  id, accountId: 'ig', platform: 'instagram', url: `https://www.instagram.com/reel/${id}`, caption: `Post ${id}`, postType: 'reel',
  postedAt: new Date('2026-11-10T18:00:00'), views: 0, reach: 0, likes: 0, comments: 0, shares: 0, saves: 0, impressions: 0, watchSeconds: 0, avgWatchSeconds: 0, follows: 0,
  adViews: null, organicViews: null, measuredAt: new Date('2026-11-23T12:30:00'), ...over,
});
const POSTS: PerfPost[] = [
  perf('r1', { caption: 'Three brushing mistakes', views: 4000, reach: 3000, likes: 200, comments: 20, shares: 30, saves: 50, watchSeconds: 24_000, avgWatchSeconds: 6, follows: 5, postedAt: new Date('2026-11-17T18:00:00') }),
  perf('r2', { caption: 'Meet Sam', views: 1000, reach: 800, likes: 40, comments: 4, shares: 2, saves: 4, watchSeconds: 4000, avgWatchSeconds: 4, postedAt: new Date('2026-11-12T09:00:00') }),
  perf('t1', { platform: 'tiktok', accountId: 'tt', postType: 'short', caption: 'Before and after', url: 'https://www.tiktok.com/@harbourdental/video/1', views: 600, likes: 30, comments: 3, shares: 6, saves: 1, postedAt: new Date('2026-11-03T18:00:00') }),
  perf('r3', { caption: 'Opening hours', views: 90, reach: 80, likes: 2, postedAt: new Date('2026-11-05T12:00:00') }),
  perf('c1', { postType: 'carousel', url: 'https://www.instagram.com/p/c1', reach: 700, likes: 60, comments: 10, saves: 30, postedAt: new Date('2026-11-11T12:00:00') }),
];
const SNAPS: PerfSnapshot[] = [
  { postId: 'r1', day: '2026-11-17', views: 1000, reach: 800 },
  { postId: 'r1', day: '2026-11-18', views: 3000, reach: 2400 },
];

afterEach(cleanup);

const show = (over: Partial<React.ComponentProps<typeof SocialAnalytics>> = {}) => render(
  <SocialAnalytics content={[]} accounts={ACCOUNTS} metrics={[]} now={() => NOW} performance={{ posts: POSTS, snapshots: SNAPS }} {...over} />,
);
const part = (name: string) => screen.getByRole('region', { name });
const figureIn = (region: HTMLElement, label: string) => within(region).getByText(label, { selector: 'dt' }).parentElement?.querySelector('dd')?.textContent;

describe('how the posts did', () => {
  it('sits on top, with the totals of the chosen days', () => {
    show();
    const top = part('How your posts did');
    expect(top.compareDocumentPosition(screen.getByText('Posted', { selector: 'dt' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(figureIn(top, 'Total views')).toBe('5,690');
    expect(figureIn(top, 'Total reach')).toBe('4,580');
    expect(figureIn(top, 'Engagement')).toBe('492');
    expect(figureIn(top, 'Saved')).toBe('85');
    expect(figureIn(top, 'Shared')).toBe('38');
    expect(figureIn(top, 'New followers')).toBe('5');
    expect(figureIn(top, 'Engagement rate')).toMatch(/%$/);
    expect(within(top).getByText(/Brought up to date 3 hours ago/)).toBeTruthy();
  });

  it('shows the reels and short videos on their own: best, weakest, watch time and links', () => {
    show();
    const reels = part('Reels and short videos');
    expect(figureIn(reels, 'Reels posted')).toBe('4');
    expect(figureIn(reels, 'Reel views')).toBe('5,690');
    expect(figureIn(reels, 'Views per reel')).toBe('1,423');
    expect(figureIn(reels, 'Average watch time')).toBe('5.6 s');
    const best = within(within(reels).getByRole('list', { name: 'Best reels' })).getAllByRole('listitem');
    expect(best[0].textContent).toContain('Three brushing mistakes');
    expect(best[0].textContent).toContain('4,000 views');
    expect(best[0].textContent).toContain('6 s watched on average');
    expect(within(best[0]).getByRole('link').getAttribute('href')).toBe('https://www.instagram.com/reel/r1');
    expect(within(best[0]).getByRole('link').getAttribute('rel')).toContain('noopener');
    const weakest = within(within(reels).getByRole('list', { name: 'Weakest reels' })).getAllByRole('listitem');
    expect(weakest.map((w) => w.textContent)).toEqual([expect.stringContaining('Opening hours')]);
  });

  it('compares the kinds of post, and charts views over time and the best days and hours', () => {
    show();
    const kinds = part('By kind of post');
    const cells = (name: string) => within(within(kinds).getByRole('row', { name })).getAllByRole('cell').map((c) => c.textContent);
    expect(cells('Reels and short videos')[0]).toBe('4');
    expect(cells('Carousels')).toEqual(['1', '700', '100', expect.stringMatching(/%$/)]);
    const overTime = within(screen.getByRole('list', { name: 'Views over time' })).getAllByRole('listitem');
    expect(overTime).toHaveLength(30);
    expect(overTime.map((b) => b.getAttribute('aria-label'))).toContain('18 Nov: 2,000 views');
    expect(screen.getByRole('heading', { name: /Best days\s*·\s*Tue/ })).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Best times' })).getAllByRole('listitem')).toHaveLength(24);
  });

  it('follows the platform that is chosen', () => {
    show();
    fireEvent.change(screen.getByLabelText('Platform'), { target: { value: 'tiktok' } });
    expect(figureIn(part('How your posts did'), 'Total views')).toBe('600');
    expect(figureIn(part('Reels and short videos'), 'Reels posted')).toBe('1');
  });

  it('says plainly when there is nothing yet, or nothing in these days', () => {
    show({ performance: { posts: [], snapshots: [] } });
    expect(screen.getByText(/No numbers from your pages yet/)).toBeTruthy();
    cleanup();
    show();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-21T00:00' } });
    expect(screen.getByText("None of your pages' posts went out in these days. Choose other dates.")).toBeTruthy();
    cleanup();
    show({ performance: { posts: [perf('i1', { postType: 'image', reach: 50, url: 'https://www.instagram.com/p/i1' })], snapshots: [] } });
    expect(within(part('Reels and short videos')).getByText('No reels or short videos went out in these days.')).toBeTruthy();
    expect(screen.getByText(/Views over time show once your pages have been read on two days/)).toBeTruthy();
  });

  it('says calmly which accounts must be connected again, and when the numbers could not be loaded', () => {
    show({ accounts: [account('ig', 'instagram', 'Harbour Dental', { feedState: 'permission' }), account('tt', 'tiktok', 'harbourdental')] });
    expect(screen.getByText('To see the numbers of Harbour Dental, connect it again on the Accounts tab.')).toBeTruthy();
    cleanup();
    show({ performance: null, performanceFailed: true });
    expect(screen.getByText('The numbers of your pages could not be loaded just now. Please try again later.')).toBeTruthy();
  });

  it('has a Refresh numbers button for the people who may use it', async () => {
    const onRefreshNumbers = vi.fn(async () => {});
    show({ onRefreshNumbers });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh numbers' }));
    expect(onRefreshNumbers).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('button', { name: /Refreshing/ }) as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh numbers' })).toBeTruthy());
    cleanup();
    show();
    expect(screen.queryByRole('button', { name: 'Refresh numbers' })).toBeNull();
  });
});

describe('more ways to read the numbers', () => {
  // The 30 days before the default span (26 Sep to 24 Oct): views 2,845, reach 2,290, engagement 123.
  const BEFORE: PerfPost[] = [
    perf('o1', { caption: 'Autumn check-ups', views: 2000, reach: 1500, likes: 100, postedAt: new Date('2026-10-10T18:00:00') }),
    perf('o2', { platform: 'tiktok', accountId: 'tt', postType: 'short', caption: 'Floss or not', views: 845, reach: 790, likes: 23, postedAt: new Date('2026-10-01T18:00:00') }),
  ];
  const trendIn = (region: HTMLElement, label: string) =>
    within(region).getByText(label, { selector: 'dt' }).parentElement?.querySelector('[data-trend]')?.textContent;

  it('lists the top posts of these days, the most views first, with what each brought and a link', () => {
    show({ performance: { posts: [...POSTS, ...BEFORE], snapshots: SNAPS } });
    const top = part('Top posts');
    const rows = within(top).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[0].textContent)).toEqual(['Three brushing mistakes', 'Meet Sam', 'Post c1', 'Before and after', 'Opening hours']);
    expect(rows[0].textContent).toContain('Instagram');
    expect(rows[0].textContent).toContain('4,000');
    expect(rows[0].textContent).toContain('300');
    expect(within(rows[3]).getByRole('link', { name: /Open “Before and after” on TikTok/ }).getAttribute('href')).toBe('https://www.tiktok.com/@harbourdental/video/1');
    // Only posts of the chosen days: nothing from October.
    expect(top.textContent).not.toContain('Autumn check-ups');
  });

  it('shows each total against the same number of days just before', () => {
    show({ performance: { posts: [...POSTS, ...BEFORE], snapshots: SNAPS } });
    const totals = part('How your posts did');
    expect(trendIn(totals, 'Total views')).toBe('Up 100% on the 30 days before');
    expect(trendIn(totals, 'Total reach')).toBe('Up 100% on the 30 days before');
    expect(trendIn(totals, 'Engagement')).toBe('Up 300% on the 30 days before');
    // The note that was there stays.
    expect(within(totals).getByText('People who saw a post')).toBeTruthy();
  });

  it('says so when nothing went out in the days before, and down when it fell', () => {
    show();
    expect(trendIn(part('How your posts did'), 'Total views')).toBe('Nothing in the 30 days before');
    cleanup();
    const bigger = [perf('o3', { views: 11_380, reach: 9160, likes: 984, postedAt: new Date('2026-10-10T18:00:00') })];
    show({ performance: { posts: [...POSTS, ...bigger], snapshots: SNAPS } });
    expect(trendIn(part('How your posts did'), 'Total views')).toBe('Down 50% on the 30 days before');
  });

  it('puts the platforms side by side, and hides that when one platform is chosen', () => {
    show();
    const box = part('By platform results');
    const row = (name: string) => within(box).getByRole('row', { name });
    expect(within(row('Instagram')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['4', '5,090', '4,580', '452', expect.stringMatching(/%$/)]);
    expect(within(row('TikTok')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1', '600', '0', '40', expect.any(String)]);
    // The platform with the most views first.
    expect(within(box).getAllByRole('row').slice(1).map((r) => r.getAttribute('aria-label'))).toEqual(['Instagram', 'TikTok']);
    fireEvent.change(screen.getByRole('combobox', { name: 'Platform' }), { target: { value: 'instagram' } });
    expect(screen.queryByRole('region', { name: 'By platform results' })).toBeNull();
  });
});

describe('how time and shares are written', () => {
  it('writes watch time the way people say it', () => {
    expect(watchTime(5.6)).toBe('5.6 s');
    expect(watchTime(42)).toBe('42 s');
    expect(watchTime(125)).toBe('2 min 5 s');
    expect(watchTime(12_000)).toBe('3 h 20 min');
    expect(watchTime(0)).toBe('—');
    expect(percent(4.26)).toBe('4.3%');
    expect(percent(null)).toBe('—');
  });
});

describe('views from ads against normal views', () => {
  const FB: PerfPost[] = [
    perf('f1', { platform: 'facebook', accountId: 'fb', postType: 'video', caption: 'Spring offer', url: 'https://www.facebook.com/x/videos/1', views: 5000, adViews: 4000, organicViews: 1000, postedAt: new Date('2026-11-14T10:00:00') }),
    perf('f2', { platform: 'facebook', accountId: 'fb', postType: 'video', caption: 'Team day', url: 'https://www.facebook.com/x/videos/2', views: 2000, adViews: 0, organicViews: 2000, postedAt: new Date('2026-11-15T10:00:00') }),
  ];

  it('shows views from ads and normal views, in total and per platform', () => {
    show({ performance: { posts: [...POSTS, ...FB], snapshots: [] } });
    const ads = part('From ads vs normal');
    expect(figureIn(ads, 'Views from ads')).toBe('4,000');
    expect(figureIn(ads, 'Normal views')).toBe('3,000');
    expect(figureIn(ads, 'Share from ads')).toBe('57.1%');
    const fb = within(ads).getByRole('row', { name: 'Facebook' });
    expect(fb.textContent).toContain('4,000');
    expect(fb.textContent).toContain('3,000');
    expect(within(ads).getByRole('row', { name: 'Instagram' }).textContent).toContain('This platform does not say which views came from ads.');
    expect(within(ads).getByRole('row', { name: 'TikTok' }).textContent).toContain('This platform does not say which views came from ads.');
  });

  it('marks the split on each post that has one', () => {
    show({ performance: { posts: [...POSTS, ...FB], snapshots: [] } });
    const top = part('Top posts');
    const offer = within(top).getByText('Spring offer').closest('tr') as HTMLElement;
    expect(offer.textContent).toContain('Ad 4,000 · Normal 1,000');
    const reel = within(top).getByText('Three brushing mistakes').closest('tr') as HTMLElement;
    expect(reel.textContent).not.toMatch(/Ad \d/);
  });

  it('says plainly when no platform says it, and guesses nothing', () => {
    show();
    const ads = part('From ads vs normal');
    expect(within(ads).queryByText('Views from ads', { selector: 'dt' })).toBeNull();
    expect(within(ads).getByText(/None of these platforms said which views came from ads/)).toBeTruthy();
    expect(within(ads).getByRole('row', { name: 'Instagram' }).textContent).toContain('This platform does not say which views came from ads.');
  });
});
