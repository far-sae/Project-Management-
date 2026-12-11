// @vitest-environment node
// "Write it for me" in the New post window, and the fields a person can fill
// in themselves: hashtags apart from tags, and each platform's extra options
// that the posting service really takes. Nothing here talks to a real service.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  LIMITS, postProblems, readHashtags, startingOptions, youtubeTagsLength,
  type FacebookOptions, type InstagramOptions, type PostMedia, type TikTokOptions, type XOptions, type YouTubeOptions,
} from "../../../api/_social/shared/platforms";
import { COMPOSE_HASHTAGS_MAX, COMPOSE_TAGS_MAX, clipComposed, readComposeRequest } from "../../../api/_social/compose/write";
import { mayUseSocial, usesSocial } from "../../../api/_social/access";
import { pilotHandler } from "../../../api/_social/autopilot/router";
import type { EngineDeps, PilotStore } from "../../../api/_social/autopilot/engine";
import { serviceConfiguration } from "../../../api/_social/service";
import type { SocialPost } from "../../../api/_social/publishers";
import type { AutoClaude } from "../../../api/_automation/ai";
import { fakeCredits } from "../credits/fakeCredits";

const WS = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";
const VIDEO: PostMedia = { url: "https://abc.supabase.co/storage/v1/object/public/social-media/ws/clip.mp4", kind: "video", mime: "video/mp4", bytes: 1000, name: "clip.mp4" };
const PHOTO: PostMedia = { url: "https://abc.supabase.co/storage/v1/object/public/social-media/ws/photo.jpg", kind: "image", mime: "image/jpeg", bytes: 1000, name: "photo.jpg" };

// ── Hashtags, apart from tags ────────────────────────────────────────────

describe("hashtags", () => {
  it("are read from what was typed, with or without #, commas or spaces, each once", () => {
    expect(readHashtags("#DentalCare #smile, whitening  #smile #teeth-whitening ##offer")).toEqual(["DentalCare", "smile", "whitening", "teethwhitening", "offer"]);
    expect(readHashtags("  #  , ")).toEqual([]);
  });

  it("go into the captions, and YouTube keeps its own tags", () => {
    const shared = { title: "Whiter teeth for December", text: "20% off whitening all month.", tags: ["teeth whitening", "dentist Leeds"], hashtags: ["whitening", "HarbourDental"] };
    expect((startingOptions("tiktok", shared) as TikTokOptions).caption).toBe("Whiter teeth for December\n\n20% off whitening all month.\n\n#whitening #HarbourDental");
    expect((startingOptions("instagram", shared) as InstagramOptions).caption).toContain("#whitening #HarbourDental");
    expect((startingOptions("instagram", shared) as InstagramOptions).caption).not.toContain("#teethwhitening");
    expect((startingOptions("x", shared) as XOptions).text).toBe("Whiter teeth for December\n\n#whitening #HarbourDental");
    const yt = startingOptions("youtube", shared) as YouTubeOptions;
    expect(yt.tags).toEqual(["teeth whitening", "dentist Leeds"]);
    // YouTube shows the hashtags of a description above the title.
    expect(yt.description).toBe("20% off whitening all month.\n\n#whitening #HarbourDental");
  });

  it("are the tags, as before, where no hashtags were given (the autopilot, older posts)", () => {
    const shared = { title: "Five tips", text: "What works.", tags: ["dental care", "tips"] };
    expect((startingOptions("tiktok", shared) as TikTokOptions).caption).toBe("Five tips\n\nWhat works.\n\n#dentalcare #tips");
    expect((startingOptions("youtube", shared) as YouTubeOptions).description).toBe("What works.");
  });
});

// ── The extra options each platform takes ───────────────────────────────

