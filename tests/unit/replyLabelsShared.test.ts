// @vitest-environment node
// The labels a reply can get, and the two checks that keep a stranger's words
// in their place: the part of a reply that is the person's own, and the quote
// the AI gives back, which is kept only when it really is in the reply.
import { describe, expect, it } from "vitest";
import {
  isReplyLabel, ownWords, REPLY_LABELS, REPLY_LABEL_WORDS, verifiedQuote,
} from "../../api/_automation/shared/replyLabels";

describe("the labels of a reply", () => {
  it("are exactly these eight, stored under these names", () => {
    expect([...REPLY_LABELS]).toEqual(["interested", "question", "not_now", "not_interested", "out_of_office", "unsubscribe", "wrong_person", "other"]);
    expect(REPLY_LABELS.map((l) => REPLY_LABEL_WORDS[l])).toEqual(["Interested", "Question", "Not now", "Not interested", "Out of office", "Unsubscribe", "Wrong person", "Other"]);
  });

  it("knows a label from anything else", () => {
    expect(isReplyLabel("not_now")).toBe(true);
    expect(isReplyLabel("Interested")).toBe(false);
    expect(isReplyLabel(null)).toBe(false);
  });
});

describe("the quote that shows the interest", () => {
  const body = "Hi Tom,\n\nThanks for this. We are looking for a new website this spring.\nCan you call me on Thursday?\n\nElena Rossi\nHarbour Dental";

  it("is kept when it is in the reply, word for word", () => {
    expect(verifiedQuote("Can you call me on Thursday?", body)).toBe("Can you call me on Thursday?");
  });

  it("is kept across a line break, and comes back as the reply has it", () => {
    expect(verifiedQuote("We are looking for a new website this spring. Can you call me on Thursday?", body)).toBe(
      "We are looking for a new website this spring. Can you call me on Thursday?",
    );
  });

  it("is kept without the quotation marks the AI put around it", () => {
    expect(verifiedQuote("“Can you call me on Thursday?”", body)).toBe("Can you call me on Thursday?");
  });

  it("is kept when the reply has a sign the prompt had to write another way", () => {
    expect(verifiedQuote("Price &amp; timing work for us", "Price & timing work for us, let us talk.")).toBe("Price & timing work for us");
  });

  it("is not kept when the AI changed a word", () => {
    expect(verifiedQuote("Can you call me on Friday?", body)).toBeNull();
  });

  it("is not kept when it is empty, too short to mean anything, or not text", () => {
    expect(verifiedQuote("", body)).toBeNull();
    expect(verifiedQuote("Hi", body)).toBeNull();
    expect(verifiedQuote(undefined, body)).toBeNull();
  });

  it("is never longer than 500 characters", () => {
    const long = "We want this. ".repeat(60).trim();
    expect(verifiedQuote(long, long)?.length).toBe(500);
  });
});

describe("a person's own words in a reply", () => {
  it("leaves out the email they answered, quoted under theirs", () => {
    const text = "Yes, please send a price.\n\nOn Tue, 1 Dec 2026 at 10:00, Tom Okafor <tom@northwind.example> wrote:\n> Hello Elena,\n> would a new website help?";
    expect(ownWords(text)).toBe("Yes, please send a price.");
  });

  it("leaves out quoted lines and an Outlook header block", () => {
    expect(ownWords("Not for us.\n> old line\n\n-----Original Message-----\nFrom: Tom")).toBe("Not for us.");
    expect(ownWords("Call me.\n\nFrom: Tom Okafor\nSent: Tuesday\nTo: Elena\nSubject: Hello\n\nold text")).toBe("Call me.");
  });

  it("gives the whole text back when nothing is left without the quoted part", () => {
    expect(ownWords("> only a quoted line")).toBe("> only a quoted line");
  });
});
