/**
 * Where a notification leads. One about a task opens the task on its project;
 * one about something else (a clock-out to approve, a time to fix) carries the
 * page it is about in `link`. Only a page of this app is ever opened.
 */

const MAX_LINK = 300;

/** The link when it is a path inside this app ("/hr?tab=attendance"); undefined for anything else. */
export function appLinkOf(link: unknown): string | undefined {
  if (typeof link !== 'string' || link.length < 2 || link.length > MAX_LINK) return undefined;
  // "//host" and "/\host" are other sites to a browser.
  if (!link.startsWith('/') || link.startsWith('//') || link.includes('\\')) return undefined;
  // Letters a path of this app is made of, and nothing else (no spaces, no line ends).
  if (!/^[!-~]+$/.test(link)) return undefined;
  return link;
}

/** The page to open for a notification, or null when it has none. */
export function notificationTarget(n: { projectId?: string | null; taskId?: string | null; link?: string | null }): string | null {
  if (n.taskId && n.projectId) return `/project/${n.projectId}?taskId=${encodeURIComponent(n.taskId)}`;
  if (n.projectId) return `/project/${n.projectId}`;
  return appLinkOf(n.link) ?? null;
}
