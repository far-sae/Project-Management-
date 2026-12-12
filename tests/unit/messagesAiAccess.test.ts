// The owner chooses, for one person on Team -> Pages, whether they have the
// Messages button and whom they may write to, and the AI page. A member and an
// admin have Messages until the owner closes it; a viewer messages only people
// of their projects. The AI page (the agents can act across the app) is off for
// a member and a viewer until the owner gives it, and on for an admin until the
// owner closes it. There is no Ask AI switch inside projects any more.
import { describe, expect, it } from 'vitest';
import {
  ACCESS_PARTS, ADMIN_GIVABLE_KEYS, PART_SECTIONS, VIEWER_PARTS, aiKeysAdminMayGive, aiMenuOpen, closedParts, isPartKey, keysAdminMayGive, partOpenFor, partsOf, sectionOf,
} from '@/lib/memberAccess';
import { mayMessage, projectPeopleOf } from '@/lib/messageAccess';
import { AGENT_IDS, AGENT_PARTS, AI_KEYS } from '../../api/_automation/shared/aiChat';

describe('the Messages and AI groups on Team -> Pages', () => {
  it('Messages has its switch and the choice of whom they can message', () => {
    expect(sectionOf('messages')?.label).toBe('Messages');
    const parts = partsOf('messages');
    expect(parts.map((p) => p.key)).toEqual(['messages', 'messages_anyone']);
    const who = parts.find((p) => p.key === 'messages_anyone');
    expect(who?.label).toBe('Who they can message');
    expect(who?.choice).toEqual({ on: 'Everyone in the team', off: 'Only people in their projects' });
    for (const p of parts) expect(p.hint).toBeTruthy();
  });

  it('AI is one group: the AI page and one switch per agent. Ask AI inside projects is gone', () => {
    expect(sectionOf('ai')?.label).toBe('AI Assistant');
    expect(sectionOf('ai')?.hint).not.toMatch(/Ask AI/);
    expect(partsOf('ai').map((p) => [p.key, p.label])).toEqual([
      ['action_ai', 'AI page (chat with agents)'],
      ['ai_projects', 'AI · Projects'],
      ['ai_sales', 'AI · Sales (CRM)'],
      ['ai_email', 'AI · Email & marketing'],
      ['ai_social', 'AI · Social'],
      ['ai_hr', 'AI · HR'],
      ['ai_money', 'AI · Money'],
      ['ai_reports', 'AI · Reports'],
    ]);
    expect(partsOf('ai')[0].hint).toBe('Off unless you switch it on. The agents can work across the app.');
    // An agent means nothing without the AI page.
    for (const p of partsOf('ai').slice(1)) expect(p.needs).toBe('action_ai');
    // The Social agent needs the Social page, as Email & marketing needs the Email page.
    expect(partsOf('ai').find((p) => p.key === 'ai_social')?.hint).toBe('Needs the Social page too.');
    // The same keys as the server's agents.
    expect(partsOf('ai').map((p) => p.key)).toEqual([...AI_KEYS]);
    for (const id of AGENT_IDS) expect(partsOf('ai').some((p) => p.key === AGENT_PARTS[id])).toBe(true);
    // Not in the other groups, and no "Ask AI inside projects" anywhere.
    expect(partsOf('actions').some((p) => p.key === 'action_ai')).toBe(false);
    expect(ACCESS_PARTS.some((p) => p.key === 'project_ai' || /Ask AI/.test(p.label))).toBe(false);
    expect(isPartKey('project_ai')).toBe(false);
    expect(PART_SECTIONS.find((s) => s.id === 'ai')?.group).toBe('Work');
  });

  it('a viewer is shown Messages, whom they can message, the AI page and the agents a viewer can have', () => {
    expect(VIEWER_PARTS).toEqual(['messages', 'messages_anyone', 'action_ai', 'ai_projects', 'ai_reports']);
  });
});

