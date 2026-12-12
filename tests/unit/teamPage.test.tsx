// Team page: the member list keeps its management actions and adds per-person
// chat / call buttons on every row except your own.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setInternalsVisible } from '@/lib/publicError';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({
  openChat: vi.fn(),
  startCall: vi.fn(),
  invitations: [] as Array<Record<string, unknown>>,
  loadOrgAccess: vi.fn(),
  saveMemberPages: vi.fn(),
  saveAdminPages: vi.fn(),
  clearMemberPages: vi.fn(),
  saveGivenParts: vi.fn(),
  /** Whether the person has a booking page that is switched on. Null: it could not be read. */
  hasLiveBookingPage: vi.fn(),
  isOwner: true,
  userId: 'me',
  setOrgMemberRole: vi.fn(),
  removeProjectMember: vi.fn(),
  removeOrganizationMember: vi.fn(),
  hr: { available: false, assign: vi.fn(), where: new Map<string, string>() },
  /** The workspaces Org admins made or were given (272). `available` false: a database older than that. */
  adminWs: { available: false, given: [] as Array<{ userId: string; workspaceId: string }>, list: vi.fn(), set: vi.fn() },
  closed: new Set<string>(),
  /** Pages the person who looks at the Team page may not open themselves. */
  noPages: new Set<string>(),
  features: new Set<string>(['crm', 'email_campaigns', 'team_collaboration']),
  internals: { visible: true },
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));

const orgMembers = [
  { userId: 'me', displayName: 'Mia Owner', email: 'mia@x.io', role: 'owner', status: 'active' },
  { userId: 'alice', displayName: 'Alice', email: 'alice@x.io', role: 'member', status: 'active' },
  { userId: 'tom', displayName: 'Tom', email: 'tom@x.io', role: 'admin', status: 'active' },
  { userId: 'dana', displayName: 'Dana', email: 'dana@x.io', role: 'viewer', status: 'active' },
];
const project = {
  projectId: 'p1',
  name: 'Website',
  ownerId: 'me',
  organizationId: 'org1',
  members: [
    { userId: 'alice', email: 'alice@x.io', displayName: 'Alice', role: 'member' },
    { userId: 'tom', email: 'tom@x.io', displayName: 'Tom', role: 'member' },
    { userId: 'dana', email: 'dana@x.io', displayName: 'Dana', role: 'viewer' },
  ],
};

vi.mock('@/hooks/useSelectedWorkspace', () => {
  const same = <T,>(list: T[]) => list;
  const scope = {
    selectedId: 'w', selected: { workspaceId: 'w', name: 'Studio' }, select: () => {},
    workspaces: [{ workspaceId: 'w', name: 'Studio' }, { workspaceId: 'w2', name: 'Shop' }],
    filterProjects: same, filterTasks: same, projectIds: null,
  };
  return { useSelectedWorkspace: () => scope };
});
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals.visible }));
vi.mock('@/services/supabase/memberAccess', () => ({ loadOrgAccess: h.loadOrgAccess, saveMemberPages: h.saveMemberPages, saveAdminPages: h.saveAdminPages, clearMemberPages: h.clearMemberPages, saveGivenParts: h.saveGivenParts }));
vi.mock('@/services/supabase/crmHub/booking', async (original) => ({
  ...(await original<typeof import('@/services/supabase/crmHub/booking')>()),
  hasLiveBookingPage: h.hasLiveBookingPage,
}));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    user: h.userId === 'me'
      ? { userId: 'me', displayName: 'Mia Owner', email: 'mia@x.io', organizationId: 'org1' }
      : { userId: h.userId, displayName: 'Priya Nair', email: 'priya@x.io', organizationId: 'org1' },
  }),
}));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    organization: {
      organizationId: 'org1',
      ownerId: 'me',
      ownerEmail: 'mia@x.io',
      ownerName: 'Mia Owner',
      members: orgMembers,
    },
    refreshOrganization: vi.fn(),
    isAdmin: true,
    isOwner: h.isOwner,
    partOpen: (key: string) => !h.closed.has(key),
    canAccessPage: (page: string) => !h.noPages.has(page),
  }),
}));
vi.mock('@/hooks/useProjects', () => ({
  useProjects: () => ({ projects: [project], refreshProjects: vi.fn() }),
}));
vi.mock('@/context/SubscriptionContext', () => ({
  useSubscription: () => ({
    hasFeature: (f: string) => f === 'team_collaboration' || h.features.has(f),
    currentTier: 'advanced',
    pricing: { currencySymbol: '$', tiers: { advanced: { extraUserPrice: 5, extraUserPriceId: '' } } },
  }),
}));
vi.mock('@/services/supabase', () => {
  const query = {
    eq: () => query,
    maybeSingle: async () => ({ data: { owner_id: 'me', members: project.members } }),
  };
  const channel = { on: () => channel, subscribe: () => channel };
  return {
    supabase: {
      channel: () => channel,
      removeChannel: vi.fn(),
      from: () => ({ select: () => query }),
      auth: { getSession: async () => ({ data: { session: null } }) },
      functions: { invoke: vi.fn() },
    },
    checkTeamMemberLimit: vi.fn(),
  };
});
vi.mock('@/services/supabase/invitations', () => ({
  createInvitation: vi.fn(),
  getProjectInvitations: async () => h.invitations,
  cancelInvitation: vi.fn(),
}));
vi.mock('@/services/supabase/projectMemberProfiles', () => ({
  getProjectMemberProfiles: async () => [],
}));
vi.mock('@/services/supabase/organizations', () => ({
  removeOrganizationMember: h.removeOrganizationMember,
  setOrgMemberRole: h.setOrgMemberRole,
  updateOrganization: vi.fn(),
}));
vi.mock('@/services/supabase/projectMembers', () => ({
  upsertProjectMember: vi.fn(),
  moveProjectMember: vi.fn(),
  removeProjectMember: h.removeProjectMember,
}));
vi.mock('@/services/supabase/adminWorkspaces', () => ({
  listAdminWorkspaces: (...a: unknown[]) => h.adminWs.list(...a),
  setAdminWorkspaces: (...a: unknown[]) => h.adminWs.set(...a),
}));
vi.mock('@/hooks/useHrWorkspacePeople', () => ({
  useHrWorkspacePeople: () => ({
    available: h.hr.available,
    assign: h.hr.assign,
    workspaceOf: (userId: string) => h.hr.where.get(userId) ?? null,
  }),
}));
vi.mock('@/services/supabase/auditLog', () => ({ recordAuditEvent: vi.fn() }));
vi.mock('@/services/email/emailService', () => ({
  getInvitationEmailFailureHint: () => '',
  sendInvitationEmail: vi.fn(),
}));
vi.mock('@/components/messaging/ChatDock', () => ({
  useChatDock: () => ({ openChat: h.openChat, setRightInset: () => undefined }),
}));
vi.mock('@/hooks/useCall', () => ({
  useCall: () => ({ actions: { startCall: h.startCall }, state: { status: 'idle' } }),
}));
vi.mock('@/services/webrtc/mediaUtils', () => ({ isMediaSupported: () => true }));

import { Team } from '@/pages/Team';

const renderTeam = () =>
  render(
    <MemoryRouter>
      <Team />
    </MemoryRouter>,
  );

const rowOf = (name: string) =>
  screen.getAllByRole('row').find((r) => within(r).queryAllByText(name, { exact: false }).length > 0)!;

