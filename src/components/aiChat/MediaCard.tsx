// One reel or picture in the chat, after the person said yes: the steps while
// it is made ("Writing the caption", "In line", "Making the video…"), then the
// finished preview with its caption, its hashtags and two buttons. It never
// posts: "Open in New post" hands it to the Social media page.
//
// The work is the chat message's own (src/lib/aiChat/media.ts). While the
// maker has the job this card asks how it is doing every few seconds and tells
// the page each change, which keeps it with the message. So it carries on
// after the person left the AI page and came back, and a chat opened days
// later shows the finished file at once.
//
// Motion (occasional, takes minutes: it says "working" and lets the result
// arrive without a jump): the shared AI kit's steps while it is made, the
// preview rises in once (ai-rise), its lines follow 45 ms apart, the buttons
// give under the finger. For somebody who asked for less motion everything
// only fades (src/index.css).
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { RotateCcw, Send } from 'lucide-react';
import { AiReveal, AiWorking } from '@/components/common/AiMotion';
import { SetupHint } from '@/components/common/SetupHint';
import { OutOfCreditsHint } from '@/components/credits/OutOfCreditsHint';
import { Button } from '@/components/ui/button';
import { useCredits } from '@/hooks/useCredits';
import {
  MEDIA_INTERRUPTED, MEDIA_LOOK_MS, MEDIA_LOOK_PAUSED_MS, MEDIA_LOOKS_THAT_MAY_FAIL, liveMedia, lookLost, lookedAt, mediaCostWords, mediaInterrupted, mediaSteps,
  stillMaking, subscribeLiveMedia, type MediaWork,
} from '@/lib/aiChat/media';
import { studioJob } from '@/services/social/studio';
import { MEDIA_PAUSED_OWNER, MEDIA_PAUSED_SENTENCE } from '../../../api/_social/shared/autopilot';
import { hashtags as hashtagLine } from '../../../api/_social/shared/platforms';

/** Where the free simple video is made while the maker is paused. */
export const STUDIO_PATH = '/social?tab=studio';

const PRESS = 'rounded-full px-4 transition-[background-color,transform,opacity] duration-150 ease-out active:scale-[0.97]';
const HINT = 'text-xs text-muted-foreground';

export { MediaCost } from './MediaCost';

type Props = {
  work: MediaWork;
  /** The person may have reels made (it can change after the reel was made). */
  canMake: boolean;
  /** The work changed: a look at the job, or a start made before the page was left. */
  onChange: (work: MediaWork) => void;
  onAgain: () => void;
  onOpenPost: (work: MediaWork) => void;
};

