// @vitest-environment node
// A notification that is not about a task (a clock-out to approve, a time to
// fix) carries the page it is about, and the bell and the inbox open that
// page. Only a page of this app is ever opened: never an address somewhere else.
import { describe, expect, it } from 'vitest';
import { appLinkOf, notificationTarget } from '@/lib/notificationLink';

describe('appLinkOf', () => {
  it('keeps a page of this app', () => {
    expect(appLinkOf('/hr?tab=attendance')).toBe('/hr?tab=attendance');
    expect(appLinkOf('/hr')).toBe('/hr');
  });

  it('drops anything that could leave the app, and anything that is not a path', () => {
    for (const bad of ['https://example.com', '//example.com/x', '/\\example.com', 'javascript:alert(1)', 'hr', '', null, undefined, 7, `/${'a'.repeat(400)}`, '/hr\n/x']) {
      expect(appLinkOf(bad)).toBeUndefined();
    }
  });
});

describe('notificationTarget', () => {
  it('a task opens on its project, a project opens the project', () => {
    expect(notificationTarget({ projectId: 'p1', taskId: 't 1' })).toBe('/project/p1?taskId=t%201');
    expect(notificationTarget({ projectId: 'p1' })).toBe('/project/p1');
  });

  it('a notification with a page of its own opens that page', () => {
    expect(notificationTarget({ link: '/hr?tab=attendance' })).toBe('/hr?tab=attendance');
    // The task comes first when both are there.
    expect(notificationTarget({ projectId: 'p1', taskId: 't1', link: '/hr' })).toBe('/project/p1?taskId=t1');
  });

  it('is null when there is nothing to open', () => {
    expect(notificationTarget({})).toBeNull();
    expect(notificationTarget({ link: 'https://example.com' })).toBeNull();
  });
});
