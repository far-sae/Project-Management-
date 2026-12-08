import { describe, expect, it } from 'vitest';
import {
  meetingNotesCardBody,
  parseMeetingNotesCard,
  parseSavedMeetingNotes,
  toPdfInput,
  type SavedMeetingNotes,
} from '@/lib/meetingNotes/savedNotes';

const saved: SavedMeetingNotes = {
  title: 'Weekly plan',
  startedAt: '2026-12-08T10:00:00.000Z',
  durationSec: 1830,
  participants: ['Sam', 'Dana'],
  notes: {
    summary: 'We agreed the plan.',
    decisions: ['Ship on Friday'],
    actionItems: [{ title: 'Write the email', owner: 'Priya Nair', dueDate: '2026-12-10' }],
    openQuestions: [],
  },
  transcript: '[0:00]\nSam: hello',
  savedAt: '2026-12-08T11:00:00.000Z',
};

describe('saved meeting notes', () => {
  it('a project-chat card keeps everything needed for the PDF later', () => {
    const body = meetingNotesCardBody(saved);
    const back = parseMeetingNotesCard(body);
    expect(back).toEqual(saved);
    expect(toPdfInput(back!)).toEqual({
      title: 'Weekly plan', startedAt: saved.startedAt, durationSec: 1830, participants: ['Sam', 'Dana'], notes: saved.notes, transcript: saved.transcript,
    });
  });

  it('other chat messages are not meeting notes', () => {
    expect(parseMeetingNotesCard('hello')).toBeNull();
    expect(parseMeetingNotesCard('{"_kind":"call_recording","url":"x"}')).toBeNull();
    expect(parseMeetingNotesCard('{"_kind":"meeting_notes", broken')).toBeNull();
  });

  it('reads stored values carefully', () => {
    expect(parseSavedMeetingNotes(null)).toBeNull();
    expect(parseSavedMeetingNotes({ title: 'x' })).toBeNull();
    const odd = parseSavedMeetingNotes({
      title: 42, startedAt: 'yesterday', durationSec: -5, participants: ['Tom Okafor', 7, ' '],
      notes: { summary: 'ok', decisions: 'no', actionItems: [{ title: '' }, { title: 'Call', dueDate: 3 }, null] },
      transcript: 'text',
    });
    expect(odd).toEqual({
      title: 'Meeting', startedAt: null, durationSec: 0, participants: ['Tom Okafor'],
      notes: { summary: 'ok', decisions: [], actionItems: [{ title: 'Call', owner: '', dueDate: null }], openQuestions: [] },
      transcript: 'text', savedAt: '',
    });
    expect(parseSavedMeetingNotes(JSON.stringify(saved))).toEqual(saved);
  });
});
