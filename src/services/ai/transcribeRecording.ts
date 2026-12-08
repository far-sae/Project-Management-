import { supabase } from '@/services/supabase/config';
import { transcribeInOrder, type RecordedPiece, type TranscribeOutcome } from '@/lib/meetingNotes/transcriptPieces';

/** OpenAI's upload limit for a single transcription request. */
export const MAX_TRANSCRIBE_BYTES = 25 * 1024 * 1024;

/**
 * Transcribe one recorded file (every participant's voice is in the mixed
 * recording) via the `transcribe-audio` Edge Function (OpenAI Whisper).
 * Free: meetings never cost credits. Resolves to the trimmed text; throws
 * with a readable message. An error that trying again will not fix (the
 * daily limit) carries `final: true`.
 */
export async function transcribeRecording(audio: Blob, fileName?: string): Promise<string> {
  if (audio.size > MAX_TRANSCRIBE_BYTES) {
    throw new Error('Recording is too long to transcribe automatically (max 25 MB).');
  }
  const form = new FormData();
  const name = fileName || ((audio.type || '').includes('mp4') ? 'call.mp4' : 'call.webm');
  form.append('file', audio, name);

  const { data, error } = await supabase.functions.invoke('transcribe-audio', {
    body: form,
  });
  const body = (data ?? {}) as { text?: string; error?: string; code?: string };
  if (body.error) {
    throw Object.assign(new Error(body.error), { final: body.code === 'MEETING_LIMIT' });
  }
  if (error) {
    const msg = error.message || '';
    if (/not.*found|404/i.test(msg)) {
      throw Object.assign(new Error('Meeting transcripts are not switched on yet.'), { final: true });
    }
    throw new Error(msg || 'Transcription failed');
  }
  return (body.text ?? '').trim();
}

/**
 * Writes down a meeting recorded in parts: each part is sent in order, a part
 * that fails is tried again, and one that still fails is marked missing in the
 * transcript. Never throws.
 */
export function transcribeMeetingPieces(
  pieces: RecordedPiece[],
  options: { onProgress?: (done: number, total: number) => void } = {},
): Promise<TranscribeOutcome> {
  return transcribeInOrder(
    pieces,
    (p) => transcribeRecording(p.blob, `call-part-${p.index + 1}.${(p.blob.type || '').includes('mp4') ? 'mp4' : 'webm'}`),
    { onProgress: options.onProgress },
  );
}
