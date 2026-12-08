// Records a meeting in parts of about ten minutes.
//
// A WebM file cannot be cut in the middle: only its start has the header that
// makes it playable. So instead of cutting, a new recorder is started on the
// same sound every ten minutes and the old one is stopped properly. Each part
// is a complete file that can be written down on its own.
import { PIECE_SECONDS, type RecordedPiece } from './transcriptPieces';

/** What is used of the browser's MediaRecorder. */
export interface RecorderLike {
  state: string;
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}

export interface PieceRecorderOptions {
  /** Makes a new recorder on the meeting's sound. */
  create: () => RecorderLike;
  pieceSeconds?: number;
  now?: () => number;
}

export class PieceRecorder {
  private readonly create: () => RecorderLike;
  private readonly pieceMs: number;
  private readonly now: () => number;
  private startedMs = 0;
  private current: { rec: RecorderLike; index: number; startSec: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly pending: Array<Promise<void>> = [];
  private readonly pieces: RecordedPiece[] = [];
  /** When each part was stopped, in seconds from the start. */
  private readonly ends = new Map<number, number>();
  private stopping: Promise<RecordedPiece[]> | null = null;
  /** True when a new part could not be started: the parts before it are kept. */
  failed = false;

  constructor(options: PieceRecorderOptions) {
    this.create = options.create;
    this.pieceMs = Math.max(1, options.pieceSeconds ?? PIECE_SECONDS) * 1000;
    this.now = options.now ?? (() => Date.now());
  }

  /** Starts the first part. Throws when the first recorder cannot start. */
  start(): void {
    this.startedMs = this.now();
    this.begin(0);
  }

  private seconds(): number {
    return Math.round((this.now() - this.startedMs) / 1000);
  }

  private begin(index: number): void {
    const rec = this.create();
    const chunks: Blob[] = [];
    const startSec = index === 0 ? 0 : this.seconds();
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    rec.start(1000);
    this.current = { rec, index, startSec };
    // Listen for the end only once it is running; the end time is set when it is stopped.
    this.pending.push(
      new Promise<void>((resolve) => {
        rec.onstop = () => {
          const endSec = this.ends.get(index) ?? this.seconds();
          const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
          if (blob.size > 0) this.pieces.push({ index, startSec, endSec, blob });
          resolve();
        };
      }),
    );
    this.timer = setTimeout(() => this.rotate(), this.pieceMs);
  }

  private finish(part: { rec: RecorderLike; index: number }): void {
    this.ends.set(part.index, this.seconds());
    try {
      if (part.rec.state !== 'inactive') part.rec.stop();
      else part.rec.onstop?.();
    } catch {
      part.rec.onstop?.();
    }
  }

  private rotate(): void {
    const old = this.current;
    if (!old || this.stopping) return;
    // The next part starts straight away so no word falls between two parts.
    try {
      this.begin(old.index + 1);
    } catch {
      // The parts made so far are kept; this one runs on until the meeting stops.
      this.failed = true;
      this.current = old;
      return;
    }
    this.finish(old);
  }

  /** Stops the last part and gives every part, in recording order. */
  stop(): Promise<RecordedPiece[]> {
    if (this.stopping) return this.stopping;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const last = this.current;
    this.current = null;
    if (last) this.finish(last);
    this.stopping = Promise.all(this.pending).then(() => [...this.pieces].sort((a, b) => a.index - b.index));
    return this.stopping;
  }
}
