import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  summarize: vi.fn(),
  download: vi.fn(async () => undefined),
}));

vi.mock('@/services/ai', () => ({
  isAIEnabled: () => true,
  summarizeMeetingTranscript: h.summarize,
}));
vi.mock('@/lib/meetingNotes/meetingNotesPdf', () => ({ downloadMeetingNotesPdf: h.download }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() }) }));

import { MeetingNotesReviewModal } from '@/components/calling/MeetingNotesReviewModal';
import type { MeetingRecording } from '@/hooks/useMeetingRecorder';

const recording: MeetingRecording = {
  audioBlob: null,
  startedAt: '2026-12-08T10:00:00.000Z',
  durationSec: 4200,
  transcript: '[0:00]\nSam: Tom Okafor sends the plan by Friday.',
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('MeetingNotesReviewModal', () => {
  it('says how far the transcript is, part by part', () => {
    render(
      <MeetingNotesReviewModal open onOpenChange={vi.fn()} recording={recording} userId="u1" transcribing progress={{ done: 3, total: 7 }} />,
    );
    expect(screen.getByRole('status').textContent).toBe('Writing the transcript… 3 of 7');
  });

  it('says when parts are missing', () => {
    render(<MeetingNotesReviewModal open onOpenChange={vi.fn()} recording={recording} userId="u1" missingParts={2} />);
    expect(screen.getByText(/2 parts of the recording could not be written/)).toBeTruthy();
  });

  it('makes notes, lets the action items be changed, then downloads and saves what is on screen', async () => {
    h.summarize.mockResolvedValue({
      summary: 'Plan agreed.',
      decisions: ['Ship on Friday'],
      actionItems: [{ title: 'Send the plan', owner: 'Tom', dueDate: '2026-12-11' }],
      openQuestions: [],
    });
    const onSave = vi.fn(async () => undefined);
    render(
      <MeetingNotesReviewModal
        open onOpenChange={vi.fn()} recording={recording} userId="u1" meetingLabel="Launch"
        participants={['Sam', 'Dana']} onSave={onSave} saveLabel="Save to project chat"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Make notes with AI' }));
    await screen.findByLabelText('Action 1: who');
    expect(h.summarize).toHaveBeenCalledWith('u1', recording.transcript, { meetingDay: '2026-12-08' });

    fireEvent.change(screen.getByLabelText('Action 1: who'), { target: { value: 'Tom Okafor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add action item' }));
    fireEvent.change(screen.getByLabelText('Action 2: what'), { target: { value: 'Book the room' } });

    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(h.download).toHaveBeenCalledTimes(1));
    const pdf = (h.download.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(pdf).toMatchObject({
      title: 'Launch',
      participants: ['Sam', 'Dana'],
      transcript: recording.transcript,
      notes: {
        summary: 'Plan agreed.',
        decisions: ['Ship on Friday'],
        actionItems: [
          { title: 'Send the plan', owner: 'Tom Okafor', dueDate: '2026-12-11' },
          { title: 'Book the room', owner: '', dueDate: null },
        ],
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save to project chat' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect((onSave.mock.calls[0] as unknown as [{ notes: { actionItems: unknown[] } }])[0].notes.actionItems).toHaveLength(2);
  });

  it('saves notes not saved yet when the window is closed', async () => {
    h.summarize.mockResolvedValue({ summary: 'x', decisions: [], actionItems: [], openQuestions: [] });
    const onSave = vi.fn(async () => undefined);
    const onOpenChange = vi.fn();
    render(<MeetingNotesReviewModal open onOpenChange={onOpenChange} recording={recording} userId="u1" onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Make notes with AI' }));
    await screen.findByLabelText('Summary');
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('a one-to-one call has nowhere to save: download only', () => {
    render(<MeetingNotesReviewModal open onOpenChange={vi.fn()} recording={recording} userId="u1" />);
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeTruthy();
  });
});