describe("the extra options, as the posting service takes them", () => {
  const post = (options: Record<string, unknown>, media: PostMedia | null = VIDEO): SocialPost =>
    ({ id: "post-1", title: "Five tips", body: "What works.", media, options } as unknown as SocialPost);

  it("YouTube: made with AI, paid promotion, and whether others may embed it", () => {
    const c = serviceConfiguration("youtube", post({ madeForKids: false, aiMade: true, paidPromotion: true, embeddable: false }));
    expect(c).toMatchObject({ contains_synthetic_media: true, has_paid_product_placement: true, embeddable: false });
    const plain = serviceConfiguration("youtube", post({ madeForKids: false }));
    expect(plain).not.toHaveProperty("contains_synthetic_media");
    expect(plain).not.toHaveProperty("embeddable");
  });

  it("TikTok: followers and friends are sent as such, plus made with AI and a draft", () => {
    expect(serviceConfiguration("tiktok", post({ privacy: "FOLLOWER_OF_CREATOR" })).privacy_status).toBe("followers");
    expect(serviceConfiguration("tiktok", post({ privacy: "MUTUAL_FOLLOW_FRIENDS" })).privacy_status).toBe("friends");
    expect(serviceConfiguration("tiktok", post({ privacy: "SELF_ONLY" })).privacy_status).toBe("private");
    expect(serviceConfiguration("tiktok", post({ privacy: "" })).privacy_status).toBe("private");
    expect(serviceConfiguration("tiktok", post({ privacy: "PUBLIC_TO_EVERYONE", aiMade: true, draft: true }))).toMatchObject({ privacy_status: "public", is_ai_generated: true, is_draft: true });
  });

  it("Instagram: a story instead of a post, and made with AI", () => {
    expect(serviceConfiguration("instagram", post({ story: true }))).toMatchObject({ placement: "stories" });
    expect(serviceConfiguration("instagram", post({ story: true }, PHOTO)).placement).toBe("stories");
    expect(serviceConfiguration("instagram", post({ aiMade: true })).is_ai_generated).toBe(true);
    expect(serviceConfiguration("instagram", post({})).placement).toBe("reels");
  });

  it("Facebook: a post, a Reel or a story, and made with AI on a Reel or a video story", () => {
    expect(serviceConfiguration("facebook", post({ placement: "reels", aiMade: true }))).toMatchObject({ placement: "reels", is_ai_generated: true });
    expect(serviceConfiguration("facebook", post({ placement: "stories" }, PHOTO)).placement).toBe("stories");
    expect(serviceConfiguration("facebook", post({})).placement).toBeUndefined();
    // Nothing the service does not know is passed on.
    expect(serviceConfiguration("facebook", post({ placement: "everywhere" })).placement).toBeUndefined();
    expect(serviceConfiguration("facebook", post({ placement: "timeline", aiMade: true }))).not.toHaveProperty("is_ai_generated");
    expect(postProblems("facebook", { ...(startingOptions("facebook", { title: "", text: "Hi", tags: [] }) as FacebookOptions), placement: "reels" }, PHOTO))
      .toContain("A Facebook Reel needs a video.");
  });

  it("X: who can reply, made with AI and a paid partnership, only when chosen", () => {
    expect(serviceConfiguration("x", post({ text: "Hi", replySettings: "following", aiMade: true, paidPartnership: true }, null)))
      .toMatchObject({ reply_settings: "following", made_with_ai: true, paid_partnership: true });
    const plain = serviceConfiguration("x", post({ text: "Hi" }, null));
    expect(plain).toEqual({ caption: "Hi" });
    expect(serviceConfiguration("x", post({ text: "Hi", replySettings: "anyone at all" }, null))).not.toHaveProperty("reply_settings");
  });
});

// ── "Write it for me": what is asked, and what is kept of the answer ──────

describe("what the person asks for", () => {
  it("needs a few words, the platforms we post to, and the kind of file", () => {
    expect(readComposeRequest({ about: "  new teeth whitening offer, 20% off in December ", platforms: ["youtube", "x", "myspace", "x"], mediaKind: "video" }))
      .toEqual({ about: "new teeth whitening offer, 20% off in December", platforms: ["youtube", "x"], mediaKind: "video" });
    expect(readComposeRequest({ about: "Opening day", platforms: "all", mediaKind: "gif" })).toEqual({ about: "Opening day", platforms: [], mediaKind: null });
    expect(readComposeRequest({ about: "   " })).toBe("Say in a few words what the post is about.");
    expect(readComposeRequest({ about: "x".repeat(501) })).toBe("That is too long. A few words are enough.");
  });
});

