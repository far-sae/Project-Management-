import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@/services/supabase/config', () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } },
}));

import {
  MAX_TRANSCRIBE_BYTES,
  transcribeRecording,
} from '@/services/ai/transcribeRecording';
import { combineTranscript } from '@/hooks/useMeetingRecorder';

describe('transcribeRecording', () => {
  beforeEach(() => { invoke.mockReset(); });

  it('sends the recorded audio to the transcribe-audio function and returns the text', async () => {
    invoke.mockResolvedValue({ data: { text: '  hello team  ' }, error: null });
    const blob = new Blob(['abc'], { type: 'audio/webm' });
    await expect(transcribeRecording(blob)).resolves.toBe('hello team');
    const [name, opts] = invoke.mock.calls[0] as [string, { body: FormData }];
    expect(name).toBe('transcribe-audio');
    expect(opts.body).toBeInstanceOf(FormData);
    expect(opts.body.get('file')).toBeInstanceOf(Blob);
  });

  it('throws the server error message', async () => {
    invoke.mockResolvedValue({ data: { error: 'OPENAI_API_KEY missing' }, error: null });
    await expect(transcribeRecording(new Blob(['a']))).rejects.toThrow(/OPENAI_API_KEY/);
  });

  it('refuses files over the 25MB transcription limit without uploading', async () => {
    const big = { size: MAX_TRANSCRIBE_BYTES + 1, type: 'audio/webm' } as Blob;
    await expect(transcribeRecording(big)).rejects.toThrow(/too long/i);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('combineTranscript', () => {
  it('keeps the last unfinished sentence when recording stops', () => {
    expect(combineTranscript('first part.', 'and the last bit')).toBe(
      'first part. and the last bit',
    );
    expect(combineTranscript('', '  only interim ')).toBe('only interim');
    expect(combineTranscript('done.', '')).toBe('done.');
  });
});

describe('transcribeMeetingPieces', () => {
  beforeEach(() => { invoke.mockReset(); });

  const part = (index: number, startSec: number, endSec: number) => ({
    index, startSec, endSec, blob: new Blob([`audio ${index}`], { type: 'audio/webm' }),
  });

  it('sends each part to transcribe-audio in order and joins the texts with times', async () => {
    const { transcribeMeetingPieces } = await import('@/services/ai/transcribeRecording');
    invoke.mockImplementation(async (...args: unknown[]) => {
      const file = (args[1] as { body: FormData }).body.get('file') as File;
      return { data: { text: `said in ${file.name}` }, error: null };
    });
    const progress: string[] = [];
    const out = await transcribeMeetingPieces([part(1, 600, 1200), part(0, 0, 600)], {
      onProgress: (done, total) => progress.push(`${done} of ${total}`),
    });
    expect(invoke.mock.calls.map(([name, o]) => [name, ((o as { body: FormData }).body.get('file') as File).name])).toEqual([
      ['transcribe-audio', 'call-part-1.webm'],
      ['transcribe-audio', 'call-part-2.webm'],
    ]);
    expect(progress).toEqual(['1 of 2', '2 of 2']);
    expect(out.transcript).toBe('[0:00]\nsaid in call-part-1.webm\n\n[10:00]\nsaid in call-part-2.webm');
  });

  it('stops at the daily limit and marks the rest missing, without trying again', async () => {
    const { transcribeMeetingPieces } = await import('@/services/ai/transcribeRecording');
    invoke.mockResolvedValue({ data: { error: 'You have made a lot of meeting notes today. Please try again tomorrow.', code: 'MEETING_LIMIT' }, error: null });
    const out = await transcribeMeetingPieces([part(0, 0, 600), part(1, 600, 900)]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(out.missing).toBe(2);
    expect(out.transcript).toBe('[part missing 0:00–10:00]\n\n[part missing 10:00–15:00]');
  });
});

describe('summarizeMeetingTranscript', () => {
  beforeEach(() => { invoke.mockReset(); });

  it('uses the free meeting-notes path: only the transcript is sent, never a prompt', async () => {
    vi.resetModules();
    vi.doMock('@/services/ai/openai', () => ({ isAIEnabled: () => true, AI_CONFIG: { model: 'gpt-4o-mini', temperature: 0.4, maxTokens: 700 } }));
    const { summarizeMeetingTranscript } = await import('@/services/ai/aiAssistant');
    invoke.mockResolvedValue({
      data: { content: '{"summary":"Plan agreed.","decisions":["Ship Friday"],"actionItems":[{"title":"Send plan","owner":"Dana","dueDate":"next week"}],"openQuestions":[]}' },
      error: null,
    });
    const notes = await summarizeMeetingTranscript('user-1', '[0:00]\nDana: I will send the plan next week.', { meetingDay: '2026-12-08' });
    expect(notes.actionItems).toEqual([{ title: 'Send plan', owner: 'Dana', dueDate: 'next week' }]);
    const [name, opts] = invoke.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(name).toBe('ai-chat');
    expect(opts.body).toEqual({ purpose: 'meeting_notes', transcript: '[0:00]\nDana: I will send the plan next week.', meetingDay: '2026-12-08' });
    vi.doUnmock('@/services/ai/openai');
  });
});
