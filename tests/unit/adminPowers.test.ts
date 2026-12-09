// Who may run the team (src/lib/adminPowers.ts): the owner and every Org admin,
// with the things the owner keeps.
import { describe, expect, it } from 'vitest';
import {
  canAddProjectLock, canChangeProjectLock, canOpenPlan, canPlacePerson, canResetProjectLock, canSeeCreditUse, canDeleteProject, canDeleteWorkspaceWithData, canEditProject, canMovePersonBetweenProjects,
  canMoveProject, canPlacePeopleInWorkspaces, canRemoveFromOrganization, orgRoleChoices,
} from '@/lib/adminPowers';

const OWNER = { userId: 'olivia', isOwner: true, isAdmin: true };
const ADMIN = { userId: 'priya', isOwner: false, isAdmin: true }; // Priya Nair
const MEMBER = { userId: 'sam', isOwner: false, isAdmin: false };
const tomsProject = { ownerId: 'tom' };
const samsProject = { ownerId: 'sam' };

describe('projects', () => {
  it('an Org admin edits, moves and deletes a project somebody else made', () => {
    expect(canEditProject(ADMIN, tomsProject)).toBe(true);
    expect(canMoveProject(ADMIN, tomsProject)).toBe(true);
    expect(canDeleteProject(ADMIN, tomsProject, true)).toBe(true);
  });

  it('not when the owner closed Delete for them', () => {
    expect(canDeleteProject(ADMIN, tomsProject, false)).toBe(false);
    expect(canDeleteProject(OWNER, tomsProject, true)).toBe(true);
  });

  // Dana is an admin of Tom's project only; Sam is an ordinary member of it.
  const DANA = { userId: 'dana', isOwner: false, isAdmin: false };
  const people = [{ userId: 'dana', role: 'admin' }, { userId: 'sam', role: 'member' }];
  const open = { ownerId: 'tom', members: people, hasLockPin: false };
  const locked = { ownerId: 'tom', members: people, hasLockPin: true };

  it('a PIN is put on a project by the person who made it, a project admin, an Org admin or the owner', () => {
    expect(canAddProjectLock({ userId: 'tom', isOwner: false, isAdmin: false }, open)).toBe(true);
    expect(canAddProjectLock(DANA, open)).toBe(true);
    expect(canAddProjectLock(ADMIN, open)).toBe(true);
    expect(canAddProjectLock(OWNER, open)).toBe(true);
    expect(canAddProjectLock(MEMBER, open)).toBe(false);
    expect(canAddProjectLock({ userId: null, isOwner: false, isAdmin: false }, open)).toBe(false);
  });

  it('a PIN that is set is changed or taken off by an Org admin, the owner or the person who made the project: not by a project admin', () => {
    expect(canResetProjectLock(ADMIN, locked)).toBe(true);
    expect(canResetProjectLock(OWNER, locked)).toBe(true);
    expect(canResetProjectLock({ userId: 'tom', isOwner: false, isAdmin: false }, locked)).toBe(true);
    expect(canResetProjectLock(DANA, locked)).toBe(false);
    expect(canResetProjectLock(MEMBER, locked)).toBe(false);
  });

  it('the lock controls follow the project as it is now', () => {
    expect(canChangeProjectLock(DANA, open)).toBe(true);
    expect(canChangeProjectLock(DANA, locked)).toBe(false);
    expect(canChangeProjectLock(ADMIN, locked)).toBe(true);
    expect(canChangeProjectLock(MEMBER, open)).toBe(false);
    expect(canChangeProjectLock(MEMBER, samsProject)).toBe(true);
  });

  it('a member runs only the projects they made', () => {
    expect(canEditProject(MEMBER, tomsProject)).toBe(false);
    expect(canMoveProject(MEMBER, tomsProject)).toBe(false);
    expect(canEditProject(MEMBER, samsProject)).toBe(true);
  });
});

