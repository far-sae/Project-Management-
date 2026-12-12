// Reading the business's website fills the settings: what the AI suggests is
// cleaned through the form's own limits, and only empty boxes are filled.
import { describe, expect, it } from "vitest";
import {
  CUSTOM_LIMITS, DEFAULT_CUSTOM, DEFAULT_SETTINGS, fillFromSite, siteCustomOf, siteLinkOf,
  type AutopilotSettings, type SiteCustom, type SiteReading,
} from "../../../api/_social/shared/autopilot";

const SITE = "harbourdental.co.uk";
const NOTES = [
  "What it is and where: Harbour Dental is a family dentist in Leeds.",
  "Opening hours and contact: Book at https://www.harbourdental.co.uk/book or call 0113 000 0000. Contact page: harbourdental.co.uk/contact/.",
].join("\n");

describe("cleaning what the AI suggests from a website", () => {
  it("keeps good answers, in the form's own shapes", () => {
    const out = siteCustomOf({
      goal: " Leads ", callToAction: "Book a free check-up", topics: "Whitening, braces for adults, tips for children's teeth",
      avoid: "Other dentists, the word cheap", link: "https://harbourdental.co.uk/book", rules: "Always name Leeds. Write we, not I. Never promise a result.",
      captionLength: "short", emoji: "few", tags: ["#HarbourDental", "Leeds Dentist", "smile!", "#HarbourDental"],
    }, SITE, NOTES);
    expect(out).toEqual({
      goal: "leads", callToAction: "Book a free check-up", topics: "Whitening, braces for adults, tips for children's teeth",
      avoid: "Other dentists, the word cheap", link: "https://harbourdental.co.uk/book", rules: "Always name Leeds. Write we, not I. Never promise a result.",
      captionLength: "short", emoji: "few", fixedTags: ["HarbourDental", "LeedsDentist", "smile"],
    });
  });

  it("falls back to empty or “let it choose” for anything odd", () => {
    const out = siteCustomOf({ goal: "world domination", captionLength: 3, emoji: "lots", callToAction: "N/A", topics: "none", avoid: null, rules: ["x"], tags: "dentist", link: 7 }, SITE, NOTES);
    expect(out).toEqual({
      goal: "auto", callToAction: "", topics: "", avoid: "", link: "", rules: "", captionLength: "auto", emoji: "auto", fixedTags: [],
    });
    expect(siteCustomOf(undefined, SITE, NOTES)).toMatchObject({ goal: "auto", topics: "", fixedTags: [] });
  });

  it("cuts long answers to the form's limits, and keeps five tags at most", () => {
    const out = siteCustomOf({
      topics: "t".repeat(2000), avoid: "a".repeat(2000), callToAction: "c".repeat(500), rules: "r".repeat(2000),
      tags: ["one", "two", "three", "four", "five", "six", "x".repeat(100)],
    }, SITE, NOTES);
    expect(out.topics.length).toBe(CUSTOM_LIMITS.topics);
    expect(out.avoid.length).toBe(CUSTOM_LIMITS.avoid);
    expect(out.callToAction.length).toBe(CUSTOM_LIMITS.callToAction);
    expect(out.rules.length).toBe(CUSTOM_LIMITS.rules);
    expect(out.fixedTags).toEqual(["one", "two", "three", "four", "five"]);
  });

  it("keeps a link only when it is a page of the same site that the site itself shows", () => {
    expect(siteLinkOf("harbourdental.co.uk/contact", SITE, NOTES)).toBe("https://harbourdental.co.uk/contact");
    expect(siteLinkOf("https://www.harbourdental.co.uk/book/", SITE, NOTES)).toBe("https://www.harbourdental.co.uk/book/");
    // The site itself is always a real page.
    expect(siteLinkOf("https://harbourdental.co.uk", SITE, "")).toBe("https://harbourdental.co.uk/");
    // Invented: the notes never name it.
    expect(siteLinkOf("https://harbourdental.co.uk/offers", SITE, NOTES)).toBe("");
    // Only the start of a page the notes name.
    expect(siteLinkOf("https://harbourdental.co.uk/bo", SITE, NOTES)).toBe("");
    // Another site, even one the notes mention.
    expect(siteLinkOf("https://kestrelgym.com/join", SITE, `${NOTES} kestrelgym.com/join`)).toBe("");
    expect(siteLinkOf("javascript:alert(1)", SITE, NOTES)).toBe("");
    expect(siteLinkOf("", SITE, NOTES)).toBe("");
  });
});

