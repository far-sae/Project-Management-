// Email page: the lists that keep growing are shown a page at a time. Groups and
// templates have pages only; the suppression list also has a day to choose
// (the day an address was added).
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { EmailGroup, EmailSuppression, EmailTemplate } from '@/lib/email/types';

const h = vi.hoisted(() => ({
  listGroups: vi.fn(), listProspects: vi.fn(), listTemplates: vi.fn(), listCampaigns: vi.fn(), listSuppressions: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/components/email/CategoryToGroupDialog', () => ({ CategoryToGroupDialog: () => null }));
vi.mock('@/components/email/RichTextEditor', () => ({ RichTextEditor: () => null }));
vi.mock('@/services/supabase/emailAudience', () => ({
  listGroups: h.listGroups, saveGroup: vi.fn(), deleteGroup: vi.fn(), listProspects: h.listProspects,
  listTemplates: h.listTemplates, saveTemplate: vi.fn(), deleteTemplate: vi.fn(),
}));
vi.mock('@/services/supabase/email', () => ({
  listCampaigns: h.listCampaigns, listSuppressions: h.listSuppressions, addSuppression: vi.fn(), removeSuppression: vi.fn(),
}));

import { GroupsTab } from '@/components/email/GroupsTab';
import { TemplatesTab } from '@/components/email/TemplatesTab';
import { SuppressionTab } from '@/components/email/SuppressionTab';

const two = (i: number) => String(i + 1).padStart(2, '0');
const group = (i: number): EmailGroup => ({
  id: `g${i}`, organizationId: 'o', workspaceId: 'w', name: `Group ${two(i)}`, angle: 'Lead with the studio work',
  createdAt: new Date('2026-11-01T12:00:00Z'), updatedAt: new Date('2026-11-01T12:00:00Z'),
});
const template = (i: number): EmailTemplate => ({
  id: `t${i}`, organizationId: 'o', workspaceId: 'w', createdBy: 'u1', name: `Template ${two(i)}`, subject: 'Hello', bodyHtml: '<p>Hi</p>',
  createdAt: new Date('2026-11-01T12:00:00Z'), updatedAt: new Date('2026-11-01T12:00:00Z'),
});
// Newest first, one a day at noon: 30 December down to 1 December.
const suppressed = (i: number): EmailSuppression => ({
  id: `s${i}`, organizationId: 'o', email: `person${two(i)}@northwind.example`, reason: 'unsubscribed',
  createdAt: new Date(2026, 11, 30 - i, 12, 0),
});

beforeEach(() => {
  for (const fn of [h.listGroups, h.listProspects, h.listTemplates, h.listCampaigns, h.listSuppressions]) fn.mockReset();
  h.listProspects.mockResolvedValue([]);
  h.listCampaigns.mockResolvedValue([]);
});
afterEach(cleanup);

const names = (pattern: RegExp) => screen.queryAllByText(pattern).map((el) => el.textContent);

describe('the groups', () => {
  it('are shown ten at a time, with no day to choose', async () => {
    h.listGroups.mockResolvedValue(Array.from({ length: 12 }, (_, i) => group(i)));
    render(<GroupsTab orgId="o" workspaceId="w" />);
    await screen.findByText('Group 01');
    expect(names(/^Group \d\d$/)).toHaveLength(10);
    expect(screen.queryByLabelText('Show a day')).toBeNull();
    const pages = screen.getByRole('navigation', { name: 'Pages of groups' });
    expect(within(pages).getByText('Page 1 of 2')).toBeTruthy();
    fireEvent.click(within(pages).getByRole('button', { name: /Next/ }));
    expect(names(/^Group \d\d$/)).toEqual(['Group 11', 'Group 12']);
  });
});

describe('the templates', () => {
  it('are shown ten at a time, with no day to choose', async () => {
    h.listTemplates.mockResolvedValue(Array.from({ length: 12 }, (_, i) => template(i)));
    render(<TemplatesTab orgId="o" workspaceId="w" onUseTemplate={() => undefined} />);
    await screen.findByText('Template 01');
    expect(names(/^Template \d\d$/)).toHaveLength(10);
    expect(screen.queryByLabelText('Show a day')).toBeNull();
    // Still counted over all of them, not only the page on screen.
    expect(screen.getByText(/12 templates have never been used/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Pages of templates' })).getByRole('button', { name: /Next/ }));
    expect(names(/^Template \d\d$/)).toEqual(['Template 11', 'Template 12']);
  });
});

describe('the suppression list', () => {
  const show = async () => {
    h.listSuppressions.mockResolvedValue(Array.from({ length: 30 }, (_, i) => suppressed(i)));
    render(<SuppressionTab orgId="o" isAdmin />);
    await screen.findByText('person01@northwind.example');
  };
  const addresses = () => names(/@northwind\.example$/);

  it('is shown 25 at a time, newest first', async () => {
    await show();
    expect(addresses()).toHaveLength(25);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Pages of addresses' })).getByRole('button', { name: /Next/ }));
    expect(addresses()).toEqual(['person26@northwind.example', 'person27@northwind.example', 'person28@northwind.example', 'person29@northwind.example', 'person30@northwind.example']);
  });

  it('shows only the addresses added on the day chosen', async () => {
    await show();
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-12-03' } });
    // 3 December is the 28th row (30 - 27).
    expect(addresses()).toEqual(['person28@northwind.example']);
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-11-03' } });
    expect(screen.getByText('No address was added on 3 Nov 2026.')).toBeTruthy();
  });

  it('pages what the search finds', async () => {
    await show();
    fireEvent.change(screen.getByPlaceholderText('Search suppressed addresses'), { target: { value: 'person0' } });
    expect(addresses()).toHaveLength(9);
    expect(screen.queryByRole('navigation', { name: 'Pages of addresses' })).toBeNull();
  });
});
