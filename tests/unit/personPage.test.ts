// Opening or closing one page for one person (the AI page's "give Dana the CRM
// page"): the same rows the owner's own window on the Team page writes. A
// member keeps a row for every page; an admin keeps a row only for what is
// closed, and HR the other way round (theirs only when given).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  loadOrgAccess: vi.fn(), saveMemberPages: vi.fn(), saveAdminPages: vi.fn(),
}));
vi.mock('@/services/supabase/memberAccess', () => ({
  loadOrgAccess: h.loadOrgAccess, saveMemberPages: h.saveMemberPages, saveAdminPages: h.saveAdminPages,
}));

import { PAGES_NOT_READY_MESSAGE, setPersonPage } from '@/services/supabase/personPage';

const ORG = 'org-north';
const DANA = 'u-dana';
const OWNER = 'u-sam';

beforeEach(() => {
  for (const f of [h.loadOrgAccess, h.saveMemberPages, h.saveAdminPages]) f.mockReset();
  h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: {} });
  h.saveMemberPages.mockResolvedValue(undefined);
  h.saveAdminPages.mockResolvedValue(undefined);
});

describe('one page for a member', () => {
  it('opens a page and keeps every other page as the member has it today', async () => {
    await setPersonPage(ORG, { userId: DANA, role: 'member' }, 'crm', true, OWNER);
    expect(h.saveMemberPages).toHaveBeenCalledTimes(1);
    const [org, user, pages, by] = h.saveMemberPages.mock.calls[0];
    expect([org, user, by]).toEqual([ORG, DANA, OWNER]);
    expect(pages.crm).toBe('use');
    // A member with nothing chosen has the standard pages on and the rest off: that is written as it is.
    expect(pages.workload).toBe('use');
    expect(pages.email).toBe('off');
    expect(pages.hr).toBe('off');
    expect(h.saveAdminPages).not.toHaveBeenCalled();
  });

  it('closes a page, and leaves what was given before as it was', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { [DANA]: { crm: 'manage', email: 'use', workload: 'off' } } });
    await setPersonPage(ORG, { userId: DANA, role: 'member' }, 'email', false, OWNER);
    const pages = h.saveMemberPages.mock.calls[0][2];
    expect(pages).toMatchObject({ email: 'off', crm: 'manage', workload: 'off' });
  });

  it('does not lower a page that is open with more than "use"', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { [DANA]: { crm: 'manage' } } });
    await setPersonPage(ORG, { userId: DANA, role: 'member' }, 'crm', true, OWNER);
    expect(h.saveMemberPages.mock.calls[0][2].crm).toBe('manage');
  });
});

describe('one page for an Org admin', () => {
  it('closes a page with a row that says off, and opens it by taking that row away', async () => {
    await setPersonPage(ORG, { userId: DANA, role: 'admin' }, 'calls', false, OWNER);
    expect(h.saveAdminPages).toHaveBeenLastCalledWith(ORG, DANA, ['calls'], [], OWNER);
    await setPersonPage(ORG, { userId: DANA, role: 'admin' }, 'calls', true, OWNER);
    expect(h.saveAdminPages).toHaveBeenLastCalledWith(ORG, DANA, [], ['calls'], OWNER);
    expect(h.saveMemberPages).not.toHaveBeenCalled();
  });

  it('has HR the other way round: given with a row, taken away by removing it', async () => {
    await setPersonPage(ORG, { userId: DANA, role: 'admin' }, 'hr', true, OWNER);
    expect(h.saveAdminPages).toHaveBeenLastCalledWith(ORG, DANA, [], [], OWNER, { hr: 'use' });
    await setPersonPage(ORG, { userId: DANA, role: 'admin' }, 'hr', false, OWNER);
    expect(h.saveAdminPages).toHaveBeenLastCalledWith(ORG, DANA, [], ['hr'], OWNER);
  });

  it('keeps all of HR for an admin who had all of it', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: true, byUser: { [DANA]: { hr: 'manage' } } });
    await setPersonPage(ORG, { userId: DANA, role: 'admin' }, 'hr', true, OWNER);
    expect(h.saveAdminPages).toHaveBeenLastCalledWith(ORG, DANA, [], [], OWNER, { hr: 'manage' });
  });
});

describe('when it cannot be done', () => {
  it('says so in plain words while pages for one person cannot be kept yet, and writes nothing', async () => {
    h.loadOrgAccess.mockResolvedValue({ ready: false, byUser: {} });
    await expect(setPersonPage(ORG, { userId: DANA, role: 'member' }, 'crm', true, OWNER)).rejects.toThrow(PAGES_NOT_READY_MESSAGE);
    expect(h.saveMemberPages).not.toHaveBeenCalled();
    expect(PAGES_NOT_READY_MESSAGE).not.toMatch(/sql|supabase|migration/i);
  });

  it('refuses a page that is not one of the pages', async () => {
    await expect(setPersonPage(ORG, { userId: DANA, role: 'member' }, 'billing' as never, true, OWNER)).rejects.toThrow('That is not one of the pages.');
    expect(h.loadOrgAccess).not.toHaveBeenCalled();
  });
});
