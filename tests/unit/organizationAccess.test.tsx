// What the app knows about the signed-in person's extra access (Team page,
// "Social media"): a member has it only once it was given and read, the owner
// and admins need no row, and no page decides before the answer is there.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  user: { userId: 'u-junaid', organizationId: 'org-1' } as { userId: string; organizationId: string } | null,
  org: null as Record<string, unknown> | null,
  loadMyAccess: vi.fn(),
}));

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: h.user, loading: false }) }));
vi.mock('@/services/supabase/organizations', () => ({ getOrganization: async () => h.org }));
vi.mock('@/services/supabase/memberAccess', () => ({ loadMyAccess: h.loadMyAccess }));
vi.mock('@/services/supabase/config', () => {
  const channel = { on: () => channel, subscribe: () => channel };
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { organization_id: 'org-1' } }) };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined, from: () => query } };
});

import { OrganizationProvider, useOrganization } from '@/context/OrganizationContext';

const members = [
  { userId: 'u-admin', role: 'admin', status: 'active' },
  { userId: 'u-junaid', role: 'member', status: 'active' },
  { userId: 'u-viewer', role: 'viewer', status: 'active' },
];

const Probe: React.FC = () => {
  const { areaLevel, canAccessPage, permissionsLoading, isAdmin } = useOrganization();
  return <p data-testid="probe">{JSON.stringify({ wait: permissionsLoading, social: areaLevel('social'), page: canAccessPage('social'), team: canAccessPage('team'), reports: canAccessPage('reports'), admin: isAdmin })}</p>;
};
const HrProbe: React.FC = () => {
  const { hrAccess, canAccessPage, permissionsLoading, areaLevel } = useOrganization();
  return <p data-testid="hr">{JSON.stringify({ wait: permissionsLoading, hr: hrAccess, page: canAccessPage('hr'), area: areaLevel('hr') })}</p>;
};
const PartProbe: React.FC = () => {
  const { partOpen, canInviteMembers } = useOrganization();
  return <p data-testid="parts">{JSON.stringify({ del: partOpen?.('action_delete'), exp: partOpen?.('action_export'), invite: canInviteMembers })}</p>;
};
const hrSettled = async () => {
  render(<OrganizationProvider><HrProbe /></OrganizationProvider>);
  const now = () => JSON.parse(screen.getByTestId('hr').textContent ?? '{}') as { wait: boolean; hr: string; page: boolean; area: string };
  await waitFor(() => expect(now().wait).toBe(false));
  return now();
};
const read = () => JSON.parse(screen.getByTestId('probe').textContent ?? '{}') as { wait: boolean; social: string; page: boolean; team: boolean; reports: boolean; admin: boolean };
const show = () => render(<OrganizationProvider><Probe /></OrganizationProvider>);
const settled = async () => { await waitFor(() => expect(read().wait).toBe(false)); return read(); };

