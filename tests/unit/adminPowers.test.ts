// Who may run the team (src/lib/adminPowers.ts): the owner and every Org admin,
// with the things the owner keeps.
import { describe, expect, it } from 'vitest';
import {
  canChangeProjectLock, canDeleteProject, canDeleteWorkspaceWithData, canEditProject, canMovePersonBetweenProjects,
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

  it('the lock and PIN stay with the person who made the project', () => {
    expect(canChangeProjectLock(ADMIN, tomsProject)).toBe(false);
    expect(canChangeProjectLock(OWNER, tomsProject)).toBe(false);
    expect(canChangeProjectLock(MEMBER, samsProject)).toBe(true);
  });

  it('a member runs only the projects they made', () => {
    expect(canEditProject(MEMBER, tomsProject)).toBe(false);
    expect(canMoveProject(MEMBER, tomsProject)).toBe(false);
    expect(canEditProject(MEMBER, samsProject)).toBe(true);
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
