// The Social page: the posts of one press are shown together, with how each
// platform went, and a failed one can be tried again.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SocialAccount, SocialContent } from '@/types/social';

const h = vi.hoisted(() => ({
  data: { accounts: [] as unknown[], campaigns: [] as unknown[], content: [] as unknown[], metrics: [] as unknown[] },
  listSocialData: vi.fn(),
  updateSocialContentStatus: vi.fn(async () => {}),
  runSocialPublish: vi.fn(async () => {}),
  deleteSocialContent: vi.fn(async () => {}),
  syncSocialAccounts: vi.fn(async () => 1),
  foundSocialAccounts: vi.fn(async (): Promise<Array<{ serviceId: string; provider: string; name: string; added: boolean }>> => []),
  chooseSocialAccounts: vi.fn(async (_org: string, _ws: string, add: string[]) => add.length),
  disconnectSocialAccount: vi.fn(async () => undefined),
  toast: { success: vi.fn(), error: vi.fn() },
  listSocialPerformance: vi.fn(async () => ({ posts: [] as unknown[], snapshots: [] as unknown[] })),
  refreshSocialNumbers: vi.fn(async () => ({ accounts: 1, read: 1, reconnect: [] as string[] })),
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/social/connect', () => ({
  socialConnectSetup: async () => ({ ready: { youtube: true, meta: true, x: true, tiktok: true, linkedin: true }, callback: null }),
  startSocialConnect: vi.fn(),
  syncSocialAccounts: h.syncSocialAccounts,
  foundSocialAccounts: h.foundSocialAccounts,
  chooseSocialAccounts: h.chooseSocialAccounts,
  disconnectSocialAccount: h.disconnectSocialAccount,
  CONNECT_FAILED_MESSAGE: 'The account could not be connected. Please try again.',
}));
vi.mock('@/services/supabase/socialPerformance', () => ({
  listSocialPerformance: h.listSocialPerformance,
  refreshSocialNumbers: h.refreshSocialNumbers,
  REFRESH_FAILED_MESSAGE: 'The numbers cannot be brought up to date just now. Please try again later.',
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
const who = vi.hoisted(() => ({ social: 'manage' as 'none' | 'use' | 'manage' }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ organization: { organizationId: 'org-1' }, isAdmin: who.social === 'manage', areaLevel: () => who.social }) }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({
  useSelectedWorkspace: () => ({ selected: { workspaceId: 'ws-1', name: 'Northwind Studio' }, isAll: false, isUnassigned: false, select: vi.fn(), workspaces: [{ workspaceId: 'ws-1' }], loading: false }),
}));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: [{ projectId: 'p1', workspaceId: 'ws-1', name: 'Website' }], loading: false }) }));
vi.mock('@/hooks/useAllTasks', () => ({ useAllTasks: () => ({ tasks: [] }) }));
vi.mock('@/services/supabase/crmHub/contacts', () => ({ listContacts: async () => [] }));
vi.mock('@/services/supabase/crmHub/companies', () => ({ listCompanies: async () => [] }));
vi.mock('@/services/supabase/social', () => ({
  listSocialData: h.listSocialData,
  updateSocialContentStatus: h.updateSocialContentStatus,
  runSocialPublish: h.runSocialPublish,
  deleteSocialContent: h.deleteSocialContent,
  createSocialAccount: vi.fn(), createSocialContent: vi.fn(), saveSocialAccountToken: vi.fn(),
  uploadSocialMedia: vi.fn(), removeSocialMedia: vi.fn(), createSocialPosts: vi.fn(),
}));

// The Studio has its own tests (aiStudio.test.tsx): here a stand-in only presses "Open in New post".
vi.mock('@/components/social/AiStudio', async () => {
  const { createElement: el } = await import('react');
  const AiStudio = (p: { onOpenComposer: (start: unknown) => void }) => el('button', {
    type: 'button',
    onClick: () => p.onOpenComposer({
      written: { title: 'Harbour Dental whitening offer', text: 'Book before Christmas.', tags: [], hashtags: ['smile'] },
      media: null, accountIds: ['ig'],
    }),
  }, 'Stand-in: open in New post');
  return { AiStudio, default: AiStudio };
});

import { SocialMedia } from '@/pages/SocialMedia';
import { setInternalsVisible } from '@/lib/publicError';

