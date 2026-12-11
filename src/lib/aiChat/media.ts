// "Make a reel for me" on the AI page, after the person said yes.
//
// The marketing agent only plans it. The making is the AI Studio's own work
// (src/services/social/studio.ts): `studioWrite` writes the post and a prompt,
// `studioMedia` starts the video or picture, `studioJob` says how it is doing.
// Those routes check that the person may make posts in the workspace and
// charge the team's credits, so there is one place for both. Nothing is ever
// posted from here.
//
// One piece of work (MediaWork) is kept with the chat message it belongs to,
// so its progress is still there when the person leaves the AI page and comes
// back, and a chat opened days later shows the finished file from its own
// address, which does not expire.
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { MEDIA_CLOSED_MESSAGE } from '../../../api/_automation/shared/aiChat';
import { MEDIA_PAUSED_SENTENCE, VOICE_MAX_SECONDS, type MediaFormat } from '../../../api/_social/shared/autopilot';
import type { Composed } from '../../../api/_social/shared/compose';
import { STUDIO_FAILED, STUDIO_PROMPT_MAX, type StudioJob, type StudioJobStatus, type StudioMediaRequest, type StudioWriteRequest, type StudioWritten } from '../../../api/_social/shared/studio';
import { publicMessage, publicText } from '@/lib/publicError';
import { creditsWord, mediaCredits, stepCredits, studioMedia as studioFile, type ComposerStart } from '@/lib/socialStudio';
import type { CreditsOverview } from '@/services/credits';
import type { PlanItem } from './types';

/**
 * writing: the post is being written. starting: the maker is being asked.
 * making: the maker has the job (`status` says how far it is). done: the file
 * is at `url`. failed: it stopped, and `problem` says why.
 */
export type MediaStage = 'writing' | 'starting' | 'making' | 'done' | 'failed';

export type MediaWork = {
  /** One start of the maker. "Make it again" is a new one. */
  runId: string;
  /** Goes up with every change, so the newer of two copies is known. */
  rev: number;
  workspaceId: string;
  kind: MediaFormat;
  /** A video's length; 0 for a picture. */
  seconds: number;
  voice: boolean;
  about: string;
  stage: MediaStage;
  /** The post the AI Studio wrote for it. */
  written: Composed | null;
  /** What the maker was asked to show, kept for "Make it again". */
  prompt: string;
  jobId: string | null;
  status: StudioJobStatus | null;
  /** The finished file, in our own storage. */
  url: string | null;
  /** Why it stopped, in plain words. */
  problem: string | null;
  /** The picture and video maker is paused: nothing was started, or the job waits for it. */
  paused: boolean;
};

export type MediaItem = Extract<PlanItem, { kind: 'make_media' }>;
export const isMediaItem = (item: PlanItem): item is MediaItem => item.kind === 'make_media';

export type MediaDeps = {
  write(input: StudioWriteRequest): Promise<StudioWritten>;
  media(input: StudioMediaRequest): Promise<{ jobId: string }>;
};

/** How often the maker is asked how a reel or picture is doing (each look also moves it on)… */
export const MEDIA_LOOK_MS = 5_000;
/** …and while the maker is paused (it carries on by itself, later). */
export const MEDIA_LOOK_PAUSED_MS = 30_000;
/** After this many looks in a row that fail, the page stops asking until the person says so. */
export const MEDIA_LOOKS_THAT_MAY_FAIL = 3;

export const MEDIA_WRITE_FAILED ='The caption could not be written just now. Please try again.';
export const MEDIA_START_FAILED = 'It could not be started just now. Please try again.';
export const MEDIA_INTERRUPTED = 'This did not start. Nothing was made.';

