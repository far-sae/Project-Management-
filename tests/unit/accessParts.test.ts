// The parts of a page (its tabs and windows) that the owner can close for one
// person: which there are, which path belongs to which, and what is open.
import { describe, expect, it } from 'vitest';
import { ACCESS_PARTS, ACCESS_PAGES, PART_SECTIONS, isAccessKey, isOptIn, partForPath, partOpen, partOpenFor, partsOf } from '@/lib/memberAccess';

describe('the parts of a page', () => {
  it('are the tabs and windows of CRM, Email, HR and Social media, each with a key the database takes', () => {
    expect(partsOf('crm').filter((p) => !p.sub).map((p) => p.label)).toEqual([
      'Overview', 'Leads', 'Inbox', 'Companies', 'Deals', 'Agreements', 'Invoices', 'Accounts', 'Follow-ups', 'Automation', 'Activity', 'Reports', 'Tags', 'Settings', 'Find leads',
      'Buyer groups and lookalikes (AI)',
    ]);
    // Booking was a part of the CRM; it is a page of its own now (tests/unit/bookingAccess.test.ts).
    expect(ACCESS_PARTS.map((p) => p.key)).not.toContain('crm_booking');
    expect(partsOf('email').map((p) => p.label)).toEqual(['Prospects', 'Groups', 'Templates', 'Campaigns', 'Sequences', 'Tasks', 'Inbox', 'Accounts', 'Suppression', 'Settings']);
    expect(partsOf('hr').map((p) => p.label)).toEqual(['Overview', 'People', 'Attendance', 'Leave', 'Time tracking', 'Payroll', 'Payroll tax and filing', 'Expenses', 'Income', 'Documents']);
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
    expect(partForPath('/crm/booking')).toBeNull();
    expect(partForPath('/calendar')).toBeNull();
  });

  it('are open unless they were closed for the person', () => {
    expect(partOpen(undefined, 'crm_invoices')).toBe(true);
    expect(partOpen({ crm: 'use' }, 'crm_invoices')).toBe(true);
    expect(partOpen({ crm: 'use', crm_invoices: 'off' }, 'crm_invoices')).toBe(false);
    expect(partOpen({ crm_invoices: 'use' }, 'crm_invoices')).toBe(true);
  });

  it('the AI lead finding is given to a member; payroll tax is given to everybody but the owner', () => {
    // Buyer groups and lookalikes spend credits: a member and a viewer get them only when given; an admin has them until closed.
    expect(isOptIn('crm_buyer_groups', 'member')).toBe(true);
    expect(isOptIn('crm_buyer_groups', 'viewer')).toBe(true);
    expect(isOptIn('crm_buyer_groups', 'admin')).toBe(false);
    expect(partOpenFor(undefined, 'crm_buyer_groups', 'member')).toBe(false);
    expect(partOpenFor({ crm_buyer_groups: 'use' }, 'crm_buyer_groups', 'member')).toBe(true);
    expect(partOpenFor(undefined, 'crm_buyer_groups', 'admin')).toBe(true);
    // The tax numbers of the business: nobody but the owner has them until they are given, an admin included.
    for (const role of ['member', 'viewer', 'admin'] as const) {
      expect(isOptIn('hr_payroll_tax', role)).toBe(true);
      expect(partOpenFor(undefined, 'hr_payroll_tax', role)).toBe(false);
      expect(partOpenFor({ hr_payroll_tax: 'use' }, 'hr_payroll_tax', role)).toBe(true);
    }
  });
});
