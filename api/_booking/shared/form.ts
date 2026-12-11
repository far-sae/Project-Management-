import {
  ABOUT_LABEL, ABOUT_MESSAGE, ANSWER_MAX, ANSWERS_BYTES_MAX, CHOICE_MESSAGE, COMPANY_LABEL, COMPANY_MAX, COMPANY_MESSAGE, DEFAULT_FORM, FIELD_STATES, OPTION_MAX,
  OPTIONS_AT_MOST, PHONE_MAX, PHONE_MESSAGE, PHONE_NEEDED_MESSAGE, QUESTION_ID_RULE, QUESTION_KINDS, QUESTION_MAX, QUESTIONS_AT_MOST, SHORT_ANSWER_MAX, TOO_LONG_MESSAGE,
  answerNeededMessage, type Answer, type BookingForm, type FieldState, type FormQuestion, type LocationKind, type QuestionKind,
} from "./types.js";

/**
 * The form of a booking page: which fields its owner asks for, and what a
 * booker's answers are worth. Pure, and used on both sides: the page checks
 * with it before it sends, and the server checks again with the same rules,
 * because nothing a browser sends is trusted.
 *
 * Everything in here is text from somebody else (the owner's labels, a
 * stranger's answers). It is kept as plain words and never read as anything
 * more.
 */

/** One line of plain words. */
const line = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** A few lines of plain words: line breaks are kept, the space before them is not. */
const lines = (v: unknown): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim() : "");

const stateOf = (v: unknown, fallback: FieldState): FieldState => ((FIELD_STATES as readonly unknown[]).includes(v) ? (v as FieldState) : fallback);

/** An id no question in `taken` has: "q1", "q2", and so on. */
export function newQuestionId(taken: Array<Pick<FormQuestion, "id">> | Set<string>): string {
  const used = taken instanceof Set ? taken : new Set(taken.map((q) => q.id));
  for (let n = 1; ; n++) if (!used.has(`q${n}`)) return `q${n}`;
}

function questionFrom(raw: unknown, used: Set<string>): FormQuestion | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const label = line(r.label).slice(0, QUESTION_MAX);
  if (!label) return null;
  let kind: QuestionKind = (QUESTION_KINDS as readonly unknown[]).includes(r.kind) ? (r.kind as QuestionKind) : "short";
  const options: string[] = [];
  if (kind === "choice") {
    for (const item of Array.isArray(r.options) ? r.options : []) {
      const option = line(item).slice(0, OPTION_MAX);
      if (option && !options.includes(option) && options.length < OPTIONS_AT_MOST) options.push(option);
    }
    // Nothing to choose from: it is asked as a short text.
    if (options.length === 0) kind = "short";
  }
  const id = typeof r.id === "string" && QUESTION_ID_RULE.test(r.id) && !used.has(r.id) ? r.id : newQuestionId(used);
  used.add(id);
  return { id, label, kind, required: r.required === true, options };
}

/**
 * The form of a page as it is used, from whatever the database holds. A page
 * saved before the form builder has no form, only up to three plain
 * questions (`oldQuestions`): they are asked as optional short texts.
 */
export function cleanForm(raw: unknown, oldQuestions?: unknown): BookingForm {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!r || !Array.isArray(r.questions)) {
    const questions: FormQuestion[] = [];
    for (const item of Array.isArray(oldQuestions) ? oldQuestions : []) {
      const label = line(item).slice(0, QUESTION_MAX);
      if (label && questions.length < QUESTIONS_AT_MOST) questions.push({ id: `old${questions.length + 1}`, label, kind: "short", required: false, options: [] });
    }
    return { ...DEFAULT_FORM, questions };
  }
  const used = new Set<string>();
  const questions: FormQuestion[] = [];
  for (const item of r.questions) {
    if (questions.length >= QUESTIONS_AT_MOST) break;
    const question = questionFrom(item, used);
    if (question) questions.push(question);
  }
  return { phone: stateOf(r.phone, DEFAULT_FORM.phone), company: stateOf(r.company, DEFAULT_FORM.company), about: stateOf(r.about, DEFAULT_FORM.about), questions };
}