let runs = 0;
const newRunId = (): string => `${Date.now().toString(36)}-${(++runs).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** The work for one planned reel or picture, before anything is asked. */
export function mediaWorkOf(item: MediaItem): MediaWork {
  return {
    runId: newRunId(), rev: 0, workspaceId: item.workspaceId, kind: item.media, seconds: item.media === 'video' ? item.seconds : 0,
    voice: item.media === 'video' && item.voice && item.seconds <= VOICE_MAX_SECONDS, about: item.about,
    stage: 'writing', written: null, prompt: '', jobId: null, status: null, url: null, problem: null, paused: false,
  };
}

/** "Make it again": the same post and prompt, a new video or picture. When the writing never worked, that too. */
export function againWork(work: MediaWork): MediaWork {
  const written = work.written && work.prompt ? work.written : null;
  return {
    ...work, runId: newRunId(), rev: 0, stage: written ? 'starting' : 'writing', written, prompt: written ? work.prompt : '',
    jobId: null, status: null, url: null, problem: null, paused: false,
  };
}

// ── the starts that are running in this visit ───────────────────────────────
// Kept outside the screen: a start goes on when the person looks at another
// page, and the AI page, opened again, shows where it has got to.

const live = new Map<string, MediaWork>();
const running = new Set<string>();
const listeners = new Set<() => void>();
const publish = () => { for (const listener of [...listeners]) listener(); };

/** The newest state of a start made in this visit, if there was one. */
export const liveMedia = (runId: string): MediaWork | undefined => live.get(runId);
/** Whether a start is still on its way to the maker. */
export const mediaRunning = (runId: string): boolean => running.has(runId);
export function subscribeLiveMedia(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Says a start is on its way before its first call is made (while the message
 * that holds it is being saved), so nobody takes it for one that was cut off.
 * `startMedia` must follow: it is what takes the mark away again.
 */
export function holdMedia(work: MediaWork): void {
  running.add(work.runId);
  live.set(work.runId, work);
}

/**
 * A start that was cut off: the message says it was being written or asked
 * for, but nobody is doing so (the page was reloaded before the maker gave a
 * job). It can only be started again.
 */
export const mediaInterrupted = (work: MediaWork): boolean =>
  (work.stage === 'writing' || work.stage === 'starting') && !running.has(work.runId) && (live.get(work.runId)?.rev ?? -1) <= work.rev;

const statusOf = (error: unknown): number => (error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number' ? (error as { status: number }).status : 0);
const pausedIn = (error: unknown): boolean => Boolean(error && typeof error === 'object' && (error as { paused?: unknown }).paused === true);

/** Why a Studio call did not work, in one plain sentence. */
export function mediaProblem(error: unknown, fallback: string): string {
  const status = statusOf(error);
  if (status === 402) return OUT_OF_CREDITS_MESSAGE;
  if (status === 403) return MEDIA_CLOSED_MESSAGE;
  return publicMessage(error, fallback);
}

const composedOf = (w: StudioWritten): Composed => ({
  title: w.title, text: w.text, tags: [...(w.tags ?? [])], hashtags: [...(w.hashtags ?? [])],
  ...(w.youtube ? { youtube: w.youtube } : {}), ...(w.x ? { x: w.x } : {}),
});

/** The longest prompt the maker takes for this kind and length. */
const promptMax = (kind: MediaFormat, seconds: number): number =>
  kind === 'image' ? STUDIO_PROMPT_MAX.image : seconds > VOICE_MAX_SECONDS ? STUDIO_PROMPT_MAX.longVideo : STUDIO_PROMPT_MAX.shortVideo;

/**
 * Writes the post (unless it is there already) and starts the video or
 * picture. `tell` gets the work after every change, to show and to keep.
 * Never throws: a failure is the work with its problem.
 */
export async function startMedia(first: MediaWork, deps: MediaDeps, tell: (work: MediaWork) => void): Promise<MediaWork> {
  let work = first;
  const set = (patch: Partial<MediaWork>): MediaWork => {
    work = { ...work, ...patch, rev: work.rev + 1 };
    live.set(work.runId, work);
    publish();
    tell(work);
    return work;
  };
  running.add(work.runId);
  live.set(work.runId, work);
  publish();
  const video = work.kind === 'video';
  try {
    let prompt = work.prompt;
    if (!work.written || !prompt) {
      let written: StudioWritten;
      try {
        // With the latest trends on record: looking new ones up would cost more than the plan said.
        written = await deps.write({ workspaceId: work.workspaceId, about: work.about, mediaKind: work.kind, freshTrends: false, ...(video ? { seconds: work.seconds } : {}) });
      } catch (error) {
        return set({ stage: 'failed', problem: mediaProblem(error, MEDIA_WRITE_FAILED) });
      }
      prompt = ((video ? written.videoPrompt : written.imagePrompt) || work.about).trim().slice(0, promptMax(work.kind, work.seconds)).trim();
      set({ stage: 'starting', written: composedOf(written), prompt });
    }
    try {
      const { jobId } = await deps.media(video
        ? { workspaceId: work.workspaceId, kind: 'video', prompt, seconds: work.seconds, withVoice: work.voice }
        : { workspaceId: work.workspaceId, kind: 'image', prompt });
      return set({ stage: 'making', jobId, status: 'waiting', problem: null, paused: false });
    } catch (error) {
      if (pausedIn(error)) return set({ stage: 'failed', paused: true, problem: MEDIA_PAUSED_SENTENCE });
      return set({ stage: 'failed', problem: mediaProblem(error, MEDIA_START_FAILED) });
    }
  } finally {
    running.delete(first.runId);
    publish();
  }
}

/** The work after a look at its job. The same object when nothing changed. */
export function lookedAt(work: MediaWork, job: StudioJob): MediaWork {
  if (work.stage !== 'making' || !work.jobId || job.jobId !== work.jobId) return work;
  const next = (patch: Partial<MediaWork>): MediaWork => ({ ...work, ...patch, rev: work.rev + 1 });
  if (job.status === 'done') {
    return job.url
      ? next({ stage: 'done', status: 'done', url: job.url, problem: null, paused: false })
      : next({ stage: 'failed', status: 'failed', problem: STUDIO_FAILED });
  }
  if (job.status === 'failed') return next({ stage: 'failed', status: 'failed', problem: publicText(job.reason ?? '', STUDIO_FAILED), paused: job.reason === MEDIA_PAUSED_SENTENCE });
  if (job.status === work.status) return work;
  return next({ status: job.status, paused: job.status === 'paused' });
}

/** The job is no longer there. */
export const lookLost = (work: MediaWork): MediaWork => ({ ...work, stage: 'failed', status: 'failed', problem: STUDIO_FAILED, rev: work.rev + 1 });

/** Whether the maker still has it (it is asked again until it has not). */
export const stillMaking = (work: MediaWork): boolean => work.stage === 'making' && Boolean(work.jobId);

/** What the chat shows while it is made: a line, the steps, and the step it is at. */
export function mediaSteps(work: MediaWork): { label: string; steps: string[]; at: number } {
  const video = work.kind === 'video';
  const steps = ['Writing the caption', 'In line', video ? 'Making the video… about 2–4 minutes' : 'Making the picture… about a minute'];
  const at = work.stage === 'writing' ? 0 : work.stage === 'making' && work.status === 'running' ? 2 : 1;
  const label = work.stage === 'making' && work.status === 'paused' ? 'Waiting for the maker. It carries on by itself.' : video ? 'Making your reel' : 'Making your picture';
  return { label, steps, at };
}

/**
 * What it costs, from the team's own prices (the same the AI Studio shows):
 * a video is the price of one second times its seconds. `withWriting`: the
 * post is written too (not for "Make it again"). Null while the prices are
 * not known, or when the team has no limit.
 */
export function mediaCostWords(credits: CreditsOverview | null, kind: MediaFormat, seconds: number, withWriting = true): string | null {
  const media = mediaCredits(credits, kind, seconds);
  if (media === null) return null;
  const each = kind === 'video' ? credits?.costs.social_video_second : undefined;
  const times = kind === 'video' && typeof each === 'number' ? `${seconds} seconds × ${each.toLocaleString('en-GB')} a second` : '';
  const writing = withWriting ? stepCredits(credits, 'social_ai') : null;
  if (writing === null) return `Uses about ${creditsWord(media)}${times ? ` (${times})` : ''}.`;
  return `Uses about ${creditsWord(media + writing)}: ${media.toLocaleString('en-GB')} for the ${kind === 'video' ? `video (${times})` : 'picture'} and ${writing.toLocaleString('en-GB')} for the writing.`;
}

/** What the New post window opens with: the written post, and the file when there is one. Null before anything was written. */
export function composerStartOf(work: MediaWork): ComposerStart | null {
  if (!work.written) return null;
  return { written: work.written, media: work.stage === 'done' && work.url ? studioFile(work.url, work.kind) : null };
}

// ── as it comes back from a saved message ───────────────────────────────────

const STAGES: readonly MediaStage[] = ['writing', 'starting', 'making', 'done', 'failed'];
const STATUSES: readonly StudioJobStatus[] = ['waiting', 'running', 'done', 'failed', 'paused'];
const text = (v: unknown): v is string => typeof v === 'string';
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter(text) : []);
/** Only a file on the web: what was saved is data, and it becomes the address of a picture or video. */
const webAddress = (v: unknown): v is string => text(v) && /^https?:\/\//i.test(v);

function writtenOf(v: unknown): Composed | null {
  if (!v || typeof v !== 'object') return null;
  const w = v as Record<string, unknown>;
  if (!text(w.title) || !text(w.text)) return null;
  const youtube = w.youtube as { madeForKids?: unknown; categoryId?: unknown } | undefined;
  const x = w.x as { text?: unknown } | undefined;
  return {
    title: w.title, text: w.text, tags: texts(w.tags), hashtags: texts(w.hashtags),
    ...(youtube && typeof youtube.madeForKids === 'boolean' && text(youtube.categoryId) ? { youtube: { madeForKids: youtube.madeForKids, categoryId: youtube.categoryId } } : {}),
    ...(x && text(x.text) ? { x: { text: x.text } } : {}),
  };
}

function workOf(v: unknown): MediaWork | null {
  if (!v || typeof v !== 'object') return null;
  const w = v as Record<string, unknown>;
  if (!text(w.runId) || !text(w.workspaceId) || (w.kind !== 'video' && w.kind !== 'image')) return null;
  if (!STAGES.includes(w.stage as MediaStage)) return null;
  if (w.url !== null && w.url !== undefined && !webAddress(w.url)) return null;
  const stage = w.stage as MediaStage;
  if (stage === 'done' && !webAddress(w.url)) return null;
  return {
    runId: w.runId, rev: typeof w.rev === 'number' && Number.isFinite(w.rev) ? w.rev : 0, workspaceId: w.workspaceId, kind: w.kind,
    seconds: typeof w.seconds === 'number' && Number.isFinite(w.seconds) ? w.seconds : 0, voice: w.voice === true, about: text(w.about) ? w.about : '',
    stage, written: writtenOf(w.written), prompt: text(w.prompt) ? w.prompt : '', jobId: text(w.jobId) ? w.jobId : null,
    status: STATUSES.includes(w.status as StudioJobStatus) ? (w.status as StudioJobStatus) : null,
    url: webAddress(w.url) ? w.url : null, problem: text(w.problem) ? w.problem : null, paused: w.paused === true,
  };
}

/** The reels and pictures of a saved answer, by the id of their plan item. Whatever is not one is dropped. */
export function mediaWorksOf(saved: unknown): Record<string, MediaWork> {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  const out: Record<string, MediaWork> = {};
  for (const [id, value] of Object.entries(saved as Record<string, unknown>)) {
    const work = workOf(value);
    if (work) out[id] = work;
  }
  return out;
}