export const MediaCard: React.FC<Props> = ({ work: kept, canMake, onChange, onAgain, onOpenPost }) => {
  const { credits } = useCredits();
  // A start made in this visit may be further on than the message says (the page was left and opened again).
  const live = useSyncExternalStore(subscribeLiveMedia, () => liveMedia(kept.runId));
  const work = live && live.rev > kept.rev ? live : kept;
  const told = useRef(onChange);
  told.current = onChange;
  useEffect(() => {
    if (live && live.rev > kept.rev) told.current(live);
  }, [live, kept.rev]);

  // While the maker has the job: ask how it is doing. The first look is at once, then every few seconds.
  const [lookFailed, setLookFailed] = useState(false);
  const [lookAgain, setLookAgain] = useState(0);
  const looksFailed = useRef(0);
  const looked = useRef<string | null>(null);
  const making = stillMaking(work);
  useEffect(() => {
    if (!making || !work.jobId || lookFailed) return undefined;
    const jobId = work.jobId;
    const first = looked.current !== jobId;
    // An answer that comes after this card moved on (another start, or the page was left) is dropped: the next look asks again.
    let stopped = false;
    const timer = window.setTimeout(() => {
      looked.current = jobId;
      void (async () => {
        try {
          const job = await studioJob(work.workspaceId, jobId);
          if (stopped) return;
          const next = lookedAt(work, job);
          looksFailed.current = 0;
          if (next !== work) told.current(next);
          else setLookAgain((n) => n + 1);
        } catch (error) {
          if (stopped) return;
          if (error && typeof error === 'object' && (error as { status?: unknown }).status === 404) {
            told.current(lookLost(work));
            return;
          }
          looksFailed.current += 1;
          if (looksFailed.current >= MEDIA_LOOKS_THAT_MAY_FAIL) setLookFailed(true);
          else setLookAgain((n) => n + 1);
        }
      })();
    }, first ? 0 : work.status === 'paused' ? MEDIA_LOOK_PAUSED_MS : MEDIA_LOOK_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // `work` changes only when a look changed it; `lookAgain` asks once more when it did not.
  }, [making, work, lookFailed, lookAgain]);

  const video = work.kind === 'video';
  const cutOff = mediaInterrupted(work);
  const busy = !cutOff && (work.stage === 'writing' || work.stage === 'starting' || work.stage === 'making');
  const failed = work.stage === 'failed' || cutOff;
  const done = work.stage === 'done' && Boolean(work.url);
  const againCost = canMake ? mediaCostWords(credits, work.kind, work.seconds, !(work.written && work.prompt)) : null;
  const tags = work.written ? hashtagLine(work.written.hashtags) : '';

  const pausedNote = (
    <p className="text-sm text-muted-foreground">
      <span>{MEDIA_PAUSED_SENTENCE}</span>{' '}
      <Link to={STUDIO_PATH} className="font-medium text-primary underline-offset-4 hover:underline">Open the AI Studio</Link>
      <span className="block"><SetupHint other="">{MEDIA_PAUSED_OWNER}</SetupHint></span>
    </p>
  );

  const buttons = (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      {work.written && (
        <Button type="button" size="sm" className={PRESS} onClick={() => onOpenPost(work)}>
          <Send aria-hidden />Open in New post
        </Button>
      )}
      {canMake && !busy && (
        <Button type="button" size="sm" variant={work.written ? 'ghost' : 'default'} className={PRESS} onClick={onAgain}>
          <RotateCcw aria-hidden />{failed ? 'Try again' : 'Make it again'}
        </Button>
      )}
    </div>
  );

  if (busy) {
    const steps = mediaSteps(work);
    return (
      <div className="rounded-2xl bg-foreground/[0.04] p-4">
        <AiWorking label={steps.label} steps={steps.steps} at={steps.at} />
        {work.status === 'paused' && <div className="mt-3 pl-6">{pausedNote}</div>}
        {lookFailed && (
          <div className="mt-3 flex flex-wrap items-center gap-2 pl-6 text-sm text-muted-foreground">
            <span>We could not check how it is going just now.</span>
            <Button type="button" size="sm" variant="outline" className={PRESS} onClick={() => { looksFailed.current = 0; looked.current = null; setLookFailed(false); }}>Look again</Button>
          </div>
        )}
      </div>
    );
  }

  if (done) {
    return (
      <figure className="ai-rise flex flex-col gap-4 rounded-2xl bg-foreground/[0.04] p-3 sm:flex-row sm:p-4">
        {video
          ? <video src={work.url ?? undefined} aria-label="The reel" controls playsInline preload="metadata" className="max-h-[26rem] w-auto max-w-full shrink-0 self-start rounded-xl bg-black sm:max-w-[14rem]" />
          : <img src={work.url ?? undefined} alt="The picture" className="max-h-[26rem] w-auto max-w-full shrink-0 self-start rounded-xl object-contain sm:max-w-[16rem]" />}
        <figcaption className="flex min-w-0 flex-1 flex-col gap-2">
          <AiReveal>
            <p className={HINT}>{video ? `The reel is ready (${work.seconds} seconds). It is not posted.` : 'The picture is ready. It is not posted.'}</p>
            {work.written?.title ? <p className="text-sm font-semibold text-foreground">{work.written.title}</p> : null}
            {work.written?.text ? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{work.written.text}</p> : null}
            {tags ? <p className="break-words text-sm text-primary">{tags}</p> : null}
            {buttons}
            {againCost ? <p className={HINT}>{`Making it again ${againCost.charAt(0).toLowerCase()}${againCost.slice(1)}`}</p> : null}
          </AiReveal>
        </figcaption>
      </figure>
    );
  }

  // It stopped: why, in one plain sentence, and what can still be done.
  const problem = cutOff ? MEDIA_INTERRUPTED : work.problem ?? '';
  return (
    <div className="ai-rise-sm flex flex-col gap-2 rounded-2xl bg-foreground/[0.04] p-4">
      {work.paused ? pausedNote : (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-destructive">
          <span className="min-w-0">{problem}</span>
          <OutOfCreditsHint message={problem} />
        </div>
      )}
      {work.written?.text ? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">{work.written.text}</p> : null}
      {buttons}
    </div>
  );
};

export default MediaCard;
