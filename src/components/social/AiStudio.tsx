// The AI Studio of Social media: one page, three steps.
//   1. Write: a few words in, a post out (title, caption, hashtags, tags),
//      written with the latest trends. Everything stays editable.
//   2. Make the picture or the video (up to 30 seconds), from a prompt the
//      writer made. While the maker is paused: the free simple video, or the
//      person's own file.
//   3. Open it in the New post window, filled in. The Studio never posts by
//      itself: the person checks and presses Post there.
// The work is kept for the session (src/lib/socialStudio.ts), so a look at
// another tab loses nothing.
import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Clapperboard, Film, ImageIcon, Loader2, RotateCcw, Send, Sparkles, Upload, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { SetupHint } from '@/components/common/SetupHint';
import { OutOfCreditsHint } from '@/components/credits/OutOfCreditsHint';
import { SimpleVideoMaker, type SimpleVideoDone } from '@/components/social/SimpleVideoMaker';
import { useCredits } from '@/hooks/useCredits';
import { publicMessage, publicText } from '@/lib/publicError';
import { UPLOAD_ACCEPT, fileProblem, postableAccounts } from '@/lib/socialCompose';
import {
  STUDIO_LENGTHS, composedFrom, creditsWord, emptyStudioWork, jobWords, mediaCredits, stepCredits, stillMakingJob, studioMedia as studioFile,
  studioWorkOf, subscribeStudioWork, updateStudioWork, type ComposerStart, type StudioLength, type StudioWork,
} from '@/lib/socialStudio';
import { cn } from '@/lib/utils';
import { autopilotReady } from '@/services/social/autopilot';
import {
  MEDIA_PAUSED_OWNER, MEDIA_PAUSED_SENTENCE, STUDIO_FAILED_MESSAGE, StudioError, VOICE_MAX_SECONDS, studioJob, studioMedia, studioWrite,
} from '@/services/social/studio';
import { uploadSocialMedia } from '@/services/supabase/social';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { ABOUT_MAX } from '../../../api/_social/shared/compose';
import { PLATFORM_NAME, hashtags as hashtagLine, type Platform } from '../../../api/_social/shared/platforms';
import type { AutopilotReady, MediaFormat } from '../../../api/_social/shared/autopilot';
import { STUDIO_FAILED, STUDIO_PROMPT_MAX } from '../../../api/_social/shared/studio';
import type { SocialAccount } from '@/types/social';

interface Props {
  workspaceId: string;
  accounts: SocialAccount[];
  /** Opens the New post window filled with the Studio's post. */
  onOpenComposer: (start: ComposerStart) => void;
}

/** How often a picture or video is asked about while it is being made. */
export const LOOK_EVERY_MS = 5_000;
/** ... and while the maker is paused (it carries on by itself, later). */
export const LOOK_PAUSED_EVERY_MS = 30_000;
/** After this many looks in a row that fail, the page stops asking until the person says so. */
const LOOKS_THAT_MAY_FAIL = 3;

const WRITE_FAILED = 'The post could not be written just now. Please try again.';
const UPLOAD_FAILED = 'The file could not be uploaded. It may be too large. Try again.';
const CARD = 'rounded-xl border border-border bg-card';
const FIELD = 'flex min-w-0 flex-col gap-1.5';
const HINT = 'text-xs text-muted-foreground';
/** A button whose words may wrap on a narrow phone. */
const WRAP = 'h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left';

const problemOf = (error: unknown, fallback: string): string =>
  error instanceof StudioError && error.status === 402 ? OUT_OF_CREDITS_MESSAGE : publicMessage(error, fallback);

const day = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** A step's card: its number, its name, a line about it, and what it holds. */
const Step: React.FC<{ n: number; title: string; hint: string; children: React.ReactNode }> = ({ n, title, hint, children }) => (
  <section className={CARD} aria-label={`${n}. ${title}`}>
    <header className="flex items-start gap-3 border-b border-border px-4 py-3 sm:px-5">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground" aria-hidden>{n}</span>
      <div className="min-w-0">
        <h3 className="font-semibold text-foreground">{title}</h3>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
    </header>
    <div className="flex flex-col gap-4 px-4 py-4 sm:px-5">{children}</div>
  </section>
);

