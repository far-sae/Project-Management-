/**
 * The social media autopilot: the words and shapes that the server and the
 * screen share. Nothing in here talks to anything.
 */
import type { Platform, TikTokPrivacy } from "./platforms.js";

/** off: does nothing. ask: makes posts and waits for a yes. auto: makes posts and sends them. */
export type AutopilotMode = "off" | "ask" | "auto";
export const AUTOPILOT_MODES: AutopilotMode[] = ["off", "ask", "auto"];
export const MODE_NAME: Record<AutopilotMode, string> = { off: "Off", ask: "Ask me first", auto: "Fully automatic" };
export const MODE_HINT: Record<AutopilotMode, string> = {
  off: "The autopilot does nothing.",
  ask: "It studies, plans and makes the posts. Each one waits for your yes before it goes out.",
  auto: "It studies, plans, makes the posts and sends them at their time. Nobody checks them first.",
};

export type MediaFormat = "image" | "video";
export type VoiceChoice = "with" | "without" | "mixed";
export const VOICE_NAME: Record<VoiceChoice, string> = { with: "Always with a voice", without: "Never a voice", mixed: "Let it choose for each video" };

/** What the posts are for. auto: the autopilot chooses from the numbers. */
export type PostGoal = "auto" | "awareness" | "followers" | "leads" | "sales";
export const GOAL_NAME: Record<PostGoal, string> = {
  auto: "Let it choose", awareness: "More people know us", followers: "More followers", leads: "More enquiries and leads", sales: "More sales",
};
export type CaptionLength = "auto" | "short" | "medium" | "long";
export const CAPTION_NAME: Record<CaptionLength, string> = { auto: "Let it choose", short: "Short (one or two sentences)", medium: "Medium (a short paragraph)", long: "Long (a small story or a list)" };
export type EmojiUse = "auto" | "none" | "few" | "many";
export const EMOJI_NAME: Record<EmojiUse, string> = { auto: "Let it choose", none: "No emoji", few: "A few", many: "Many" };
/** How pictures and videos are shared out, when both are allowed. */
export type MediaMix = "auto" | "pictures" | "even" | "videos";
export const MIX_NAME: Record<MediaMix, string> = { auto: "Let it choose", pictures: "Mostly pictures", even: "Half and half", videos: "Mostly videos" };
export const TRENDS_EVERY = [7, 3, 1] as const;
export type TrendsEvery = (typeof TRENDS_EVERY)[number];
export const TRENDS_EVERY_NAME: Record<TrendsEvery, string> = { 7: "Once a week", 3: "Twice a week", 1: "Every day" };

/**
 * How long a video is, in seconds. Up to eight seconds a video can speak a
 * line (the maker's `veo3.1_fast`); a longer one has music and natural sound
 * only (`kling_4`). Eight is the default: what the autopilot always made.
 */
export const VIDEO_SECONDS = 8;
/** The longest video that can have a voice. */
export const VOICE_MAX_SECONDS = 8;
/** The lengths the autopilot offers. */
/** The quick picks for a video's length. Any whole length from 4 to 30 seconds can be chosen too (videoLengthOf). */
export const VIDEO_LENGTHS = [8, 15, 20, 30] as const;
export type VideoLength = (typeof VIDEO_LENGTHS)[number];
export const VIDEO_LENGTH_NAME: Record<VideoLength, string> = { 8: "8 seconds (can have a voice)", 15: "15 seconds", 20: "20 seconds", 30: "30 seconds" };
/** What the AI Studio may ask for. */
export const STUDIO_SECONDS = { min: 4, max: 30 } as const;

/**
 * The length the maker really makes, in whole seconds, from 4 to 30. Up to
 * eight seconds only 4, 6 or 8 can be made: an odd length goes up to the next.
 * Anything that is not a number is the default eight.
 */
export function videoLengthOf(seconds: unknown): number {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return VIDEO_SECONDS;
  const whole = Math.min(STUDIO_SECONDS.max, Math.max(STUDIO_SECONDS.min, Math.ceil(n)));
  return whole <= VOICE_MAX_SECONDS ? Math.min(VOICE_MAX_SECONDS, whole + (whole % 2)) : whole;
}

