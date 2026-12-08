// Meeting notes as they are kept, so the PDF can be downloaded again later:
//   - a project or task call: a card in the project chat (`_kind: 'meeting_notes'`);
//   - a meeting with a lead: crm_meetings.call_notes (migration 259).
// Both hold the same shape. What is read back is checked field by field.
import type { MeetingNotesContent, MeetingNotesInput } from './meetingNotesPdf';

export interface SavedMeetingNotes {
  title: string;
  startedAt: string | null;
  durationSec: number;
  participants: string[];
  notes: MeetingNotesContent | null;
  transcript: string;
  savedAt: string;
}

/** The kind of a project-chat card that holds meeting notes. */
export const MEETING_NOTES_CARD = 'meeting_notes';

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const strings = (v: unknown, max: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, max)) : [];

function readNotes(v: unknown): MeetingNotesContent | null {
  if (!v || typeof v !== 'object') return null;
  const n = v as Record<string, unknown>;
  const actionItems = Array.isArray(n.actionItems)
    ? n.actionItems
        .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object')
        .map((a) => ({
          title: str(a.title, 300),
          owner: str(a.owner, 120),
          dueDate: typeof a.dueDate === 'string' ? a.dueDate.slice(0, 40) : null,
        }))
        .filter((a) => a.title.trim())
    : [];
  return {
    summary: str(n.summary, 5000),
    decisions: strings(n.decisions, 1000),
    actionItems,
    openQuestions: strings(n.openQuestions, 1000),
  };
}

/** Saved notes read back, or null when the value is not saved notes. */
export function parseSavedMeetingNotes(value: unknown): SavedMeetingNotes | null {
  let v = value;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const transcript = str(o.transcript, 2_000_000);
  const notes = readNotes(o.notes);
  if (!transcript.trim() && !notes) return null;
  const duration = typeof o.durationSec === 'number' && Number.isFinite(o.durationSec) && o.durationSec > 0 ? Math.round(o.durationSec) : 0;
  return {
    title: str(o.title, 200).trim() || 'Meeting',
    startedAt: typeof o.startedAt === 'string' && !Number.isNaN(new Date(o.startedAt).getTime()) ? o.startedAt : null,
    durationSec: duration,
    participants: strings(o.participants, 120).filter((p) => p.trim()).slice(0, 100),
    notes,
    transcript,
    savedAt: typeof o.savedAt === 'string' ? o.savedAt : '',
  };
}

/** A project-chat message that holds meeting notes, read back; null for any other message. */
export function parseMeetingNotesCard(body: string): SavedMeetingNotes | null {
  if (!body || !body.startsWith('{') || !body.includes(`"_kind":"${MEETING_NOTES_CARD}"`)) return null;
  try {
    const o = JSON.parse(body) as Record<string, unknown>;
    return o._kind === MEETING_NOTES_CARD ? parseSavedMeetingNotes(o) : null;
  } catch {
    return null;
  }
}

/** The body of the project-chat card. */
export const meetingNotesCardBody = (saved: SavedMeetingNotes): string => JSON.stringify({ _kind: MEETING_NOTES_CARD, ...saved });

export const toPdfInput = (saved: SavedMeetingNotes): MeetingNotesInput => ({
  title: saved.title,
  startedAt: saved.startedAt,
  durationSec: saved.durationSec,
  participants: saved.participants,
  notes: saved.notes,
  transcript: saved.transcript,
});