describe("what is kept of the AI's answer", () => {
  const ask = { about: "new teeth whitening offer", platforms: ["youtube", "tiktok", "instagram", "x"] as const, mediaKind: "video" as const };
  const answer = (over: Record<string, unknown> = {}) => ({
    title: "Whiter teeth for December", text: "20% off whitening all month at Harbour Dental.", tags: ["teeth whitening", "dentist Leeds"],
    hashtags: ["whitening", "HarbourDental"], xText: "20% off whitening in December. #whitening", madeForKids: false, youtubeCategory: "26", ...over,
  });

  it("keeps a good answer as it is", () => {
    expect(clipComposed(answer(), { ...ask, platforms: [...ask.platforms] })).toEqual({
      title: "Whiter teeth for December", text: "20% off whitening all month at Harbour Dental.", tags: ["teeth whitening", "dentist Leeds"],
      hashtags: ["whitening", "HarbourDental"], youtube: { madeForKids: false, categoryId: "26" }, x: { text: "20% off whitening in December. #whitening" },
    });
  });

  it("gives only the platforms that were asked for their own part", () => {
    const out = clipComposed(answer(), { about: "x", platforms: ["instagram"], mediaKind: null });
    expect(out.youtube).toBeUndefined();
    expect(out.x).toBeUndefined();
  });

  it("strips the # and repeats, and keeps tags and hashtags within their counts", () => {
    const many = Array.from({ length: 40 }, (_, i) => `#tag${i}`);
    const out = clipComposed(answer({ hashtags: ["#Smile", "smile", "##teeth whitening", "", ...many], tags: ["#Dentist", "dentist", ...many] }), { ...ask, platforms: [...ask.platforms] });
    expect(out.hashtags.slice(0, 2)).toEqual(["Smile", "teethwhitening"]);
    expect(out.hashtags.length).toBe(COMPOSE_HASHTAGS_MAX);
    expect(out.tags[0]).toBe("Dentist");
    expect(out.tags.length).toBeLessThanOrEqual(COMPOSE_TAGS_MAX);
    expect(out.tags.filter((t) => t.toLowerCase() === "dentist")).toHaveLength(1);
  });

  it("keeps every part within the platforms' limits", () => {
    const longTags = Array.from({ length: 15 }, (_, i) => `a very long search phrase number ${i} for teeth`);
    const out = clipComposed(answer({ title: "T".repeat(150), text: "w".repeat(5000), xText: "x".repeat(400), tags: longTags }), { ...ask, platforms: [...ask.platforms] });
    expect(out.title.length).toBeLessThanOrEqual(LIMITS.youtubeTitle);
    expect(youtubeTagsLength(out.tags)).toBeLessThanOrEqual(LIMITS.youtubeTags);
    expect(out.x!.text.length).toBeLessThanOrEqual(LIMITS.xText);
    // The whole caption (title, text, hashtags) still fits TikTok and Instagram.
    for (const p of ["tiktok", "instagram"] as const) {
      const caption = (startingOptions(p, { title: out.title, text: out.text, tags: out.tags, hashtags: out.hashtags }) as TikTokOptions).caption;
      expect(caption.length).toBeLessThanOrEqual(LIMITS.tiktokCaption);
      expect(caption.endsWith("#whitening #HarbourDental")).toBe(true);
    }
    expect(postProblems("youtube", { ...(startingOptions("youtube", { title: out.title, text: out.text, tags: out.tags, hashtags: out.hashtags }) as YouTubeOptions), madeForKids: false }, VIDEO)).toEqual([]);
  });

  it("takes out < and > (YouTube refuses them), and makes up nothing it was not given", () => {
    const out = clipComposed(answer({ title: "<b>Offer</b>", text: "Save <20%>", madeForKids: "yes", youtubeCategory: "999", xText: "" }), { ...ask, platforms: [...ask.platforms] });
    expect(out.title).toBe("bOffer/b");
    expect(out.text).toBe("Save 20%");
    // Only a real yes counts, and only a category YouTube knows.
    expect(out.youtube).toEqual({ madeForKids: false, categoryId: "22" });
    // No X text: the title, with the hashtags if they fit.
    expect(out.x!.text).toBe("bOffer/b\n\n#whitening #HarbourDental");
  });

  it("survives an answer of the wrong shape", () => {
    const out = clipComposed(null, { ...ask, platforms: [...ask.platforms] });
    expect(out).toMatchObject({ title: "", text: "", tags: [], hashtags: [] });
    expect(out.youtube).toEqual({ madeForKids: false, categoryId: "22" });
  });
});

