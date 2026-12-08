// Meeting notes as a PDF, made in the browser with pdf-lib (the same library
// as payslips): the title, when it was, how long, who took part, a short
// summary, the key points and decisions, the action items (who, what, by
// when) and the full transcript at the end.
//
// buildMeetingNotesDocument says what goes on the pages; meetingNotesPdf
// draws it. The first is what the tests read.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

/** The AI's notes, as the person edited them. */
export interface MeetingNotesContent {
  summary: string;
  decisions: string[];
  actionItems: Array<{ title: string; owner?: string; dueDate?: string | null }>;
  openQuestions: string[];
}

export interface MeetingNotesInput {
  title: string;
  /** ISO time the recording started. */
  startedAt: string | null;
  durationSec: number;
  participants: string[];
  /** Null when no AI notes were made: the PDF is then the transcript. */
  notes: MeetingNotesContent | null;
  transcript: string;
}

export interface MeetingNotesSection {
  heading: string;
  lines: string[];
}

export interface MeetingNotesDocument {
  title: string;
  details: Array<[string, string]>;
  sections: MeetingNotesSection[];
}

/** The box drawn in front of an action item. */
export const TODO_MARK = '☐';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type Parts = { weekday: string; day: string; month: string; year: string; hour: string; minute: string };

function partsOf(date: Date, timeZone?: string): Parts {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const out: Record<string, string> = {};
  for (const p of f.formatToParts(date)) out[p.type] = p.value;
  return { weekday: out.weekday ?? '', day: out.day ?? '', month: out.month ?? '', year: out.year ?? '', hour: out.hour === '24' ? '00' : out.hour ?? '', minute: out.minute ?? '' };
}

const validDate = (iso: string | null | undefined): Date | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** "Tue 8 Dec 2026, 14:30". */
export function meetingWhen(iso: string | null, timeZone?: string): string {
  const d = validDate(iso);
  if (!d) return '';
  const p = partsOf(d, timeZone);
  return `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute}`;
}

