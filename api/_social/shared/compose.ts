/**
 * "Write it for me" in the New post window: what the browser sends and what
 * comes back. Shared by the server (../compose/write.ts) and the composer.
 */
import type { Platform } from "./platforms.js";

/** The longest "What is the post about?" that is taken. */
export const ABOUT_MAX = 500;

export type ComposeRequest = { about: string; platforms: Platform[]; mediaKind: "image" | "video" | null };

/** What fills the boxes. A platform's own part is there only when that platform was asked for. */
export type Composed = {
  title: string;
  text: string;
  /** YouTube's tags. */
  tags: string[];
  /** Without the #. */
  hashtags: string[];
  youtube?: { madeForKids: boolean; categoryId: string };
  x?: { text: string };
};