/** Whether a video of this length can have a voice. */
export const canSpeak = (seconds: number): boolean => videoLengthOf(seconds) <= VOICE_MAX_SECONDS;

/**
 * The music of the autopilot's videos. The maker makes its own music for each
 * video: no platform's library or trending sound is added. auto: as before
 * (a long video has music and natural sound; a short one without a voice is silent).
 */
export type MusicChoice = "auto" | "upbeat" | "calm" | "cinematic" | "fun" | "corporate" | "none";
export const MUSIC_NAME: Record<MusicChoice, string> = {
  auto: "Let it choose", upbeat: "Upbeat", calm: "Calm", cinematic: "Cinematic", fun: "Fun", corporate: "Corporate", none: "No music (natural sound only)",
};
const MUSIC_STYLE: Record<Exclude<MusicChoice, "auto" | "none">, string> = {
  upbeat: "upbeat, lively", calm: "calm, gentle", cinematic: "cinematic, sweeping", fun: "fun, playful", corporate: "light, modern corporate",
};

/**
 * The video's sound, as the plan reads it after "an upright 8-second clip":
 * "with calm, gentle music and natural sound". "" for a short video that may choose.
 */
export function musicPhrase(music: MusicChoice, long: boolean): string {
  if (music === "auto") return long ? "with music and natural sound" : "";
  if (music === "none") return "with natural sound only and no music";
  return `with ${MUSIC_STYLE[music]} music and natural sound`;
}

/** The video's sound, as one sentence for the maker's prompt. "" for a short video that may choose. */
export function soundSentence(music: MusicChoice, long: boolean): string {
  if (music === "auto") return long ? "Natural sound and music." : "";
  if (music === "none") return "No music: natural sound only.";
  const style = MUSIC_STYLE[music];
  return `${style.charAt(0).toUpperCase()}${style.slice(1)} music and natural sound.`;
}

/** A short video needs its sound switched on for a voice, or for any music choice but "let it choose". */
export const shortWithSound = (said: boolean, music: MusicChoice): boolean => said || music !== "auto";

/** One trend of a look-up, or one the owner picked: a few words and one line. */
export type TrendItem = { title: string; line: string };
/** The most trends a look-up lists, and the owner may pick. */
export const TREND_LIST_MAX = 8;
export const OWN_TRENDS_MAX = 5;
export const TREND_LIMITS = { title: 80, line: 200, own: 120 } as const;

const trendKey = (title: string): string => title.trim().toLowerCase().replace(/\s+/g, " ");
/** Whether two trends are the same one: by their title, whatever its capitals or spaces. */
export const sameTrend = (a: TrendItem, b: TrendItem): boolean => trendKey(a.title) === trendKey(b.title);

/** Trends as they are kept: a title each, each once, eight at most. Anything odd is left out. */
export function cleanTrendItems(raw: unknown): TrendItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TrendItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object" || Array.isArray(r)) continue;
    const o = r as Record<string, unknown>;
    const title = typeof o.title === "string" ? o.title.trim().replace(/\s+/g, " ").slice(0, TREND_LIMITS.title) : "";
    if (!title) continue;
    const item = { title, line: typeof o.line === "string" ? o.line.trim().replace(/\s+/g, " ").slice(0, TREND_LIMITS.line) : "" };
    if (!out.some((x) => sameTrend(x, item))) out.push(item);
    if (out.length === TREND_LIST_MAX) break;
  }
  return out;
}

/** The owner's own trends or topics as they are kept: each once, five at most. */
export function cleanOwnTrends(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const r of raw) {
    const t = typeof r === "string" ? r.trim().replace(/\s+/g, " ").slice(0, TREND_LIMITS.own) : "";
    if (t && !out.some((x) => trendKey(x) === trendKey(t))) out.push(t);
    if (out.length === OWN_TRENDS_MAX) break;
  }
  return out;
}

