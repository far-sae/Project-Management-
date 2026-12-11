// The AI Studio's own rules (src/components/social/AiStudio.tsx): what one
// piece of Studio work holds, where it is kept while the person looks at
// another tab, what each step costs, and what it hands to the New post window.
import { readHashtags, readTags, type PostMedia } from '../../api/_social/shared/platforms';
import type { Composed } from '../../api/_social/shared/compose';
import { videoLengthOf, type MediaFormat } from '../../api/_social/shared/autopilot';
import type { StudioJobStatus, StudioWritten } from '../../api/_social/shared/studio';
import type { CreditsOverview } from '@/services/credits';

/** The video lengths the Studio offers, in seconds. */
export const STUDIO_LENGTHS = [8, 15, 20, 30] as const;
export type StudioLength = (typeof STUDIO_LENGTHS)[number];

/** A picture or video being made (or made) by the maker. */
export type StudioJobState = { id: string; kind: MediaFormat; seconds?: number; status: StudioJobStatus; reason?: string };

/** What the New post window opens with. */
export type ComposerStart = {
  written: Composed;
  media: PostMedia | null;
  /** The accounts to tick. Left out or empty: every connected one. */
  accountIds?: string[];
};

export type StudioWork = {
  /** Goes up with "Start again": an answer that arrives for an earlier round is dropped. */
  round: number;
  about: string;
  /** The ticked accounts; null until the person changes them (then every connected account is ticked). */
  accountIds: string[] | null;
  fresh: boolean;
  kind: MediaFormat;
  seconds: StudioLength;
  voice: boolean;
  written: StudioWritten | null;
  title: string;
  caption: string;
  /** "#smile #whitening", as typed. */
  hashtags: string;
  /** "teeth whitening, dentist", as typed. */
  tags: string;
  prompts: Record<MediaFormat, string>;
  job: StudioJobState | null;
  /** The finished picture or video, kept for the post. */
  media: PostMedia | null;
  /** Where the media came from: the AI maker, the free simple video, or the person's own file. */
  mediaFrom: 'ai' | 'simple' | 'own' | null;
  writing: boolean;
  /** A picture or video is being asked for (before the maker answers with a job). */
  starting: boolean;
  uploading: boolean;
  writeProblem: string | null;
  mediaProblem: string | null;
  /** The maker refused because it is paused, whatever the first look said. */
  pausedSeen: boolean;
};

export const emptyStudioWork = (round = 0): StudioWork => ({
  round, about: '', accountIds: null, fresh: true, kind: 'image', seconds: 15, voice: false, written: null,
  title: '', caption: '', hashtags: '', tags: '', prompts: { image: '', video: '' }, job: null, media: null, mediaFrom: null,
  writing: false, starting: false, uploading: false, writeProblem: null, mediaProblem: null, pausedSeen: false,
});

// Kept for the session, one for each workspace, outside the screen: the work
// (and an answer that arrives while the person looks at another tab) is still
// there when they come back. A reload starts empty.
const kept = new Map<string, StudioWork>();
const listeners = new Set<() => void>();
const tell = () => { for (const listener of [...listeners]) listener(); };

export function studioWorkOf(workspaceId: string): StudioWork {
  let work = kept.get(workspaceId);
  if (!work) { work = emptyStudioWork(); kept.set(workspaceId, work); }
  return work;
}
export function updateStudioWork(workspaceId: string, change: (work: StudioWork) => StudioWork): void {
  const before = studioWorkOf(workspaceId);
  const after = change(before);
  if (after === before) return;
  kept.set(workspaceId, after);
  tell();
}
export function subscribeStudioWork(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Forgets one workspace's work, or all of it. */
export function forgetStudioWork(workspaceId?: string): void {
  if (workspaceId) kept.delete(workspaceId); else kept.clear();
  tell();
}

// A post made somewhere else in the app (the AI page's "Open in New post"),
// on its way to the New post window of Social media. Kept here for the walk
// from one page to the other; the Social media page takes it once, and only
// for the workspace it was made in.
let handedOver: { workspaceId: string; start: ComposerStart } | null = null;

/** Leaves a post for the New post window of this workspace. */
export function handComposerStart(workspaceId: string, start: ComposerStart): void {
  handedOver = { workspaceId, start };
}
/** The post left for this workspace, if any. It is taken away: the window opens with it once. */
export function takeComposerStart(workspaceId: string): ComposerStart | null {
  if (!handedOver || handedOver.workspaceId !== workspaceId) return null;
  const { start } = handedOver;
  handedOver = null;
  return start;
}

/** Whether the maker is still busy with a job (it is asked again until it is not). */
export const stillMakingJob = (job: StudioJobState | null): boolean =>
  job !== null && (job.status === 'waiting' || job.status === 'running' || job.status === 'paused');

/** How a job is doing, in a few words. */
export function jobWords(job: StudioJobState): string {
  if (job.status === 'waiting') return 'In line…';
  if (job.status === 'running') return job.kind === 'video' ? 'Making the video… about 2–4 minutes' : 'Making the picture… about a minute';
  if (job.status === 'paused') return 'Waiting for the maker. It carries on by itself.';
  if (job.status === 'done') return job.kind === 'video' ? 'The video is ready.' : 'The picture is ready.';
  return 'It could not be made.';
}

const MIME_OF: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };

/** A finished Studio file as a post's media. The size is not known (0). */
export function studioMedia(url: string, kind: MediaFormat): PostMedia {
  const name = decodeURIComponent(url.split('?')[0].split('/').pop() ?? '') || (kind === 'video' ? 'studio-video.mp4' : 'studio-picture.jpg');
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  const mime = MIME_OF[ext] && MIME_OF[ext].startsWith(kind) ? MIME_OF[ext] : kind === 'video' ? 'video/mp4' : 'image/jpeg';
  return { url, kind, mime, bytes: 0, name };
}

/**
 * The post as the New post window takes it, from what is in the boxes now.
 * X's short text goes along only while the caption is as it was written:
 * after a change by hand X follows the new caption.
 */
export function composedFrom(work: StudioWork): Composed {
  const out: Composed = { title: work.title.trim(), text: work.caption.trim(), tags: readTags(work.tags), hashtags: readHashtags(work.hashtags) };
  if (work.written?.youtube) out.youtube = work.written.youtube;
  if (work.written?.x && work.caption.trim() === work.written.text.trim()) out.x = work.written.x;
  return out;
}

type CreditAction = keyof CreditsOverview['costs'];
/** What `units` of an action cost, rounded up; null while the price is not known or the team has no limit. */
export function stepCredits(credits: CreditsOverview | null, action: CreditAction, units = 1): number | null {
  if (!credits || credits.unlimited) return null;
  const each = credits.costs[action];
  return typeof each === 'number' && Number.isFinite(each) && each > 0 ? Math.ceil(each * units) : null;
}

/** "1 credit", "90 credits". */
export const creditsWord = (n: number): string => `${n.toLocaleString('en-GB')} ${n === 1 ? 'credit' : 'credits'}`;

/** What making the picture or the video costs. */
export const mediaCredits = (credits: CreditsOverview | null, kind: MediaFormat, seconds: number): number | null =>
  kind === 'image' ? stepCredits(credits, 'social_picture') : stepCredits(credits, 'social_video_second', videoLengthOf(seconds));