describe('who has what before the owner chooses', () => {
  it('a member and an admin: Messages to everyone', () => {
    for (const role of ['member', 'admin'] as const) {
      expect(partOpenFor({}, 'messages', role)).toBe(true);
      expect(partOpenFor({}, 'messages_anyone', role)).toBe(true);
    }
  });

  it('the AI page and each agent: off for a member until given, on for an admin until closed', () => {
    expect(partOpenFor({}, 'action_ai', 'member')).toBe(false);
    expect(partOpenFor({ action_ai: 'use' }, 'action_ai', 'member')).toBe(true);
    expect(partOpenFor({ action_ai: 'off' }, 'action_ai', 'member')).toBe(false);
    expect(partOpenFor({}, 'action_ai', 'admin')).toBe(true);
    expect(partOpenFor({ action_ai: 'off' }, 'action_ai', 'admin')).toBe(false);
    // An old "Ask AI inside projects" row gives nothing.
    expect(partOpenFor({ project_ai: 'use' }, 'action_ai', 'member')).toBe(false);
    for (const key of AI_KEYS) {
      expect(partOpenFor({}, key, 'member')).toBe(false);
      expect(partOpenFor({ [key]: 'use' }, key, 'member')).toBe(true);
      expect(partOpenFor({}, key, 'admin')).toBe(true);
      expect(partOpenFor({ [key]: 'off' }, key, 'admin')).toBe(false);
    }
    // With the AI: the AI lead finding and the payroll tax part, which are also given, not closed.
    const GIVEN = { crm_buyer_groups: 'off', hr_payroll_tax: 'off' };
    const allOff = Object.fromEntries(AI_KEYS.map((k) => [k, 'off']));
    expect(closedParts({}, 'member')).toEqual({ ...allOff, ...GIVEN });
    const { action_ai: _page, ai_email: _email, ...rest } = allOff;
    expect(closedParts({ action_ai: 'use', ai_email: 'use' }, 'member')).toEqual({ ...rest, ...GIVEN });
    expect(closedParts({}, 'admin')).toEqual({ hr_payroll_tax: 'off' });
  });

  it('a viewer: Messages, only to people in their projects, and no AI', () => {
    expect(partOpenFor({}, 'messages', 'viewer')).toBe(true);
    expect(partOpenFor({}, 'messages_anyone', 'viewer')).toBe(false);
    expect(partOpenFor({}, 'action_ai', 'viewer')).toBe(false);
    // Other parts are not closed for a viewer by these rules.
    expect(partOpenFor({}, 'project_board', 'viewer')).toBe(true);
  });

  it('the owner changes it for one person', () => {
    expect(partOpenFor({ messages: 'off' }, 'messages', 'member')).toBe(false);
    expect(partOpenFor({ messages_anyone: 'off' }, 'messages_anyone', 'admin')).toBe(false);
    expect(partOpenFor({ messages: 'off' }, 'messages', 'viewer')).toBe(false);
    expect(partOpenFor({ messages_anyone: 'use' }, 'messages_anyone', 'viewer')).toBe(true);
    expect(partOpenFor({ action_ai: 'use' }, 'action_ai', 'viewer')).toBe(true);
    expect(partOpenFor({ action_ai: 'off' }, 'action_ai', 'viewer')).toBe(false);
  });

  it('the parts a viewer has closed are the ones the window shows as off', () => {
    const aiOff = Object.fromEntries(AI_KEYS.map((k) => [k, 'off']));
    const GIVEN = { crm_buyer_groups: 'off', hr_payroll_tax: 'off' };
    expect(closedParts({}, 'viewer')).toEqual({ messages_anyone: 'off', ...aiOff, ...GIVEN });
    const { action_ai: _page, ...agentsOff } = aiOff;
    expect(closedParts({ action_ai: 'use', messages: 'off' }, 'viewer')).toEqual({ messages: 'off', messages_anyone: 'off', ...agentsOff, ...GIVEN });
    // An admin has everything until closed, but the payroll tax part, which only the owner gives.
    expect(closedParts({ messages_anyone: 'off' }, 'admin')).toEqual({ messages_anyone: 'off', hr_payroll_tax: 'off' });
  });
});