const account = (id: string, provider: SocialAccount['provider'], displayName: string, over: Partial<SocialAccount> = {}): SocialAccount => ({
  id, organizationId: 'org-1', workspaceId: 'ws-1', provider, displayName, externalAccountId: 'ext', status: 'connected', lastError: null, createdAt: new Date('2026-11-01'), ...over,
});
const post = (id: string, accountId: string, status: SocialContent['status'], over: Partial<SocialContent> = {}): SocialContent => ({
  id, organizationId: 'org-1', workspaceId: 'ws-1', campaignId: null, accountId, crmContactId: null, crmCompanyId: null, projectId: null, taskId: null,
  title: 'Five tips for a brighter smile', body: 'Our dentist explains what works.', status, scheduledAt: new Date('2026-11-20T10:00:00Z'), publishedAt: null,
  lastError: null, createdAt: new Date('2026-11-20T10:00:00Z'), postGroupId: 'g1',
  media: { url: 'https://abc.supabase.co/storage/v1/object/public/social-media/ws-1/clip.mp4', kind: 'video', mime: 'video/mp4', bytes: 1, name: 'clip.mp4' }, options: {}, ...over,
});

const show = async () => {
  render(<SocialMedia />);
  await screen.findByRole('heading', { name: 'Posts' });
};

beforeEach(() => {
  h.listSocialData.mockReset().mockImplementation(async () => h.data);
  h.updateSocialContentStatus.mockClear();
  h.runSocialPublish.mockClear();
  h.toast.error.mockReset();
  h.data = {
    accounts: [account('yt', 'youtube', 'Northwind channel'), account('tt', 'tiktok', '@northwind'), account('ig', 'instagram', '@northwind.studio')],
    campaigns: [], metrics: [],
    content: [
      post('1', 'yt', 'published'),
      post('2', 'tt', 'failed', { lastError: 'TikTok did not accept the post: Daily post cap reached' }),
      post('3', 'ig', 'published'),
    ],
  };
});
afterEach(() => { cleanup(); who.social = 'manage'; setInternalsVisible(true); });

describe('a person who was given Social media on the Team page', () => {
  const openAccounts = async () => {
    await show();
    const tab = screen.getByRole('tab', { name: /Accounts/ });
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
    return screen.findByRole('list', { name: 'Connected accounts' });
  };

  it('is never asked for a key or a token: a customer connects an account by logging in', async () => {
    setInternalsVisible(false);
    await openAccounts();
    expect(screen.queryByRole('button', { name: 'Add with a key' })).toBeNull();
    expect(screen.queryByText('Provider access token')).toBeNull();
  });

  it('the person who runs the site can still add an account with a key', async () => {
    setInternalsVisible(true);
    await openAccounts();
    expect(screen.getByRole('button', { name: 'Add with a key' })).toBeTruthy();
  });

  it('with "posts only" makes posts, but cannot connect or disconnect an account', async () => {
    who.social = 'use';
    const list = await openAccounts();
    expect(screen.getByRole('button', { name: /New post/ })).toBeTruthy();
    expect(screen.getByText('Only an owner or admin can connect accounts.')).toBeTruthy();
    expect(within(list).queryByRole('button', { name: /^Disconnect / })).toBeNull();
  });

  it('with "everything" connects and disconnects accounts like an admin', async () => {
    who.social = 'manage';
    const list = await openAccounts();
    expect(screen.queryByText('Only an owner or admin can connect accounts.')).toBeNull();
    expect(within(list).getAllByRole('button', { name: /^Disconnect / }).length).toBeGreaterThan(0);
  });
});

