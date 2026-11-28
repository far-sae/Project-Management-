// One link to a project's meeting, for the team. Whoever is on the project
// opens it, the project page shows, and the check before joining opens: no
// ringing, and nobody is let in who could not open the project anyway (the
// link is the project's own address with "a meeting is asked for" on it).
//
// A guest link (for somebody outside the organisation) is another thing: it
// is signed, runs out, and the guest waits to be let in. See guestApi.ts.
import type { CallContext } from '@/services/webrtc/types';

const ID = /^[A-Za-z0-9-]{1,64}$/;

/** The link for the meeting of a call, or null when the call is not a project's or a task's meeting. */
export function teamMeetingLink(context: CallContext | null | undefined, origin: string): string | null {
  if (!context || context.type !== 'project' || !ID.test(context.targetId)) return null;
  const task = context.taskId && ID.test(context.taskId) ? `&task=${context.taskId}` : '';
  return `${origin.replace(/\/+$/, '')}/project/${context.targetId}?meeting=1${task}`;
}

/** Whether an address asks for a meeting, and for which task's (null: the project's own). */
export function meetingAsked(params: URLSearchParams): { taskId: string | null } | null {
  if (params.get('meeting') !== '1') return null;
  const task = params.get('task');
  return { taskId: task && ID.test(task) ? task : null };
}
