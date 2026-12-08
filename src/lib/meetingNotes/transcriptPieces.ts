// A recorded meeting is written down in parts.
//
// OpenAI takes one file of at most 25 MB, so one long recording used to fail
// or be cut. The recorder now makes a new, complete file about every ten
// minutes (pieceRecorder.ts). Each part is sent on its own, one after the
// other, and the texts are joined with the time each part starts at. A part
// that fails is tried again; if it still fails, the transcript says so
// ("[part missing 20:00–30:00]") instead of leaving a silent hole.

/** How long one part of a recording is. At 32 kbps that is about 2.4 MB. */
export const PIECE_SECONDS = 600;

/** One part of a recording: a complete audio file and where it sits in the meeting. */
export interface RecordedPiece {
  index: number;
  /** Seconds from the start of the recording. */
  startSec: number;
  endSec: number;
  blob: Blob;
}

/** What came back for one part: its text, or null when it could not be written. */
export interface PieceText {
  index: number;
  startSec: number;
  endSec: number;
  text: string | null;
}

const two = (n: number): string => String(n).padStart(2, '0');

/** A time in the recording: "0:00", "20:00", "1:02:05". */
export function clock(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}

/** The line put where a part could not be written. */
export const missingLine = (startSec: number, endSec: number): string => `[part missing ${clock(startSec)}–${clock(endSec)}]`;

/** The texts in recording order, each under the time it starts at. A part with no speech is left out. */
export function joinPieceTexts(parts: PieceText[]): string {
  return [...parts]
    .sort((a, b) => a.index - b.index)
    .map((p) => {
      if (p.text === null) return missingLine(p.startSec, p.endSec);
      const text = p.text.trim();
      return text ? `[${clock(p.startSec)}]\n${text}` : '';
    })
    .filter(Boolean)
    .join('\n\n');
}

export interface TranscribeOutcome {
  transcript: string;
  /** How many parts could not be written. */
  missing: number;
  total: number;
  /** The first error, for the message on screen when every part failed. */
  firstError: unknown;
}

export interface TranscribeOptions {
  /** Tries for one part, the first included. */
  attempts?: number;
  /** Told as each part starts: "3 of 7". */
  onProgress?: (done: number, total: number) => void;
  /** The pause before trying again. */
  wait?: (ms: number) => Promise<void>;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** An error that will not go away by trying again (the daily limit, signed out). */
const isFinal = (err: unknown): boolean => Boolean(err && typeof err === 'object' && (err as { final?: unknown }).final === true);

/**
 * Sends the parts one by one, in recording order, and joins the texts.
 * Never throws: a part that cannot be written is marked missing.
 */
export async function transcribeInOrder(
  pieces: RecordedPiece[],
  send: (piece: RecordedPiece) => Promise<string>,
  options: TranscribeOptions = {},
): Promise<TranscribeOutcome> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const wait = options.wait ?? pause;
  const ordered = [...pieces].sort((a, b) => a.index - b.index);
  const results: PieceText[] = [];
  let firstError: unknown = null;
  let stopped = false;

  for (let n = 0; n < ordered.length; n += 1) {
    const p = ordered[n];
    let text: string | null = null;
    if (!stopped) {
      options.onProgress?.(n + 1, ordered.length);
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
          text = await send(p);
          break;
        } catch (err) {
          firstError ??= err;
          if (isFinal(err)) {
            stopped = true;
            break;
          }
          if (attempt < attempts) await wait(1500 * attempt);
        }
      }
    }
    results.push({ index: p.index, startSec: p.startSec, endSec: p.endSec, text });
  }

  return {
    transcript: joinPieceTexts(results),
    missing: results.filter((r) => r.text === null).length,
    total: ordered.length,
    firstError,
  };
}