describe('the posts of one press', () => {
  // The cards are the second way to see the posts; the table is the first.
  beforeEach(() => window.localStorage.setItem('social.postsView', 'cards'));
  afterEach(() => window.localStorage.removeItem('social.postsView'));

  it('are one card, with a line for each platform and how it went', async () => {
    await show();
    expect(screen.getAllByText('Five tips for a brighter smile')).toHaveLength(1);
    expect(screen.getByText('Posted to 2 of 3')).toBeTruthy();
    expect(screen.getByRole('listitem', { name: 'YouTube: Posted' }).textContent).toContain('Northwind channel');
    expect(screen.getByRole('listitem', { name: 'Instagram: Posted' })).toBeTruthy();
    const failed = screen.getByRole('listitem', { name: 'TikTok: Not posted' });
    expect(failed.textContent).toContain('TikTok did not accept the post: Daily post cap reached');
  });

  it('can be tried again for the platform that failed, straight away', async () => {
    await show();
    fireEvent.click(within(screen.getByRole('listitem', { name: 'TikTok: Not posted' })).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(h.updateSocialContentStatus).toHaveBeenCalledTimes(1));
    const [id, status, by, when] = h.updateSocialContentStatus.mock.calls[0] as unknown as [string, string, string, Date];
    expect([id, status, by]).toEqual(['2', 'scheduled', 'u1']);
    expect(Math.abs(when.getTime() - Date.now())).toBeLessThan(5000);
    await waitFor(() => expect(h.runSocialPublish).toHaveBeenCalledTimes(1));
    // The platforms that already have the post are not sent it again.
    expect(screen.getByRole('listitem', { name: 'YouTube: Posted' }).querySelector('button')).toBeNull();
  });

  it('never shows a technical reason as it came', async () => {
    h.data = { ...h.data, content: [post('2', 'tt', 'failed', { lastError: 'relation "social_account_secrets" does not exist' })] };
    await show();
    const failed = screen.getByRole('listitem', { name: 'TikTok: Not posted' });
    expect(failed.textContent).not.toMatch(/relation|social_account_secrets/);
    expect(failed.textContent).toContain('The post was not accepted. Try again.');
  });

  it('keeps looking while a post is on its way, so the result shows up by itself', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      h.data = { ...h.data, content: [post('1', 'yt', 'publishing')] };
      render(<SocialMedia />);
      await vi.waitFor(() => expect(h.listSocialData).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(screen.getByText('Posting now', { selector: 'span.shrink-0' })).toBeTruthy());
      h.data = { ...h.data, content: [post('1', 'yt', 'published')] };
      await vi.advanceTimersByTimeAsync(5100);
      await vi.waitFor(() => expect(h.listSocialData).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(screen.getByRole('listitem', { name: 'YouTube: Posted' })).toBeTruthy());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('starting a post', () => {
  it('opens the composer from "New post", with the connected accounts ready', async () => {
    await show();
    fireEvent.click(screen.getAllByRole('button', { name: 'New post' })[0]);
    const dialog = within(await screen.findByRole('dialog', { name: 'New post' }));
    expect(dialog.getByText('1. Your picture or video')).toBeTruthy();
    expect((dialog.getByRole('checkbox', { name: /^Post to YouTube / }) as HTMLInputElement).checked).toBe(true);
  });

  it('says when an account has to be connected again', async () => {
    h.data = { ...h.data, accounts: [account('yt', 'youtube', 'Northwind channel', { status: 'error', lastError: 'YouTube did not accept the connection. Connect the YouTube account again.' })], content: [] };
    await show();
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Accounts/ }), { button: 0 });
    expect(await screen.findByText('Connect again')).toBeTruthy();
    expect(screen.getByText('YouTube did not accept the connection. Connect the YouTube account again.')).toBeTruthy();
  });
});

describe('back from logging in at a platform', () => {
  afterEach(() => { window.history.replaceState(null, '', '/'); });

  it('says the account is connected, shows the accounts, and clears the note from the address', async () => {
    window.history.replaceState(null, '', '/social?connect=done&p=youtube&n=1');
    h.toast.success.mockClear();
    render(<SocialMedia />);
    await screen.findByRole('heading', { name: 'Connected accounts' });
    expect(h.toast.success).toHaveBeenCalledWith('YouTube is connected.');
    expect(screen.getByText('Northwind channel')).toBeTruthy();
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/social');
  });

  it('says plainly when nothing was connected', async () => {
    window.history.replaceState(null, '', '/social?connect=cancelled&p=x');
    render(<SocialMedia />);
    await screen.findByRole('heading', { name: 'Connected accounts' });
    expect(h.toast.error).toHaveBeenCalledWith('Nothing was connected: the log-in was cancelled.');
  });

  it('says nothing on an ordinary visit', async () => {
    h.toast.success.mockClear();
    await show();
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(h.toast.error).not.toHaveBeenCalled();
  });
});

