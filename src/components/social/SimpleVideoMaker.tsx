// The free simple video maker.
//
// When the paid AI video maker has no credit, a person can still make a short
// upright video (9:16) here, in their own browser, for free: up to 5 of their
// own pictures moving slowly, with a hook line and then the caption lines on
// top, one after another. They choose 8, 15, 20 or 30 seconds, press "Make the
// video", watch it being made, see it, and press "Use this video".
//
// Self-contained: it does not upload or post. `onDone` gets the finished file;
// the page that shows this (the Social "AI Studio") uploads it with
// uploadSocialMedia and posts it as it does any other video.
//
//   <SimpleVideoMaker
//     hook={written.hook} caption={written.caption}
//     onDone={async ({ file }) => setMedia(await uploadSocialMedia(workspaceId, file))}
//   />
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Clapperboard, ImagePlus, Loader2, RotateCcw, Square, Upload, X as XIcon } from 'lucide-react';
import {
  MAX_PICTURES, PICTURE_ACCEPT, VIDEO_LENGTHS, captionLines, cardsThatFit, pictureProblem, simpleVideoFileName,
  type VideoLength,
} from '@/lib/simpleVideo';
import { WEBM_ONLY_MESSAGE, makeSimpleVideo, type MakeSimpleVideoInput, type SimpleVideoOutput } from '@/lib/simpleVideoRender';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';

/** What "Use this video" hands over. */
export interface SimpleVideoDone {
  /** The video as a file, named after the hook (smile-brighter.mp4), ready for uploadSocialMedia. */
  file: File;
  /** video/mp4, or video/webm in a browser that cannot make MP4 (Firefox). */
  mime: string;
  seconds: number;
}

/** Makes the video. The real one draws on a canvas; a test passes a stand-in. */
export type SimpleVideoMake = (input: MakeSimpleVideoInput) => Promise<SimpleVideoOutput>;

export interface SimpleVideoMakerProps {
  /** The hook line to start with (from the Studio's AI writer). When it changes, the box takes the new words. */
  hook?: string;
  /** The caption to start with. Each sentence or line becomes one line on the video; hashtags and links are left out. */
  caption?: string;
  /** The length chosen at the start. 15 seconds when not given. */
  defaultSeconds?: VideoLength;
  /** Called with the finished video when the person presses "Use this video". */
  onDone: (video: SimpleVideoDone) => void;
  /** Makes the video. Leave it out: the browser maker is used. Tests pass a stand-in. */
  make?: SimpleVideoMake;
  className?: string;
}

interface Picture { key: number; file: File; url: string }
interface Made extends SimpleVideoOutput { url: string }

const STEP = 'text-sm font-semibold text-foreground';
const HINT = 'text-xs text-muted-foreground';
const MAKE_FAILED = 'The video could not be made. Please try again.';
const HOOK_MAX = 120;

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