const SUGGESTED: SiteCustom = {
  goal: "leads", callToAction: "Book a free check-up", topics: "Whitening, braces", avoid: "Other dentists", link: "https://harbourdental.co.uk/book",
  rules: "Always name Leeds.", captionLength: "short", emoji: "few", fixedTags: ["HarbourDental", "Leeds"],
};
const reading = (over: Partial<SiteReading> = {}): SiteReading => ({
  brief: "Harbour Dental is a family dentist in Leeds.", audience: "Families in Leeds", tone: "Friendly", language: "English", notes: NOTES,
  custom: SUGGESTED,
  ...over,
});
const form = (over: Partial<AutopilotSettings> = {}, custom: Partial<AutopilotSettings["custom"]> = {}): AutopilotSettings =>
  ({ ...DEFAULT_SETTINGS, website: SITE, ...over, custom: { ...DEFAULT_CUSTOM, ...custom } });

describe("filling the form from the website", () => {
  it("fills every empty box and every “let it choose”", () => {
    const out = fillFromSite(form(), reading());
    expect(out).toMatchObject({ brief: "Harbour Dental is a family dentist in Leeds.", audience: "Families in Leeds", tone: "Friendly", language: "English" });
    expect(out.custom).toMatchObject({
      goal: "leads", callToAction: "Book a free check-up", topics: "Whitening, braces", avoid: "Other dentists", link: "https://harbourdental.co.uk/book",
      rules: "Always name Leeds.", captionLength: "short", emoji: "few", fixedTags: ["HarbourDental", "Leeds"],
    });
    // What the website cannot say is left alone.
    expect(out.custom.music).toBe("auto");
    expect(out.postsPerWeek).toBe(DEFAULT_SETTINGS.postsPerWeek);
  });

  it("never writes over what the person typed or chose", () => {
    const typed = form({ brief: "Kestrel Gym is a gym.", tone: "Bold" }, {
      goal: "sales", callToAction: "Join today", topics: "Classes", avoid: "Rivals", link: "https://kestrelgym.com", rules: "Short.", captionLength: "long", emoji: "none", fixedTags: ["Kestrel"],
    });
    const out = fillFromSite(typed, reading());
    expect(out.brief).toBe("Kestrel Gym is a gym.");
    expect(out.tone).toBe("Bold");
    expect(out.audience).toBe("Families in Leeds");
    expect(out.custom).toMatchObject({
      goal: "sales", callToAction: "Join today", topics: "Classes", avoid: "Rivals", link: "https://kestrelgym.com", rules: "Short.", captionLength: "long", emoji: "none", fixedTags: ["Kestrel"],
    });
  });

  it("counts a box of spaces as empty, and the ready-made language as not typed", () => {
    const out = fillFromSite(form({ audience: "   " }, { topics: "  " }), reading({ language: "Spanish" }));
    expect(out.audience).toBe("Families in Leeds");
    expect(out.custom.topics).toBe("Whitening, braces");
    expect(out.language).toBe("Spanish");
    expect(fillFromSite(form({ language: "Urdu" }), reading({ language: "Spanish" })).language).toBe("Urdu");
  });

  it("“fill all again” writes over the boxes, but never empties one the website says nothing about", () => {
    const typed = form({ brief: "Old words." }, { goal: "sales", topics: "Classes", rules: "Short." });
    const out = fillFromSite(typed, reading({ custom: { ...SUGGESTED, rules: "", goal: "auto" } }), true);
    expect(out.brief).toBe("Harbour Dental is a family dentist in Leeds.");
    expect(out.custom.topics).toBe("Whitening, braces");
    expect(out.custom.rules).toBe("Short.");
    expect(out.custom.goal).toBe("sales");
  });

  it("copes with an answer that has no suggestions for the boxes", () => {
    const old = { brief: "B", audience: "A", tone: "T", language: "English", notes: "n" } as SiteReading;
    const out = fillFromSite(form(), old);
    expect(out.brief).toBe("B");
    expect(out.custom).toEqual(DEFAULT_CUSTOM);
  });
});