describe('back from the posting service', () => {
  const found = (serviceId: string, name: string, added = false, provider = 'facebook') => ({ serviceId, provider, name, added });
  afterEach(() => { window.history.replaceState(null, '', '/'); });
  beforeEach(() => {
    h.foundSocialAccounts.mockReset().mockResolvedValue([]);
    h.chooseSocialAccounts.mockReset().mockImplementation(async (_org: string, _ws: string, add: string[]) => add.length);
    h.toast.success.mockClear();
    h.toast.error.mockClear();
  });

  it('adds the one account the log-in brought, says so, and clears the note from the address', async () => {
    h.foundSocialAccounts.mockResolvedValue([found('spc_1', 'Northwind channel', false, 'youtube')]);
    window.history.replaceState(null, '', '/social?provider=youtube&projectId=proj_1&isSuccess=true&accountIds=spc_1');
    render(<SocialMedia />);
    await screen.findByRole('heading', { name: 'Connected accounts' });
    await waitFor(() => expect(h.foundSocialAccounts).toHaveBeenCalledWith('org-1', 'ws-1', ['spc_1']));
    await waitFor(() => expect(h.chooseSocialAccounts).toHaveBeenCalledWith('org-1', 'ws-1', ['spc_1'], []));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('The account is connected.'));
    // The list was read again after the account was brought in.
    await waitFor(() => expect(h.listSocialData.mock.calls.length).toBeGreaterThan(1));
    expect(window.location.search).toBe('');
    expect(h.foundSocialAccounts).toHaveBeenCalledTimes(1);
  });

  it('asks which ones to add when the log-in brought several, and adds nothing by itself', async () => {
    h.foundSocialAccounts.mockResolvedValue([found('spc_a', 'Harbour Dental', true), found('spc_b', 'Northwind Studio'), found('spc_c', 'Fieldway Logistics')]);
    window.history.replaceState(null, '', '/social?provider=facebook&isSuccess=true&accountIds=spc_a,spc_b,spc_c');
    render(<SocialMedia />);
    const dialog = await screen.findByRole('dialog', { name: 'Which accounts do you want to add?' });
    expect(h.chooseSocialAccounts).not.toHaveBeenCalled();
    // The one that is in the list already is not asked about again.
    expect(within(dialog).queryByText('Harbour Dental')).toBeNull();
    const add = within(dialog).getByRole('button', { name: 'Add' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Northwind Studio/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add 1 account' }));
    // The one that was not ticked is let go.
    await waitFor(() => expect(h.chooseSocialAccounts).toHaveBeenCalledWith('org-1', 'ws-1', ['spc_b'], ['spc_c']));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('The account is connected.'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('can add none of them', async () => {
    h.foundSocialAccounts.mockResolvedValue([found('spc_b', 'Northwind Studio'), found('spc_c', 'Fieldway Logistics')]);
    window.history.replaceState(null, '', '/social?provider=facebook&isSuccess=true');
    render(<SocialMedia />);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add none' }));
    await waitFor(() => expect(h.chooseSocialAccounts).toHaveBeenCalledWith('org-1', 'ws-1', [], ['spc_b', 'spc_c']));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Nothing was added.'));
  });

  it('says plainly when the log-in was cancelled or failed, never the service\'s own words', async () => {
    window.history.replaceState(null, '', '/social?provider=tiktok&isSuccess=false&error=' + encodeURIComponent('OAuth state mismatch {"code":401}'));
    render(<SocialMedia />);
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('Nothing was connected. Press Connect to try again.'));
    expect(JSON.stringify(h.toast.error.mock.calls)).not.toContain('OAuth');
    expect(h.chooseSocialAccounts).not.toHaveBeenCalled();
  });
});

describe('disconnecting an account', () => {
  beforeEach(() => { h.disconnectSocialAccount.mockReset().mockResolvedValue(undefined); h.toast.success.mockClear(); h.toast.error.mockClear(); });
  const openAccounts = async () => {
    await show();
    const tab = screen.getByRole('tab', { name: /Accounts/ });
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
    return screen.findByRole('list', { name: 'Connected accounts' });
  };

  it('asks first, says what happens to posts that are waiting, then takes it out of the list', async () => {
    const list = await openAccounts();
    const first = within(list).getAllByRole('button', { name: /^Disconnect / })[0];
    const name = (first.getAttribute('aria-label') ?? '').replace('Disconnect ', '');
    fireEvent.click(first);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(`Disconnect ${name}?`);
    expect(dialog.textContent).toContain('Posts that are waiting to go out to this account will not be sent.');
    expect(h.disconnectSocialAccount).not.toHaveBeenCalled();
    const before = h.listSocialData.mock.calls.length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(h.disconnectSocialAccount).toHaveBeenCalledTimes(1));
    expect((h.disconnectSocialAccount.mock.calls[0] as unknown as string[]).slice(0, 2)).toEqual(['org-1', 'ws-1']);
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith(`${name} is disconnected.`));
    await waitFor(() => expect(h.listSocialData.mock.calls.length).toBeGreaterThan(before));
  });

  it('keeps the account and says so in plain words when it could not be disconnected', async () => {
    h.disconnectSocialAccount.mockRejectedValue(new Error('The account could not be disconnected. Please try again.'));
    const list = await openAccounts();
    fireEvent.click(within(list).getAllByRole('button', { name: /^Disconnect / })[0]);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('The account could not be disconnected. Please try again.'));
  });
});

