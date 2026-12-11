/**
 * The browser's side of the Social media AI Studio.
 *
 * Three calls, each to /api/social/autopilot/<route> with the person's
 * sign-in (a bearer token). Everybody who may use Social media in the
 * workspace may make them. They use the team's credits.
 *
 *   studioWrite(input)  → StudioWritten
 *     Writes a post from a few words (`about`): title, text (the caption),
 *     hashtags, YouTube tags, and a prompt for a picture and one for a video
 *     (written for `seconds`, default 8). It uses the workspace's latest
 *     trends; with `freshTrends: true` and trends older than three days (or
 *     none) it looks them up first (a minute or two more; charged as research).
 *     Nothing is posted. Charged as short AI writing.
 *
 *   studioMedia(input)  → { jobId }
 *     Asks for one picture, or one video of 4 to 30 seconds (up to 8 seconds:
 *     4, 6 or 8, and it may have a voice; longer: music and natural sound
 *     only). It starts at once. Charged when it starts: a picture, or each
 *     second of a video. While the picture and video maker is paused it is
 *     refused with a StudioError whose `paused` is true: offer the simple
 *     video from the person's own picture instead.
 *
 *   studioJob(workspaceId, jobId)  → StudioJob
 *     How it is doing: 'waiting' | 'running' | 'done' | 'failed' | 'paused'.
 *     Ask every 5 to 10 seconds until it is 'done' (then `url` is the kept
 *     file, which does not expire) or 'failed' (`reason` says why, in plain
 *     words). 'paused' (`reason` too) carries on by itself later. A picture
 *     takes about a minute, a video a few minutes.
 *
 * Whether the maker is paused right now, before anything is asked: the
 * `mediaPaused` of autopilotReady() (src/services/social/autopilot.ts).
 *
 * Every failure is a StudioError with one plain sentence as its message, safe
 * to show (pass it through publicMessage() all the same). `status` is the
 * server's answer: 400 a wrong request, 402 the team is out of credits, 403 not
 * allowed, 404 no such job, 503 not available just now.
 */
import { supabase } from '@/services/supabase/config';
import { creditsChanged } from '@/services/creditsSignal';
import type { StudioJob, StudioMediaRequest, StudioWriteRequest, StudioWritten } from '../../../api/_social/shared/studio';

export type { StudioJob, StudioJobStatus, StudioMediaRequest, StudioWriteRequest, StudioWritten } from '../../../api/_social/shared/studio';
export { STUDIO_SECONDS, VOICE_MAX_SECONDS, MEDIA_PAUSED_SENTENCE, MEDIA_PAUSED_OWNER } from '../../../api/_social/shared/autopilot';

export const STUDIO_FAILED_MESSAGE = 'The AI Studio could not do that just now. Please try again.';
const SIGNED_OUT_MESSAGE = 'Please sign in again.';

/** A Studio call that did not work. `paused`: the picture and video maker is paused for now. */
export class StudioError extends Error {
  constructor(message: string, public status: number, public paused = false) {
    super(message);
    this.name = 'StudioError';
  }
}

type Route = 'studio-write' | 'studio-media' | 'studio-job';

async function call<T>(route: Route, init: { body?: unknown; query?: Record<string, string> }): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new StudioError(SIGNED_OUT_MESSAGE, 401);
  const query = init.query ? `?${new URLSearchParams(init.query).toString()}` : '';
  let response: Response;
  try {
    response = await fetch(`/api/social/autopilot/${route}${query}`, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new StudioError(STUDIO_FAILED_MESSAGE, 0);
  }
  const answer = (await response.json().catch(() => ({}))) as T & { error?: unknown; paused?: unknown };
  if (!response.ok) {
    throw new StudioError(typeof answer.error === 'string' && answer.error ? answer.error : STUDIO_FAILED_MESSAGE, response.status, answer.paused === true);
  }
  return answer;
}

/** Writes a post (and picture and video prompts) from a few words. Takes up to a minute, or two or three with `freshTrends`. */
export async function studioWrite(input: StudioWriteRequest): Promise<StudioWritten> {
  const written = await call<StudioWritten>('studio-write', { body: input });
  creditsChanged();
  return written;
}

/** Asks for one picture or video. Returns the id to follow it with `studioJob`. */
export async function studioMedia(input: StudioMediaRequest): Promise<{ jobId: string }> {
  const made = await call<{ jobId: string }>('studio-media', { body: input });
  creditsChanged();
  return { jobId: made.jobId };
}

/** How one picture or video is doing. Asking also moves it on (starts it, or keeps the finished file). */
export function studioJob(workspaceId: string, jobId: string): Promise<StudioJob> {
  return call<StudioJob>('studio-job', { query: { workspaceId, jobId } });
}