/** "1 h 2 min", "45 min", "under 1 min". */
export function meetingLength(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const minutes = Math.floor(s / 60);
  if (minutes < 1) return 'under 1 min';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** A due date as people read it: "11 Dec 2026". Words the AI used ("next week") stay as they are. */
export function dueWords(due: string | null | undefined): string {
  const t = (due ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return t;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : t;
}

/** One line for an action item: what, who, by when. */
export function actionLine(item: { title: string; owner?: string; dueDate?: string | null }): string {
  const parts = [`${TODO_MARK} ${item.title.trim()}`];
  if (item.owner?.trim()) parts.push(`Who: ${item.owner.trim()}`);
  const by = dueWords(item.dueDate);
  if (by) parts.push(`By: ${by}`);
  return parts.join(' — ');
}

const uniqueNames = (names: string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out;
};

/** What goes on the pages, in order. */
export function buildMeetingNotesDocument(input: MeetingNotesInput, options: { timeZone?: string } = {}): MeetingNotesDocument {
  const title = input.title.trim() || 'Meeting';
  const details: Array<[string, string]> = [];
  const when = meetingWhen(input.startedAt, options.timeZone);
  if (when) details.push(['Date', when]);
  details.push(['Length', meetingLength(input.durationSec)]);
  const people = uniqueNames(input.participants);
  if (people.length) details.push(['Who took part', people.join(', ')]);

  const sections: MeetingNotesSection[] = [];
  const notes = input.notes;
  if (!notes) {
    sections.push({ heading: 'Summary', lines: ['No summary was made for this meeting. The full transcript is below.'] });
  } else {
    if (notes.summary.trim()) sections.push({ heading: 'Summary', lines: notes.summary.trim().split(/\n+/).map((l) => l.trim()).filter(Boolean) });
    const points = notes.decisions.map((d) => d.trim()).filter(Boolean);
    if (points.length) sections.push({ heading: 'Key points and decisions', lines: points.map((p) => `• ${p}`) });
    const actions = notes.actionItems.filter((a) => a.title.trim());
    if (actions.length) sections.push({ heading: 'Action items', lines: actions.map(actionLine) });
    const questions = notes.openQuestions.map((q) => q.trim()).filter(Boolean);
    if (questions.length) sections.push({ heading: 'Open questions', lines: questions.map((q) => `• ${q}`) });
    if (!sections.length) sections.push({ heading: 'Summary', lines: ['No summary was made for this meeting. The full transcript is below.'] });
  }
  const transcript = input.transcript.replace(/\r\n/g, '\n').trim();
  sections.push({ heading: 'Full transcript', lines: transcript ? transcript.split('\n') : ['There is no transcript for this meeting.'] });

  return { title, details, sections };
}

/** "Meeting notes – Website launch – 2026-12-08.pdf". */
export function meetingNotesFileName(title: string, startedAt: string | null, options: { now?: Date; timeZone?: string } = {}): string {
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).trim() || 'Meeting';
  const d = validDate(startedAt) ?? options.now ?? new Date();
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: options.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return `Meeting notes – ${clean} – ${f.format(d)}.pdf`;
}

// ── Drawing ──────────────────────────────────────────────────────────────

const W = 595.28;
const H = 841.89;
const L = 56;
const R = W - 56;
const TOP = H - 64;
const BOTTOM = 64;
const ink = rgb(0.11, 0.13, 0.16);
const muted = rgb(0.42, 0.45, 0.5);
const pale = rgb(0.95, 0.96, 0.98);

/** Splits one line into lines that fit the width, breaking a too-long word if it must. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  if (!text) return [''];
  const out: string[] = [];
  let line = '';
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) out.push(line);
    if (fits(word)) {
      line = word;
      continue;
    }
    let piece = '';
    for (const ch of Array.from(word)) {
      if (fits(piece + ch)) piece += ch;
      else {
        out.push(piece);
        piece = ch;
      }
    }
    line = piece;
  }
  out.push(line);
  return out;
}

export async function meetingNotesPdf(input: MeetingNotesInput, options: { timeZone?: string } = {}): Promise<Uint8Array> {
  const doc = buildMeetingNotesDocument(input, options);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Meeting notes – ${doc.title}`);
  pdf.setProducer('TaskCalendar');
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const b = await pdf.embedFont(StandardFonts.HelveticaBold);
  // The standard PDF font draws Western letters only; any other letter becomes "?" instead of failing.
  const known = new Set(f.getCharacterSet());
  const safe = (s: string): string => Array.from(s).map((c) => (known.has(c.codePointAt(0)!) ? c : '?')).join('');

  let page: PDFPage = pdf.addPage([W, H]);
  let y = TOP;
  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = TOP;
  };
  const room = (needed: number) => {
    if (y - needed < BOTTOM) newPage();
  };
  const write = (s: string, x: number, size: number, face: PDFFont, color = ink) => {
    page.drawText(s, { x, y, size, font: face, color });
  };

  // Title and details.
  for (const row of wrap(safe(doc.title), b, 20, R - L)) {
    room(26);
    write(row, L, 20, b);
    y -= 26;
  }
  write('Meeting notes', L, 10, f, muted);
  y -= 24;
  for (const [label, value] of doc.details) {
    const rows = wrap(safe(value), f, 10, R - L - 100);
    room(rows.length * 14);
    write(label, L, 9, b, muted);
    for (const row of rows) {
      write(row, L + 100, 10, f);
      y -= 14;
    }
    y -= 2;
  }
  y -= 12;

  for (const section of doc.sections) {
    const transcript = section.heading === 'Full transcript';
    const size = transcript ? 9 : 10.5;
    const lead = transcript ? 12.5 : 15;
    room(26 + lead * 2);
    page.drawRectangle({ x: L, y: y - 7, width: R - L, height: 22, color: pale });
    write(section.heading, L + 8, 11, b);
    y -= 30;
    for (const raw of section.lines) {
      const todo = raw.startsWith(`${TODO_MARK} `);
      const text = safe(todo ? raw.slice(2) : raw);
      // Time marks and missing parts in the transcript stand out a little.
      const mark = transcript && /^\[[^\]]+\]$/.test(raw.trim());
      const indent = todo ? 16 : 0;
      const rows = wrap(text, mark ? b : f, size, R - L - 8 - indent);
      if (!raw.trim()) {
        y -= lead / 2;
        continue;
      }
      rows.forEach((row, n) => {
        room(lead);
        if (todo && n === 0) {
          page.drawRectangle({ x: L + 8, y: y - 1, width: 9, height: 9, borderColor: ink, borderWidth: 0.8 });
        }
        write(row, L + 8 + indent, size, mark ? b : f, mark ? muted : ink);
        y -= lead;
      });
      if (!transcript) y -= 3;
    }
    y -= 14;
  }

  const pages = pdf.getPages();
  pages.forEach((p, n) => {
    p.drawText(safe(`${doc.title} · page ${n + 1} of ${pages.length}`), { x: L, y: 32, size: 8, font: f, color: muted });
  });
  return pdf.save();
}

/** Makes the PDF and hands it to the browser as a download. */
export async function downloadMeetingNotesPdf(input: MeetingNotesInput): Promise<void> {
  const bytes = await meetingNotesPdf(input);
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = meetingNotesFileName(input.title, input.startedAt);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