describe('the posts as a table', () => {
  beforeEach(() => { window.localStorage.removeItem('social.postsView'); h.deleteSocialContent.mockClear(); h.toast.success.mockClear(); });

  it('is what the Posts tab opens with: a row for each platform', async () => {
    await show();
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByRole('row', { name: 'Five tips for a brighter smile, TikTok' }).textContent).toContain('Daily post cap reached');
    expect(screen.getByRole('button', { name: 'Table' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('tries a failed post again from its row, straight away', async () => {
    await show();
    fireEvent.click(within(screen.getByRole('row', { name: 'Five tips for a brighter smile, TikTok' })).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(h.updateSocialContentStatus).toHaveBeenCalledTimes(1));
    expect((h.updateSocialContentStatus.mock.calls[0] as unknown as [string, string])[1]).toBe('scheduled');
    await waitFor(() => expect(h.runSocialPublish).toHaveBeenCalledTimes(1));
  });

  it('deletes a post after asking, then reads the list again', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Five tips for a brighter smile (TikTok)' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.deleteSocialContent).toHaveBeenCalledWith(['2']));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Post deleted'));
    await waitFor(() => expect(h.listSocialData.mock.calls.length).toBeGreaterThan(1));
  });

  it('switches to one card for each press and remembers the choice', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'By post' }));
    expect(screen.getByText('Posted to 2 of 3')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(window.localStorage.getItem('social.postsView')).toBe('cards');
    window.localStorage.removeItem('social.postsView');
  });
});