export const SimpleVideoMaker: React.FC<SimpleVideoMakerProps> = ({
  hook: hookProp, caption: captionProp, defaultSeconds = 15, onDone, make = makeSimpleVideo, className,
}) => {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const nextKey = useRef(1);

  const [pictures, setPictures] = useState<Picture[]>([]);
  const [hook, setHook] = useState(hookProp ?? '');
  const [caption, setCaption] = useState(captionProp ?? '');
  const [seconds, setSeconds] = useState<VideoLength>(defaultSeconds);
  const [making, setMaking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [made, setMade] = useState<Made | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // New words from the Studio replace what is in the boxes.
  useEffect(() => { if (hookProp !== undefined) setHook(hookProp); }, [hookProp]);
  useEffect(() => { if (captionProp !== undefined) setCaption(captionProp); }, [captionProp]);

  // What must be let go of when this closes: the running video and every preview.
  const live = useRef<{ stop: AbortController | null; urls: Set<string> }>({ stop: null, urls: new Set() });
  useEffect(() => {
    const held = live.current;
    return () => {
      held.stop?.abort();
      held.urls.forEach((url) => URL.revokeObjectURL(url));
      held.urls.clear();
    };
  }, []);
  const keepUrl = (blob: Blob) => { const url = URL.createObjectURL(blob); live.current.urls.add(url); return url; };
  const dropUrl = (url: string) => { URL.revokeObjectURL(url); live.current.urls.delete(url); };

  const lines = useMemo(() => captionLines(caption), [caption]);
  const roomForLines = cardsThatFit(seconds) - (hook.trim() ? 1 : 0);
  const tooMany = lines.length > roomForLines;

  const addPictures = (files: FileList | File[] | null | undefined) => {
    if (!files) return;
    const notes: string[] = [];
    const added: Picture[] = [];
    let full = false;
    for (const file of Array.from(files)) {
      const why = pictureProblem(file);
      if (why) { notes.push(`${file.name}: ${why}`); continue; }
      if (pictures.length + added.length >= MAX_PICTURES) { full = true; continue; }
      added.push({ key: nextKey.current++, file, url: keepUrl(file) });
    }
    if (full) notes.push(`Up to ${MAX_PICTURES} pictures. The others were left out.`);
    setProblem(notes.length ? notes.join(' ') : null);
    if (added.length) setPictures((now) => [...now, ...added]);
    if (fileInput.current) fileInput.current.value = '';
  };

  const removePicture = (key: number) => {
    const picture = pictures.find((p) => p.key === key);
    if (picture) dropUrl(picture.url);
    setPictures((now) => now.filter((p) => p.key !== key));
  };

  const start = async () => {
    if (pictures.length === 0 || making) return;
    if (made) { dropUrl(made.url); setMade(null); }
    const stop = new AbortController();
    live.current.stop = stop;
    setProblem(null);
    setProgress(0);
    setMaking(true);
    try {
      const video = await make({
        pictures: pictures.map((p) => p.file), hook: hook.trim(), lines, seconds,
        onProgress: (done) => { if (!stop.signal.aborted) setProgress(done); },
        signal: stop.signal,
        canvas: canvas.current ?? undefined,
      });
      if (stop.signal.aborted) return;
      setMade({ ...video, url: keepUrl(video.blob) });
    } catch (error) {
      if (!isAbort(error) && !stop.signal.aborted) setProblem(publicMessage(error, MAKE_FAILED));
    } finally {
      if (live.current.stop === stop) {
        live.current.stop = null;
        setMaking(false);
      }
    }
  };

  const stopMaking = () => {
    live.current.stop?.abort();
    live.current.stop = null;
    setMaking(false);
  };

  const use = () => {
    if (!made) return;
    const file = new File([made.blob], simpleVideoFileName(hook, made.mime), { type: made.mime });
    onDone({ file, mime: made.mime, seconds: made.seconds });
  };

  const percent = Math.round(progress * 100);

  return (
    <section className={cn('flex flex-col gap-5', className)} aria-labelledby={`${id}-title`}>
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className="flex items-center gap-2 text-base font-semibold text-foreground">
          <Clapperboard className="h-4 w-4" aria-hidden /> Make a simple video for free
        </h3>
        <p className={HINT}>
          Your own pictures, moving slowly, with your words on top. It is made here in your browser, so it costs nothing.
        </p>
      </div>

      <div className="flex flex-col gap-2" role="group" aria-labelledby={`${id}-pictures`}>
        <h4 id={`${id}-pictures`} className={STEP}>1. Your pictures</h4>
        <input
          ref={fileInput} type="file" accept={PICTURE_ACCEPT} multiple className="sr-only" aria-label="Choose pictures"
          disabled={making} onChange={(e) => addPictures(e.target.files)}
        />
        {pictures.length === 0 ? (
          <button
            type="button" disabled={making}
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); addPictures(e.dataTransfer.files); }}
            className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-foreground/25 px-4 py-8 text-sm text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Upload className="h-5 w-5" aria-hidden />
            <span className="font-medium">Choose up to {MAX_PICTURES} pictures</span>
            <span className={HINT}>Or drop them here. JPG, PNG or WebP. Upright pictures look best.</span>
          </button>
        ) : (
          <div className="flex flex-col gap-2">
            <ul className="flex flex-wrap gap-2">
              {pictures.map((picture, i) => (
                <li key={picture.key} className="relative">
                  <img src={picture.url} alt={`Picture ${i + 1}`} className="h-28 w-[63px] rounded-md border border-border object-cover" />
                  <Button
                    type="button" variant="secondary" size="icon" disabled={making}
                    aria-label={`Remove picture ${i + 1}`} onClick={() => removePicture(picture.key)}
                    className="absolute right-1 top-1 h-6 w-6 rounded-full shadow"
                  >
                    <XIcon className="h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
              {pictures.length < MAX_PICTURES && (
                <li>
                  <button
                    type="button" disabled={making} aria-label="Add pictures"
                    onClick={() => fileInput.current?.click()}
                    className="flex h-28 w-[63px] items-center justify-center rounded-md border border-dashed border-foreground/25 text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  >
                    <ImagePlus className="h-5 w-5" aria-hidden />
                  </button>
                </li>
              )}
            </ul>
            <p className={HINT}>{pictures.length} of {MAX_PICTURES} pictures</p>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3" role="group" aria-labelledby={`${id}-words`}>
        <h4 id={`${id}-words`} className={STEP}>2. Your words</h4>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-hook`}>First line (the hook)</Label>
          <Input
            id={`${id}-hook`} value={hook} maxLength={HOOK_MAX} disabled={making}
            onChange={(e) => setHook(e.target.value)} placeholder="Smile brighter this winter"
          />
          <p className={HINT}>Shown first, in big letters. Keep it short.</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-caption`}>Caption</Label>
          <Textarea
            id={`${id}-caption`} value={caption} rows={4} disabled={making}
            onChange={(e) => setCaption(e.target.value)} placeholder="Whitening is 20% off in December. Book at Harbour Dental."
          />
          <p className={HINT}>Each sentence comes on screen after the one before. Hashtags and links are left out of the video.</p>
          {tooMany && (
            <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
              Only the first {roomForLines} caption lines fit in {seconds} seconds. Choose a longer video to show all {lines.length}.
            </p>
          )}
        </div>
      </div>

      <fieldset className="flex flex-col gap-2" disabled={making}>
        <legend className={cn(STEP, 'mb-2')}>3. How long</legend>
        <div className="flex flex-wrap gap-2">
          {VIDEO_LENGTHS.map((length) => (
            <label key={length} className="cursor-pointer">
              <input
                type="radio" name={`${id}-length`} value={length} className="peer sr-only" aria-label={`${length} seconds`}
                checked={seconds === length} onChange={() => setSeconds(length)}
              />
              <span className="inline-flex h-9 items-center rounded-md border border-border px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-muted peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
                {length} s
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}

      {/* The video is drawn here while it is made, so the person can watch it. Hidden otherwise. */}
      <div className={cn('flex flex-col gap-3 rounded-lg border border-border p-3', !making && 'hidden')}>
        <div className="flex items-start gap-3">
          <canvas ref={canvas} aria-hidden className="aspect-[9/16] w-28 shrink-0 rounded-md bg-black" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            {making && (
              <>
                <p className="flex items-center gap-2 text-sm font-medium text-foreground" aria-live="polite">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Making the video… {percent}%
                </p>
                {/* The shared Progress keeps `value` for the bar only, so the number for screen readers is given here. */}
                <Progress value={percent} aria-label="Making the video" aria-valuenow={percent} aria-valuetext={`${percent}%`} className="h-2" />
                <p className={HINT}>It takes as long as the video itself. Keep this tab open until it is done.</p>
                <Button type="button" variant="outline" size="sm" className="w-fit" onClick={stopMaking}>
                  <Square className="h-3.5 w-3.5" aria-hidden /> Stop
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      {made && !making && (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
          <video src={made.url} controls playsInline aria-label="Your video" className="aspect-[9/16] w-48 rounded-md bg-black object-contain" />
          {made.webmOnly && <p className="text-xs font-medium text-amber-700 dark:text-amber-400">{WEBM_ONLY_MESSAGE}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={use}>Use this video</Button>
            <Button type="button" variant="outline" onClick={() => void start()} disabled={pictures.length === 0}>
              <RotateCcw className="h-4 w-4" aria-hidden /> Make it again
            </Button>
          </div>
        </div>
      )}

      {!made && (
        <Button type="button" className="w-fit" disabled={pictures.length === 0 || making} onClick={() => void start()}>
          {making ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Clapperboard className="h-4 w-4" aria-hidden />}
          Make the video
        </Button>
      )}
    </section>
  );
};

export default SimpleVideoMaker;
