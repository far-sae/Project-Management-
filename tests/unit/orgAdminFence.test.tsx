// An Org admin runs one workspace: the one the owner put them in on the Team
// page. On screen they see that workspace only: the list of workspaces, the
// chosen workspace and the projects all stay inside it. The owner, a member
// and an Org admin who is not placed yet are as before.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { Workspace } from '@/types/workspace';
import { adminHomeOf, adminReachOf, insideFence, reachesPlaced, withinFence } from '@/lib/adminHome';

const ALL = '__ALL_WORKSPACES__';
const state = vi.hoisted(() => ({
  auth: { user: { userId: 'tom' } as { userId: string } | null, loading: false },
  org: { loading: false, organization: { organizationId: 'o1' } as { organizationId: string } | null, homeWorkspaceId: null as string | null },
  ws: { workspaces: [] as unknown[], loading: false, DEFAULT_WORKSPACE_ID: '__default__', listOrgId: 'o1' as string | null, refresh: async () => {} },
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => state.auth }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => state.org }));
vi.mock('@/hooks/useWorkspaces', () => ({ useWorkspaces: () => state.ws }));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: [] }) }));

import { WorkspaceProvider, useWorkspaceScope } from '@/context/WorkspaceContext';

const workspace = (workspaceId: string): Workspace =>
  ({ workspaceId, name: workspaceId, organizationId: 'o1', createdAt: new Date(), updatedAt: new Date() }) as Workspace;
const wrapper = ({ children }: { children: React.ReactNode }) => <WorkspaceProvider>{children}</WorkspaceProvider>;

describe('whose workspace it is', () => {
  const placed = [{ userId: 'tom', workspaceId: 'ws-a' }, { userId: 'sam', workspaceId: 'ws-b' }];

  it('an Org admin has the workspace the owner put them in', () => {
    expect(adminHomeOf({ userId: 'tom', isOwner: false, isAdmin: true }, placed)).toBe('ws-a');
  });

  it('nobody else has a fence: the owner, a member, an Org admin who is not placed yet, or before the list is known', () => {
    expect(adminHomeOf({ userId: 'tom', isOwner: true, isAdmin: true }, placed)).toBeNull();
    expect(adminHomeOf({ userId: 'sam', isOwner: false, isAdmin: false }, placed)).toBeNull();
    expect(adminHomeOf({ userId: 'priya', isOwner: false, isAdmin: true }, placed)).toBeNull();
    expect(adminHomeOf({ userId: 'tom', isOwner: false, isAdmin: true }, null)).toBeNull();
    expect(adminHomeOf({ userId: null, isOwner: false, isAdmin: true }, placed)).toBeNull();
  });

  it('keeps only what is in that workspace', () => {
    const list = [{ workspaceId: 'ws-a', n: 1 }, { workspaceId: 'ws-b', n: 2 }, { workspaceId: null, n: 3 }];
    expect(withinFence(list, 'ws-a')).toEqual([{ workspaceId: 'ws-a', n: 1 }]);
    expect(withinFence(list, null)).toBe(list);
    expect(insideFence('ws-a', 'ws-a')).toBe(true);
    expect(insideFence('ws-a', 'ws-b')).toBe(false);
    expect(insideFence('ws-a', null)).toBe(false);
    expect(insideFence(null, 'ws-b')).toBe(true);
  });
});

describe('the chosen workspace of a placed Org admin', () => {
  beforeEach(() => {
    window.localStorage.clear();
    state.auth = { user: { userId: 'tom' }, loading: false };
    state.org = { loading: false, organization: { organizationId: 'o1' }, homeWorkspaceId: 'ws-a' };
    state.ws = { workspaces: [workspace('ws-a')], loading: false, DEFAULT_WORKSPACE_ID: 'ws-a', listOrgId: 'o1', refresh: async () => {} };
  });

  it('is their own workspace, never "All workspaces"', () => {
    const { result } = renderHook(() => useWorkspaceScope(), { wrapper });
    expect(result.current.selectedId).toBe('ws-a');
    expect(result.current.isAll).toBe(false);
  });

  it('is their own workspace, whatever was chosen on this computer before', () => {
    window.localStorage.setItem('selectedWorkspaceId', 'ws-b');
    const { result } = renderHook(() => useWorkspaceScope(), { wrapper });
    expect(result.current.selectedId).toBe('ws-a');
  });

  it('cannot be changed to another workspace or to all of them', () => {
    const { result } = renderHook(() => useWorkspaceScope(), { wrapper });
    act(() => result.current.select(ALL));
    expect(result.current.selectedId).toBe('ws-a');
    act(() => result.current.select('ws-b'));
    expect(result.current.selectedId).toBe('ws-a');
  });

  it('is free again for somebody who has no fence', () => {
    state.org = { loading: false, organization: { organizationId: 'o1' }, homeWorkspaceId: null };
    state.ws = { ...state.ws, workspaces: [workspace('ws-a'), workspace('ws-b')] };
    const { result } = renderHook(() => useWorkspaceScope(), { wrapper });
    expect(result.current.selectedId).toBe(ALL);
    act(() => result.current.select('ws-b'));
    expect(result.current.selectedId).toBe('ws-b');
  });
});