/** The list of trends kept with a trends note (its `data.items`). None for a note written before the list existed. */
export const trendItemsOf = (data: Record<string, unknown>): TrendItem[] => cleanTrendItems(data.items);

/** The line a look-up starts its short list of trends with. */
export const TREND_LIST_MARK = "LIST:";

/**
 * A look-up's answer as the note and the short list: the list follows a line
 * of its own that says "LIST:", one trend a line, "Title | one line".
 */
export function splitTrends(answer: string): { text: string; items: TrendItem[] } {
  const lines = answer.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim().toUpperCase() === TREND_LIST_MARK);
  if (at < 0) return { text: answer.trim(), items: [] };
  const items = lines.slice(at + 1).map((l) => l.trim().replace(/^(?:[-*•]|\d+[.)])\s*/, "")).filter(Boolean).map((l) => {
    const bar = l.indexOf("|");
    return bar < 0 ? { title: l, line: "" } : { title: l.slice(0, bar), line: l.slice(bar + 1) };
  });
  return { text: lines.slice(0, at).join("\n").trim(), items: cleanTrendItems(items) };
}

/** The owner's own wishes for the posts. Everything is optional: left alone, the autopilot chooses. */
export type AutopilotCustom = {
  goal: PostGoal;
  /** What to post about, in the owner's words. */
  topics: string;
  /** What never to post about or say. */
  avoid: string;
  /** What people should do after a post, for example "Book a free call". */
  callToAction: string;
  /** A link for the posts. "" for none. */
  link: string;
  captionLength: CaptionLength;
  emoji: EmojiUse;
  /** Tags that go on every post, without the # sign. */
  fixedTags: string[];
  /** How the pictures and videos should look: colours, style, what never to show. */
  look: string;
  mix: MediaMix;
  /** How often the latest trends are looked up, in days. */
  trendsEveryDays: TrendsEvery;
  /** The owner's own rules, followed in every post. */
  rules: string;
  /** How long its videos are, in seconds. Kept with the other wishes (no column of its own). */
  /** How long its videos are, 4 to 30 seconds (videoLengthOf says what the maker really makes). */
  videoSeconds: number;
  /** The music of its videos. */
  music: MusicChoice;
  /** The trends of a look-up the owner picked to follow. Empty, with no own ones: it picks for itself. */
  trendPicks: TrendItem[];
  /** Trends or topics the owner typed in to follow. */
  ownTrends: string[];
};

export const DEFAULT_CUSTOM: AutopilotCustom = {
  goal: "auto", topics: "", avoid: "", callToAction: "", link: "", captionLength: "auto", emoji: "auto", fixedTags: [], look: "", mix: "auto", trendsEveryDays: 7, rules: "", videoSeconds: VIDEO_SECONDS,
  music: "auto", trendPicks: [], ownTrends: [],
};

export const CUSTOM_LIMITS = { topics: 600, avoid: 600, callToAction: 120, link: 300, look: 400, rules: 800, fixedTags: 5, tag: 40 } as const;

