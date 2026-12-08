import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  buildMeetingNotesDocument,
  meetingNotesFileName,
  meetingNotesPdf,
  type MeetingNotesInput,
} from '@/lib/meetingNotes/meetingNotesPdf';

const input: MeetingNotesInput = {
  title: 'Website launch',
  startedAt: '2026-12-08T14:30:00.000Z',
  durationSec: 3725,
  participants: ['Sam', 'Dana', 'Priya Nair', 'Sam'],
  notes: {
    summary: 'The team agreed the launch plan.',
    decisions: ['Launch on 15 December', 'Keep the old site for a week'],
    actionItems: [
      { title: 'Send the final plan', owner: 'Tom Okafor', dueDate: '2026-12-11' },
      { title: 'Book the photographer', owner: '', dueDate: null },
      { title: '   ', owner: 'Nobody', dueDate: null },
    ],
    openQuestions: ['Who writes the press note?'],
  },
  transcript: '[0:00]\nSam: Hello everyone.\n\n[part missing 10:00–20:00]\n\n[20:00]\nDana: Let us launch.',
};

describe('buildMeetingNotesDocument', () => {
  const doc = buildMeetingNotesDocument(input, { timeZone: 'UTC' });
  const section = (heading: string) => doc.sections.find((s) => s.heading === heading);

  it('has the title, the date and time, who took part and the length', () => {
    expect(doc.title).toBe('Website launch');
    expect(doc.details).toEqual([
      ['Date', 'Tue 8 Dec 2026, 14:30'],
      ['Length', '1 h 2 min'],
      ['Who took part', 'Sam, Dana, Priya Nair'],
    ]);
  });

  it('has the summary, the key points and the action items: who, what, by when', () => {
    expect(doc.sections.map((s) => s.heading)).toEqual([
      'Summary',
      'Key points and decisions',
      'Action items',
      'Open questions',
      'Full transcript',
    ]);
    expect(section('Summary')!.lines).toEqual(['The team agreed the launch plan.']);
    expect(section('Key points and decisions')!.lines).toEqual(['• Launch on 15 December', '• Keep the old site for a week']);
    expect(section('Action items')!.lines).toEqual([
      '☐ Send the final plan — Who: Tom Okafor — By: 11 Dec 2026',
      '☐ Book the photographer',
    ]);
  });

  it('ends with the full transcript, missing parts and all', () => {
    const last = doc.sections[doc.sections.length - 1];
    expect(last.heading).toBe('Full transcript');
    expect(last.lines.join('\n')).toBe(input.transcript);
    expect(last.lines).toContain('[part missing 10:00–20:00]');
  });

  it('without AI notes it is the transcript, with a line saying there is no summary', () => {
    const plain = buildMeetingNotesDocument({ ...input, notes: null }, { timeZone: 'UTC' });
    expect(plain.sections.map((s) => s.heading)).toEqual(['Summary', 'Full transcript']);
    expect(plain.sections[0].lines[0]).toMatch(/no summary/i);
  });

  it('keeps a by-when the AI wrote in words, and leaves out empty parts', () => {
    const d = buildMeetingNotesDocument({
      ...input,
      participants: [],
      durationSec: 45,
      notes: { summary: '', decisions: [], actionItems: [{ title: 'Call Dana', owner: 'Sam', dueDate: 'next week' }], openQuestions: [] },
    }, { timeZone: 'UTC' });
    expect(d.details).toEqual([['Date', 'Tue 8 Dec 2026, 14:30'], ['Length', 'under 1 min']]);
    expect(d.sections.map((s) => s.heading)).toEqual(['Action items', 'Full transcript']);
    expect(d.sections[0].lines).toEqual(['☐ Call Dana — Who: Sam — By: next week']);
  });
});

describe('meetingNotesFileName', () => {
  it('reads "Meeting notes – title – date"', () => {
    expect(meetingNotesFileName('Website launch', '2026-12-08T14:30:00.000Z', { timeZone: 'UTC' })).toBe('Meeting notes – Website launch – 2026-12-08.pdf');
  });

  it('takes out letters a file name cannot have', () => {
    expect(meetingNotesFileName('Plan: Q1/Q2 "final"?', '2026-12-08T09:00:00Z', { timeZone: 'UTC' })).toBe('Meeting notes – Plan Q1 Q2 final – 2026-12-08.pdf');
    expect(meetingNotesFileName('   ', null, { now: new Date('2026-01-02T10:00:00Z'), timeZone: 'UTC' })).toBe('Meeting notes – Meeting – 2026-01-02.pdf');
  });
});

describe('meetingNotesPdf', () => {
  it('makes a real PDF, with more pages for a long transcript', async () => {
    const shortBytes = await meetingNotesPdf(input, { timeZone: 'UTC' });
    expect(new TextDecoder().decode(shortBytes.slice(0, 5))).toBe('%PDF-');
    const shortDoc = await PDFDocument.load(shortBytes);
    expect(shortDoc.getTitle()).toBe('Meeting notes – Website launch');

    const long = Array.from({ length: 400 }, (_, i) => `Speaker ${i % 3}: this is line ${i} of a very long meeting about plans, budgets and dates.`).join('\n');
    const longDoc = await PDFDocument.load(await meetingNotesPdf({ ...input, transcript: long }, { timeZone: 'UTC' }));
    expect(longDoc.getPageCount()).toBeGreaterThan(shortDoc.getPageCount() + 3);
  });

  it('does not fail on letters the standard font cannot draw', async () => {
    const bytes = await meetingNotesPdf({ ...input, title: 'Réunion 会议 🚀', transcript: 'Ça va? 你好' }, { timeZone: 'UTC' });
    expect(bytes.length).toBeGreaterThan(500);
  });
});
