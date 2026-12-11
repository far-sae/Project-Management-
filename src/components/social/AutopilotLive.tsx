// "Being made now": each post of the autopilot that is not out yet, at its
// step — written, its picture or video being made (or waiting in line), then
// waiting for a yes or planned to go out — or failed, with what to do.
import React from 'react';
import { Check } from 'lucide-react';
import { StatusPill, type StatusTone } from '@/components/common/StatusPill';
import { MediaThumb } from '@/components/social/PostPreview';
import { publicText } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import type { MediaJob } from '@/services/social/autopilot';
import type { AutopilotMode, MediaFormat } from '../../../api/_social/shared/autopilot';
import { PLATFORM_NAME, isPlatform } from '../../../api/_social/shared/platforms';
import type { SocialAccount, SocialContent } from '@/types/social';

/** The posts of one idea (one for each account), as one thing to say yes or no to. */
export type Idea = { id: string; posts: SocialContent[]; first: SocialContent };

/** Where one idea is. `since`: when its file was asked for, or when the maker started on it. */
export type Step =
  | { kind: 'making'; format: MediaFormat; since: string }
  | { kind: 'waiting'; format: MediaFormat; since: string; again: boolean }
  | { kind: 'ready' }
  | { kind: 'planned'; at: Date | null }
  | { kind: 'failed'; reason: string };

const ORDER: Record<Step['kind'], number> = { making: 0, waiting: 1, ready: 2, failed: 3, planned: 4 };

/** The newest picture or video asked for one idea. */
const latestJob = (groupId: string, jobs: MediaJob[]): MediaJob | undefined =>
  jobs.filter((j) => j.groupId === groupId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

/** Where an idea is, from its posts and its newest job. Null for one that is out, or is none of the autopilot's steps. */
export function stepOf(idea: Idea, jobs: MediaJob[]): Step | null {
  const { posts, first } = idea;
  if (posts.some((p) => p.status === 'in_review')) return { kind: 'ready' };
  const planned = posts.find((p) => p.status === 'scheduled');
  if (planned) return { kind: 'planned', at: planned.scheduledAt };
  const drafts = posts.filter((p) => p.status === 'draft');
  if (drafts.length === 0) return null;
  const failed = drafts.find((p) => p.lastError);
  if (failed) return { kind: 'failed', reason: publicText(failed.lastError ?? '', 'This post has no picture or video.') };
  if (drafts.some((p) => p.media)) return null;
  const job = latestJob(idea.id, jobs);
  const format = first.idea?.format ?? job?.kind ?? 'image';
  if (job?.status === 'running') return { kind: 'making', format, since: job.updatedAt || job.createdAt };
  return { kind: 'waiting', format, since: job?.createdAt || first.createdAt.toISOString(), again: (job?.attempts ?? 0) > 0 };
}

/** The ideas at their steps, what is being made first. */
export function liveIdeas(ideas: Idea[], jobs: MediaJob[]): Array<{ idea: Idea; step: Step }> {
  return ideas
    .map((idea) => ({ idea, step: stepOf(idea, jobs) }))
    .filter((row): row is { idea: Idea; step: Step } => row.step !== null)
    .sort((a, b) => ORDER[a.step.kind] - ORDER[b.step.kind]);
}

/** True while a picture or video is being made or waits for its turn: the list then reads itself again. */
export const stillMaking = (rows: Array<{ step: Step }>): boolean => rows.some((r) => r.step.kind === 'making' || r.step.kind === 'waiting');

/** "just now", "3 min ago", "2 hours ago". */
export function ago(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return 'a little while ago';
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

const thing = (format: MediaFormat): string => (format === 'video' ? 'video' : 'picture');

function pill(step: Step, when: (d: Date | null) => string): { tone: StatusTone; text: string; pulse: boolean } {
  switch (step.kind) {
    case 'making': return { tone: 'info', text: `Making the ${thing(step.format)}`, pulse: true };
    case 'waiting': return { tone: 'muted', text: 'Waiting in line', pulse: true };
    case 'ready': return { tone: 'warning', text: 'Ready – waits for your yes', pulse: false };
    case 'planned': return { tone: 'success', text: `Planned for ${when(step.at)}`, pulse: false };
    case 'failed': return { tone: 'danger', text: 'Failed', pulse: false };
  }
}

function detail(step: Step, now: number): string {
  switch (step.kind) {
    case 'making': return `Started ${ago(step.since, now)}. ${step.format === 'video' ? 'A video takes a few minutes.' : 'A picture takes about a minute.'}`;
    case 'waiting': return step.again
      ? `The first try did not work, so it tries again. Asked ${ago(step.since, now)}.`
      : `In line for the ${thing(step.format)} maker. Asked ${ago(step.since, now)}.`;
    case 'failed': return `Failed: ${step.reason}`;
    default: return '';
  }
}

/** Written → its picture or video → a yes (or planned). `at`: 0, 1 or 2. */
function Steps({ format, at, last, failed }: { format: MediaFormat; at: number; last: string; failed: boolean }) {
  const names = ['Written', format === 'video' ? 'Video' : 'Picture', last];
  return (
    <ol aria-label="Steps" className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      {names.map((name, i) => (
        <li
          key={name} aria-current={i === at ? 'step' : undefined}
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5',
            i < at ? 'text-muted-foreground' : i === at ? (failed ? 'bg-destructive-soft font-medium text-destructive-soft-foreground' : 'bg-info-soft font-medium text-info-soft-foreground') : 'text-muted-foreground/60',
          )}
        >
          {i < at && <Check className="h-3 w-3" aria-hidden />}{name}
        </li>
      ))}
    </ol>
  );
}