const oneOf = <T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
const words = (value: unknown, max: number): string => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** Tags as they are kept: no # sign, no spaces, each once, five at most. */
export const cleanTags = (tags: unknown): string[] =>
  Array.isArray(tags)
    ? [...new Set(tags.filter((t): t is string => typeof t === "string").map((t) => t.trim().replace(/^#+/, "").replace(/\s+/g, "").slice(0, CUSTOM_LIMITS.tag)).filter(Boolean))].slice(0, CUSTOM_LIMITS.fixedTags)
    : [];

/** "#dentist, leeds  #smile" as the person typed it → ["dentist", "leeds", "smile"]. */
export const readTags = (raw: string): string[] => cleanTags(raw.split(/[\s,;]+/));

/** A link for the posts as it is kept: an https address of a public site, or "". */
export function linkOf(raw: string): string {
  const typed = raw.trim();
  if (!typed || typed.length > CUSTOM_LIMITS.link || /\s/.test(typed)) return "";
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`); } catch { return ""; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  if (url.username || url.password || !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname)) return "";
  url.protocol = "https:";
  return url.toString();
}

/** The owner's wishes as the app keeps them. Anything odd or missing falls back to "the autopilot chooses". */
export function cleanCustom(raw: unknown): AutopilotCustom {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    goal: oneOf<PostGoal>(r.goal, ["auto", "awareness", "followers", "leads", "sales"], "auto"),
    topics: words(r.topics, CUSTOM_LIMITS.topics),
    avoid: words(r.avoid, CUSTOM_LIMITS.avoid),
    callToAction: words(r.callToAction, CUSTOM_LIMITS.callToAction),
    link: words(r.link, CUSTOM_LIMITS.link),
    captionLength: oneOf<CaptionLength>(r.captionLength, ["auto", "short", "medium", "long"], "auto"),
    emoji: oneOf<EmojiUse>(r.emoji, ["auto", "none", "few", "many"], "auto"),
    fixedTags: cleanTags(r.fixedTags),
    look: words(r.look, CUSTOM_LIMITS.look),
    mix: oneOf<MediaMix>(r.mix, ["auto", "pictures", "even", "videos"], "auto"),
    trendsEveryDays: oneOf<TrendsEvery>(Number(r.trendsEveryDays), TRENDS_EVERY, 7),
    rules: words(r.rules, CUSTOM_LIMITS.rules),
    videoSeconds: videoLengthOf(r.videoSeconds),
    music: oneOf<MusicChoice>(r.music, Object.keys(MUSIC_NAME) as MusicChoice[], "auto"),
    trendPicks: cleanTrendItems(r.trendPicks),
    ownTrends: cleanOwnTrends(r.ownTrends),
  };
}

/**
 * A look-up of the trends that found nothing reads like an apology, not like
 * trends. Such a text is never shown as trends and never handed to a plan.
 */
export const noTrendsIn = (text: string): boolean =>
  text.trim().length < 80 || /^\W*NOTHING\W*$/i.test(text.trim())
  || /(could ?n[o']t|was not able to|unable to) (find|search|look up|get)[^.]{0,60}(current|recent|any|information|results)|usage limit|search (tool )?(is|was) (not available|unavailable)|no (search )?results (were|came)/i.test(text.slice(0, 600));

export type AutopilotSettings = {
  mode: AutopilotMode;
  /** What the business is and sells. */
  brief: string;
  audience: string;
  tone: string;
  language: string;
  postsPerWeek: number;
  formats: MediaFormat[];
  voice: VoiceChoice;
  /** The accounts it posts to. Empty: every connected account. */
  accountIds: string[];
  tiktokPrivacy: TikTokPrivacy | "";
  timezone: string;
  /** When one of its posts does weakly, it posts a better version, once. */
  retryWeak: boolean;
  /** The business's own website: the autopilot reads it to learn the business. "" for none. */
  website: string;
  /** The weekdays it may post on (0 is Sunday). Empty: any day. */
  postDays: number[];
  /** The times it may post at, as "HH:MM". Empty: it chooses. */
  postTimes: string[];
  /** The owner's own wishes for the posts. */
  custom: AutopilotCustom;
};

export const DEFAULT_SETTINGS: AutopilotSettings = {
  mode: "off", brief: "", audience: "", tone: "", language: "English", postsPerWeek: 4,
  formats: ["image", "video"], voice: "mixed", accountIds: [], tiktokPrivacy: "", timezone: "Europe/London", retryWeak: true,
  website: "", postDays: [], postTimes: [], custom: DEFAULT_CUSTOM,
};

export const WEEKDAY_NAME = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
/**
 * Quick picks for how often the autopilot posts: each sets the posts a week
 * and the days (empty: any day). "Every 2 days" is four a week on alternate
 * days, "every 3 days" two a week, three days apart.
 */
export const POST_RHYTHMS = [
  { name: "Twice a day", postsPerWeek: 14, postDays: [] as number[] },
  { name: "Every day", postsPerWeek: 7, postDays: [] as number[] },
  { name: "Every 2 days", postsPerWeek: 4, postDays: [0, 1, 3, 5] },
  { name: "Every 3 days", postsPerWeek: 2, postDays: [2, 5] },
  { name: "Once a week", postsPerWeek: 1, postDays: [] as number[] },
] as const;
/** The quick pick the settings match, or null for the owner's own number. */
export function rhythmOf(s: { postsPerWeek: number; postDays: readonly number[] }): string | null {
  const days = [...s.postDays].sort((a, b) => a - b).join(",");
  return POST_RHYTHMS.find((r) => r.postsPerWeek === s.postsPerWeek && [...r.postDays].sort((a, b) => a - b).join(",") === days)?.name ?? null;
}
/** The order a week is shown in: Monday first. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const POST_TIMES_MAX = 6;
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The weekdays as the app keeps them: whole numbers 0 to 6, each once, in order. */
export const cleanDays = (days: unknown): number[] =>
  Array.isArray(days) ? [...new Set(days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b) : [];

/** "9:5" is not a time; "09:05" is. Each once, in order, six at most. */
export const cleanTimes = (times: unknown): string[] =>
  Array.isArray(times) ? [...new Set(times.filter((t): t is string => typeof t === "string" && TIME.test(t)))].sort().slice(0, POST_TIMES_MAX) : [];

/** "18:00, 9.30 , 12:15" as the person typed it → ["09:30", "12:15", "18:00"]. Anything that is not a time is left out. */
export function readTimes(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(/[,;\n]/)) {
    const m = part.trim().match(/^(\d{1,2})[:.](\d{2})$/);
    if (m) out.push(`${m[1].padStart(2, "0")}:${m[2]}`);
  }
  return cleanTimes(out);
}

export type Site = { url: string; domain: string };

/**
 * A public website address as the autopilot may read it, or null. "harbourdental.co.uk"
 * becomes "https://harbourdental.co.uk/". An address of the inside of a network
 * (localhost, 192.168..., a bare name) is not a public website.
 */
export function siteOf(raw: string): Site | null {
  const typed = raw.trim();
  if (!typed || typed.length > 300 || /\s/.test(typed)) return null;
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.port) return null;
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) || /\.(local|internal|lan|home|test|invalid|localhost)$/.test(host)) return null;
  return { url: `https://${host}${url.pathname === "/" ? "/" : url.pathname}`, domain: host.replace(/^www\./, "") };
}

export const SETTING_LIMITS = { brief: 2000, audience: 600, tone: 300, language: 40, postsMin: 1, postsMax: 14, website: 300, siteNotes: 4000 } as const;

/** The least the autopilot needs to know before it can be switched on. */
export const BRIEF_MIN = 20;

/** What is still missing before the switch can go on, as sentences. Empty: it can. */
export function settingProblems(s: AutopilotSettings): string[] {
  const problems: string[] = [];
  if (s.mode === "off") return problems;
  if (s.brief.trim().length < BRIEF_MIN) problems.push("Say in a sentence or two what your business does. The autopilot writes from it.");
  if (s.formats.length === 0) problems.push("Choose pictures, videos or both.");
  if (s.website.trim() && !siteOf(s.website)) problems.push("The website address does not look right. It should look like yourbusiness.com.");
  if (s.custom.link.trim() && !linkOf(s.custom.link)) problems.push("The link for the posts does not look right. It should look like yourbusiness.com/book.");
  return problems;
}

export type NoteKind = "study" | "trends" | "plan" | "problem";
export const NOTE_NAME: Record<NoteKind, string> = { study: "Study of your pages", trends: "Latest trends", plan: "Plan", problem: "Needs your attention" };

export type AutopilotNote = { id: string; kind: NoteKind; title: string; body: string; data: Record<string, unknown>; createdAt: string };

/** What a study says, kept with its note. */
export type StudyFindings = { working: string[]; notWorking: string[]; changes: string[]; bestTimes: string[] };

/** Why the autopilot made a post, kept with the post. */
export type PostIdea = {
  format: MediaFormat;
  /** The first line or first second: what makes somebody stop. */
  hook: string;
  /** Why this post, in one sentence. */
  why: string;
  /** The one thing this post tries out, so its numbers teach something. */
  experiment: string;
  tags: string[];
  /** What the picture or video shows. */
  visual: string;
  /** The words spoken in a video. "" for none. */
  spoken: string;
  /** A video's length in seconds. Left out: eight (every post made before lengths could be chosen). */
  seconds?: number;
  /** A second try was made for this post already. */
  retried?: boolean;
  /** This post is the second try of the post with this title. */
  improves?: string;
};

/** How long a text may be that says what should be different in a picture or video made again. */
export const CHANGE_MAX = 600;
export const SPOKEN_MAX = 220;

export type JobStatus = "waiting" | "running" | "done" | "failed";

/** The numbers every platform's own figures are brought down to. */
export type PostNumbers = { views: number; likes: number; comments: number; shares: number; saves: number; reach: number };
export const NO_NUMBERS: PostNumbers = { views: 0, likes: 0, comments: 0, shares: 0, saves: 0, reach: 0 };

/** A post on one of the workspace's own pages, made here or not. */
export type FeedPost = PostNumbers & {
  id: string;
  accountId: string;
  platform: Platform | string;
  url: string;
  caption: string;
  kind: string;
  postedAt: string | null;
  contentId: string | null;
};

/** Likes, comments, shares and saves together: the people who did something. */
export const interactions = (n: PostNumbers): number => n.likes + n.comments + n.shares + n.saves;

/**
 * One figure to compare posts of one account by. Views where the platform
 * gives them (a reel, a video), else reach, else the interactions.
 */
export const score = (n: PostNumbers): number => (n.views > 0 ? n.views : n.reach > 0 ? n.reach : interactions(n));

export const median = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export type Verdict = "better" | "usual" | "weaker" | "early";
export const VERDICT_NAME: Record<Verdict, string> = { better: "Better than usual", usual: "About as usual", weaker: "Weaker than usual", early: "Too early to say" };

/** A post needs this many others on its account before "usual" means anything. */
export const USUAL_NEEDS = 3;
/** Numbers of the first day say little: a post is judged after this many hours. */
export const JUDGE_AFTER_HOURS = 24;

/**
 * How a post did against the usual post of the same account: a quarter above
 * the middle one is better, a quarter below is weaker.
 */
export function verdictOf(post: FeedPost, sameAccount: FeedPost[], now: number): Verdict {
  const others = sameAccount.filter((p) => p.id !== post.id);
  const age = post.postedAt ? (now - new Date(post.postedAt).getTime()) / 3_600_000 : Infinity;
  if (others.length < USUAL_NEEDS || age < JUDGE_AFTER_HOURS) return "early";
  const usual = median(others.map(score));
  const own = score(post);
  if (usual <= 0) return own > 0 ? "better" : "early";
  if (own >= usual * 1.25) return "better";
  if (own <= usual * 0.75) return "weaker";
  return "usual";
}

/** One credit of the picture and video maker is one US cent. */
export const CREDIT_CENTS = 1;
/**
 * What one picture and one second of video cost, in the maker's credits (its
 * price list, docs.dev.runwayml.com/guides/pricing, read 2026-12-11):
 * `veo3.1_fast` 15 a second with sound, 10 without; `kling_4` at 720p 15.7 a
 * second, always with sound.
 */
export const IMAGE_CREDITS = 1;
export const VIDEO_CREDITS_PER_SECOND = { voice: 15, silent: 10, long: 15.7 } as const;
/** What one picture or video costs at the maker, in its credits, rounded up. `seconds`: the video's length (eight when left out). */
export function jobCredits(kind: MediaFormat, withVoice: boolean, seconds: number = VIDEO_SECONDS): number {
  if (kind === "image") return IMAGE_CREDITS;
  const length = videoLengthOf(seconds);
  if (length > VOICE_MAX_SECONDS) return Math.ceil(length * VIDEO_CREDITS_PER_SECOND.long);
  return length * (withVoice ? VIDEO_CREDITS_PER_SECOND.voice : VIDEO_CREDITS_PER_SECOND.silent);
}

/**
 * A picture or video job keeps two facts at the head of its prompt, because
 * the jobs table has no column for them: the video's length, and that it was
 * asked for in the AI Studio (not for an autopilot post). "@@studio 30s@@ A
 * beach at dawn…". The head is taken off again before the prompt is sent.
 * A prompt without a head is an autopilot job of eight seconds (every job made
 * before the head existed).
 */
const JOB_HEAD = /^@@(studio)?(?: ?(\d{1,2})s)?@@ /;
/** The start of every AI Studio job's prompt, for a database filter (`like`). */
export const STUDIO_JOB_LIKE = "@@studio%";

export function packJobPrompt(prompt: string, head: { seconds?: number; studio?: boolean }): string {
  const parts = [head.studio ? "studio" : "", head.seconds ? `${videoLengthOf(head.seconds)}s` : ""].filter(Boolean);
  return parts.length ? `@@${parts.join(" ")}@@ ${prompt}` : prompt;
}

export function unpackJobPrompt(stored: string): { prompt: string; seconds: number | null; studio: boolean } {
  const m = stored.match(JOB_HEAD);
  if (!m || (!m[1] && !m[2])) return { prompt: stored, seconds: null, studio: false };
  return { prompt: stored.slice(m[0].length), seconds: m[2] ? videoLengthOf(Number(m[2])) : null, studio: m[1] === "studio" };
}

/**
 * The picture and video maker itself has no credit left (our account there,
 * not the team's credits). A job it refused for that reason waits with this
 * as its error, and is asked for again a little later.
 */
export const MAKER_NO_CREDIT = "maker_no_credit";
/** What everybody reads while the maker has no credit. */
export const MEDIA_PAUSED_SENTENCE = "Making pictures and videos is paused for now. You can still make a simple video from your own picture.";
/** What the people who run the site read (with the "Only you see this" mark): what to do about it. */
export const MEDIA_PAUSED_OWNER = "Top up Runway. The picture and video maker has no credit left. What waits starts again by itself within half an hour of the top-up.";
/** The note the autopilot writes while its pictures and videos wait for the maker. */
export const MEDIA_PAUSED_TITLE = "Making pictures and videos is paused for now";
export const MEDIA_PAUSED_BODY = "The posts wait for their picture or video, and carry on by themselves.";

/**
 * The note the autopilot writes when the team cannot pay for its next piece of
 * work, and the sentence the screen shows while that is true. Read together:
 * "Your team is out of credits. The autopilot carries on after a top-up."
 */
export const NO_CREDITS_TITLE = "Your team is out of credits";
export const NO_CREDITS_BODY = "The autopilot carries on after a top-up.";
export const NO_CREDITS_SENTENCE = `${NO_CREDITS_TITLE}. ${NO_CREDITS_BODY}`;

/**
 * What the screen is told about the set-up, without any setting's name or value.
 * `mediaPaused`: the maker is switched on but has no credit left just now, so
 * no picture or video can be made (offer the simple video instead).
 */
export type AutopilotReady = { writing: boolean; media: boolean; posting: boolean; mediaPaused: boolean };

/** What the autopilot proposes after reading the business's website. */
/** The boxes of "What it posts" and "How it writes" that reading the website can fill. */
export type SiteCustom = Pick<AutopilotCustom, "goal" | "callToAction" | "topics" | "avoid" | "link" | "rules" | "captionLength" | "emoji" | "fixedTags">;

/**
 * What reading the website proposes for the form. `custom` is missing from an
 * answer of an older server: then only the business boxes are filled.
 */
export type SiteReading = { brief: string; audience: string; tone: string; language: string; notes: string; custom?: SiteCustom };

/** "harbourdental.co.uk/book" for any way of writing that page: no https, no www, no ending slash, no ? or #. */
const bareLink = (raw: string): string =>
  raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/[/.,;:!)\]]+$/, "");

/** The web addresses written in a text, each made bare. */
const linksIn = (text: string): Set<string> =>
  new Set((text.match(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>"'()[\]]*)?/gi) ?? []).map(bareLink));

/**
 * A link for the posts that reading the website suggests, as it is kept: a
 * page of the same site that the notes of the site name, or the site itself.
 * Anything else ("" for none) could be made up, so it is left out.
 */
export function siteLinkOf(raw: unknown, website: string, notes: string): string {
  const link = typeof raw === "string" ? linkOf(raw) : "";
  const site = siteOf(website);
  if (!link || !site) return "";
  const host = new URL(link).hostname.toLowerCase().replace(/^www\./, "");
  if (host !== site.domain && !host.endsWith(`.${site.domain}`)) return "";
  const want = bareLink(link);
  return want === bareLink(site.url) || linksIn(notes).has(want) ? link : "";
}

/** An answer that means "nothing", which leaves the box empty. */
const NOTHING_SAID = /^(n\/?a|none|nothing|unknown|not stated|not known|-+)\.?$/i;
const said = (value: unknown): unknown => (typeof value === "string" ? (NOTHING_SAID.test(value.trim()) ? "" : value.replace(/\s+/g, " ")) : value);
const choiceOf = (value: unknown): unknown => (typeof value === "string" ? value.trim().toLowerCase() : value);

/**
 * What the AI suggests for the boxes, cleaned through the form's own limits
 * and choices. Anything odd is empty, or "let it choose".
 */
export function siteCustomOf(raw: unknown, website: string, notes: string): SiteCustom {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const tags = Array.isArray(r.tags) ? r.tags.map((t) => (typeof t === "string" ? t.replace(/[^\p{L}\p{N}_]/gu, "") : "")) : [];
  const c = cleanCustom({
    goal: choiceOf(r.goal), captionLength: choiceOf(r.captionLength), emoji: choiceOf(r.emoji),
    callToAction: said(r.callToAction), topics: said(r.topics), avoid: said(r.avoid), rules: said(r.rules), fixedTags: tags,
  });
  return {
    goal: c.goal, callToAction: c.callToAction, topics: c.topics, avoid: c.avoid, link: siteLinkOf(r.link, website, notes),
    rules: c.rules, captionLength: c.captionLength, emoji: c.emoji, fixedTags: c.fixedTags,
  };
}

/**
 * The form with what was read from the website. Only boxes that are empty, or
 * still on "Let it choose", are filled (the ready-made language counts as not
 * chosen): what the person wrote is kept. `everything` writes over the boxes
 * too ("Fill all boxes again"), but a box the website says nothing about keeps
 * what it has. Nothing is saved here.
 */
export function fillFromSite(form: AutopilotSettings, found: SiteReading, everything = false): AutopilotSettings {
  const text = (old: string, next: string): string => (next.trim() && (everything || !old.trim()) ? next : old);
  const pick = <T extends string>(old: T, next: T): T => (next !== "auto" && (everything || old === "auto") ? next : old);
  const s = cleanCustom(found.custom);
  const c = form.custom;
  const language = typeof found.language === "string" ? found.language : "";
  return {
    ...form,
    brief: text(form.brief, found.brief ?? ""), audience: text(form.audience, found.audience ?? ""), tone: text(form.tone, found.tone ?? ""),
    language: language.trim() && (everything || !form.language.trim() || form.language === DEFAULT_SETTINGS.language) ? language : form.language,
    custom: {
      ...c,
      goal: pick(c.goal, s.goal), captionLength: pick(c.captionLength, s.captionLength), emoji: pick(c.emoji, s.emoji),
      callToAction: text(c.callToAction, s.callToAction), topics: text(c.topics, s.topics), avoid: text(c.avoid, s.avoid),
      link: text(c.link, s.link), rules: text(c.rules, s.rules),
      fixedTags: s.fixedTags.length > 0 && (everything || c.fixedTags.length === 0) ? s.fixedTags : c.fixedTags,
    },
  };
}

/**
 * What one run did, for the "Run now" button. One run is one step (reading
 * the pages, or the trends, or the study, or the plan), because a step can
 * take minutes. `more` says another step is due right now: the page then
 * asks again by itself, so one press carries on to the plan. `next` is what
 * to tell the person when nothing more will happen: why, in a sentence.
 */
export type RunReport = { did: string[]; next: string; more?: boolean };