describe('the plan', () => {
  it('the Subscription page, the plan and buying credits are the owner alone', () => {
    expect(canOpenPlan(OWNER)).toBe(true);
    expect(canOpenPlan(ADMIN)).toBe(false);
    expect(canOpenPlan(MEMBER)).toBe(false);
  });

  it('an Org admin reads where the credits went (of their workspace), and buys nothing', () => {
    expect(canSeeCreditUse(OWNER)).toBe(true);
    expect(canSeeCreditUse(ADMIN)).toBe(true);
    expect(canSeeCreditUse(MEMBER)).toBe(false);
  });
});

describe('who is in which workspace', () => {
  it('the owner places anybody; an Org admin places everybody but an Org admin, themself too', () => {
    expect(canPlacePerson(OWNER, { userId: 'priya', role: 'admin' })).toBe(true);
    expect(canPlacePerson(OWNER, { userId: 'sam', role: 'member' })).toBe(true);
    expect(canPlacePerson(ADMIN, { userId: 'sam', role: 'member' })).toBe(true);
    expect(canPlacePerson(ADMIN, { userId: 'dana', role: 'viewer' })).toBe(true);
    expect(canPlacePerson(ADMIN, { userId: 'tom', role: 'admin' })).toBe(false);
    expect(canPlacePerson(ADMIN, { userId: 'priya', role: 'admin' })).toBe(false);
    expect(canPlacePerson(MEMBER, { userId: 'dana', role: 'member' })).toBe(false);
  });
});

describe('people and workspaces', () => {
  it('an Org admin moves people between projects and between workspaces', () => {
    expect(canMovePersonBetweenProjects(ADMIN, false)).toBe(true);
    expect(canPlacePeopleInWorkspaces(ADMIN)).toBe(true);
    expect(canMovePersonBetweenProjects(MEMBER, false)).toBe(false);
    expect(canMovePersonBetweenProjects(MEMBER, true)).toBe(true);
    expect(canPlacePeopleInWorkspaces(MEMBER)).toBe(false);
  });

  it('only the owner deletes a workspace with everything in it', () => {
    expect(canDeleteWorkspaceWithData(ADMIN)).toBe(false);
    expect(canDeleteWorkspaceWithData(OWNER)).toBe(true);
  });

  it('an Org admin gives member or viewer, never Org admin, and leaves Org admins alone', () => {
    expect(orgRoleChoices(ADMIN, { userId: 'sam', role: 'member' }, 'olivia')).toEqual(['member', 'viewer']);
    expect(orgRoleChoices(ADMIN, { userId: 'dana', role: 'viewer' }, 'olivia')).toEqual(['member', 'viewer']);
    expect(orgRoleChoices(ADMIN, { userId: 'tom', role: 'admin' }, 'olivia')).toBeNull();
    expect(orgRoleChoices(ADMIN, { userId: 'olivia', role: 'owner' }, 'olivia')).toBeNull();
    expect(orgRoleChoices(ADMIN, { userId: 'priya', role: 'admin' }, 'olivia')).toBeNull();
  });

  it('the owner gives all three; a member none', () => {
    expect(orgRoleChoices(OWNER, { userId: 'tom', role: 'admin' }, 'olivia')).toEqual(['admin', 'member', 'viewer']);
    expect(orgRoleChoices(MEMBER, { userId: 'dana', role: 'member' }, 'olivia')).toBeNull();
  });

  it('an Org admin takes a member out of the organisation, not an Org admin or the owner', () => {
    expect(canRemoveFromOrganization(ADMIN, { userId: 'sam', role: 'member' }, 'olivia')).toBe(true);
    expect(canRemoveFromOrganization(ADMIN, { userId: 'tom', role: 'admin' }, 'olivia')).toBe(false);
    expect(canRemoveFromOrganization(ADMIN, { userId: 'olivia', role: 'owner' }, 'olivia')).toBe(false);
    expect(canRemoveFromOrganization(OWNER, { userId: 'tom', role: 'admin' }, 'olivia')).toBe(true);
    expect(canRemoveFromOrganization(MEMBER, { userId: 'dana', role: 'member' }, 'olivia')).toBe(false);
  });
});