interface Props {
  /** The autopilot's ideas that are not out yet. */
  ideas: Idea[];
  media: MediaJob[];
  mode: AutopilotMode;
  canEdit: boolean;
  /** A post is being written right now ("Make one post now"), of this kind. */
  writing: MediaFormat | null;
  accounts: Map<string, SocialAccount>;
  /** The buttons of one idea at its step. */
  actions: (idea: Idea, step: Step) => React.ReactNode;
  when: (d: Date | null) => string;
  /** The list reads itself again while something is being made. */
  live: boolean;
  now: number;
}

const CARD = 'rounded-lg border border-border bg-card';
const HEAD = 'border-b border-border px-4 py-3';

export const AutopilotLive: React.FC<Props> = ({ ideas, media, mode, canEdit, writing, accounts, actions, when, live, now }) => {
  const rows = liveIdeas(ideas, media);
  const lastStep = (step: Step | null): string => (step?.kind === 'planned' || (mode === 'auto' && step?.kind !== 'ready') ? 'Planned' : 'Your yes');

  return (
    <section aria-label="Being made now" className={CARD}>
      <div className={`${HEAD} flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1`}>
        <h3 className="text-sm font-semibold">Being made now{rows.length > 0 ? ` (${rows.length})` : ''}</h3>
        {live && <p className="text-xs text-muted-foreground">Updates by itself.</p>}
      </div>
      {rows.length === 0 && !writing ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">
          {mode === 'off' ? 'Nothing here. Switch the autopilot on below.'
            : `Nothing is being made right now. New posts appear here after the next plan${canEdit ? ', or press Make one post now' : ''}.`}
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {writing && (
            <li aria-label={`A new ${writing === 'video' ? 'reel' : 'picture'}`} className="flex flex-wrap gap-3 px-4 py-3">
              <div className="h-20 w-16 shrink-0 animate-pulse rounded-md border border-border bg-muted" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground">A new {writing === 'video' ? 'reel' : 'picture'}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">It writes the post and what the {thing(writing)} shows. This takes a minute or two.</p>
                <Steps format={writing} at={0} last={mode === 'auto' ? 'Planned' : 'Your yes'} failed={false} />
              </div>
              <div className="flex shrink-0 items-start"><StatusPill tone="info" pulse>Writing</StatusPill></div>
            </li>
          )}
          {rows.map(({ idea, step }) => {
            const post = idea.first;
            const format = post.idea?.format ?? (step.kind === 'making' || step.kind === 'waiting' ? step.format : post.media?.kind === 'video' ? 'video' : 'image');
            const platforms = idea.posts.map((p) => { const a = accounts.get(p.accountId ?? ''); return a && isPlatform(a.provider) ? PLATFORM_NAME[a.provider] : 'Account'; });
            const badge = pill(step, when);
            const words = detail(step, now);
            const at = step.kind === 'ready' || step.kind === 'planned' ? 2 : 1;
            return (
              <li key={idea.id} className="flex flex-wrap gap-3 px-4 py-3" aria-label={post.title}>
                <MediaThumb media={post.media} title={post.title} onOpen={() => { if (post.media) window.open(post.media.url, '_blank', 'noopener'); }} className={cn('h-20 w-16 shrink-0', !post.media && step.kind !== 'failed' && 'animate-pulse')} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">{post.title}</p>
                  <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-sm text-muted-foreground">{post.body}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{[...new Set(platforms)].join(', ')}{post.scheduledAt && step.kind !== 'planned' ? ` · ${when(post.scheduledAt)}` : ''}</p>
                  {post.idea?.experiment && <p className="mt-1 text-xs text-muted-foreground"><span className="font-medium text-foreground">It tries:</span> {post.idea.experiment}</p>}
                  {post.idea?.improves && <p className="mt-1 text-xs text-muted-foreground">A better version of “{post.idea.improves}”, which did weakly.</p>}
                  {words && <p className={cn('mt-1 text-xs', step.kind === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>{words}</p>}
                  <Steps format={format} at={at} last={lastStep(step)} failed={step.kind === 'failed'} />
                </div>
                <div className="flex shrink-0 flex-wrap items-start justify-end gap-2">
                  <StatusPill tone={badge.tone} pulse={badge.pulse}>{badge.text}</StatusPill>
                  {actions(idea, step)}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
