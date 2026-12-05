/**
 * The kind of a post on a page: a reel, a short video, a story, another video,
 * a carousel of pictures, or one picture. Used where a feed is read (the
 * server) and where the numbers are shown (the Analytics tab), so both speak
 * of the same kinds.
 *
 * The platforms say it in their own ways: Instagram gives media_product_type
 * (REELS, STORY, FEED) and media_type (VIDEO, IMAGE, CAROUSEL_ALBUM); a
 * YouTube Short and a Facebook reel are known by their address; every TikTok
 * video is a short video. What cannot be told is "".
 */

export type PostType = "reel" | "short" | "story" | "video" | "carousel" | "image" | "";

export const POST_TYPES: PostType[] = ["reel", "short", "story", "video", "carousel", "image"];

/** A reel or a short video: the upright, quick kind the platforms push. */
export const isShortVideo = (type: PostType): boolean => type === "reel" || type === "short";

const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The names under which a platform says what kind a post is. */
const TYPE_KEYS = new Set(["mediaproducttype", "mediatype", "type", "producttype", "posttype", "format", "kind", "contenttype"]);
const squash = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Every value found under a "type"-like name, a few levels down, in lower case. */
function typeWords(raw: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > 3 || out.length > 40) return out;
  if (Array.isArray(raw)) {
    for (const item of raw.slice(0, 20)) typeWords(item, depth + 1, out);
    return out;
  }
  for (const [name, value] of Object.entries(obj(raw))) {
    if (typeof value === "string" && TYPE_KEYS.has(squash(name))) out.push(value.toLowerCase());
    else if (value && typeof value === "object" && name !== "metrics") typeWords(value, depth + 1, out);
  }
  return out;
}

const mediaList = (raw: Record<string, unknown>): unknown[] => (Array.isArray(raw.media) ? raw.media : raw.media ? [raw.media] : []);
const asText = (value: unknown): string => {
  try { return JSON.stringify(value ?? "").toLowerCase(); } catch { return ""; }
};

/** What the address alone says. */
function typeOfUrl(url: string): PostType {
  const u = url.toLowerCase();
  if (/\/(reel|reels)\//.test(u) || /\/reel\b/.test(u)) return "reel";
  if (/\/shorts\//.test(u)) return "short";
  if (/\/stories\//.test(u)) return "story";
  if (/tiktok\.com\/.*\/photo\//.test(u)) return "image";
  if (/tiktok\.com\/.*\/video\//.test(u)) return "short";
  return "";
}

/** A video on this platform, as its kind. */
const videoOn = (platform: string): PostType => (platform === "tiktok" ? "short" : platform === "instagram" ? "reel" : "video");

/** The kind of one post as a feed gives it. `platform` is the account's ("instagram", "tiktok", ...). */
export function postTypeOf(raw: unknown, platform = ""): PostType {
  const post = obj(raw);
  const words = typeWords({ ...post, metrics: undefined });
  const said = (re: RegExp): boolean => words.some((w) => re.test(w));
  if (said(/stor(y|ies)/)) return "story";
  if (said(/reel|clips/)) return "reel";
  if (said(/short/)) return "short";
  if (said(/carousel|album/)) return "carousel";

  const byUrl = typeOfUrl(text(post.platform_url) || text(post.url));
  if (byUrl) return byUrl;

  const metricNames = Object.keys(obj(post.metrics)).join(" ").toLowerCase();
  if (/reels/.test(metricNames)) return "reel";

  const media = mediaList(post);
  const mediaText = asText(post.media);
  const video = said(/video/) || /video|\.mp4|\.mov|\.m4v|\.webm/.test(mediaText) || /video|watch/.test(metricNames);
  if (video) return videoOn(platform);
  const image = said(/image|photo|picture/) || /image|photo|\.jpe?g|\.png|\.webp|\.gif/.test(mediaText);
  if (image) return media.length > 1 ? "carousel" : "image";
  return "";
}

/**
 * The kind of a post kept in the database. Before the kind was kept
 * (migration 238) only "video" or "image" was: what can be told from those,
 * the platform and the address is used.
 */
export function storedPostType(row: { postType?: string | null; kind: string; platform: string; url: string }): PostType {
  const kept = (row.postType ?? "") as PostType;
  if (kept && POST_TYPES.includes(kept)) return kept;
  const byUrl = typeOfUrl(row.url);
  if (byUrl) return byUrl;
  if (row.kind === "video") return videoOn(row.platform);
  if (row.kind === "image") return "image";
  return "";
}
