// Sits on the project page. When the page was opened by a meeting link
// (lib/meetingLink.ts) it asks to join that meeting, once, and takes the
// request out of the address, so a reload or the Back button does not ask
// again. Joining goes through the check of camera and microphone first.
import React, { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useCall } from '@/hooks/useCall';
import { meetingAsked } from '@/lib/meetingLink';

interface Props {
  projectId: string;
  projectName: string;
  /** False for somebody who can only look (a viewer): they do not join calls. */
  canCall: boolean;
}

export const MeetingLinkOpener: React.FC<Props> = ({ projectId, projectName, canCall }) => {
  const [params, setParams] = useSearchParams();
  const { state, actions } = useCall();
  const asked = meetingAsked(params);
  const wanted = asked ? `${projectId}:${asked.taskId ?? ''}` : null;
  /** The request that was already answered: the effect runs again when the address changes. */
  const answered = useRef<string | null>(null);

  useEffect(() => {
    if (!asked || !wanted || answered.current === wanted) return;
    answered.current = wanted;
    setParams((before) => {
      const next = new URLSearchParams(before);
      next.delete('meeting');
      next.delete('task');
      return next;
    }, { replace: true });
    if (!canCall) {
      toast.message('View-only members cannot join meetings.');
      return;
    }
    if (state.status !== 'idle') {
      toast.message('You are already in a call. End it first to join this meeting.');
      return;
    }
    void actions.startMeeting(
      { type: 'project', targetId: projectId, label: projectName, ...(asked.taskId ? { taskId: asked.taskId } : {}) },
      'video',
    );
  }, [asked, wanted, canCall, state.status, actions, projectId, projectName, setParams]);

  return null;
};

export default MeetingLinkOpener;
