// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cleanForm, formProblem, moveQuestion, newQuestionId, phoneState, readAnswers } from "../../../api/_booking/shared/form";
import {
  ABOUT_MESSAGE, CHOICE_MESSAGE, COMPANY_MESSAGE, DEFAULT_FORM, PHONE_MESSAGE, PHONE_NEEDED_MESSAGE, TOO_LONG_MESSAGE, answerNeededMessage,
  type BookingForm, type FormQuestion,
} from "../../../api/_booking/shared/types";

/**
 * The form of a booking page: which fields the person asks for, and what a
 * booker's answers are worth. Pure, and the same on the page and the server.
 */

const q = (over: Partial<FormQuestion> = {}): FormQuestion => ({ id: "q1", label: "How did you hear about us?", kind: "short", required: false, options: [], ...over });
const form = (over: Partial<BookingForm> = {}): BookingForm => ({ ...DEFAULT_FORM, ...over });

describe("the form as it is kept", () => {
  it("reads a form with every kind of question", () => {
    const raw = {
      phone: "required", company: "optional", about: "hidden",
      questions: [
        { id: "a1", label: "  Your   budget?  ", kind: "choice", required: true, options: [" Under 1,000 ", "1,000 to 5,000", "", "Under 1,000", 7] },
        { id: "a2", label: "Anything else?", kind: "long", required: false },
        { id: "a3", label: "Is this your first visit?", kind: "yesno", required: true, options: ["ignored"] },
      ],
    };
    expect(cleanForm(raw)).toEqual({
      phone: "required", company: "optional", about: "hidden",
      questions: [
        { id: "a1", label: "Your budget?", kind: "choice", required: true, options: ["Under 1,000", "1,000 to 5,000"] },
        { id: "a2", label: "Anything else?", kind: "long", required: false, options: [] },
        { id: "a3", label: "Is this your first visit?", kind: "yesno", required: true, options: [] },
      ],
    });
  });

  it("makes the three plain questions of an old page optional short-text questions", () => {
    expect(cleanForm({}, ["  What would you like to talk about?  ", 4, "", "Your website?"])).toEqual({
      phone: "optional", company: "hidden", about: "hidden",
      questions: [
        { id: "old1", label: "What would you like to talk about?", kind: "short", required: false, options: [] },
        { id: "old2", label: "Your website?", kind: "short", required: false, options: [] },
      ],
    });
    // A new form wins over the old questions, also when it asks nothing.
    expect(cleanForm({ phone: "hidden", company: "hidden", about: "required", questions: [] }, ["Old?"])).toEqual({ phone: "hidden", company: "hidden", about: "required", questions: [] });
    expect(cleanForm(null)).toEqual(DEFAULT_FORM);
    expect(cleanForm("nonsense", "nonsense")).toEqual(DEFAULT_FORM);
  });

  it("trusts nothing it is given: states, kinds, ids, lengths and how many", () => {
    const got = cleanForm({
      phone: "sometimes", company: 1, about: null,
      questions: [
        { id: "<script>", label: "x".repeat(300), kind: "upload", required: "yes" },
        { id: "same", label: "One?" }, { id: "same", label: "Two?" },
        { label: "" }, null, "text",
        { id: "c", label: "Pick", kind: "choice", options: [] },
        ...Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, label: `More ${i}?` })),
      ],
    });
    expect(got.phone).toBe("optional");
    expect(got.company).toBe("hidden");
    expect(got.about).toBe("hidden");
    expect(got.questions).toHaveLength(8);
    expect(got.questions[0]).toMatchObject({ kind: "short", required: false });
    expect(got.questions[0].label).toHaveLength(120);
    expect(got.questions[0].id).toMatch(/^[a-z0-9]{1,24}$/);
    // Two questions never share an id.
    expect(new Set(got.questions.map((x) => x.id)).size).toBe(8);
    // A choice with nothing to choose from is asked as a short text.
    expect(got.questions[3]).toMatchObject({ label: "Pick", kind: "short", options: [] });
    expect(cleanForm({ questions: [{ id: "c", label: "Pick", kind: "choice", options: Array.from({ length: 14 }, (_, i) => `Choice ${i} ${"x".repeat(80)}`) }] }).questions[0].options).toHaveLength(10);
    expect(cleanForm({ questions: [{ id: "c", label: "Pick", kind: "choice", options: ["y".repeat(80)] }] }).questions[0].options[0]).toHaveLength(60);
  });

  it("gives a new question an id no other question has", () => {
    const id = newQuestionId([q({ id: "q1" }), q({ id: "q2" })]);
    expect(id).toMatch(/^[a-z0-9]{1,24}$/);
    expect(["q1", "q2"]).not.toContain(id);
  });

  it("moves a question up and down, and leaves it where it is at either end", () => {
    const list = [q({ id: "a" }), q({ id: "b" }), q({ id: "c" })];
    expect(moveQuestion(list, 1, -1).map((x) => x.id)).toEqual(["b", "a", "c"]);
    expect(moveQuestion(list, 1, 1).map((x) => x.id)).toEqual(["a", "c", "b"]);
    expect(moveQuestion(list, 0, -1).map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(moveQuestion(list, 2, 1).map((x) => x.id)).toEqual(["a", "b", "c"]);
    // The list it was given is not changed.
    expect(list.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });

  it("says what is wrong with a form before it is saved", () => {
    expect(formProblem(form({ questions: [q()] }))).toBeNull();
    expect(formProblem(form({ questions: [q({ label: "  " })] }))).toBe("Question 1 needs its words.");
    expect(formProblem(form({ questions: [q(), q({ id: "q2", kind: "choice", options: ["Only one"] })] }))).toBe("Question 2 needs at least two choices.");
    expect(formProblem(form({ questions: [q({ kind: "choice", options: ["Yes", " yes "] })] }))).toBe("Question 1 has the same choice twice.");
    expect(formProblem(form({ questions: Array.from({ length: 9 }, (_, i) => q({ id: `q${i}` })) }))).toBe("A page can ask up to 8 questions of its own.");
  });
});

