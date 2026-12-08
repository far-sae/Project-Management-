import { describe, expect, it, vi } from 'vitest';
import {
  PIECE_SECONDS,
  clock,
  joinPieceTexts,
  transcribeInOrder,
  type RecordedPiece,
} from '@/lib/meetingNotes/transcriptPieces';

const piece = (index: number, startSec: number, endSec: number): RecordedPiece => ({
  index,
  startSec,
  endSec,
  blob: new Blob([`part ${index}`], { type: 'audio/webm' }),
});

describe('clock', () => {
  it('writes a time in the recording the way people read it', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(65)).toBe('1:05');
    expect(clock(1200)).toBe('20:00');
    expect(clock(3600)).toBe('1:00:00');
    expect(clock(3725.9)).toBe('1:02:05');
    expect(clock(-4)).toBe('0:00');
  });

  it('records in parts of about ten minutes', () => {
    expect(PIECE_SECONDS).toBe(600);
  });
});

describe('joinPieceTexts', () => {
  it('joins the texts in order, each with the time it starts at', () => {
    const text = joinPieceTexts([
      { index: 1, startSec: 600, endSec: 1200, text: '  Dana: the budget is fine. ' },
      { index: 0, startSec: 0, endSec: 600, text: 'Sam: hello everyone.' },
    ]);
    expect(text).toBe('[0:00]\nSam: hello everyone.\n\n[10:00]\nDana: the budget is fine.');
  });

  it('marks a part that could not be written, instead of dropping it', () => {
    const text = joinPieceTexts([
      { index: 0, startSec: 0, endSec: 600, text: 'one' },
      { index: 1, startSec: 600, endSec: 1200, text: 'two' },
      { index: 2, startSec: 1200, endSec: 1800, text: null },
      { index: 3, startSec: 1800, endSec: 1830, text: 'four' },
    ]);
    expect(text).toContain('[part missing 20:00–30:00]');
    expect(text.indexOf('two')).toBeLessThan(text.indexOf('[part missing'));
    expect(text.indexOf('[part missing')).toBeLessThan(text.indexOf('four'));
  });

  it('leaves out a part with nobody talking', () => {
    expect(joinPieceTexts([
      { index: 0, startSec: 0, endSec: 600, text: '' },
      { index: 1, startSec: 600, endSec: 700, text: 'Priya Nair: are we live?' },
    ])).toBe('[10:00]\nPriya Nair: are we live?');
  });
});

describe('transcribeInOrder', () => {
  it('sends every part, one after the other, in the order they were recorded', async () => {
    const sent: number[] = [];
    let busy = false;
    const send = vi.fn(async (p: RecordedPiece) => {
      expect(busy).toBe(false); // never two at once
      busy = true;
      await new Promise((r) => setTimeout(r, 1));
      busy = false;
      sent.push(p.index);
      return `text ${p.index}`;
    });
    const progress: Array<[number, number]> = [];
    const out = await transcribeInOrder([piece(2, 1200, 1500), piece(0, 0, 600), piece(1, 600, 1200)], send, {
      onProgress: (done, total) => progress.push([done, total]),
      wait: async () => undefined,
    });
    expect(sent).toEqual([0, 1, 2]);
    expect(progress).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(out.missing).toBe(0);
    expect(out.total).toBe(3);
    expect(out.transcript).toBe('[0:00]\ntext 0\n\n[10:00]\ntext 1\n\n[20:00]\ntext 2');
  });

  it('tries a failed part again, and goes on when the second try works', async () => {
    let calls = 0;
    const send = vi.fn(async (p: RecordedPiece) => {
      calls += 1;
      if (p.index === 1 && calls === 2) throw new Error('network');
      return `text ${p.index}`;
    });
    const out = await transcribeInOrder([piece(0, 0, 600), piece(1, 600, 1200)], send, { wait: async () => undefined });
    expect(send).toHaveBeenCalledTimes(3);
    expect(out.missing).toBe(0);
    expect(out.transcript).toContain('text 1');
  });

  it('marks a part missing when every try fails, and still writes the rest', async () => {
    const waits: number[] = [];
    const send = vi.fn(async (p: RecordedPiece) => {
      if (p.index === 1) throw new Error('server down');
      return `text ${p.index}`;
    });
    const out = await transcribeInOrder([piece(0, 0, 600), piece(1, 600, 1200), piece(2, 1200, 1260)], send, {
      attempts: 3,
      wait: async (ms) => { waits.push(ms); },
    });
    expect(send.mock.calls.filter(([p]) => p.index === 1)).toHaveLength(3);
    expect(waits).toHaveLength(2);
    expect(out.missing).toBe(1);
    expect(out.transcript).toBe('[0:00]\ntext 0\n\n[part missing 10:00–20:00]\n\n[20:00]\ntext 2');
  });

  it('stops trying a part again when the server says no for good (daily limit)', async () => {
    const send = vi.fn(async () => { throw Object.assign(new Error('limit'), { final: true }); });
    const out = await transcribeInOrder([piece(0, 0, 600), piece(1, 600, 700)], send, { wait: async () => undefined });
    expect(send).toHaveBeenCalledTimes(1);
    expect(out.missing).toBe(2);
    expect(out.firstError).toBeInstanceOf(Error);
  });

  it('has nothing to do without parts', async () => {
    const out = await transcribeInOrder([], vi.fn(), {});
    expect(out).toMatchObject({ transcript: '', missing: 0, total: 0 });
  });
});