/** The same list with the question at `index` one place up (-1) or down (1). Unchanged at either end. */
export function moveQuestion(questions: FormQuestion[], index: number, by: -1 | 1): FormQuestion[] {
  const to = index + by;
  if (index < 0 || index >= questions.length || to < 0 || to >= questions.length) return questions.slice();
  const next = questions.slice();
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** What is wrong with a form its owner is about to save, in one sentence, or null. */
export function formProblem(form: BookingForm): string | null {
  if (form.questions.length > QUESTIONS_AT_MOST) return `A page can ask up to ${QUESTIONS_AT_MOST} questions of its own.`;
  for (let i = 0; i < form.questions.length; i++) {
    const question = form.questions[i];
    if (!line(question.label)) return `Question ${i + 1} needs its words.`;
    if (question.kind !== "choice") continue;
    const options = question.options.map((o) => line(o).toLowerCase()).filter(Boolean);
    if (options.length < 2) return `Question ${i + 1} needs at least two choices.`;
    if (new Set(options).size !== options.length) return `Question ${i + 1} has the same choice twice.`;
  }
  return null;
}

/** Whether the phone number is asked: a phone call always needs it, whatever the form says. */
export const phoneState = (form: Pick<BookingForm, "phone">, location: LocationKind): FieldState => (location === "phone" ? "required" : form.phone);

/** The name a field's answer is sent under, and the place a problem is shown at. */
export type FieldKey = "phone" | "company" | "about" | string;

export type ReadAnswers =
  | { ok: true; phone: string | null; company: string | null; /** Company, what the meeting is about, then the page's own questions: only the ones that were answered. */ answers: Answer[] }
  | { ok: false; field: FieldKey; message: string };

const bytes = (text: string): number => new TextEncoder().encode(text).length;

/**
 * What a booker sent, read against the page's own form: every field that is
 * needed is there, nothing is longer than its kind allows, a choice is one of
 * the choices. A field the page does not ask for is dropped, whatever was sent.
 */
export function readAnswers(form: BookingForm, location: LocationKind, body: Record<string, unknown>): ReadAnswers {
  const no = (field: FieldKey, message: string): ReadAnswers => ({ ok: false, field, message });
  const answers: Answer[] = [];

  const phoneAsked = phoneState(form, location);
  const phone = phoneAsked === "hidden" ? "" : line(body.phone);
  if (phone.length > PHONE_MAX) return no("phone", TOO_LONG_MESSAGE);
  // A phone call needs a number to ring: at least six digits.
  if (location === "phone" && phone.replace(/\D/g, "").length < 6) return no("phone", PHONE_MESSAGE);
  if (phoneAsked === "required" && !phone) return no("phone", PHONE_NEEDED_MESSAGE);

  const company = form.company === "hidden" ? "" : line(body.company);
  if (company.length > COMPANY_MAX) return no("company", TOO_LONG_MESSAGE);
  if (form.company === "required" && !company) return no("company", COMPANY_MESSAGE);
  if (company) answers.push({ question: COMPANY_LABEL, answer: company });

  const about = form.about === "hidden" ? "" : lines(body.about);
  if (about.length > ANSWER_MAX) return no("about", TOO_LONG_MESSAGE);
  if (form.about === "required" && !about) return no("about", ABOUT_MESSAGE);
  if (about) answers.push({ question: ABOUT_LABEL, answer: about });

  // Answers come under each question's id. An older page sent a plain list, in the questions' order.
  const sent = body.answers;
  const given = (question: FormQuestion, index: number): unknown => {
    if (Array.isArray(sent)) return sent[index];
    if (!sent || typeof sent !== "object") return undefined;
    return Object.prototype.hasOwnProperty.call(sent, question.id) ? (sent as Record<string, unknown>)[question.id] : undefined;
  };
  for (let i = 0; i < form.questions.length; i++) {
    const question = form.questions[i];
    let answer = question.kind === "long" ? lines(given(question, i)) : line(given(question, i));
    if (!answer) {
      if (question.required) return no(question.id, answerNeededMessage(question.label));
      continue;
    }
    if (question.kind === "choice") {
      if (!question.options.includes(answer)) return no(question.id, CHOICE_MESSAGE);
    } else if (question.kind === "yesno") {
      const said = answer.toLowerCase();
      if (said !== "yes" && said !== "no") return no(question.id, CHOICE_MESSAGE);
      answer = said === "yes" ? "Yes" : "No";
    } else if (answer.length > (question.kind === "long" ? ANSWER_MAX : SHORT_ANSWER_MAX)) {
      return no(question.id, TOO_LONG_MESSAGE);
    }
    answers.push({ question: question.label, answer });
  }
  // Every letter can take up to four bytes: the whole of it still has to fit where it is kept.
  if (bytes(JSON.stringify(answers)) > ANSWERS_BYTES_MAX) return no(form.questions[form.questions.length - 1]?.id ?? "about", TOO_LONG_MESSAGE);
  return { ok: true, phone: phone || null, company: company || null, answers };
}

/** The answers as the person the meeting is with reads them: each question on a line, its answer under it. */
export const answersText = (answers: Answer[]): string => answers.map((a) => `${a.question}\n${a.answer}`).join("\n\n");