describe('what an admin may give on Team -> Pages', () => {
  it('only the AI switches, and only those the admin has', () => {
    const all = { partOpen: () => true, canAccessPage: () => true };
    expect(aiKeysAdminMayGive(all)).toEqual([...AI_KEYS]);
    // No AI page: nothing to give.
    expect(aiKeysAdminMayGive({ ...all, partOpen: (k) => k !== 'action_ai' })).toEqual([]);
    // Without the CRM page: not Sales, not Money.
    expect(aiKeysAdminMayGive({ ...all, canAccessPage: (p) => p !== 'crm' })).toEqual(['action_ai', 'ai_projects', 'ai_email', 'ai_social', 'ai_hr', 'ai_reports']);
    // Without CRM -> Invoices or with Email closed.
    expect(aiKeysAdminMayGive({ ...all, partOpen: (k) => k !== 'crm_invoices' })).not.toContain('ai_money');
    expect(aiKeysAdminMayGive({ ...all, canAccessPage: (p) => p !== 'email' })).not.toContain('ai_email');
    // Without the Social page: not the Social agent. Email stays.
    expect(aiKeysAdminMayGive({ ...all, canAccessPage: (p) => p !== 'social' })).toEqual(['action_ai', 'ai_projects', 'ai_sales', 'ai_email', 'ai_hr', 'ai_money', 'ai_reports']);
    expect(aiKeysAdminMayGive({ ...all, partOpen: (k) => k !== 'ai_social' })).not.toContain('ai_social');
    // An agent the owner closed for the admin.
    expect(aiKeysAdminMayGive({ ...all, partOpen: (k) => k !== 'ai_hr' })).not.toContain('ai_hr');
  });

  it('also the parts that are given (buyer groups, payroll tax), and only those the admin has', () => {
    const all = { partOpen: () => true, canAccessPage: () => true };
    // Every switch an admin may ever change: the AI, buyer groups and payroll tax. All of them are real parts.
    expect(ADMIN_GIVABLE_KEYS).toEqual([...AI_KEYS, 'crm_buyer_groups', 'hr_payroll_tax']);
    for (const key of ADMIN_GIVABLE_KEYS) expect(isPartKey(key)).toBe(true);
    expect(keysAdminMayGive(all)).toEqual([...ADMIN_GIVABLE_KEYS]);
    const without = (...closed: string[]) => keysAdminMayGive({ ...all, partOpen: (k) => !closed.includes(k) });
    // Buyer groups: the admin has them, Find leads and the CRM page.
    expect(without('crm_buyer_groups')).not.toContain('crm_buyer_groups');
    expect(without('crm_find_leads')).not.toContain('crm_buyer_groups');
    expect(keysAdminMayGive({ ...all, canAccessPage: (p) => p !== 'crm' })).not.toContain('crm_buyer_groups');
    // Payroll tax is given to an admin too: one who was not given it cannot give it. Nor without Payroll or HR.
    expect(without('hr_payroll_tax')).not.toContain('hr_payroll_tax');
    expect(without('hr_payroll')).not.toContain('hr_payroll_tax');
    expect(keysAdminMayGive({ ...all, canAccessPage: (p) => p !== 'hr' })).not.toContain('hr_payroll_tax');
    // They do not hang on the AI page: an admin without the AI still gives them.
    expect(without('action_ai')).toEqual(['crm_buyer_groups', 'hr_payroll_tax']);
    // The AI switches are as before.
    expect(without('ai_hr')).toEqual(ADMIN_GIVABLE_KEYS.filter((k) => k !== 'ai_hr'));
  });

  it('the AI menu item: the AI page and at least one agent', () => {
    expect(aiMenuOpen(() => true)).toBe(true);
    expect(aiMenuOpen((k) => k !== 'action_ai')).toBe(false);
    expect(aiMenuOpen((k) => k === 'action_ai')).toBe(false);
    expect(aiMenuOpen((k) => k === 'action_ai' || k === 'ai_email')).toBe(true);
  });
});

describe('whom a person may write to', () => {
  const projects = [
    { ownerId: 'olivia', members: [{ userId: 'sam' }, { userId: 'dana' }] },
    { ownerId: 'tom', members: [{ userId: 'priya' }] },
    { ownerId: null, members: [{ user_id: 'sam' }, { userId: 'tom' }] },
  ];

  it('the people who share a project with me', () => {
    expect([...projectPeopleOf(projects, 'sam')].sort()).toEqual(['dana', 'olivia', 'tom']);
    expect([...projectPeopleOf(projects, 'priya')].sort()).toEqual(['tom']);
    expect([...projectPeopleOf(projects, 'nobody')]).toEqual([]);
  });

  it('the owner always may; Messages off: nobody; everyone: anybody; else only people of my projects', () => {
    const people = projectPeopleOf(projects, 'sam');
    expect(mayMessage({ isOwner: true, on: false, anyone: false, projectPeople: null }, 'priya')).toBe('yes');
    expect(mayMessage({ isOwner: false, on: false, anyone: true, projectPeople: null }, 'dana')).toBe('no');
    expect(mayMessage({ isOwner: false, on: true, anyone: true, projectPeople: null }, 'priya')).toBe('yes');
    expect(mayMessage({ isOwner: false, on: true, anyone: false, projectPeople: people }, 'dana')).toBe('yes');
    expect(mayMessage({ isOwner: false, on: true, anyone: false, projectPeople: people }, 'priya')).toBe('no');
    // The projects are still being read.
    expect(mayMessage({ isOwner: false, on: true, anyone: false, projectPeople: null }, 'priya')).toBe('checking');
  });
});

describe('somebody whose Messages is off', () => {
  it('gets no messages from anybody, the owner too', () => {
    const closedPeople = new Set(['priya']);
    expect(mayMessage({ isOwner: true, on: true, anyone: true, projectPeople: null, closedPeople }, 'priya')).toBe('off');
    expect(mayMessage({ isOwner: false, on: true, anyone: true, projectPeople: null, closedPeople }, 'priya')).toBe('off');
    expect(mayMessage({ isOwner: false, on: true, anyone: true, projectPeople: null, closedPeople }, 'dana')).toBe('yes');
  });
});
