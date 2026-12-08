import { supabase } from '@/services/supabase/config';
import { AI_CONFIG } from './openai';
import type { AIError } from './types';
import { MEETING_NOTES_PURPOSE } from '../../../supabase/functions/_shared/meetingNotes';

/**
 * Proxies prompts through Supabase Edge Function `ai-chat`.
 * Surfaces `{ error }` bodies when the Functions client omits readable details on non-OK HTTP.
 */
export async function invokeAiChatEdge(opts: {
  prompt: string;
  model?: string;
  temperature?: number;
  max_tokens?: number;
}): Promise<string> {
  const body = {
    prompt: opts.prompt,
    model: opts.model ?? AI_CONFIG.model,
    temperature:
      opts.temperature !== undefined
        ? opts.temperature
        : AI_CONFIG.temperature,
    max_tokens: opts.max_tokens ?? AI_CONFIG.maxTokens,
  };

  return callAiChat(body);
}

/**
 * Meeting notes: a separate, free path of `ai-chat`. It charges no credits;
 * the server writes the AI's instructions itself and has a daily limit per
 * person. Only the transcript (and the day of the meeting) is sent.
 */
export async function invokeMeetingNotesEdge(opts: { transcript: string; meetingDay?: string | null }): Promise<string> {
  return callAiChat({
    purpose: MEETING_NOTES_PURPOSE,
    transcript: opts.transcript,
    meetingDay: opts.meetingDay ?? null,
  });
}

async function callAiChat(body: Record<string, unknown>): Promise<string> {
  const { data, error } = await supabase.functions.invoke('ai-chat', {
    body,
  });

  const payload = data as {
    content?: string;
    error?: string;
    code?: string;
  } | null;

  const errFromPayload =
    payload && typeof payload.error === 'string' && payload.error.trim().length > 0
      ? payload.error.trim()
      : null;

  const content =
    typeof payload?.content === 'string' && payload.content.trim().length > 0
      ? payload.content
      : null;

  if (errFromPayload) {
    throw {
      code: 'API_ERROR',
      message: errFromPayload,
    } as AIError;
  }

  if (content) {
    return content;
  }

  throw {
    code: 'API_ERROR',
    message:
      typeof error?.message === 'string' && error.message.length > 0
        ? error.message
        : 'AI request failed. If this persists, check Supabase ai-chat logs and OPENAI_API_KEY.',
  } as AIError;
}
