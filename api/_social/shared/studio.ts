/**
 * The AI Studio of Social media: the words and shapes that the server and the
 * screen share. Nothing in here talks to anything.
 *
 *   studio-write  a post written from a few words, with the workspace's latest
 *                 trends, and a prompt for a picture and one for a video;
 *   studio-media  asks for one picture or one video (4 to 30 seconds);
 *   studio-job    how that picture or video is doing, and its file when done.
 *
 * The routes are /api/social/autopilot/studio-write, -media and -job (see
 * api/_social/autopilot/router.ts); the browser calls them through
 * src/services/social/studio.ts.
 */
import type { Composed } from "./compose.js";
import type { MediaFormat } from "./autopilot.js";
import type { Platform } from "./platforms.js";

/** Trends older than this are not "the latest": with `freshTrends` they are looked up again. */
export const STUDIO_TRENDS_FRESH_DAYS = 3;
/** The longest picture or video prompt the Studio takes. A video of more than eight seconds can take a longer one. */
export const STUDIO_PROMPT_MAX = { image: 4000, shortVideo: 1000, longVideo: 2500 } as const;

export type StudioWriteRequest = {
  workspaceId: string;
  /** What the post is about, in a few words (at most ABOUT_MAX characters). */
  about: string;
  /** The platforms it goes to. Empty or left out: written to work on any. */
  platforms?: Platform[];
  /** What the post will carry, if already known. */
  mediaKind?: MediaFormat | null;
  /**
   * Look the trends up first when the workspace's latest are missing or older
   * than three days. It takes a minute or two and is charged as research.
   * Left out: the latest trends on record are used as they are (or none).
   */
  freshTrends?: boolean;
  /** The length the video prompt is written for, in seconds (4 to 30). Left out: eight. */
  seconds?: number;
};

/**
 * A written post, ready to fill the boxes. `text` is the caption people read
 * (no hashtags in it); `hashtags` and `tags` (YouTube's search tags) are
 * without the # sign. `youtube` and `x` are there when those platforms were asked for.
 */
export type StudioWritten = Composed & {
  /** A prompt for a picture, for studio-media with kind "image". */
  imagePrompt: string;
  /** A prompt for a video of the asked length, for studio-media with kind "video". */
  videoPrompt: string;
  /** Whether trends were used in the writing, and when they were looked up (ISO time), or null. */
  trendsUsed: boolean;
  trendsAt: string | null;
};

export type StudioMediaRequest = {
  workspaceId: string;
  kind: MediaFormat;
  /** What the picture or video shows. */
  prompt: string;
  /** A video's length, 4 to 30 seconds. Up to eight: 4, 6 or 8 (an odd length goes up). Left out: eight. */
  seconds?: number;
  /** A voice says what the prompt says is spoken. Only for a video of eight seconds or less. */
  withVoice?: boolean;
};

/** paused: the maker has no credit just now; it starts by itself later. */
export type StudioJobStatus = "waiting" | "running" | "done" | "failed" | "paused";

export type StudioJob = {
  jobId: string;
  status: StudioJobStatus;
  kind: MediaFormat;
  /** A video's length in seconds. */
  seconds?: number;
  /** The finished file, kept in our own storage (it does not expire). Only when done. */
  url?: string;
  /** Why it failed or waits, as one plain sentence for the person. Only when failed or paused. */
  reason?: string;
};

export const STUDIO_REFUSED = "The picture and video maker would not make this one. Change the words and try again.";
export const STUDIO_FAILED = "It could not be made this time. Please try again.";
export const STUDIO_NO_CREDITS = "Your team is out of credits. Top up, then try again.";