beforeEach(() => {
  h.openChat.mockReset();
  h.startCall.mockReset();
  h.invitations = [];
  h.loadOrgAccess.mockReset().mockResolvedValue({ ready: true, byUser: {} });
  h.saveMemberPages.mockReset().mockResolvedValue(undefined);
  h.saveAdminPages.mockReset().mockResolvedValue(undefined);
  h.isOwner = true;
  h.userId = 'me';
  h.adminWs.available = false;
  h.adminWs.given = [];
  h.adminWs.list.mockReset().mockImplementation(async () => ({ available: h.adminWs.available, given: h.adminWs.given }));
  h.adminWs.set.mockReset().mockResolvedValue(true);
  h.setOrgMemberRole.mockReset().mockResolvedValue(undefined);
  h.removeProjectMember.mockReset().mockResolvedValue(undefined);
  h.removeOrganizationMember.mockReset().mockResolvedValue({ projects: 1, ownedProjectsTransferred: 0, tasksUnassigned: 0, invitationsCancelled: 0 });
  h.hr = { available: false, assign: vi.fn().mockResolvedValue(undefined), where: new Map() };
  h.closed = new Set();
  h.noPages = new Set();
  h.clearMemberPages.mockReset().mockResolvedValue(undefined);
  h.saveGivenParts.mockReset().mockResolvedValue(undefined);
  h.hasLiveBookingPage.mockReset().mockResolvedValue(false);
  h.features = new Set(['crm', 'email_campaigns', 'team_collaboration']);
  h.toast.success.mockReset();
  h.toast.error.mockReset();
  h.internals.visible = true;
});
afterEach(() => { cleanup(); setInternalsVisible(true); });

