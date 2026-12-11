// The parts of a page (its tabs and windows) that the owner can close for one
// person: which there are, which path belongs to which, and what is open.
import { describe, expect, it } from 'vitest';
import { ACCESS_PARTS, ACCESS_PAGES, PART_SECTIONS, isAccessKey, partForPath, partOpen, partsOf } from '@/lib/memberAccess';

describe('the parts of a page', () => {
  it('are the tabs and windows of CRM, Email, HR and Social media, each with a key the database takes', () => {
    expect(partsOf('crm').filter((p) => !p.sub).map((p) => p.label)).toEqual([
      'Overview', 'Leads', 'Inbox', 'Companies', 'Deals', 'Agreements', 'Invoices', 'Accounts', 'Follow-ups', 'Automation', 'Activity', 'Reports', 'Tags', 'Settings', 'Find leads',
    ]);
    expect(partsOf('email').map((p) => p.label)).toEqual(['Prospects', 'Groups', 'Templates', 'Campaigns', 'Sequences', 'Tasks', 'Inbox', 'Accounts', 'Suppression', 'Settings']);
    expect(partsOf('hr').map((p) => p.label)).toEqual(['Overview', 'People', 'Attendance', 'Leave', 'Time tracking', 'Payroll', 'Expenses', 'Income', 'Documents']);
    expect(partsOf('social').map((p) => p.label)).toEqual(['Posts', 'Calendar', 'Accounts', 'Analytics', 'Autopilot', 'AI Studio']);
    for (const part of ACCESS_PARTS) {
      expect(part.key).toMatch(/^[a-z][a-z_]{1,29}$/);
      expect(ACCESS_PAGES.some((p) => p.area === part.area) || PART_SECTIONS.some((s) => s.id === part.area)).toBe(true);
    }
    expect(new Set(ACCESS_PARTS.map((p) => p.key)).size).toBe(ACCESS_PARTS.length);
  });

  it('are known by their key, as the pages are', () => {
    expect(isAccessKey('crm')).toBe(true);
    expect(isAccessKey('crm_invoices')).toBe(true);
    expect(isAccessKey('crm_nothing')).toBe(false);
  });

  it('are found from the address, the longest match first', () => {
    expect(partForPath('/crm/invoices/42')).toBe('crm_invoices');
    expect(partForPath('/crm/accounts-overview')).toBe('crm_invoices');
    expect(partForPath('/crm/accounts')).toBe('crm_accounts');
    expect(partForPath('/crm/templates')).toBe('crm_agreements');
    expect(partForPath('/find-leads')).toBe('crm_find_leads');
    expect(partForPath('/crm/contacts/7')).toBe('crm_leads');
    expect(partForPath('/calendar')).toBeNull();
  });

  it('are open unless they were closed for the person', () => {
    expect(partOpen(undefined, 'crm_invoices')).toBe(true);
    expect(partOpen({ crm: 'use' }, 'crm_invoices')).toBe(true);
    expect(partOpen({ crm: 'use', crm_invoices: 'off' }, 'crm_invoices')).toBe(false);
    expect(partOpen({ crm_invoices: 'use' }, 'crm_invoices')).toBe(true);
  });
});