// Since 272 an Org admin opens several workspaces: their own, the ones they
// made and the ones the owner gave them.
describe('every workspace an Org admin opens', () => {
  const placed = [{ userId: 'tom', workspaceId: 'ws-a' }, { userId: 'sam', workspaceId: 'ws-b' }];
  const tom = { userId: 'tom', isOwner: false, isAdmin: true };

  it('is their own workspace and the ones given to them, each once', () => {
    expect(adminReachOf(tom, placed, [{ userId: 'tom', workspaceId: 'ws-c' }, { userId: 'tom', workspaceId: 'ws-a' }, { userId: 'priya', workspaceId: 'ws-b' }])).toEqual(['ws-a', 'ws-c']);
  });

  it('is none at all for an Org admin who was given nothing: fenced, not free', () => {
    const priya = { userId: 'priya', isOwner: false, isAdmin: true };
    expect(adminReachOf(priya, placed, [])).toEqual([]);
    expect(withinFence([{ workspaceId: 'ws-a' }], [])).toEqual([]);
    expect(insideFence([], 'ws-a')).toBe(false);
  });

  it('nobody else has a fence', () => {
    expect(adminReachOf({ userId: 'tom', isOwner: true, isAdmin: true }, placed, [])).toBeNull();
    expect(adminReachOf({ userId: 'sam', isOwner: false, isAdmin: false }, placed, [{ userId: 'sam', workspaceId: 'ws-c' }])).toBeNull();
    expect(adminReachOf({ userId: null, isOwner: false, isAdmin: true }, placed, [])).toBeNull();
  });

  it('on a database older than 272 the rule of before holds: the one workspace, or all of them when put nowhere', () => {
    expect(adminReachOf(tom, placed, null)).toEqual(['ws-a']);
    expect(adminReachOf({ userId: 'priya', isOwner: false, isAdmin: true }, placed, null)).toBeNull();
    expect(adminReachOf(tom, null, null)).toBeNull();
  });

  it('keeps what is in any of those workspaces', () => {
    const list = [{ workspaceId: 'ws-a', n: 1 }, { workspaceId: 'ws-b', n: 2 }, { workspaceId: null, n: 3 }, { workspaceId: 'ws-c', n: 4 }];
    expect(withinFence(list, ['ws-a', 'ws-c']).map((x) => x.n)).toEqual([1, 4]);
    expect(insideFence(['ws-a', 'ws-c'], 'ws-c')).toBe(true);
    expect(insideFence(['ws-a', 'ws-c'], 'ws-b')).toBe(false);
    expect(insideFence(['ws-a'], null)).toBe(false);
    // Somebody who is put in no workspace yet is still an Org admin's to place.
    expect(reachesPlaced(['ws-a'], null)).toBe(true);
    expect(reachesPlaced(['ws-a'], 'ws-a')).toBe(true);
    expect(reachesPlaced(['ws-a'], 'ws-b')).toBe(false);
    expect(reachesPlaced(null, 'ws-b')).toBe(true);
  });
});

describe('the chosen workspace of an Org admin with several workspaces', () => {
  beforeEach(() => {
    window.localStorage.clear();
    state.auth = { user: { userId: 'tom' }, loading: false };
    state.org = { loading: false, organization: { organizationId: 'o1' }, homeWorkspaceId: 'ws-a', adminWorkspaceIds: ['ws-a', 'ws-c'] } as typeof state.org;
    // The list is already kept to their workspaces (useWorkspaces).
    state.ws = { workspaces: [workspace('ws-a'), workspace('ws-c')], loading: false, DEFAULT_WORKSPACE_ID: 'ws-a', listOrgId: 'o1', refresh: async () => {} };
  });

  it('can be any of theirs, and "All workspaces" (which is all of theirs)', () => {
    const { result } = renderHook(() => useWorkspaceScope(), { wrapper });
    expect(result.current.selectedId).toBe(ALL);
    act(() => result.current.select('ws-c'));
    expect(result.current.selectedId).toBe('ws-c');
    act(() => result.current.select('ws-a'));
    expect(result.current.selectedId).toBe('ws-a');
    act(() => result.current.select(ALL));
    expect(result.current.isAll).toBe(true);
  });

  it('cannot be a workspace that is not theirs', () => {
    const { result } = renderHook(() => useWorkspaceScope(), { wrapper });
    act(() => result.current.select('ws-c'));
    act(() => result.current.select('ws-b'));
    expect(result.current.selectedId).toBe('ws-c');
  });

  it('with one workspace only, it is that one, as before', () => {
    state.org = { ...state.org, adminWorkspaceIds: ['ws-c'] } as typeof state.org;
    state.ws = { ...state.ws, workspaces: [workspace('ws-c')] };
    const { result } = renderHook(() => useWorkspaceScope(), { wrapper });
    expect(result.current.selectedId).toBe('ws-c');
    act(() => result.current.select(ALL));
    expect(result.current.selectedId).toBe('ws-c');
  });

  it('given nothing: no workspace is chosen and none can be', () => {
    state.org = { ...state.org, homeWorkspaceId: null, adminWorkspaceIds: [] } as typeof state.org;
    state.ws = { ...state.ws, workspaces: [] };
    const { result } = renderHook(() => useWorkspaceScope(), { wrapper });
    expect(result.current.selectedId).toBe(ALL);
    act(() => result.current.select('ws-b'));
    expect(result.current.selectedId).toBe(ALL);
  });
});
