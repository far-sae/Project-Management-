// One link to a project's meeting, for the team: whoever is on the project
// opens it and joins, without being rung.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { meetingAsked, teamMeetingLink } from '@/lib/meetingLink';

const h = vi.hoisted(() => ({ startMeeting: vi.fn(), status: 'idle', toast: { message: vi.fn() } }));
vi.mock('@/hooks/useCall', () => ({ useCall: () => ({ state: { status: h.status }, actions: { startMeeting: h.startMeeting } }) }));
vi.mock('sonner', () => ({ toast: h.toast }));

import { MeetingLinkOpener } from '@/components/calling/MeetingLinkOpener';

const ORIGIN = 'https://taskcalendar.co.uk';
const P = '0a000000-0000-4000-8000-000000000001';
const T = '0b000000-0000-4000-8000-000000000002';

describe('the link to a meeting', () => {
  it('leads to the project, and says a meeting is asked for', () => {
    expect(teamMeetingLink({ type: 'project', targetId: P, label: 'Harbour Dental website' }, ORIGIN)).toBe(`${ORIGIN}/project/${P}?meeting=1`);
  });

  it('names the task when the meeting is a task’s own', () => {
    expect(teamMeetingLink({ type: 'project', targetId: P, label: 'x', taskId: T }, ORIGIN)).toBe(`${ORIGIN}/project/${P}?meeting=1&task=${T}`);
  });

  it('is not made for a 1:1 call, a meeting with a lead, no call at all, or an id that is not one', () => {
    expect(teamMeetingLink({ type: 'dm', targetId: 'u2', label: 'x' }, ORIGIN)).toBeNull();
    expect(teamMeetingLink({ type: 'meeting', targetId: 'm1', label: 'x', roomName: 'crm:a:b' }, ORIGIN)).toBeNull();
    expect(teamMeetingLink(null, ORIGIN)).toBeNull();
    expect(teamMeetingLink({ type: 'project', targetId: 'p1/../../x', label: 'x' }, ORIGIN)).toBeNull();
    expect(teamMeetingLink({ type: 'project', targetId: P, label: 'x', taskId: 'a b' }, ORIGIN)).toBe(`${ORIGIN}/project/${P}?meeting=1`);
  });

  it('is read back from an address', () => {
    expect(meetingAsked(new URLSearchParams('meeting=1'))).toEqual({ taskId: null });
    expect(meetingAsked(new URLSearchParams(`meeting=1&task=${T}`))).toEqual({ taskId: T });
    expect(meetingAsked(new URLSearchParams('task=abc'))).toBeNull();
    expect(meetingAsked(new URLSearchParams('meeting=0'))).toBeNull();
    // A task that is not an id is left out; the project's meeting is still asked for.
    expect(meetingAsked(new URLSearchParams('meeting=1&task=<script>'))).toEqual({ taskId: null });
  });
});

describe('opening the link', () => {
  const Where: React.FC = () => { const at = useLocation(); return <div data-testid="where">{at.pathname}{at.search}</div>; };
  const open = (search: string, canCall = true) => render(
    <MemoryRouter initialEntries={[`/project/${P}${search}`]}>
      <Routes>
        <Route path="/project/:projectId" element={<><MeetingLinkOpener projectId={P} projectName="Harbour Dental website" canCall={canCall} /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );

  beforeEach(() => { h.startMeeting.mockReset(); h.toast.message.mockReset(); h.status = 'idle'; });
  afterEach(cleanup);

  it('asks to join the project’s meeting once, and takes the request out of the address', async () => {
    open('?meeting=1&view=board');
    await waitFor(() => expect(h.startMeeting).toHaveBeenCalledTimes(1));
    // Without a third argument: the check of camera and microphone comes first.
    expect(h.startMeeting).toHaveBeenCalledWith({ type: 'project', targetId: P, label: 'Harbour Dental website' }, 'video');
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/project/${P}?view=board`));
  });

  it('asks to join the task’s own meeting when the link names a task', async () => {
    open(`?meeting=1&task=${T}`);
    await waitFor(() => expect(h.startMeeting).toHaveBeenCalledWith({ type: 'project', targetId: P, label: 'Harbour Dental website', taskId: T }, 'video'));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/project/${P}`));
  });

  it('does nothing on a project page that was opened without the link', async () => {
    open('?view=board');
    await new Promise((r) => setTimeout(r, 20));
    expect(h.startMeeting).not.toHaveBeenCalled();
    expect(screen.getByTestId('where').textContent).toBe(`/project/${P}?view=board`);
  });

  it('does not join a second call on top of one that is on, and says so', async () => {
    h.status = 'connected';
    open('?meeting=1');
    await waitFor(() => expect(h.toast.message).toHaveBeenCalledWith('You are already in a call. End it first to join this meeting.'));
    expect(h.startMeeting).not.toHaveBeenCalled();
  });

  it('tells somebody who can only look that they cannot join', async () => {
    open('?meeting=1', false);
    await waitFor(() => expect(h.toast.message).toHaveBeenCalledWith('View-only members cannot join meetings.'));
    expect(h.startMeeting).not.toHaveBeenCalled();
  });
});