beforeEach(() => {
  h.user = { userId: 'u-junaid', organizationId: 'org-1' };
  h.org = { organizationId: 'org-1', ownerId: 'u-owner', members };
  h.loadMyAccess.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

describe('a member', () => {
  it('has no Social media until it was given', async () => {
    show();
    expect(await settled()).toEqual({ wait: false, social: 'none', page: false, team: false, reports: false, admin: false });
    expect(h.loadMyAccess).toHaveBeenCalledWith('org-1', 'u-junaid');
  });

  it('with "posts only" reaches the page but is not let do the admin things', async () => {
    h.loadMyAccess.mockResolvedValue({ social: 'use' });
    show();
    expect(await settled()).toEqual({ wait: false, social: 'use', page: true, team: false, reports: false, admin: false });
  });

  it('with "everything" manages Social media, and still nothing else of the admins', async () => {
    h.loadMyAccess.mockResolvedValue({ social: 'manage' });
    show();
    expect(await settled()).toEqual({ wait: false, social: 'manage', page: true, team: false, reports: false, admin: false });
  });

  it('is asked to wait until what was given has been read, so no page opens or closes by mistake', async () => {
    let answer: (value: Record<string, string>) => void = () => undefined;
    h.loadMyAccess.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    show();
    await waitFor(() => expect(h.loadMyAccess).toHaveBeenCalled());
    expect(read().wait).toBe(true);
    answer({ social: 'use' });
    expect((await settled()).page).toBe(true);
  });
});

describe('a member whose pages the owner chose', () => {
  it('has a page that was switched on, and loses one that was switched off', async () => {
    h.loadMyAccess.mockResolvedValue({ reports: 'use', social: 'off' });
    show();
    expect(await settled()).toEqual({ wait: false, social: 'none', page: false, team: false, reports: true, admin: false });
  });
});

describe('everybody else', () => {
  it('the owner and an admin manage Social media without a row; the rows of the owner are never read', async () => {
    h.user = { userId: 'u-admin', organizationId: 'org-1' };
    show();
    expect(await settled()).toMatchObject({ social: 'manage', page: true, admin: true });
    expect(h.loadMyAccess).toHaveBeenCalledWith('org-1', 'u-admin');
    cleanup();
    h.loadMyAccess.mockClear();
    h.user = { userId: 'u-owner', organizationId: 'org-1' };
    show();
    expect(await settled()).toMatchObject({ social: 'manage', page: true, admin: true });
    expect(h.loadMyAccess).not.toHaveBeenCalled();
  });

  it('an admin loses a page and a part the owner closed for them, and keeps the rest', async () => {
    h.user = { userId: 'u-admin', organizationId: 'org-1' };
    h.loadMyAccess.mockResolvedValue({ social: 'off', reports: 'use', action_delete: 'off', team_invite: 'off' });
    render(<OrganizationProvider><Probe /><PartProbe /></OrganizationProvider>);
    expect(await settled()).toEqual({ wait: false, social: 'none', page: false, team: true, reports: true, admin: true });
    expect(screen.getByTestId('parts').textContent).toBe(JSON.stringify({ del: false, exp: true, invite: false }));
  });

  it('the owner is never limited, whatever a row would say', async () => {
    h.user = { userId: 'u-owner', organizationId: 'org-1' };
    h.loadMyAccess.mockResolvedValue({ social: 'off', action_delete: 'off', team_invite: 'off' });
    render(<OrganizationProvider><Probe /><PartProbe /></OrganizationProvider>);
    expect(await settled()).toMatchObject({ social: 'manage', page: true });
    expect(screen.getByTestId('parts').textContent).toBe(JSON.stringify({ del: true, exp: true, invite: true }));
  });

  it('a viewer has none, whatever a row would say', async () => {
    h.user = { userId: 'u-viewer', organizationId: 'org-1' };
    h.loadMyAccess.mockResolvedValue({ social: 'manage' });
    show();
    expect(await settled()).toMatchObject({ social: 'none', page: false, admin: false });
    // Their rows are read (for Messages and the AI), and say nothing about pages.
  });
});

describe('HR for one person', () => {
  it('is nothing for a member until the owner gives it', async () => {
    expect(await hrSettled()).toEqual({ wait: false, hr: 'none', page: false, area: 'none' });
  });

  it('is what the owner gave: without pay, or everything', async () => {
    h.loadMyAccess.mockResolvedValue({ hr: 'use' });
    expect(await hrSettled()).toEqual({ wait: false, hr: 'use', page: true, area: 'use' });
    cleanup();
    h.loadMyAccess.mockResolvedValue({ hr: 'manage' });
    expect(await hrSettled()).toEqual({ wait: false, hr: 'manage', page: true, area: 'manage' });
  });

  it('is closed again when the owner switches it off', async () => {
    h.loadMyAccess.mockResolvedValue({ hr: 'off' });
    expect(await hrSettled()).toEqual({ wait: false, hr: 'none', page: false, area: 'none' });
  });

  it('does not open the HR page for an admin: what admins do in HR comes from their role', async () => {
    h.user = { userId: 'u-admin', organizationId: 'org-1' };
    expect((await hrSettled()).hr).toBe('none');
  });

  it('is all of it for the owner', async () => {
    h.user = { userId: 'u-owner', organizationId: 'org-1' };
    expect((await hrSettled()).hr).toBe('manage');
  });

  it('is never a viewer’s, whatever a row says', async () => {
    h.user = { userId: 'u-viewer', organizationId: 'org-1' };
    h.loadMyAccess.mockResolvedValue({ hr: 'manage' });
    expect(await hrSettled()).toMatchObject({ hr: 'none', page: false });
  });
});

describe('Messages and the AI (Team page, "Pages")', () => {
  const MsgProbe: React.FC = () => {
    const { partOpen, permissionsLoading } = useOrganization();
    return (
      <p data-testid="msg">
        {JSON.stringify({ wait: permissionsLoading, on: partOpen?.('messages'), anyone: partOpen?.('messages_anyone'), ai: partOpen?.('action_ai'), email: partOpen?.('ai_email'), ask: partOpen?.('project_ai') })}
      </p>
    );
  };
  const msgSettled = async () => {
    render(<OrganizationProvider><MsgProbe /></OrganizationProvider>);
    const now = () => JSON.parse(screen.getByTestId('msg').textContent ?? '{}') as Record<string, boolean>;
    await waitFor(() => expect(now().wait).toBe(false));
    return now();
  };

  it('a member has Messages to everyone; the AI page and its agents only when the owner gives them', async () => {
    expect(await msgSettled()).toEqual({ wait: false, on: true, anyone: true, ai: false, email: false, ask: true });
    cleanup();
    h.loadMyAccess.mockResolvedValue({ messages_anyone: 'off', action_ai: 'use', ai_email: 'use' });
    expect(await msgSettled()).toMatchObject({ wait: false, on: true, anyone: false, ai: true, email: true });
    cleanup();
    // An old "Ask AI inside projects" row gives nothing.
    h.loadMyAccess.mockResolvedValue({ project_ai: 'use' });
    expect(await msgSettled()).toMatchObject({ ai: false, email: false });
  });

  it('an admin has the AI until the owner closes it', async () => {
    h.user = { userId: 'u-admin', organizationId: 'org-1' };
    expect(await msgSettled()).toMatchObject({ ai: true, email: true });
    cleanup();
    h.loadMyAccess.mockResolvedValue({ action_ai: 'off' });
    expect(await msgSettled()).toMatchObject({ ai: false, email: true });
  });

  it('a viewer: their rows are read; Messages only to people of their projects and no AI until given', async () => {
    h.user = { userId: 'u-viewer', organizationId: 'org-1' };
    expect(await msgSettled()).toMatchObject({ wait: false, on: true, anyone: false, ai: false, email: false });
    expect(h.loadMyAccess).toHaveBeenCalledWith('org-1', 'u-viewer');
    cleanup();
    h.loadMyAccess.mockResolvedValue({ messages_anyone: 'use', action_ai: 'use', messages: 'off' });
    expect(await msgSettled()).toMatchObject({ wait: false, on: false, anyone: true, ai: true, email: false });
  });

  it('the owner is never limited', async () => {
    h.user = { userId: 'u-owner', organizationId: 'org-1' };
    h.loadMyAccess.mockResolvedValue({ messages: 'off', action_ai: 'off' });
    expect(await msgSettled()).toEqual({ wait: false, on: true, anyone: true, ai: true, email: true, ask: true });
  });
});