// ── Who may ask ──────────────────────────────────────────────────────────

describe("who may write posts", () => {
  it("is everybody who may open Social media: the owner, the admins, a member given posts or everything", () => {
    expect(usesSocial("owner", null)).toBe(true);
    expect(usesSocial("admin", null)).toBe(true);
    expect(usesSocial("member", "use")).toBe(true);
    expect(usesSocial("member", "manage")).toBe(true);
    expect(usesSocial("admin", "off")).toBe(false);
    expect(usesSocial("member", null)).toBe(false);
    expect(usesSocial("member", "off")).toBe(false);
    expect(usesSocial("viewer", "manage")).toBe(false);
    expect(usesSocial(null, "use")).toBe(false);
  });

  it("is asked of the database, and any failure is a no", async () => {
    const db = (level: string | null, fail = false) => ({
      from: (table: string) => {
        const filters: Record<string, unknown> = {};
        const link = {
          select: () => link,
          eq: (c: string, v: unknown) => { filters[c] = v; return link; },
          maybeSingle: async () => {
            if (table === "organizations") return { data: filters.organization_id === ORG ? { owner_id: "u-owner", members: [{ userId: "u-sam", role: "member", status: "active" }] } : null, error: null };
            if (fail) return { data: null, error: { code: "PGRST205", message: "missing" } };
            return { data: level && filters.user_id === "u-sam" && filters.area === "social" ? { level } : null, error: null };
          },
        };
        return link;
      },
    }) as unknown as SupabaseClient;
    expect(await mayUseSocial(db("use"), ORG, "u-sam")).toBe(true);
    expect(await mayUseSocial(db(null), ORG, "u-sam")).toBe(false);
    expect(await mayUseSocial(db("use", true), ORG, "u-sam")).toBe(false);
    expect(await mayUseSocial(db(null), ORG, "u-owner")).toBe(true);
    expect(await mayUseSocial(db("use"), "33333333-3333-4333-8333-333333333333", "u-sam")).toBe(false);
  });
});

// ── The route ────────────────────────────────────────────────────────────