/** A row of buttons where one is chosen. */
function Choice<T extends string | number>({ label, value, options, onChange, disabled }: {
  label: string; value: T; options: Array<{ value: T; label: React.ReactNode; name: string }>; onChange: (next: T) => void; disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex w-fit max-w-full flex-wrap gap-1 self-start rounded-md border border-border p-0.5">
      {options.map((o) => (
        <Button
          key={String(o.value)} type="button" size="sm" aria-label={o.name} disabled={disabled}
          variant={value === o.value ? 'secondary' : 'ghost'} aria-pressed={value === o.value} onClick={() => onChange(o.value)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  );
}

/** A problem said in one sentence, with a top-up link when it is the out-of-credits one. */
const Problem: React.FC<{ text: string }> = ({ text }) => (
  <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
    <span className="min-w-0">{text}</span>
    <OutOfCreditsHint message={text} />
  </div>
);

export const AiStudio: React.FC<Props> = ({ workspaceId, accounts, onOpenComposer }) => {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const work = useSyncExternalStore(subscribeStudioWork, () => studioWorkOf(workspaceId));
  const update = useCallback((change: (w: StudioWork) => StudioWork) => updateStudioWork(workspaceId, change), [workspaceId]);
  const patch = useCallback((p: Partial<StudioWork>) => update((w) => ({ ...w, ...p })), [update]);

  const [ready, setReady] = useState<AutopilotReady | null>(null);
  useEffect(() => {
    let live = true;
    autopilotReady().then((r) => { if (live) setReady(r); }).catch(() => { if (live) setReady(null); });
    return () => { live = false; };
  }, []);
  const { credits } = useCredits();

  // ── Where it goes ──
  const connected = useMemo(() => postableAccounts(accounts).filter((a) => a.status === 'connected'), [accounts]);
  const ticked = useMemo(() => {
    const wanted = work.accountIds ?? connected.map((a) => a.id);
    return connected.filter((a) => wanted.includes(a.id)).map((a) => a.id);
  }, [work.accountIds, connected]);
  const platforms = useMemo(() => {
    const out: Platform[] = [];
    for (const a of connected) if (ticked.includes(a.id) && !out.includes(a.provider)) out.push(a.provider);
    return out;
  }, [connected, ticked]);
  const tick = (accountId: string, on: boolean) =>
    patch({ accountIds: on ? [...ticked, accountId] : ticked.filter((v) => v !== accountId) });

  const video = work.kind === 'video';
  const canSpeak = video && work.seconds <= VOICE_MAX_SECONDS;

  // ── 1. Write ──
  const writingOff = ready?.writing === false;
  const write = async () => {
    const about = work.about.trim();
    if (!about || work.writing || writingOff) return;
    const round = work.round;
    patch({ writing: true, writeProblem: null });
    try {
      const written = await studioWrite({
        workspaceId, about, platforms, mediaKind: work.kind, freshTrends: work.fresh, ...(video ? { seconds: work.seconds } : {}),
      });
      update((w) => (w.round !== round ? w : {
        ...w, written, title: written.title, caption: written.text, hashtags: hashtagLine(written.hashtags), tags: written.tags.join(', '),
        prompts: { image: written.imagePrompt, video: written.videoPrompt },
      }));
    } catch (error) {
      update((w) => (w.round !== round ? w : { ...w, writeProblem: problemOf(error, WRITE_FAILED) }));
    } finally {
      update((w) => (w.round !== round ? w : { ...w, writing: false }));
    }
  };
  const writeCost = stepCredits(credits, 'social_ai');
  const trendsCost = work.fresh ? stepCredits(credits, 'social_research') : null;

  // ── 2. Make the picture or video ──
  const mediaOff = ready?.media === false;
  const paused = !mediaOff && (ready?.mediaPaused === true || work.pausedSeen || work.job?.status === 'paused');
  const canMake = !mediaOff && !paused;
  const making = stillMakingJob(work.job);
  const prompt = work.prompts[work.kind];
  const promptMax = work.kind === 'image' ? STUDIO_PROMPT_MAX.image : work.seconds <= VOICE_MAX_SECONDS ? STUDIO_PROMPT_MAX.shortVideo : STUDIO_PROMPT_MAX.longVideo;
  const makeCost = mediaCredits(credits, work.kind, work.seconds);
  const again = Boolean(work.job && work.job.kind === work.kind && !making);
  const makeLabel = again ? 'Make it again' : video ? `Make the video (${work.seconds} s)` : 'Make the picture';

  const make = async () => {
    const words = prompt.trim();
    if (!words || making || work.starting || !canMake) return;
    const round = work.round;
    const kind: MediaFormat = work.kind;
    const seconds = work.seconds;
    patch({ starting: true, mediaProblem: null });
    setLookFailed(false);
    looksFailed.current = 0;
    try {
      const { jobId } = await studioMedia(kind === 'video'
        ? { workspaceId, kind, prompt: words, seconds, withVoice: canSpeak && work.voice }
        : { workspaceId, kind, prompt: words });
      update((w) => (w.round !== round ? w : { ...w, job: { id: jobId, kind, ...(kind === 'video' ? { seconds } : {}), status: 'waiting' } }));
    } catch (error) {
      const pausedNow = error instanceof StudioError && error.paused;
      update((w) => (w.round !== round ? w : pausedNow ? { ...w, pausedSeen: true } : { ...w, mediaProblem: problemOf(error, STUDIO_FAILED_MESSAGE) }));
    } finally {
      update((w) => (w.round !== round ? w : { ...w, starting: false }));
    }
  };

  // While a picture or video is being made: ask how it is doing every few seconds (each look also moves it on).
  const [lookFailed, setLookFailed] = useState(false);
  const looksFailed = useRef(0);
  const [lookAgain, setLookAgain] = useState(0);
  const job = work.job;
  useEffect(() => {
    if (!job || !stillMakingJob(job) || lookFailed) return undefined;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const next = await studioJob(workspaceId, job.id);
          looksFailed.current = 0;
          update((w) => {
            if (w.job?.id !== job.id) return w;
            const done = next.status === 'done' && next.url;
            return {
              ...w,
              job: { ...w.job, status: next.status === 'done' && !next.url ? 'failed' : next.status, ...(next.reason ? { reason: next.reason } : {}) },
              ...(done ? { media: studioFile(next.url as string, job.kind), mediaFrom: 'ai' as const } : {}),
            };
          });
        } catch (error) {
          if (error instanceof StudioError && error.status === 404) {
            update((w) => (w.job?.id !== job.id ? w : { ...w, job: { ...w.job, status: 'failed', reason: publicMessage(error, STUDIO_FAILED) } }));
            return;
          }
          looksFailed.current += 1;
          if (looksFailed.current >= LOOKS_THAT_MAY_FAIL) setLookFailed(true);
          else setLookAgain((n) => n + 1);
        }
      })();
    }, job.status === 'paused' ? LOOK_PAUSED_EVERY_MS : LOOK_EVERY_MS);
    return () => window.clearTimeout(timer);
  }, [job, workspaceId, update, lookFailed, lookAgain]);

  // The free simple video: offered by itself while the maker cannot make anything, or when asked for.
  const [simpleWanted, setSimpleWanted] = useState(false);
  const showSimple = simpleWanted || ((paused || mediaOff) && work.mediaFrom !== 'simple');
  const takeFile = async (file: File, from: 'simple' | 'own') => {
    const round = work.round;
    patch({ uploading: true });
    try {
      const uploaded = await uploadSocialMedia(workspaceId, file);
      update((w) => (w.round !== round ? w : { ...w, media: uploaded, mediaFrom: from }));
      if (from === 'simple') setSimpleWanted(false);
    } catch (error) {
      toast.error(publicMessage(error, UPLOAD_FAILED));
    } finally {
      update((w) => (w.round !== round ? w : { ...w, uploading: false }));
    }
  };
  const pickOwn = (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = '';
    if (!file) return;
    const problem = fileProblem(file);
    if (problem) { toast.error(problem); return; }
    void takeFile(file, 'own');
  };
  const takeSimple = (done: SimpleVideoDone) => { void takeFile(done.file, 'simple'); };

  // ── 3. Post it ──
  const openComposer = () => {
    if (!work.written) return;
    onOpenComposer({ written: composedFrom(work), media: work.media, accountIds: ticked });
  };

  const startAgain = () => {
    setSimpleWanted(false);
    setLookFailed(false);
    // A new round: what is still on its way for the old one is dropped when it comes.
    update((w) => emptyStudioWork(w.round + 1));
  };

  const failedReason = job?.status === 'failed' ? publicText(job.reason ?? '', STUDIO_FAILED) : null;

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 pt-3" aria-label="AI Studio" role="region">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Wand2 className="h-5 w-5 text-primary" aria-hidden />AI Studio</h2>
          <p className="text-sm text-muted-foreground">Write a post with AI, make its picture or video, then post it. Nothing is posted until you press Post.</p>
        </div>
        <Button variant="outline" size="sm" onClick={startAgain}><RotateCcw aria-hidden />Start again</Button>
      </div>

      {/* The whole width of the page: writing on the left, making and posting on the right. One column on a narrow screen. */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
      <Step n={1} title="Write" hint="A few words are enough. The AI writes the title, the caption, the hashtags and the tags.">
        <div className={FIELD}>
          <Label htmlFor={`${id}-about`}>What is the post about?</Label>
          <Textarea
            id={`${id}-about`} rows={3} maxLength={ABOUT_MAX} value={work.about} disabled={work.writing}
            onChange={(e) => patch({ about: e.target.value })}
            placeholder="New teeth whitening offer, 20% off in December"
          />
        </div>

        <div className={FIELD}>
          <span className="text-sm font-medium text-foreground">Where it goes</span>
          {connected.length === 0 ? (
            <p className={HINT}>No account is connected yet. The post is written to work anywhere.</p>
          ) : (
            <div role="group" aria-label="Where it goes" className="flex flex-wrap gap-2">
              {connected.map((a) => (
                <label key={a.id} className="flex min-w-0 max-w-full items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm">
                  <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={ticked.includes(a.id)} disabled={work.writing} onChange={(e) => tick(a.id, e.target.checked)} />
                  <span className="font-medium text-foreground">{PLATFORM_NAME[a.provider]}</span>
                  <span className="min-w-0 truncate text-muted-foreground">{a.displayName}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex items-start gap-3">
            <Switch id={`${id}-fresh`} checked={work.fresh} disabled={work.writing} onCheckedChange={(on) => patch({ fresh: on })} />
            <div className="min-w-0">
              <Label htmlFor={`${id}-fresh`}>Use the latest trends</Label>
              <p className={HINT}>Looks at what is working right now. Older than 3 days: looked up again first (a minute or two more).</p>
            </div>
          </div>
          <div className={FIELD}>
            <span className="text-sm font-medium text-foreground">Picture or video</span>
            <Choice
              label="Picture or video" value={work.kind} disabled={work.writing}
              onChange={(kind) => patch({ kind })}
              options={[
                { value: 'image', name: 'Picture', label: <><ImageIcon aria-hidden />Picture</> },
                { value: 'video', name: 'Video', label: <><Film aria-hidden />Video</> },
              ]}
            />
          </div>
          {video && (
            <div className={FIELD}>
              <span className="text-sm font-medium text-foreground">Video length</span>
              <Choice<StudioLength>
                label="Video length" value={work.seconds} disabled={work.writing}
                onChange={(seconds) => patch({ seconds, ...(seconds > VOICE_MAX_SECONDS ? { voice: false } : {}) })}
                options={STUDIO_LENGTHS.map((s) => ({ value: s, name: `${s} s`, label: `${s} s` }))}
              />
            </div>
          )}
          {canSpeak && (
            <div className="flex items-start gap-3">
              <Switch id={`${id}-voice`} checked={work.voice} onCheckedChange={(on) => patch({ voice: on })} />
              <div className="min-w-0">
                <Label htmlFor={`${id}-voice`}>Speaks a line</Label>
                <p className={HINT}>A voice says one line. Only for a video of 8 seconds.</p>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button disabled={!work.about.trim() || work.writing || writingOff} onClick={() => void write()}>
            {work.writing ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
            {work.writing ? 'Writing…' : 'Write it'}
          </Button>
          {work.writing ? (
            <span className={HINT} role="status">{work.fresh ? 'Writing, with a look at the trends. This can take 2–3 minutes.' : 'Writing. This takes up to a minute.'}</span>
          ) : writeCost !== null ? (
            <span className={HINT}>
              {`Writing uses about ${creditsWord(writeCost)}.`}
              {trendsCost !== null ? ` Looking up the trends may use up to ${creditsWord(trendsCost)} more, only when they are older than 3 days.` : ''}
            </span>
          ) : null}
        </div>
        {writingOff && (
          <p className="text-sm text-muted-foreground">
            <span>Writing with AI is not available just now.</span>{' '}
            <SetupHint other="">Add ANTHROPIC_API_KEY in the server settings (Vercel), then redeploy.</SetupHint>
          </p>
        )}
        {work.writeProblem && <Problem text={work.writeProblem} />}

        {work.written && (
          <div className="flex flex-col gap-3 rounded-lg border border-primary/25 bg-primary/5 p-3 sm:p-4">
            <div className={FIELD}>
              <Label htmlFor={`${id}-title`}>Title</Label>
              <Input id={`${id}-title`} value={work.title} onChange={(e) => patch({ title: e.target.value })} />
            </div>
            <div className={FIELD}>
              <Label htmlFor={`${id}-caption`}>Caption</Label>
              <Textarea id={`${id}-caption`} rows={5} value={work.caption} onChange={(e) => patch({ caption: e.target.value })} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className={FIELD}>
                <Label htmlFor={`${id}-hashtags`}>Hashtags</Label>
                <Input id={`${id}-hashtags`} value={work.hashtags} onChange={(e) => patch({ hashtags: e.target.value })} placeholder="#smile #whitening" />
                <p className={HINT}>Added at the end of the captions.</p>
              </div>
              <div className={FIELD}>
                <Label htmlFor={`${id}-tags`}>Tags</Label>
                <Input id={`${id}-tags`} value={work.tags} onChange={(e) => patch({ tags: e.target.value })} placeholder="teeth whitening, dentist" />
                <p className={HINT}>A comma between tags. They are YouTube’s search tags.</p>
              </div>
            </div>
            <ul aria-label="Trends used" className="flex flex-wrap gap-1.5">
              {work.written.trendsUsed ? (
                <>
                  <li className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">Latest trends</li>
                  {work.written.trendsAt && <li className="rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">Looked up {day(work.written.trendsAt)}</li>}
                </>
              ) : (
                <li className="rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">No trends this time</li>
              )}
            </ul>
          </div>
        )}
      </Step>


        <div className="flex min-w-0 flex-col gap-4">
      <Step n={2} title={video ? 'Make the video' : 'Make the picture'} hint={video ? `A video of ${work.seconds} seconds, made by AI. It takes a few minutes.` : 'A picture made by AI. It takes about a minute.'}>
        {mediaOff && (
          <div role="status" className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-foreground">
            <p>Making pictures and videos with AI is not available just now. You can make a simple video from your own pictures, or use your own picture or video.</p>
            <p className="mt-1"><SetupHint other="">Add RUNWAYML_API_SECRET in the server settings (Vercel), then redeploy.</SetupHint></p>
          </div>
        )}
        {paused && (
          <div className="rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning-soft-foreground">
            <p className="font-medium">{MEDIA_PAUSED_SENTENCE}</p>
            <p className="mt-1"><SetupHint other="">{MEDIA_PAUSED_OWNER}</SetupHint></p>
          </div>
        )}

        {canMake && (
          <>
            <div className={FIELD}>
              <Label htmlFor={`${id}-prompt`}>{video ? 'What the video shows' : 'What the picture shows'}</Label>
              <Textarea
                id={`${id}-prompt`} rows={4} maxLength={promptMax} value={prompt}
                onChange={(e) => update((w) => ({ ...w, prompts: { ...w.prompts, [w.kind]: e.target.value } }))}
                placeholder={work.written ? '' : 'Write the post first, or say here what it should show.'}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button disabled={!prompt.trim() || making || work.starting} onClick={() => void make()}>
                {work.starting ? <Loader2 className="animate-spin" aria-hidden /> : again ? <RotateCcw aria-hidden /> : <Wand2 aria-hidden />}
                {makeLabel}
              </Button>
              {makeCost !== null && <span className={HINT}>{`The ${video ? 'video' : 'picture'} uses about ${creditsWord(makeCost)}.`}</span>}
            </div>
          </>
        )}

        {job && making && (
          <div role="status" aria-label="How it is going" className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden />
            <span className="min-w-0">{jobWords(job)}</span>
          </div>
        )}
        {lookFailed && making && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>We could not check how it is going just now.</span>
            <Button size="sm" variant="outline" onClick={() => { looksFailed.current = 0; setLookFailed(false); }}>Look again</Button>
          </div>
        )}
        {failedReason && <Problem text={failedReason} />}
        {work.mediaProblem && <Problem text={work.mediaProblem} />}

        {work.media && (
          <figure className="flex min-w-0 flex-col items-start gap-2">
            {work.media.kind === 'video'
              ? <video src={work.media.url} aria-label="The video" controls preload="metadata" className="max-h-[28rem] w-auto max-w-full rounded-lg bg-black" />
              : <img src={work.media.url} alt="The picture" className="max-h-[28rem] w-auto max-w-full rounded-lg object-contain" />}
            <figcaption className={HINT}>
              {work.mediaFrom === 'own' ? 'Your own file' : work.mediaFrom === 'simple' ? 'Your simple video' : 'Made by AI'}. It goes with the post.
            </figcaption>
          </figure>
        )}

        {showSimple ? (
          <div className="rounded-lg border border-border p-3 sm:p-4">
            <SimpleVideoMaker hook={work.title} caption={work.caption} defaultSeconds={work.seconds} onDone={takeSimple} />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInput} type="file" accept={UPLOAD_ACCEPT} className="sr-only" aria-label="Use my own picture or video"
            onChange={(e) => pickOwn(e.target.files?.[0])}
          />
          <Button variant="outline" size="sm" className={WRAP} disabled={work.uploading} onClick={() => fileInput.current?.click()}>
            {work.uploading ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
            {work.uploading ? 'Uploading…' : 'Use my own picture or video'}
          </Button>
          {!showSimple && (
            <Button variant="ghost" size="sm" className={WRAP} onClick={() => setSimpleWanted(true)}>
              <Clapperboard aria-hidden />{work.mediaFrom === 'simple' ? 'Make another simple video' : 'Make a free simple video from your pictures'}
            </Button>
          )}
        </div>
      </Step>

      <Step n={3} title="Post it" hint="Opens the New post window with everything filled in. Check it there, then press Post.">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button disabled={!work.written} onClick={openComposer}><Send aria-hidden />Open in New post</Button>
          <span className={cn(HINT, 'min-w-0')}>
            {!work.written
              ? 'Write the post first.'
              : work.media
                ? `With ${work.media.kind === 'video' ? 'the video' : 'the picture'}.`
                : 'No picture or video yet. YouTube and TikTok need a video.'}
          </span>
        </div>
      </Step>
        </div>
      </div>
    </div>
  );
};

export default AiStudio;