describe("the phone number", () => {
  it("is always needed for a phone call, whatever the form says", () => {
    expect(phoneState(form({ phone: "hidden" }), "phone")).toBe("required");
    expect(phoneState(form({ phone: "hidden" }), "video")).toBe("hidden");
    expect(phoneState(form({ phone: "required" }), "link")).toBe("required");
  });
});

describe("a booker's answers", () => {
  const full = form({
    phone: "optional", company: "required", about: "optional",
    questions: [
      q({ id: "heard", label: "How did you hear about us?", kind: "short", required: true }),
      q({ id: "budget", label: "Your budget?", kind: "choice", required: true, options: ["Under 1,000", "1,000 to 5,000"] }),
      q({ id: "first", label: "Is this your first visit?", kind: "yesno", required: false }),
      q({ id: "more", label: "Anything else?", kind: "long", required: false }),
    ],
  });
  const body = (over: Record<string, unknown> = {}) => ({
    phone: " +44 20 7946 0000 ", company: " Harbour   Dental ", about: "Our website\r\nand the shop  ",
    answers: { heard: " A friend ", budget: "1,000 to 5,000", first: "yes", more: "" }, ...over,
  });

  it("keeps each answer under its question, as plain words, in the page's order", () => {
    const got = readAnswers(full, "video", body());
    expect(got).toEqual({
      ok: true, phone: "+44 20 7946 0000", company: "Harbour Dental",
      answers: [
        { question: "Company", answer: "Harbour Dental" },
        { question: "What is this meeting about?", answer: "Our website\nand the shop" },
        { question: "How did you hear about us?", answer: "A friend" },
        { question: "Your budget?", answer: "1,000 to 5,000" },
        { question: "Is this your first visit?", answer: "Yes" },
      ],
    });
  });

  it("asks for every field that is needed, naming it", () => {
    expect(readAnswers(full, "video", body({ company: " " }))).toEqual({ ok: false, field: "company", message: COMPANY_MESSAGE });
    expect(readAnswers(form({ about: "required" }), "video", {})).toEqual({ ok: false, field: "about", message: ABOUT_MESSAGE });
    expect(readAnswers(form({ phone: "required" }), "video", { phone: "" })).toEqual({ ok: false, field: "phone", message: PHONE_NEEDED_MESSAGE });
    expect(readAnswers(full, "video", body({ answers: { budget: "Under 1,000" } }))).toEqual({ ok: false, field: "heard", message: answerNeededMessage("How did you hear about us?") });
    expect(readAnswers(full, "video", body({ answers: { heard: "A friend" } }))).toEqual({ ok: false, field: "budget", message: answerNeededMessage("Your budget?") });
  });

  it("needs a number that can be rung for a phone call, also when the form hides the phone", () => {
    expect(readAnswers(form({ phone: "hidden" }), "phone", { phone: "12" })).toEqual({ ok: false, field: "phone", message: PHONE_MESSAGE });
    expect(readAnswers(form({ phone: "hidden" }), "phone", { phone: "020 7946 0000" })).toMatchObject({ ok: true, phone: "020 7946 0000" });
  });

  it("takes only one of the choices for a choice, and only yes or no for a yes/no", () => {
    expect(readAnswers(full, "video", body({ answers: { heard: "A friend", budget: "A million" } }))).toEqual({ ok: false, field: "budget", message: CHOICE_MESSAGE });
    expect(readAnswers(full, "video", body({ answers: { heard: "A friend", budget: "Under 1,000", first: "maybe" } }))).toEqual({ ok: false, field: "first", message: CHOICE_MESSAGE });
    const no = readAnswers(full, "video", body({ answers: { heard: "A friend", budget: "Under 1,000", first: "No" } }));
    expect(no.ok && no.answers.at(-1)).toEqual({ question: "Is this your first visit?", answer: "No" });
  });

  it("refuses an answer that is too long for its kind", () => {
    const tooLong = (over: Record<string, unknown>) => readAnswers(full, "video", body(over));
    expect(tooLong({ answers: { heard: "x".repeat(201), budget: "Under 1,000" } })).toEqual({ ok: false, field: "heard", message: TOO_LONG_MESSAGE });
    expect(tooLong({ answers: { heard: "ok", budget: "Under 1,000", more: "x".repeat(501) } })).toEqual({ ok: false, field: "more", message: TOO_LONG_MESSAGE });
    expect(tooLong({ about: "x".repeat(501) })).toEqual({ ok: false, field: "about", message: TOO_LONG_MESSAGE });
    expect(tooLong({ company: "x".repeat(121) })).toEqual({ ok: false, field: "company", message: TOO_LONG_MESSAGE });
    expect(tooLong({ phone: "1".repeat(41) })).toEqual({ ok: false, field: "phone", message: TOO_LONG_MESSAGE });
    expect(tooLong({ answers: { heard: "x".repeat(200), budget: "Under 1,000", more: "x".repeat(500) } }).ok).toBe(true);
  });

  it("drops what the page did not ask for: a hidden field, an answer to no question, anything that is not text", () => {
    const hidden = form({ phone: "hidden", company: "hidden", about: "hidden", questions: [q({ id: "heard" })] });
    const got = readAnswers(hidden, "video", { phone: "+44 20 7946 0000", company: "Harbour Dental", about: "Everything", answers: { heard: { not: "text" }, other: "an answer to nothing", __proto__: "x" } });
    expect(got).toEqual({ ok: true, phone: null, company: null, answers: [] });
  });

  it("still reads answers sent as a list, the way an old page sends them", () => {
    const old = cleanForm({}, ["What would you like to talk about?", "Your website?"]);
    const got = readAnswers(old, "video", { answers: ["  <b>Our</b>\r\nwebsite  ", "harbourdental.example", "an answer to nothing"] });
    expect(got.ok && got.answers).toEqual([
      // A short answer is one line.
      { question: "What would you like to talk about?", answer: "<b>Our</b> website" },
      { question: "Your website?", answer: "harbourdental.example" },
    ]);
  });
});
