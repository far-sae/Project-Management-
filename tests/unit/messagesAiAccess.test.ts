// The owner chooses, for one person on Team -> Pages, whether they have the
// Messages button and whom they may write to, and the AI: the AI page and the
// Ask AI button inside projects. A member and an admin have all of it until
// the owner closes something; a viewer messages only people of their projects
// and has no AI until the owner gives it.
import { describe, expect, it } from 'vitest';
import {
  ACCESS_PARTS, PART_SECTIONS, VIEWER_PARTS, closedParts, partOpenFor, partsOf, sectionOf,
} from '@/lib/memberAccess';
import { mayMessage, projectPeopleOf } from '@/lib/messageAccess';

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

  it('AI is one group: the AI page and Ask AI inside projects', () => {
    expect(sectionOf('ai')?.label).toBe('AI');
    expect(partsOf('ai').map((p) => [p.key, p.label])).toEqual([
      ['action_ai', 'AI page (chat with agents)'],
      ['project_ai', 'Ask AI inside projects'],
    ]);
    // Not in the other groups any more.
    expect(partsOf('actions').some((p) => p.key === 'action_ai')).toBe(false);
    expect(partsOf('project').some((p) => p.key === 'project_ai')).toBe(false);
    expect(ACCESS_PARTS.filter((p) => p.key === 'action_ai' || p.key === 'project_ai')).toHaveLength(2);
    expect(PART_SECTIONS.find((s) => s.id === 'ai')?.group).toBe('Work');
  });

  it('a viewer is shown Messages, whom they can message and the AI page, and not Ask AI', () => {
    expect(VIEWER_PARTS).toEqual(['messages', 'messages_anyone', 'action_ai']);
  });
});

describe('who has what before the owner chooses', () => {
  it('a member and an admin: Messages to everyone, the AI page and Ask AI', () => {
    for (const role of ['member', 'admin'] as const) {
      expect(partOpenFor({}, 'messages', role)).toBe(true);
      expect(partOpenFor({}, 'messages_anyone', role)).toBe(true);
      expect(partOpenFor({}, 'action_ai', role)).toBe(true);
      expect(partOpenFor({}, 'project_ai', role)).toBe(true);
    }
  });

  it('a viewer: Messages, only to people in their projects, and no AI', () => {
    expect(partOpenFor({}, 'messages', 'viewer')).toBe(true);
    expect(partOpenFor({}, 'messages_anyone', 'viewer')).toBe(false);
    expect(partOpenFor({}, 'action_ai', 'viewer')).toBe(false);
    expect(partOpenFor({}, 'project_ai', 'viewer')).toBe(false);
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
    expect(closedParts({}, 'viewer')).toEqual({ messages_anyone: 'off', action_ai: 'off', project_ai: 'off' });
    expect(closedParts({ action_ai: 'use', messages: 'off' }, 'viewer')).toEqual({ messages: 'off', messages_anyone: 'off', project_ai: 'off' });
    expect(closedParts({ messages_anyone: 'off' })).toEqual({ messages_anyone: 'off' });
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
