// @vitest-environment node
import { describe, expect, it } from "vitest";
import { AB_MIN_DELIVERED, AB_MIN_EXPECTED, abVerdict, shareWords, type VersionResult } from "@/lib/email/abVerdict";

/**
 * Which version of an A/B test wins, in plain words, and the honest "too few
 * emails to say yet" when the numbers cannot carry an answer.
 */

const v = (delivered: number, opened: number, replied: number, interested: number | null = null): VersionResult => ({ delivered, opened, replied, interested });

describe("which version wins", () => {
  it("does not say while either version has gone to fewer than 30 people", () => {
    const out = abVerdict(v(200, 90, 20), v(AB_MIN_DELIVERED - 1, 25, 9));
    expect(out.kind).toBe("too_few");
    expect(out.sentence).toBe("Too few emails to say yet. Each version needs at least 30 delivered emails: A has 200, B has 29.");
  });

  it("names the winner by replies when the difference is more than chance", () => {
    const out = abVerdict(v(200, 80, 10), v(200, 82, 30));
    expect(out).toMatchObject({ kind: "winner", winner: "b", by: "replied" });
    expect(out.sentence).toBe("Version B is winning: 15% replied (30 of 200), against 5% for version A (10 of 200).");
  });

  it("puts Interested replies first when the replies have labels", () => {
    // More people answered A, but more of B's answers want to go on.
    const out = abVerdict(v(300, 120, 40, 6), v(300, 120, 30, 24));
    expect(out).toMatchObject({ kind: "winner", winner: "b", by: "interested" });
    expect(out.sentence).toBe("Version B is winning: 8% answered with interest (24 of 300), against 2% for version A (6 of 300).");
  });

  it("falls back to opens when replies are too few to compare, and says so", () => {
    const out = abVerdict(v(100, 30, 1), v(100, 55, 2));
    expect(out).toMatchObject({ kind: "winner", winner: "b", by: "opened" });
    expect(out.sentence).toBe("Version B is winning on opens: 55% opened (55 of 100), against 30% for version A (30 of 100). There are too few replies to compare yet.");
  });

  it("says there is no clear winner when the two are close", () => {
    const out = abVerdict(v(200, 80, 20), v(200, 84, 22));
    expect(out.kind).toBe("level");
    expect(out.sentence).toBe("No clear winner yet: the two versions are too close to tell apart. Replied: A 10%, B 11%. Opened: A 40%, B 42%.");
  });

  it("does not call a winner on a handful of events, however far apart the percentages look", () => {
    // 3 replies against 0 of 40 each: each version would expect under 5 replies, so replies are not compared.
    const out = abVerdict(v(40, 0, 0), v(40, 0, 3));
    expect(out.kind).toBe("too_few");
    expect(out.sentence).toBe("Too few opens and replies to say yet. Both versions have gone to at least 30 people, but there is not enough to compare.");
    expect(AB_MIN_EXPECTED).toBe(5);
  });

  it("works with a small share for version B: B is the one that has to reach 30", () => {
    expect(abVerdict(v(270, 100, 20), v(30, 20, 9)).kind).toBe("winner");
    expect(abVerdict(v(270, 100, 20), v(27, 20, 9)).kind).toBe("too_few");
  });

  it("ignores Interested when no reply has a label (null), and never divides by nothing", () => {
    expect(abVerdict(v(200, 80, 10, null), v(200, 82, 30, null))).toMatchObject({ by: "replied" });
    expect(abVerdict(v(0, 0, 0), v(0, 0, 0)).kind).toBe("too_few");
  });

  it("shows a small percentage with one decimal", () => {
    const out = abVerdict(v(1000, 400, 12), v(1000, 400, 45));
    expect(out.sentence).toBe("Version B is winning: 4.5% replied (45 of 1000), against 1.2% for version A (12 of 1000).");
  });
});

describe("the share that gets version B, in words", () => {
  it("is half and half when nothing is set, and the two numbers otherwise", () => {
    expect(shareWords(null)).toBe("Half the people get version A, half get version B.");
    expect(shareWords(undefined)).toBe("Half the people get version A, half get version B.");
    expect(shareWords(50)).toBe("Half the people get version A, half get version B.");
    expect(shareWords(10)).toBe("90 in 100 people get version A, 10 in 100 get version B.");
  });
});
