import type { ReminderType } from '../../api/_reminders/shared/types';

/**
 * The reminders the server sends (a CRM follow-up, the morning summary, a
 * lead who answered, deals going cold…) are in ReminderType: one list for the
 * server, the app and the email (api/_reminders/shared/types.ts).
 */
export type NotificationType =
  | ReminderType
  | 'task_created'
  | 'task_assigned'
  | 'task_updated'
  | 'task_completed'
  | 'comment_mention'
  | 'project_invite'
  | 'subscription_renewed'
  | 'task_reminder' // due date reminder — task is due within the next N hours (automation)
  | 'task_overdue' // due date already passed and task isn't done (automation)
  | 'comment_added' // new comment on a task you're assigned to
  | 'project_chat_message'; // project rail chat (not @mention-only)

export interface AppNotification {
  notificationId: string;
  userId: string; // recipient
  type: NotificationType;
  title: string;
  body: string;
  /** Task/project context for navigation */
  taskId?: string;
  projectId?: string;
  /** Who triggered (e.g. who assigned) */
  actorUserId?: string;
  actorDisplayName?: string;
  /** A page of this app the notification is about ("/hr?tab=attendance"), when it is not about a task. */
  link?: string;
  /** The workspace it belongs to, when it is about a lead, a deal or a call. Absent when it belongs to none. */
  workspaceId?: string | null;
  read: boolean;
  createdAt: Date;
}

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  taskId?: string;
  projectId?: string;
  actorUserId?: string;
  actorDisplayName?: string;
}

/** Outcome of attempting to insert an in-app notification (preference skip vs RLS vs success). */
export type CreateNotificationResult =
  | { status: 'ok'; notification: AppNotification }
  | { status: 'filtered' }
  | { status: 'rls' };