describe("the compose route", () => {
  type Res = { code: number; body: unknown; status(n: number): Res; json(b: unknown): Res; setHeader(): void };
  const res = (): Res => ({ code: 0, body: null, status(n) { this.code = n; return this; }, json(b) { this.body = b; return this; }, setHeader() {} });
  const req = (body: unknown, method = "POST") => ({ method, body, headers: { authorization: "" }, query: {} }) as never;

  const REPLY = {
    title: "Whiter teeth for December", text: "20% off whitening all month at Harbour Dental.", tags: ["teeth whitening"], hashtags: ["#whitening"],
    xText: "20% off whitening in December.", madeForKids: false, youtubeCategory: "26",
  };
  const fakeClaude = (over: { fail?: boolean } = {}) => {
    const asked: Array<{ system: string; user: string }> = [];
    const claude = {
      beta: {
        messages: {
          async parse(params: { system?: unknown; messages: Array<{ content: unknown }> }) {
            asked.push({ system: String(params.system ?? ""), user: String(params.messages[0].content) });
            if (over.fail) throw new Error("network");
            return { model: "claude-opus-5-5", stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 10 }, content: [], parsed_output: REPLY };
          },
        },
      },
    } as unknown as AutoClaude;
    return { claude, asked };
  };

  const handler = (o: { claude?: AutoClaude | null; mayPost?: boolean; admin?: boolean; empty?: boolean } = {}) => {
    const wallet = fakeCredits({ empty: o.empty });
    const engine: EngineDeps = { fetch: (async () => new Response("{}")) as unknown as typeof fetch, env: {}, now: () => 0, uuid: () => "id", claude: o.claude === undefined ? fakeClaude().claude : o.claude, credits: wallet.credits };
    const route = pilotHandler({
      engine, store: {} as PilotStore, isWorker: () => false, userOf: async () => "u-sam",
      organizationOf: async (id) => (id === WS ? ORG : null),
      isAdmin: async () => o.admin ?? false,
      mayPost: async () => o.mayPost ?? true,
    });
    return { route, wallet };
  };

  it("writes the post for somebody who may post, not only for admins, and charges the team", async () => {
    const c = fakeClaude();
    const { route, wallet } = handler({ claude: c.claude, admin: false, mayPost: true });
    const out = res();
    await route(req({ workspaceId: WS, about: "new teeth whitening offer, 20% off in December", platforms: ["youtube", "x"], mediaKind: "video" }), out as never, "compose");
    expect(out.code).toBe(200);
    expect(out.body).toEqual({
      title: "Whiter teeth for December", text: "20% off whitening all month at Harbour Dental.", tags: ["teeth whitening"], hashtags: ["whitening"],
      youtube: { madeForKids: false, categoryId: "26" }, x: { text: "20% off whitening in December." },
    });
    expect(wallet.of("charge").map((e) => "action" in e && e.action)).toEqual(["social_ai"]);
    // The person's words and the platforms are in the question; the file is known by its kind.
    expect(c.asked[0].user).toContain("new teeth whitening offer, 20% off in December");
    expect(c.asked[0].system).toMatch(/YouTube/);
    expect(c.asked[0].user).toMatch(/video/);
  });

  it("refuses somebody who may not post for that workspace, or a workspace that is not there", async () => {
    const no = res();
    await handler({ mayPost: false }).route(req({ workspaceId: WS, about: "Opening day" }), no as never, "compose");
    expect(no.code).toBe(403);
    const other = res();
    await handler().route(req({ workspaceId: "33333333-3333-4333-8333-333333333333", about: "Opening day" }), other as never, "compose");
    expect(other.code).toBe(403);
    const get = res();
    await handler().route(req({ workspaceId: WS, about: "Opening day" }, "GET"), get as never, "compose");
    expect(get.code).toBe(404);
  });

  it("says plainly what is wrong with the words", async () => {
    const out = res();
    await handler().route(req({ workspaceId: WS, about: "" }), out as never, "compose");
    expect(out.code).toBe(400);
    expect(out.body).toEqual({ error: "Say in a few words what the post is about." });
  });

  it("says writing is not switched on, and that it could not write, without charging for a failure", async () => {
    const off = res();
    await handler({ claude: null }).route(req({ workspaceId: WS, about: "Opening day" }), off as never, "compose");
    expect(off.code).toBe(503);
    expect(off.body).toEqual({ error: "Writing is not switched on yet." });
    const { route, wallet } = handler({ claude: fakeClaude({ fail: true }).claude });
    const failed = res();
    await route(req({ workspaceId: WS, about: "Opening day" }), failed as never, "compose");
    expect(failed.code).toBe(503);
    expect(failed.body).toEqual({ error: "The post could not be written just now. Please try again." });
    expect(wallet.of("refund")).toHaveLength(1);
  });

  it("says when the team has no credits left", async () => {
    const out = res();
    await handler({ empty: true }).route(req({ workspaceId: WS, about: "Opening day" }), out as never, "compose");
    expect(out.code).toBe(402);
  });
});