describe('the other tabs', () => {
  const open = (name: string) => {
    const tab = screen.getByRole('tab', { name });
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
  };
  beforeEach(() => {
    window.localStorage.removeItem('social.postsView');
    h.data = {
      ...h.data,
      campaigns: [{ id: 'c1', organizationId: 'org-1', workspaceId: 'ws-1', name: 'Winter offer', objective: null, crmContactId: null, crmCompanyId: null, projectId: 'p1', taskId: null, status: 'active', createdAt: new Date('2026-11-01') }],
      content: [post('1', 'yt', 'published', { campaignId: 'c1' }), post('2', 'tt', 'failed'), post('3', 'ig', 'published')],
    };
  });

  it('Calendar shows a month with the posts on their days', async () => {
    await show();
    open('Calendar');
    expect(await screen.findByRole('button', { name: 'Next month' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Month or week' })).toBeTruthy();
  });

  it('has no Campaigns: no tab, and nothing about campaigns in the posts table or in New post', async () => {
    await show();
    expect(screen.getAllByRole('tab').map((t) => t.textContent).slice(0, 5)).toEqual(['Posts', 'Calendar', 'Accounts', 'Analytics', 'Autopilot']);
    expect(screen.queryByRole('tab', { name: 'Campaigns' })).toBeNull();
    const table = await screen.findByRole('table');
    expect(within(table).queryByRole('columnheader', { name: 'Campaign' })).toBeNull();
    expect(screen.queryByLabelText('Campaign')).toBeNull();
    fireEvent.click(screen.getByLabelText('Select Five tips for a brighter smile (TikTok)'));
    expect(screen.queryByLabelText('Put the selected posts in a campaign')).toBeNull();
    expect(document.body.textContent).not.toMatch(/campaign/i);
  });

  it('Analytics shows the figures for the last 30 days', async () => {
    await show();
    open('Analytics');
    expect(await screen.findByRole('heading', { name: 'Analytics' })).toBeTruthy();
    expect((screen.getByLabelText('When') as HTMLSelectElement).value).toBe('last30');
  });

  it('Analytics loads the numbers of the pages, and Refresh numbers reads them again', async () => {
    h.listSocialPerformance.mockClear();
    h.refreshSocialNumbers.mockClear();
    h.toast.success.mockClear();
    await show();
    open('Analytics');
    expect(await screen.findByText(/No numbers from your pages yet/)).toBeTruthy();
    expect(h.listSocialPerformance).toHaveBeenCalledWith('ws-1', expect.any(Date));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh numbers' }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('The numbers are up to date.'));
    expect(h.refreshSocialNumbers).toHaveBeenCalledWith('ws-1');
    expect(h.listSocialPerformance).toHaveBeenCalledTimes(2);
  });

  it('says the reason in plain words when the numbers cannot be refreshed', async () => {
    h.refreshSocialNumbers.mockRejectedValueOnce(new Error('function public.claim_social_feed_reads(integer) does not exist'));
    await show();
    open('Analytics');
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh numbers' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(String(h.toast.error.mock.calls.at(-1)?.[0])).not.toMatch(/claim_social|function|exist/);
  });

  it('AI Studio opens New post already filled in, and New post opens empty again afterwards', async () => {
    await show();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toContain('AI Studio');
    open('AI Studio');
    fireEvent.click(await screen.findByRole('button', { name: 'Stand-in: open in New post' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New post' }));
    expect((dialog.getByLabelText('Title') as HTMLInputElement).value).toBe('Harbour Dental whitening offer');
    expect((dialog.getByLabelText('Hashtags') as HTMLInputElement).value).toBe('#smile');
    expect((dialog.getByRole('checkbox', { name: /^Post to YouTube / }) as HTMLInputElement).checked).toBe(false);
    expect((dialog.getByRole('checkbox', { name: /^Post to Instagram / }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New post' })).toBeNull());
    fireEvent.click(screen.getAllByRole('button', { name: 'New post' })[0]);
    const again = within(await screen.findByRole('dialog', { name: 'New post' }));
    expect((again.getByLabelText('Title') as HTMLInputElement).value).toBe('');
  });

  it('a reel made on the AI page opens New post filled in, with its video, once the accounts are there', async () => {
    const { handComposerStart, takeComposerStart } = await import('@/lib/socialStudio');
    handComposerStart('ws-1', {
      written: { title: 'Whiter teeth for December', text: 'Our whitening offer is back.', tags: [], hashtags: ['smile', 'whitening'] },
      media: { url: 'https://files.example/social-media/ws-1/studio-job-1.mp4', kind: 'video', mime: 'video/mp4', bytes: 0, name: 'studio-job-1.mp4' },
    });
    await show();
    const dialog = within(await screen.findByRole('dialog', { name: 'New post' }));
    expect((dialog.getByLabelText('Title') as HTMLInputElement).value).toBe('Whiter teeth for December');
    expect((dialog.getByLabelText('Hashtags') as HTMLInputElement).value).toBe('#smile #whitening');
    // Every connected account is ticked, as for any new post; nothing was posted.
    expect((dialog.getByRole('checkbox', { name: /^Post to Instagram / }) as HTMLInputElement).checked).toBe(true);
    expect(h.runSocialPublish).not.toHaveBeenCalled();
    // It was taken: the next visit opens nothing by itself.
    expect(takeComposerStart('ws-1')).toBeNull();
  });

  it('a reel made for another workspace, or for somebody who may not post, opens nothing here', async () => {
    const { handComposerStart, takeComposerStart } = await import('@/lib/socialStudio');
    const start = { written: { title: 'Kestrel Gym is open', text: 'Come and see.', tags: [], hashtags: [] }, media: null };
    handComposerStart('ws-other', start);
    await show();
    expect(screen.queryByRole('dialog', { name: 'New post' })).toBeNull();
    expect(takeComposerStart('ws-other')).toEqual(start);
    cleanup();
    who.social = 'none';
    handComposerStart('ws-1', start);
    await show();
    expect(screen.queryByRole('dialog', { name: 'New post' })).toBeNull();
    takeComposerStart('ws-1');
  });

  it('opens on the AI Studio when the address asks for it (the link from the AI page)', async () => {
    window.history.replaceState({}, '', '/social?tab=studio');
    render(<SocialMedia />);
    expect(await screen.findByRole('button', { name: 'Stand-in: open in New post' })).toBeTruthy();
    window.history.replaceState({}, '', '/');
  });

  it('has no AI Studio for a person who may not make posts', async () => {
    who.social = 'none';
    await show();
    expect(screen.queryByRole('tab', { name: 'AI Studio' })).toBeNull();
  });
});