describe('the pages of one person, chosen by the owner', () => {
  // By its label, not by its role: while the window is open the page behind it is hidden from role queries.
  const pagesButton = (name: string) => screen.queryByLabelText(`Pages of ${name}`);
  const openPages = async (name = 'Alice') => {
    renderTeam();
    await screen.findByText(name);
    await waitFor(() => expect(pagesButton(name)).toBeTruthy());
    fireEvent.click(pagesButton(name) as HTMLElement);
    return screen.findByRole('dialog');
  };
  const toggle = (dialog: HTMLElement, label: string) => within(dialog).getByRole('switch', { name: label });
  const isOn = (dialog: HTMLElement, label: string) => toggle(dialog, label).getAttribute('aria-checked') === 'true';
  const ALL_OFF = { dashboard: 'off', projects_analytics: 'off', workload: 'off', inbox: 'off', reports: 'off', crm: 'off', booking: 'off', calls: 'off', email: 'off', social: 'off', hr: 'off' } as const;

  it('is a button on the row of a member, an admin and a viewer, and not on the owner', async () => {
    renderTeam();
    await screen.findByText('Alice');
    await waitFor(() => expect(pagesButton('Alice')).toBeTruthy());
    expect(h.loadOrgAccess).toHaveBeenCalledWith('org1');
    expect(pagesButton('Alice')?.textContent).toBe('Pages: standard');
    expect(pagesButton('Tom')?.textContent).toBe('Pages: all');
    expect(pagesButton('Mia Owner')).toBeNull();
    // A viewer only looks: the owner chooses only their Messages and the AI.
    expect(pagesButton('Dana')?.textContent).toBe('Messages and AI');
  });

  const AI_SWITCHES = ['AI page (chat with agents)', 'AI · Projects', 'AI · Sales (CRM)', 'AI · Email & marketing', 'AI · Social', 'AI · HR', 'AI · Money', 'AI · Reports'];

  it('has Messages and AI as groups of their own; for a member Messages is on and the AI off to start with', async () => {
    const dialog = await openPages();
    expect(isOn(dialog, 'Messages: Messages')).toBe(true);
    const who = within(dialog).getByLabelText('Messages: Who they can message') as HTMLSelectElement;
    expect(who.value).toBe('on');
    expect(Array.from(who.options).map((o) => o.textContent)).toEqual(['Everyone in the team', 'Only people in their projects']);
    for (const name of AI_SWITCHES) expect(isOn(dialog, `AI Assistant: ${name}`)).toBe(false);
    expect(dialog.textContent).toContain('Off unless you switch it on. The agents can work across the app.');
    // No "Ask AI inside projects" any more, and nothing AI in the other cards.
    expect(within(dialog).queryByRole('switch', { name: 'AI Assistant: Ask AI inside projects' })).toBeNull();
    expect(dialog.textContent).not.toContain('Ask AI');
    expect(within(dialog).queryByRole('switch', { name: 'Actions: AI agents' })).toBeNull();
    expect(within(dialog).queryByRole('switch', { name: 'Project page: AI assistant' })).toBeNull();
    fireEvent.change(who, { target: { value: 'off' } });
    fireEvent.click(toggle(dialog, 'AI Assistant: AI page (chat with agents)'));
    fireEvent.click(toggle(dialog, 'AI Assistant: AI · Email & marketing'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    // Only what changed: whom they message closed, the AI page and one agent given.
    expect(h.saveMemberPages.mock.calls[0]?.[4]).toEqual({ messages_anyone: 'off', action_ai: 'use', ai_email: 'use' });
  });

  it('a member the owner gave the AI shows it on, and switching it off again takes it away', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { workload: 'use', action_ai: 'use', ai_reports: 'use' } } });
    const dialog = await openPages();
    expect(isOn(dialog, 'AI Assistant: AI page (chat with agents)')).toBe(true);
    expect(isOn(dialog, 'AI Assistant: AI · Reports')).toBe(true);
    expect(isOn(dialog, 'AI Assistant: AI · Projects')).toBe(false);
    fireEvent.click(toggle(dialog, 'AI Assistant: AI · Reports'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    expect(h.saveMemberPages.mock.calls[0]?.[4]).toEqual({ ai_reports: 'off' });
  });

  it('cannot choose whom they message while Messages is off, nor an agent while the AI page is off', async () => {
    const dialog = await openPages();
    fireEvent.click(toggle(dialog, 'Messages: Messages'));
    expect((within(dialog).getByLabelText('Messages: Who they can message') as HTMLSelectElement).disabled).toBe(true);
    expect(toggle(dialog, 'AI Assistant: AI · Projects').hasAttribute('disabled')).toBe(true);
    fireEvent.click(toggle(dialog, 'AI Assistant: AI page (chat with agents)'));
    expect(toggle(dialog, 'AI Assistant: AI · Projects').hasAttribute('disabled')).toBe(false);
  });

  it('for an admin the AI is on until the owner closes it', async () => {
    const dialog = await openPages('Tom');
    for (const name of AI_SWITCHES) expect(isOn(dialog, `AI Assistant: ${name}`)).toBe(true);
    expect(dialog.textContent).toContain('On for an admin until you switch it off.');
  });

  it('for a viewer shows only Messages, the AI page and the agents a viewer can have: nothing of the AI to start with', async () => {
    const dialog = await openPages('Dana');
    expect(within(dialog).getByRole('heading', { name: 'What Dana can see' })).toBeTruthy();
    expect(dialog.textContent).toContain('Dana is a viewer');
    expect(within(dialog).queryByRole('switch', { name: 'CRM' })).toBeNull();
    expect(within(dialog).queryByRole('switch', { name: 'Actions: Delete' })).toBeNull();
    expect(within(dialog).queryByRole('switch', { name: 'AI Assistant: Ask AI inside projects' })).toBeNull();
    expect(within(dialog).queryByRole('switch', { name: 'AI Assistant: AI · Sales (CRM)' })).toBeNull();
    expect(dialog.textContent).not.toContain('Ask AI');
    expect(isOn(dialog, 'Messages: Messages')).toBe(true);
    expect((within(dialog).getByLabelText('Messages: Who they can message') as HTMLSelectElement).value).toBe('off');
    expect(isOn(dialog, 'AI Assistant: AI page (chat with agents)')).toBe(false);
    expect(isOn(dialog, 'AI Assistant: AI · Projects')).toBe(false);
    expect(isOn(dialog, 'AI Assistant: AI · Reports')).toBe(false);
    fireEvent.change(within(dialog).getByLabelText('Messages: Who they can message'), { target: { value: 'on' } });
    fireEvent.click(toggle(dialog, 'AI Assistant: AI page (chat with agents)'));
    fireEvent.click(toggle(dialog, 'AI Assistant: AI · Reports'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveAdminPages).toHaveBeenCalledTimes(1));
    expect(h.saveAdminPages.mock.calls[0]).toEqual(['org1', 'dana', [], ['messages', 'ai_projects'], 'me', { messages_anyone: 'use', action_ai: 'use', ai_reports: 'use' }]);
    expect(h.saveMemberPages).not.toHaveBeenCalled();
  });

  it('switches Messages off for a viewer', async () => {
    const dialog = await openPages('Dana');
    fireEvent.click(toggle(dialog, 'Messages: Messages'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveAdminPages).toHaveBeenCalledTimes(1));
    expect(h.saveAdminPages.mock.calls[0]).toEqual(['org1', 'dana', ['messages'], ['messages_anyone', 'action_ai', 'ai_projects', 'ai_reports'], 'me', {}]);
  });

  it('an admin may open it for a member or a viewer (only the AI), not for another admin or the owner', async () => {
    h.isOwner = false;
    renderTeam();
    await screen.findByText('Alice');
    await waitFor(() => expect(pagesButton('Alice')).toBeTruthy());
    expect(h.loadOrgAccess).toHaveBeenCalledWith('org1');
    expect(pagesButton('Dana')).toBeTruthy();
    expect(pagesButton('Tom')).toBeNull();
    expect(pagesButton('Mia Owner')).toBeNull();
  });

  it('an admin changes only the AI switches; every other switch is read-only and says so', async () => {
    h.isOwner = false;
    const dialog = await openPages();
    for (const name of AI_SWITCHES) expect(toggle(dialog, `AI Assistant: ${name}`).hasAttribute('disabled')).toBe(name !== 'AI page (chat with agents)');
    expect(toggle(dialog, 'Workload').hasAttribute('disabled')).toBe(true);
    expect(toggle(dialog, 'Messages: Messages').hasAttribute('disabled')).toBe(true);
    expect(toggle(dialog, 'Actions: Delete').hasAttribute('disabled')).toBe(true);
    expect(within(dialog).getAllByText('Only the owner can change this.').length).toBeGreaterThan(0);
    expect(within(dialog).queryByRole('button', { name: 'Back to standard' })).toBeNull();
    fireEvent.click(toggle(dialog, 'AI Assistant: AI page (chat with agents)'));
    fireEvent.click(toggle(dialog, 'AI Assistant: AI · Email & marketing'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveGivenParts).toHaveBeenCalledTimes(1));
    expect(h.saveGivenParts.mock.calls[0]).toEqual(['org1', 'alice', ['action_ai', 'ai_email'], [], 'me']);
    expect(h.saveMemberPages).not.toHaveBeenCalled();
    expect(h.saveAdminPages).not.toHaveBeenCalled();
  });

  it('an admin cannot give an agent they do not have themselves', async () => {
    h.isOwner = false;
    h.closed = new Set(['ai_money']);
    const dialog = await openPages('Dana');
    fireEvent.click(toggle(dialog, 'AI Assistant: AI page (chat with agents)'));
    expect(toggle(dialog, 'AI Assistant: AI · Reports').hasAttribute('disabled')).toBe(false);
    cleanup();
    const again = await openPages();
    fireEvent.click(toggle(again, 'AI Assistant: AI page (chat with agents)'));
    expect(toggle(again, 'AI Assistant: AI · Money').hasAttribute('disabled')).toBe(true);
    expect(toggle(again, 'AI Assistant: AI · Sales (CRM)').hasAttribute('disabled')).toBe(false);
  });

  it('has the AI · Social switch: it needs the Social page too; the owner gives it to a member', async () => {
    const dialog = await openPages();
    expect(isOn(dialog, 'AI Assistant: AI · Social')).toBe(false);
    expect(toggle(dialog, 'AI Assistant: AI · Social').hasAttribute('disabled')).toBe(true);
    expect(dialog.textContent).toContain('Needs the Social page too.');
    fireEvent.click(toggle(dialog, 'AI Assistant: AI page (chat with agents)'));
    fireEvent.click(toggle(dialog, 'AI Assistant: AI · Social'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    expect(h.saveMemberPages.mock.calls[0]?.[4]).toEqual({ action_ai: 'use', ai_social: 'use' });
  });

  it('a viewer is never shown AI · Social', async () => {
    const dialog = await openPages('Dana');
    expect(within(dialog).queryByRole('switch', { name: 'AI Assistant: AI · Social' })).toBeNull();
  });

  it('an Org admin gives AI · Social only when they have it and the Social page themselves', async () => {
    h.isOwner = false;
    const dialog = await openPages();
    fireEvent.click(toggle(dialog, 'AI Assistant: AI page (chat with agents)'));
    expect(toggle(dialog, 'AI Assistant: AI · Social').hasAttribute('disabled')).toBe(false);
    fireEvent.click(toggle(dialog, 'AI Assistant: AI · Social'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveGivenParts).toHaveBeenCalledTimes(1));
    expect(h.saveGivenParts.mock.calls[0]).toEqual(['org1', 'alice', ['action_ai', 'ai_social'], [], 'me']);
  });

  it('an Org admin without the Social page, or whose AI · Social is closed, cannot give it', async () => {
    h.isOwner = false;
    h.noPages = new Set(['social']);
    const noSocial = await openPages();
    fireEvent.click(toggle(noSocial, 'AI Assistant: AI page (chat with agents)'));
    expect(toggle(noSocial, 'AI Assistant: AI · Social').hasAttribute('disabled')).toBe(true);
    // Email & marketing is still theirs to give.
    expect(toggle(noSocial, 'AI Assistant: AI · Email & marketing').hasAttribute('disabled')).toBe(false);
    cleanup();
    h.noPages = new Set();
    h.closed = new Set(['ai_social']);
    const closed = await openPages();
    fireEvent.click(toggle(closed, 'AI Assistant: AI page (chat with agents)'));
    expect(toggle(closed, 'AI Assistant: AI · Social').hasAttribute('disabled')).toBe(true);
  });

  // ── the two newer parts: buyer groups (given), payroll tax (given, to an admin too). Booking is a page of its own (below). ──
  const BUYERS = 'CRM: Buyer groups and lookalikes (AI)';
  const TAX = 'HR: Payroll tax and filing';
  const reopen = async (name: string) => {
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(pagesButton(name) as HTMLElement);
    return screen.findByRole('dialog');
  };

  it('the owner gives a member buyer groups and payroll tax', async () => {
    const dialog = await openPages();
    fireEvent.click(toggle(dialog, 'CRM'));
    fireEvent.click(toggle(dialog, 'HR'));
    // Given parts start off.
    expect(isOn(dialog, BUYERS)).toBe(false);
    expect(isOn(dialog, TAX)).toBe(false);
    // Booking is not a part of the CRM any more: it has a card of its own.
    expect(within(dialog).queryByRole('switch', { name: 'CRM: Booking page' })).toBeNull();
    expect(dialog.textContent).toContain('In Find leads. Uses credits. Off unless you switch it on.');
    fireEvent.click(toggle(dialog, BUYERS));
    fireEvent.click(toggle(dialog, TAX));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    expect(h.saveMemberPages.mock.calls[0]?.[4]).toEqual({ crm_buyer_groups: 'use', hr_payroll_tax: 'use' });
    // What was given is still on when the window is opened again, before the page is read again.
    const again = await reopen('Alice');
    expect(isOn(again, BUYERS)).toBe(true);
    expect(isOn(again, TAX)).toBe(true);
  });

  it('the owner takes buyer groups and payroll tax away from a member again', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use', hr: 'manage', crm_buyer_groups: 'use', hr_payroll_tax: 'use' } } });
    const dialog = await openPages();
    expect(isOn(dialog, BUYERS)).toBe(true);
    expect(isOn(dialog, TAX)).toBe(true);
    fireEvent.click(toggle(dialog, BUYERS));
    fireEvent.click(toggle(dialog, TAX));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    expect(h.saveMemberPages.mock.calls[0]?.[4]).toEqual({ crm_buyer_groups: 'off', hr_payroll_tax: 'off' });
    const again = await reopen('Alice');
    expect(isOn(again, BUYERS)).toBe(false);
    expect(isOn(again, TAX)).toBe(false);
  });

  // ── Booking: a page of its own, switched on and off like the CRM or Calls ──
  it('shows Booking as a page of its own, right after the CRM, and the owner switches it on for a member', async () => {
    const dialog = await openPages();
    const pages = within(dialog).getAllByRole('switch').filter((sw) => sw.id.startsWith('page-')).map((sw) => sw.id);
    expect(pages).toContain('page-booking');
    expect(isOn(dialog, 'Booking')).toBe(false);
    expect(dialog.textContent).toContain('Their own booking page: people pick a free time for a meeting.');
    fireEvent.click(toggle(dialog, 'Booking'));
    // It has no "how much" and no parts: it is on or off.
    expect(within(dialog).queryByLabelText('How much of Booking')).toBeNull();
    expect(within(dialog).queryByText(/Parts of Booking/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    // Without the CRM: Booking is its own switch.
    expect(h.saveMemberPages.mock.calls[0]).toEqual(['org1', 'alice', { ...ALL_OFF, workload: 'use', booking: 'use' }, 'me']);
  });

  it('closes Booking for a member who keeps the CRM', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use', booking: 'use' } } });
    const dialog = await openPages();
    expect(isOn(dialog, 'Booking')).toBe(true);
    fireEvent.click(toggle(dialog, 'Booking'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    expect(h.saveMemberPages.mock.calls[0]).toEqual(['org1', 'alice', { ...ALL_OFF, crm: 'use', booking: 'off' }, 'me']);
  });

  it('is not offered on a plan without the CRM', async () => {
    h.features = new Set(['team_collaboration']);
    const dialog = await openPages();
    expect(within(dialog).queryByRole('switch', { name: 'Booking' })).toBeNull();
    expect(within(dialog).queryByRole('switch', { name: 'CRM' })).toBeNull();
    // Nothing to ask about a page that is not offered.
    expect(h.hasLiveBookingPage).not.toHaveBeenCalled();
  });

  // ── Closing Booking stops the person's public booking link too: the owner is told before saving ──
  const LINK_STOPS = 'Their booking link stops working. Meetings already booked stay.';
  const said = (dialog: HTMLElement) => within(dialog).queryByText(LINK_STOPS);

  it('says the booking link stops when Booking is switched off for a member whose booking page is on', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use', booking: 'use' } } });
    h.hasLiveBookingPage.mockResolvedValue(true);
    const dialog = await openPages();
    await waitFor(() => expect(h.hasLiveBookingPage).toHaveBeenCalledWith('org1', 'alice'));
    // Nothing to say while Booking stays on.
    expect(said(dialog)).toBeNull();
    fireEvent.click(toggle(dialog, 'Booking'));
    await waitFor(() => expect(said(dialog)).toBeTruthy());
    // Under the switch of Booking, in its own card.
    expect(said(dialog)?.closest('[data-has-parts]')?.contains(toggle(dialog, 'Booking'))).toBe(true);
    // Switched on again: nothing stops.
    fireEvent.click(toggle(dialog, 'Booking'));
    expect(said(dialog)).toBeNull();
  });

  it('says nothing when the person has no booking page that is on', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use', booking: 'use' } } });
    h.hasLiveBookingPage.mockResolvedValue(false);
    const dialog = await openPages();
    await waitFor(() => expect(h.hasLiveBookingPage).toHaveBeenCalledTimes(1));
    fireEvent.click(toggle(dialog, 'Booking'));
    expect(isOn(dialog, 'Booking')).toBe(false);
    expect(said(dialog)).toBeNull();
  });

  it('says it anyway when it could not find out whether they have one', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use', booking: 'use' } } });
    h.hasLiveBookingPage.mockResolvedValue(null);
    const dialog = await openPages();
    await waitFor(() => expect(h.hasLiveBookingPage).toHaveBeenCalledTimes(1));
    fireEvent.click(toggle(dialog, 'Booking'));
    await waitFor(() => expect(said(dialog)).toBeTruthy());
  });

  it('says it for an admin too, and not for somebody whose Booking was closed already', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use', booking: 'off' } } });
    h.hasLiveBookingPage.mockResolvedValue(true);
    const tom = await openPages('Tom');
    await waitFor(() => expect(h.hasLiveBookingPage).toHaveBeenCalledWith('org1', 'tom'));
    expect(said(tom)).toBeNull();
    fireEvent.click(toggle(tom, 'Booking'));
    await waitFor(() => expect(said(tom)).toBeTruthy());
    cleanup();
    // Alice's link stopped when Booking was closed for her: leaving it closed stops nothing.
    const alice = await openPages();
    await waitFor(() => expect(h.hasLiveBookingPage).toHaveBeenCalledWith('org1', 'alice'));
    expect(isOn(alice, 'Booking')).toBe(false);
    expect(said(alice)).toBeNull();
  });

  it('says it for a member nothing was chosen for, who has Booking until it is closed: saving closes it', async () => {
    h.hasLiveBookingPage.mockResolvedValue(true);
    const dialog = await openPages();
    expect(isOn(dialog, 'Booking')).toBe(false);
    await waitFor(() => expect(said(dialog)).toBeTruthy());
    fireEvent.click(toggle(dialog, 'Booking'));
    expect(said(dialog)).toBeNull();
  });

  it('does not ask, and says nothing, when an admin only looks at the window', async () => {
    h.isOwner = false;
    h.hasLiveBookingPage.mockResolvedValue(true);
    const dialog = await openPages();
    expect(toggle(dialog, 'Booking').hasAttribute('disabled')).toBe(true);
    expect(said(dialog)).toBeNull();
    expect(h.hasLiveBookingPage).not.toHaveBeenCalled();
  });

  it('for an admin Booking is on until the owner closes it, with a row that says so', async () => {
    const dialog = await openPages('Tom');
    expect(isOn(dialog, 'Booking')).toBe(true);
    fireEvent.click(toggle(dialog, 'Booking'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveAdminPages).toHaveBeenCalledTimes(1));
    const [, , shut, open, , given] = h.saveAdminPages.mock.calls[0];
    expect(shut).toContain('booking');
    expect(open).toContain('crm');
    expect(open).not.toContain('booking');
    expect(given).toEqual({});
    const again = await reopen('Tom');
    expect(isOn(again, 'Booking')).toBe(false);
    expect(isOn(again, 'CRM')).toBe(true);
  });

  it('keeps Booking for an admin whose CRM the owner closes, as a row of its own', async () => {
    const dialog = await openPages('Tom');
    fireEvent.click(toggle(dialog, 'CRM'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveAdminPages).toHaveBeenCalledTimes(1));
    const [, , shut, , , given] = h.saveAdminPages.mock.calls[0];
    expect(shut).toContain('crm');
    expect(shut).not.toContain('booking');
    // Without this row Booking would be read as the CRM is: closed.
    expect(given).toEqual({ booking: 'manage' });
    const again = await reopen('Tom');
    expect(isOn(again, 'CRM')).toBe(false);
    expect(isOn(again, 'Booking')).toBe(true);
  });

  it('an admin who opens the window cannot change Booking: pages are the owner\'s', async () => {
    h.isOwner = false;
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use', booking: 'use' } } });
    const dialog = await openPages();
    expect(toggle(dialog, 'Booking').hasAttribute('disabled')).toBe(true);
    expect(toggle(dialog, 'CRM').hasAttribute('disabled')).toBe(true);
  });

  it('buyer groups cannot be chosen while Find leads is off, nor payroll tax while Payroll is off', async () => {
    const dialog = await openPages();
    fireEvent.click(toggle(dialog, 'CRM'));
    fireEvent.click(toggle(dialog, 'HR'));
    expect(toggle(dialog, BUYERS).hasAttribute('disabled')).toBe(false);
    expect(toggle(dialog, TAX).hasAttribute('disabled')).toBe(false);
    fireEvent.click(toggle(dialog, 'CRM: Find leads'));
    fireEvent.click(toggle(dialog, 'HR: Payroll'));
    expect(toggle(dialog, BUYERS).hasAttribute('disabled')).toBe(true);
    expect(toggle(dialog, TAX).hasAttribute('disabled')).toBe(true);
  });

  it('for an admin buyer groups are on until closed; payroll tax is off until the owner gives it', async () => {
    const dialog = await openPages('Tom');
    expect(isOn(dialog, BUYERS)).toBe(true);
    expect(dialog.textContent).toContain('In Find leads. Uses credits. On for an admin until you switch it off.');
    fireEvent.click(toggle(dialog, 'HR'));
    expect(isOn(dialog, TAX)).toBe(false);
    fireEvent.click(toggle(dialog, BUYERS));
    fireEvent.click(toggle(dialog, TAX));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveAdminPages).toHaveBeenCalledTimes(1));
    const [, , shut, open, , given] = h.saveAdminPages.mock.calls[0];
    // Closed: a row 'off'. Payroll tax is given, as a row of its own, and is not among the rows taken away.
    expect(shut).toEqual(['crm_buyer_groups']);
    expect(given).toEqual({ hr: 'use', hr_payroll_tax: 'use' });
    expect(open).not.toContain('hr_payroll_tax');
    expect(open).not.toContain('crm_buyer_groups');
    expect(open).toContain('crm_find_leads');
    const again = await reopen('Tom');
    expect(isOn(again, TAX)).toBe(true);
    expect(isOn(again, BUYERS)).toBe(false);
  });

  it('an admin who was given payroll tax shows it on, and the owner takes it away again', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { tom: { hr: 'manage', hr_payroll_tax: 'use' } } });
    const dialog = await openPages('Tom');
    expect(isOn(dialog, TAX)).toBe(true);
    fireEvent.click(toggle(dialog, TAX));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveAdminPages).toHaveBeenCalledTimes(1));
    const [, , shut, , , given] = h.saveAdminPages.mock.calls[0];
    expect(shut).toEqual(['hr_payroll_tax']);
    expect(given).toEqual({ hr: 'manage' });
  });

  it('an admin gives a member buyer groups and payroll tax when they have them themselves, never a part that is open until closed', async () => {
    h.isOwner = false;
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use', hr: 'manage' } } });
    const dialog = await openPages();
    expect(dialog.textContent).toContain('You can change only the switches you have yourself: the AI, buyer groups and payroll tax. The rest is for the owner.');
    expect(toggle(dialog, BUYERS).hasAttribute('disabled')).toBe(false);
    expect(toggle(dialog, TAX).hasAttribute('disabled')).toBe(false);
    // A part that is open until closed stays the owner's.
    expect(toggle(dialog, 'CRM: Find leads').hasAttribute('disabled')).toBe(true);
    expect(toggle(dialog, 'HR: Payroll').hasAttribute('disabled')).toBe(true);
    fireEvent.click(toggle(dialog, BUYERS));
    fireEvent.click(toggle(dialog, TAX));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveGivenParts).toHaveBeenCalledTimes(1));
    expect(h.saveGivenParts.mock.calls[0]).toEqual(['org1', 'alice', ['crm_buyer_groups', 'hr_payroll_tax'], [], 'me']);
    expect(h.saveMemberPages).not.toHaveBeenCalled();
    const again = await reopen('Alice');
    expect(isOn(again, BUYERS)).toBe(true);
    expect(isOn(again, TAX)).toBe(true);
    // And takes them away again.
    fireEvent.click(toggle(again, BUYERS));
    fireEvent.click(within(again).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveGivenParts).toHaveBeenCalledTimes(2));
    expect(h.saveGivenParts.mock.calls[1]).toEqual(['org1', 'alice', [], ['crm_buyer_groups'], 'me']);
  });

  it('an admin who was not given payroll tax cannot give it; nor buyer groups without Find leads', async () => {
    h.isOwner = false;
    h.closed = new Set(['hr_payroll_tax', 'crm_find_leads']);
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use', hr: 'manage' } } });
    const dialog = await openPages();
    expect(toggle(dialog, TAX).hasAttribute('disabled')).toBe(true);
    expect(toggle(dialog, BUYERS).hasAttribute('disabled')).toBe(true);
    // The AI switches they have are still theirs to give.
    expect(toggle(dialog, 'AI Assistant: AI page (chat with agents)').hasAttribute('disabled')).toBe(false);
  });

  it('an admin with nothing of the AI still opens the window for what else they may give', async () => {
    h.isOwner = false;
    h.closed = new Set(['action_ai']);
    renderTeam();
    await screen.findByText('Alice');
    await waitFor(() => expect(pagesButton('Alice')).toBeTruthy());
    expect(pagesButton('Tom')).toBeNull();
  });

  it('opens with everything on for an admin but HR, and keeps only what the owner closes', async () => {
    const dialog = await openPages('Tom');
    expect(dialog.textContent).toContain('Tom is an admin and sees everything but the HR of other people.');
    for (const page of ['Project Management', 'Reports', 'CRM', 'Calls', 'Email', 'Social media']) expect(isOn(dialog, page)).toBe(true);
    // HR is the owner's: an admin sees only their own until the owner gives it.
    expect(isOn(dialog, 'HR')).toBe(false);
    // An admin has all of an open page: there is no "how much".
    expect(within(dialog).queryByLabelText('How much of Social media')).toBeNull();
    fireEvent.click(toggle(dialog, 'CRM'));
    fireEvent.click(toggle(dialog, 'Actions: Delete'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveAdminPages).toHaveBeenCalledTimes(1));
    const [org, who, shut, open, by, given] = h.saveAdminPages.mock.calls[0];
    expect([org, who, by]).toEqual(['org1', 'tom', 'me']);
    // The payroll tax part is the owner's to give: it stays closed for an admin too.
    expect(shut).toEqual(['crm', 'hr_payroll_tax', 'action_delete']);
    expect(open).toContain('reports');
    expect(open).toContain('hr');
    expect(open).not.toContain('crm');
    // Booking is a page of its own: it stays with the admin when only the CRM is closed, and a row says so.
    expect(given).toEqual({ booking: 'manage' });
    expect(h.saveMemberPages).not.toHaveBeenCalled();
    await waitFor(() => expect(pagesButton('Tom')?.textContent).toBe('Pages: 9 on'));
  });

  it('gives HR to an admin, without pay or with everything, like to a member', async () => {
    const dialog = await openPages('Tom');
    fireEvent.click(toggle(dialog, 'HR'));
    const hr = within(dialog).getByLabelText('How much of HR') as HTMLSelectElement;
    expect(hr.value).toBe('use');
    fireEvent.change(hr, { target: { value: 'manage' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveAdminPages).toHaveBeenCalledTimes(1));
    const [, , shut, open, , given] = h.saveAdminPages.mock.calls[0];
    expect(given).toEqual({ hr: 'manage' });
    expect(shut).not.toContain('hr');
    expect(open).not.toContain('hr');
  });

  it('opens with what a member has in the menu today: only Workload on', async () => {
    const dialog = await openPages();
    expect(within(dialog).getByRole('heading', { name: 'What Alice can see' })).toBeTruthy();
    expect(dialog.textContent).toContain('My Tasks, Calendar and their own projects are always on.');
    expect(within(dialog).getByRole('status').textContent).toContain('Nothing was chosen for Alice yet.');
    const names = within(dialog).getAllByRole('switch').filter((sw) => sw.id.startsWith('page-'));
    expect(names).toHaveLength(11);
    // The Team page is empty for somebody who runs no project, so it is not offered.
    expect(within(dialog).queryByRole('switch', { name: 'Team' })).toBeNull();
    expect(isOn(dialog, 'Workload')).toBe(true);
    for (const page of ['Project Management', 'Projects analytics', 'Inbox', 'Reports', 'CRM', 'Booking', 'Calls', 'Email', 'Social media', 'HR']) expect(isOn(dialog, page)).toBe(false);
  });

  it('gives HR to one person, without pay or with everything', async () => {
    const dialog = await openPages();
    expect(within(dialog).queryByLabelText('How much of HR')).toBeNull();
    fireEvent.click(toggle(dialog, 'HR'));
    const hr = within(dialog).getByLabelText('How much of HR') as HTMLSelectElement;
    expect([...hr.options].map((o) => o.textContent)).toEqual(['HR without pay', 'Everything, with pay, payroll, expenses and income']);
    // It starts at the smaller one: nobody is given pay by one press.
    expect(hr.value).toBe('use');
    fireEvent.change(hr, { target: { value: 'manage' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    expect(h.saveMemberPages.mock.calls[0]).toEqual(['org1', 'alice', { ...ALL_OFF, workload: 'use', hr: 'manage' }, 'me']);
  });

  it('saves a row for every page, on or off, so the choice is exactly what the person gets', async () => {
    const dialog = await openPages();
    fireEvent.click(toggle(dialog, 'Social media'));
    fireEvent.click(toggle(dialog, 'CRM'));
    fireEvent.click(toggle(dialog, 'Workload'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    expect(h.saveMemberPages.mock.calls[0]).toEqual(['org1', 'alice', { ...ALL_OFF, social: 'use', crm: 'use' }, 'me']);
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Saved. Alice sees the new pages the next time they open the app.'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(pagesButton('Alice')?.textContent).toBe('Pages: 2 on');
  });

  it('asks how much of a page with admin things is given: Social media and Calls', async () => {
    const dialog = await openPages();
    expect(within(dialog).queryByLabelText('How much of Social media')).toBeNull();
    fireEvent.click(toggle(dialog, 'Social media'));
    const social = within(dialog).getByLabelText('How much of Social media') as HTMLSelectElement;
    expect([...social.options].map((o) => o.textContent)).toEqual(['Posts only', 'Everything, with accounts and the autopilot']);
    fireEvent.change(social, { target: { value: 'manage' } });
    fireEvent.click(toggle(dialog, 'Calls'));
    expect([...(within(dialog).getByLabelText('How much of Calls') as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['Own calls only', 'All calls and recordings']);
    expect(within(dialog).queryByLabelText('How much of CRM')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages.mock.calls[0]?.[2]).toMatchObject({ social: 'manage', calls: 'use', workload: 'use', crm: 'off' }));
  });

  it('shows what was chosen before, and saves only once something changed', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, social: 'manage', email: 'use' } } });
    const dialog = await openPages();
    expect(pagesButton('Alice')?.textContent).toBe('Pages: 2 on');
    expect(within(dialog).queryByRole('status')).toBeNull();
    expect(isOn(dialog, 'Social media')).toBe(true);
    expect(isOn(dialog, 'Email')).toBe(true);
    expect(isOn(dialog, 'Workload')).toBe(false);
    expect((within(dialog).getByLabelText('How much of Social media') as HTMLSelectElement).value).toBe('manage');
    const save = within(dialog).getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(toggle(dialog, 'Email'));
    expect(save.disabled).toBe(false);
  });

  it('can put a person back to the standard pages of a member', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use' } } });
    const dialog = await openPages();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back to standard' }));
    await waitFor(() => expect(h.clearMemberPages).toHaveBeenCalledWith('org1', 'alice'));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Alice has the standard pages of a member again.'));
    await waitFor(() => expect(pagesButton('Alice')?.textContent).toBe('Pages: standard'));
    expect(h.saveMemberPages).not.toHaveBeenCalled();
  });

  it('offers no "back to standard" for somebody nothing was chosen for', async () => {
    const dialog = await openPages();
    expect(within(dialog).queryByRole('button', { name: 'Back to standard' })).toBeNull();
  });

  it('leaves out a page the plan does not have', async () => {
    h.features = new Set(['team_collaboration']);
    const dialog = await openPages();
    for (const page of ['CRM', 'Calls', 'Email']) expect(within(dialog).queryByRole('switch', { name: page })).toBeNull();
    expect(within(dialog).getByRole('switch', { name: 'Social media' })).toBeTruthy();
  });

  it('keeps the window open and says so in plain words when it cannot be saved', async () => {
    h.saveMemberPages.mockRejectedValue(new Error('The pages could not be saved. Please try again.'));
    const dialog = await openPages();
    fireEvent.click(toggle(dialog, 'Reports'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('The pages could not be saved. Please try again.'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(pagesButton('Alice')?.textContent).toBe('Pages: standard');
  });

  it('changes nothing when the window is closed without saving', async () => {
    const dialog = await openPages();
    fireEvent.click(toggle(dialog, 'CRM'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(h.saveMemberPages).not.toHaveBeenCalled();
    // Opened again, it shows what is saved, not what was clicked.
    fireEvent.click(pagesButton('Alice') as HTMLElement);
    expect(isOn(await screen.findByRole('dialog'), 'CRM')).toBe(false);
  });

  it('shows the project page, Settings and the risky actions as cards of their own, all open to start with', async () => {
    const dialog = await openPages();
    for (const part of ['Project page: Board', 'Project page: Chat window', 'Settings and team: Plan and credits', 'Settings and team: Invite people', 'Actions: Delete', 'Actions: Export and download', 'Actions: Buy phone number']) {
      expect(isOn(dialog, part)).toBe(true);
    }
    expect(within(dialog).getByRole('region', { name: 'Actions' })).toBeTruthy();
    fireEvent.click(toggle(dialog, 'CRM'));
    expect(within(dialog).getByText('On a lead, company or deal page')).toBeTruthy();
    expect(isOn(dialog, 'CRM (on a lead, company or deal page): Call button')).toBe(true);
    fireEvent.click(toggle(dialog, 'Actions: Delete'));
    fireEvent.click(toggle(dialog, 'CRM (on a lead, company or deal page): Call button'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    expect(h.saveMemberPages.mock.calls[0]?.[4]).toEqual({ action_delete: 'off', crm_lead_calls: 'off' });
  });

  it('puts every small card together at the top, then the big cards in two columns, so no space is left', async () => {
    const dialog = await openPages();
    const blocks = Array.from(dialog.querySelectorAll('[data-cards]')).map((b) => b.getAttribute('data-cards'));
    expect(blocks).toEqual(['small', 'big']);
    const small = dialog.querySelector('[data-cards="small"]') as HTMLElement;
    const big = dialog.querySelector('[data-cards="big"]') as HTMLElement;
    // Every small card, whatever its group, is in the one top block: Calls sits next to Reports.
    for (const label of ['Project Management', 'Inbox', 'Reports', 'Calls']) expect(within(small).getByText(label)).toBeTruthy();
    expect(small.querySelectorAll('[data-has-parts="true"]')).toHaveLength(0);
    // The big cards follow, stacked in two columns (left and right) with nothing in between.
    for (const label of ['Project page', 'CRM', 'Email', 'Actions']) expect(within(big).getAllByText(label).length).toBeGreaterThan(0);
    expect(big.querySelectorAll('[data-has-parts="false"]')).toHaveLength(0);
    expect(big.className).toContain('columns-2');
  });

  it('fills the whole window, with a switch for each part of a page once the page is on', async () => {
    const dialog = await openPages();
    expect(dialog.className).toContain('w-screen');
    expect(within(dialog).queryByRole('switch', { name: 'CRM: Invoices' })).toBeNull();
    fireEvent.click(toggle(dialog, 'CRM'));
    for (const part of ['Leads', 'Deals', 'Agreements', 'Invoices', 'Find leads']) expect(isOn(dialog, `CRM: ${part}`)).toBe(true);
    expect(within(dialog).getByText('Parts of CRM · 22 of 23 open')).toBeTruthy();
  });

  it('closes one part of a page and keeps the rest open', async () => {
    const dialog = await openPages();
    fireEvent.click(toggle(dialog, 'CRM'));
    fireEvent.click(toggle(dialog, 'CRM: Invoices'));
    expect(within(dialog).getByText('Parts of CRM · 21 of 23 open')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    expect(h.saveMemberPages.mock.calls[0]).toEqual(['org1', 'alice', { ...ALL_OFF, workload: 'use', crm: 'use' }, 'me', { crm_invoices: 'off' }]);
  });

  it('opens a closed part again, and says so to the database', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { alice: { ...ALL_OFF, crm: 'use', crm_invoices: 'off', crm_deals: 'off' } } });
    const dialog = await openPages();
    expect(isOn(dialog, 'CRM: Invoices')).toBe(false);
    fireEvent.click(toggle(dialog, 'CRM: Invoices'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveMemberPages).toHaveBeenCalledTimes(1));
    expect(h.saveMemberPages.mock.calls[0]?.[4]).toEqual({ crm_deals: 'off', crm_invoices: 'use' });
  });

  it('closes or opens all parts of a page at once, and finds a page or a part by name', async () => {
    const dialog = await openPages();
    fireEvent.click(toggle(dialog, 'HR'));
    fireEvent.click(within(within(dialog).getByText(/Parts of HR/).parentElement as HTMLElement).getByRole('button', { name: 'Close all' }));
    expect(within(dialog).getByText('Parts of HR · 0 of 10 open')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Find a page or a part'), { target: { value: 'payroll' } });
    expect(within(dialog).getByRole('switch', { name: 'HR' })).toBeTruthy();
    expect(within(dialog).queryByRole('switch', { name: 'CRM' })).toBeNull();
  });

  it('offers no button while the database cannot keep it, and tells the people who run the site which step is missing', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: false, byUser: {} });
    renderTeam();
    await screen.findByText('Alice');
    const note = await screen.findByText(/is not switched on yet/);
    expect(note.textContent).toContain('Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.');
    expect(pagesButton('Alice')).toBeNull();
    cleanup();
    h.internals.visible = false;
    renderTeam();
    const plain = await screen.findByText(/is not switched on yet/);
    expect(plain.textContent).not.toContain('supabase');
  });
});

describe('Team page', () => {
  it('lists the project’s people with the headline figures', async () => {
    renderTeam();
    expect(screen.getByRole('heading', { level: 1, name: 'Team' })).toBeTruthy();
    await screen.findByText('Alice');
    expect(screen.getByText('Total Members').nextElementSibling?.textContent).toBe('4');
    expect(screen.getByText('Admins').nextElementSibling?.textContent).toBe('1');
    expect(screen.getByText('Pending Invites').nextElementSibling?.textContent).toBe('0');
    const owner = rowOf('Mia Owner');
    expect(within(owner).getByText('Owner')).toBeTruthy();
    expect(within(owner).getByText('(You)')).toBeTruthy();
    expect(within(owner).getByText('mia@x.io')).toBeTruthy();
  });

  it('gives every other person a chat and a call button, but not your own row', async () => {
    renderTeam();
    await screen.findByText('Alice');
    const alice = rowOf('Alice');
    expect(within(alice).getByRole('button', { name: 'Open chat with Alice' })).toBeTruthy();
    expect(within(alice).getByRole('button', { name: 'Voice call Alice' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open chat with Mia Owner' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Voice call Mia Owner' })).toBeNull();
  });

  it('the row buttons reach only that person', async () => {
    renderTeam();
    await screen.findByText('Alice');
    fireEvent.click(screen.getByRole('button', { name: 'Open chat with Alice' }));
    expect(h.openChat).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'alice', displayName: 'Alice', email: 'alice@x.io', organizationId: 'org1' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Voice call Alice' }));
    const [context, media, target] = h.startCall.mock.calls[0];
    expect(context).toEqual({ type: 'dm', targetId: 'alice', label: 'Alice' });
    expect(media).toBe('audio');
    expect(target.userId).toBe('alice');
  });

  it('keeps the existing management actions on a member row', async () => {
    renderTeam();
    await screen.findByText('Alice');
    const alice = rowOf('Alice');
    expect(within(alice).getByRole('combobox', { name: 'Organization role' })).toBeTruthy();
    expect(within(alice).getByRole('combobox', { name: 'Role in this project' })).toBeTruthy();
    expect(within(alice).getByRole('button', { name: 'Move Alice to another project' })).toBeTruthy();
    expect(within(alice).getByRole('button', { name: 'Remove Alice from this project' })).toBeTruthy();
    const owner = rowOf('Mia Owner');
    expect(within(owner).queryByRole('button', { name: /remove/i })).toBeNull();
    expect(within(owner).queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add Member' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Invite Member' })).toBeTruthy();
  });

  it('has no Invite button for somebody the owner closed "Invite people" for', async () => {
    h.closed = new Set(['team_invite']);
    h.isOwner = false;
    renderTeam();
    await screen.findByText('Alice');
    expect(screen.queryByRole('button', { name: 'Invite Member' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add Member' })).toBeTruthy();
  });

  it('keeps the Invite button for the owner', async () => {
    renderTeam();
    await screen.findByText('Alice');
    expect(screen.getByRole('button', { name: 'Invite Member' })).toBeTruthy();
  });

  it('shows pending invitations with a Pending status and their actions', async () => {
    h.invitations = [
      {
        invitationId: 'i1',
        inviteeEmail: 'new@x.io',
        role: 'member',
        status: 'pending',
        token: 'tok',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
    ];
    renderTeam();
    expect(await screen.findByText('new@x.io')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Pending Invitations' })).toBeTruthy();
    expect(screen.getByText('Pending').getAttribute('data-tone')).toBe('warning');
    expect(screen.getByRole('button', { name: 'Copy invitation link for new@x.io' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel invitation for new@x.io' })).toBeTruthy();
  });
});

describe('a long team is shown a page at a time', () => {
  const MORE = Array.from({ length: 30 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return { userId: `p${n}`, email: `person${n}@x.io`, displayName: `Person ${n}`, role: 'member' };
  });
  const memberRows = () => within(screen.getByRole('table', { name: 'Team members' })).getAllByRole('row').slice(1);

  it('shows 25 people at a time, with no day to choose, and still counts everybody', async () => {
    project.members.push(...MORE);
    try {
      renderTeam();
      await screen.findByText('Alice');
      // The owner, Alice, Tom, Dana and 30 more.
      expect(screen.getByText('Total Members').nextElementSibling?.textContent).toBe('34');
      expect(memberRows()).toHaveLength(25);
      expect(screen.queryByLabelText('Show a day')).toBeNull();
      const pages = screen.getByRole('navigation', { name: 'Pages of team members' });
      expect(within(pages).getByText('Page 1 of 2')).toBeTruthy();
      fireEvent.click(within(pages).getByRole('button', { name: /Next/ }));
      expect(memberRows()).toHaveLength(9);
      expect(screen.getByText('Person 30')).toBeTruthy();
      expect(screen.queryByText('Alice')).toBeNull();
    } finally {
      project.members.splice(3);
    }
  });

  it('shows ten pending invitations at a time, and still counts them all', async () => {
    h.invitations = Array.from({ length: 12 }, (_, i) => ({
      invitationId: `i${i}`, inviteeEmail: `new${String(i + 1).padStart(2, '0')}@x.io`, role: 'member', status: 'pending', token: `tok${i}`,
      createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    }));
    renderTeam();
    await screen.findByText('new01@x.io');
    expect(screen.getByText('Pending Invites').nextElementSibling?.textContent).toBe('12');
    const invites = () => screen.queryAllByText(/^new\d\d@x\.io$/).map((el) => el.textContent);
    expect(invites()).toHaveLength(10);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Pages of invitations' })).getByRole('button', { name: /Next/ }));
    expect(invites()).toEqual(['new11@x.io', 'new12@x.io']);
  });
});

describe('the invite window asks one Role, which stands for a role in the team and in this project', () => {
  const openInvite = async () => {
    renderTeam();
    await screen.findByText('Alice');
    fireEvent.click(screen.getByRole('button', { name: 'Invite Member' }));
    return screen.findByRole('dialog');
  };
  const mocks = async () => ({
    createInvitation: vi.mocked((await import('@/services/supabase/invitations')).createInvitation),
    sendInvitationEmail: vi.mocked((await import('@/services/email/emailService')).sendInvitationEmail),
    checkTeamMemberLimit: vi.mocked((await import('@/services/supabase')).checkTeamMemberLimit),
  });
  const send = async (email: string, option: RegExp | null) => {
    const m = await mocks();
    m.checkTeamMemberLimit.mockReset().mockResolvedValue({ allowed: true } as never);
    m.createInvitation.mockReset().mockResolvedValue({ invitationId: 'i9', inviteeEmail: email, role: 'member', status: 'pending', token: 'tok9', expiresAt: new Date() } as never);
    m.sendInvitationEmail.mockReset().mockResolvedValue({ ok: true });
    const dialog = await openInvite();
    fireEvent.change(within(dialog).getByLabelText('Email address(es)'), { target: { value: email } });
    if (option) fireEvent.click(within(dialog).getByRole('radio', { name: option }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send Invite' }));
    await waitFor(() => expect(m.sendInvitationEmail).toHaveBeenCalled());
    return m;
  };

  it('lets the owner invite an admin of the whole team, and says both roles in the email', async () => {
    const m = await send('priya@x.io', /Admin of the whole team/);
    expect(m.createInvitation.mock.calls[0][6]).toMatchObject({ inviteeEmail: 'priya@x.io', role: 'admin', orgRole: 'admin' });
    expect(m.sendInvitationEmail.mock.calls[0][0]).toMatchObject({ role: 'admin', teamRole: 'admin' });
  });

  it('a project admin is a member of the team and admin of this project only', async () => {
    const m = await send('tom.okafor@x.io', /Project admin/);
    expect(m.createInvitation.mock.calls[0][6]).toMatchObject({ role: 'admin', orgRole: 'member' });
  });

  it('starts at Member', async () => {
    const m = await send('sam@x.io', null);
    expect(m.createInvitation.mock.calls[0][6]).toMatchObject({ role: 'member', orgRole: 'member' });
  });

  it('a viewer / client only looks, in the team and in the project', async () => {
    const m = await send('dana.client@x.io', /Viewer \/ client/);
    expect(m.createInvitation.mock.calls[0][6]).toMatchObject({ role: 'viewer', orgRole: 'viewer' });
  });

  it('does not offer Admin of the whole team to an admin who invites', async () => {
    h.isOwner = false;
    const dialog = await openInvite();
    expect(within(dialog).queryByRole('radio', { name: /Admin of the whole team/ })).toBeNull();
    expect(within(dialog).getByRole('radio', { name: /Project admin/ })).toBeTruthy();
  });
});

// An Org admin (Priya Nair, on no project) runs the team like the owner: moves
// people, takes them out, changes member <-> viewer, and puts people in a
// workspace. Making or changing an Org admin stays the owner's.
describe('Team page for an Org admin', () => {
  beforeEach(() => { h.isOwner = false; h.userId = 'priya'; });

  const optionsOf = async (row: HTMLElement) => {
    fireEvent.keyDown(within(row).getByRole('combobox', { name: 'Organization role' }), { key: 'Enter' });
    const box = await screen.findByRole('listbox');
    return within(box).getAllByRole('option').map((o) => o.textContent);
  };

  it('can move a person to another project and take them out of this one', async () => {
    renderTeam();
    await screen.findByText('Alice');
    const alice = rowOf('Alice');
    expect(within(alice).getByRole('button', { name: 'Move Alice to another project' })).toBeTruthy();
    fireEvent.click(within(alice).getByRole('button', { name: 'Remove Alice from this project' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove from project (keep tasks)' }));
    await waitFor(() => expect(h.removeProjectMember).toHaveBeenCalledWith({
      projectId: 'p1', userId: 'alice', email: 'alice@x.io', unassignTasks: false,
    }));
  });

  it('changes a member to viewer, and is not offered Org admin', async () => {
    renderTeam();
    await screen.findByText('Alice');
    expect(await optionsOf(rowOf('Alice'))).toEqual(['Org member', 'Org viewer']);
    fireEvent.click(screen.getByRole('option', { name: 'Org viewer' }));
    await waitFor(() => expect(h.setOrgMemberRole).toHaveBeenCalledWith('org1', 'alice', 'viewer', expect.any(Array)));
  });

  it('cannot change the role of another Org admin or the owner', async () => {
    renderTeam();
    await screen.findByText('Tom');
    expect(within(rowOf('Tom')).queryByRole('combobox', { name: 'Organization role' })).toBeNull();
    expect(within(rowOf('Mia Owner')).queryByRole('combobox', { name: 'Organization role' })).toBeNull();
  });

  it('can take a member out of the whole organisation, not another Org admin', async () => {
    renderTeam();
    await screen.findByText('Alice');
    fireEvent.click(within(rowOf('Alice')).getByRole('button', { name: 'Remove Alice from this project' }));
    expect(await screen.findByRole('button', { name: 'Remove from organization' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    fireEvent.click(within(rowOf('Tom')).getByRole('button', { name: 'Remove Tom from this project' }));
    await screen.findByRole('button', { name: 'Remove from project (keep tasks)' });
    expect(screen.queryByRole('button', { name: 'Remove from organization' })).toBeNull();
  });

  it('puts a person in another workspace', async () => {
    h.hr.available = true;
    h.hr.where = new Map([['alice', 'w']]);
    renderTeam();
    await screen.findByText('Alice');
    expect(screen.getByRole('columnheader', { name: 'Workspace' })).toBeTruthy();
    fireEvent.keyDown(within(rowOf('Alice')).getByRole('combobox', { name: 'Workspace for Alice' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: 'Shop' }));
    await waitFor(() => expect(h.hr.assign).toHaveBeenCalledWith('alice', 'w2'));
  });

  it('has no workspace column before the database has the table', async () => {
    renderTeam();
    await screen.findByText('Alice');
    expect(screen.queryByRole('columnheader', { name: 'Workspace' })).toBeNull();
  });
});

describe('the workspaces of an Org admin, given by the owner', () => {
  beforeEach(() => {
    h.hr.available = true;
    h.hr.where = new Map([['tom', 'w']]);
    h.adminWs.available = true;
  });
  afterEach(() => {
    h.hr.available = false;
    h.hr.where = new Map();
  });

  it('says which workspaces an Org admin opens, and lets the owner give another one', async () => {
    renderTeam();
    await screen.findByText('Tom');
    const row = rowOf('Tom');
    expect(await within(row).findByText('Opens Studio.')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Workspaces for Tom' }));
    const dialog = await screen.findByRole('dialog');
    // Their own workspace is theirs already: it is set in the Workspace column, not here.
    const own = within(dialog).getByRole('checkbox', { name: /Studio/ }) as HTMLInputElement;
    expect(own.checked).toBe(true);
    expect(own.disabled).toBe(true);
    const shop = within(dialog).getByRole('checkbox', { name: /Shop/ }) as HTMLInputElement;
    expect(shop.checked).toBe(false);
    fireEvent.click(shop);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.adminWs.set).toHaveBeenCalledWith('org1', 'tom', ['w2'], 'me'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(h.toast.success).toHaveBeenCalled();
  });

  it('shows what was given already, and takes it back', async () => {
    h.adminWs.given = [{ userId: 'tom', workspaceId: 'w2' }];
    renderTeam();
    await screen.findByText('Tom');
    expect(await within(rowOf('Tom')).findByText('Opens Studio and Shop.')).toBeTruthy();
    fireEvent.click(within(rowOf('Tom')).getByRole('button', { name: 'Workspaces for Tom' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Shop/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.adminWs.set).toHaveBeenCalledWith('org1', 'tom', [], 'me'));
  });

  it('an Org admin who was given nothing opens no workspace, and the row says so', async () => {
    h.hr.where = new Map();
    renderTeam();
    await screen.findByText('Tom');
    expect(await within(rowOf('Tom')).findByText('Opens no workspace yet.')).toBeTruthy();
  });

  it('is only on the row of an Org admin, and only for the owner', async () => {
    renderTeam();
    await screen.findByText('Alice');
    await within(rowOf('Tom')).findByRole('button', { name: 'Workspaces for Tom' });
    expect(within(rowOf('Alice')).queryByRole('button', { name: /^Workspaces for/ })).toBeNull();
    cleanup();
    h.isOwner = false;
    h.userId = 'priya';
    renderTeam();
    await screen.findByText('Tom');
    expect(screen.queryByRole('button', { name: /^Workspaces for/ })).toBeNull();
    expect(h.adminWs.list).toHaveBeenCalledTimes(1);
  });

  it('on a database older than 272 the row says what it said before', async () => {
    h.adminWs.available = false;
    renderTeam();
    await screen.findByText('Tom');
    expect(await within(rowOf('Tom')).findByText('Org admin of this workspace only.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Workspaces for/ })).toBeNull();
  });

  it('never shows a raw error when it cannot be saved', async () => {
    h.adminWs.set.mockRejectedValue(new Error('new row violates row-level security policy for table "org_admin_workspaces"'));
    renderTeam();
    await screen.findByText('Tom');
    fireEvent.click(await within(rowOf('Tom')).findByRole('button', { name: 'Workspaces for Tom' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Shop/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(JSON.stringify(h.toast.error.mock.calls)).not.toContain('row-level security');
  });
});

describe('Team page for the owner', () => {
  it('offers Org admin too', async () => {
    renderTeam();
    await screen.findByText('Alice');
    fireEvent.keyDown(within(rowOf('Alice')).getByRole('combobox', { name: 'Organization role' }), { key: 'Enter' });
    const box = await screen.findByRole('listbox');
    expect(within(box).getAllByRole('option').map((o) => o.textContent)).toEqual(['Org admin · all projects', 'Org member', 'Org viewer']);
  });
});
