// The things the owner can switch off for one person on top of the pages:
// parts of the lead, company and deal pages, risky actions, Settings tabs and
// inviting people, and the views of a project. And the rows now apply to an
// admin too: only the owner is never limited.
import { describe, expect, it } from 'vitest';
import {
  ACCESS_PARTS, PART_SECTIONS, closedParts, isAccessKey, pagesFor, partForTab, partOpen, partsOf, sectionOf,
} from '@/lib/memberAccess';
import { resolvePagePermissions } from '@/lib/pagePermissions';

const labels = (home: Parameters<typeof partsOf>[0]) => partsOf(home).map((p) => p.label);

describe('the new parts', () => {
  it('on a lead, company or deal page sit under the CRM, with a heading of their own', () => {
    const record = partsOf('crm').filter((p) => p.sub);
    expect(record.map((p) => [p.key, p.label])).toEqual([
      ['crm_lead_calls', 'Call button'],
      ['crm_lead_email', 'Email button'],
      ['crm_lead_meetings', 'Meetings'],
      ['crm_lead_accounts', 'Accounts tab'],
      ['crm_lead_agreements', 'Agreements'],
      ['crm_lead_invoices', 'Invoices'],
      ['crm_lead_notes', 'Notes'],
    ]);
    expect(new Set(record.map((p) => p.sub))).toEqual(new Set(['On a lead, company or deal page']));
  });

  it('the risky actions are a group of their own', () => {
    expect(partsOf('actions').map((p) => [p.key, p.label])).toEqual([
      ['action_delete', 'Delete'],
      ['action_export', 'Export and download'],
      ['action_record_payment', 'Record payment'],
      ['action_send_invoice', 'Send invoice or receipt'],
      ['action_send_agreement', 'Send agreement'],
      ['action_buy_number', 'Buy phone number'],
    ]);
  });

  it('every Settings tab, and inviting people', () => {
    expect(labels('settings')).toEqual([
      'Profile', 'Appearance', 'Notifications', 'Security', 'Plan and credits', 'Capacity', 'Organization', 'Audit log', 'Two-factor',
      'Connectors (Claude, ChatGPT, Slack)', 'Contact us', 'Invite people',
    ]);
    expect(partForTab('settings', 'connectors')).toBe('settings_connectors');
    expect(partForTab('settings', 'support')).toBe('settings_support');
    expect(partForTab('settings', 'audit-log')).toBe('settings_audit_log');
    expect(partForTab('settings', 'subscription')).toBe('settings_subscription');
    expect(isAccessKey('team_invite')).toBe(true);
  });

  it('the views and windows of a project', () => {
    expect(partsOf('project').map((p) => p.key)).toEqual([
      'project_board', 'project_list', 'project_timeline', 'project_mindmap', 'project_done',
      'project_chat', 'project_team', 'project_feed', 'project_calls', 'project_clock',
    ]);
  });

  it('have keys the database takes, each once, and every group has a heading', () => {
    for (const part of ACCESS_PARTS) {
      expect(part.key).toMatch(/^[a-z][a-z_]{1,29}$/);
      expect(isAccessKey(part.key)).toBe(true);
    }
    expect(new Set(ACCESS_PARTS.map((p) => p.key)).size).toBe(ACCESS_PARTS.length);
    expect(PART_SECTIONS.map((s) => s.id)).toEqual(['project', 'messages', 'ai', 'settings', 'actions']);
    expect(sectionOf('actions')?.label).toBe('Actions');
  });

  it('are open unless a row says off, and are kept as closed rows', () => {
    expect(partOpen({}, 'action_delete')).toBe(true);
    expect(partOpen({ action_delete: 'off' }, 'action_delete')).toBe(false);
    expect(closedParts({ action_delete: 'off', project_chat: 'off', crm: 'use' }, 'admin')).toEqual({ action_delete: 'off', project_chat: 'off', hr_payroll_tax: 'off' });
    // For a member the AI and every agent are closed until somebody gives them.
    const member = closedParts({ action_delete: 'off', project_chat: 'off', crm: 'use' });
    expect(Object.keys(member).sort()).toEqual(
      ['action_ai', 'action_delete', 'ai_email', 'ai_hr', 'ai_money', 'ai_projects', 'ai_reports', 'ai_sales', 'ai_social', 'crm_buyer_groups', 'hr_payroll_tax', 'project_chat'],
    );
    expect(closedParts({ action_ai: 'use', ai_sales: 'use' }).ai_sales).toBeUndefined();
  });
});

describe('an admin', () => {
  it('starts the Pages window with every page on but HR: an admin has everything until the owner closes something', () => {
    const pages = pagesFor(undefined, { admin: true });
    // HR is the owner's (254): an admin has it only when the owner gives it.
    const { hr, ...others } = pages;
    expect(hr).toBe('off');
    expect(Object.values(others).every((level) => level !== 'off')).toBe(true);
    expect(pagesFor({ crm: 'off' }, { admin: true }).crm).toBe('off');
    expect(pagesFor({}, { admin: true }).reports).not.toBe('off');
  });

  it('loses a page the owner closed, and keeps every other page', () => {
    const p = resolvePagePermissions({ isOwner: false, builtinRole: 'admin', customRole: null, access: { crm: 'off', reports: 'use' } });
    expect(p.crm).toBe('none');
    expect(p.reports).toBe('edit');
    expect(p.social).toBe('edit');
    expect(p.team).toBe('edit');
    expect(resolvePagePermissions({ isOwner: false, builtinRole: 'admin', customRole: null }).crm).toBe('edit');
  });

  it('the owner never loses anything, whatever a row says', () => {
    const p = resolvePagePermissions({ isOwner: true, builtinRole: 'owner', customRole: null, access: { crm: 'off' } });
    expect(p.crm).toBe('edit');
  });
});
