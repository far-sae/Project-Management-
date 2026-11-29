/**
 * The text of an agreement as it is kept: one line a block, with a few marks.
 * The PDF draws it, the editor shows it as a document, and the AI writes it.
 *
 *   # Heading, ## Smaller heading, ### Smallest heading
 *   - item (or * item)        a list
 *   1. item                   a numbered list
 *   | a | b |                 a table row (a row of only dashes divides the header)
 *   ---PAGE BREAK---          a new page
 *   ---                       a line across the page
 *   [center] … / [right] …    the line centred or on the right (before any other mark)
 *   **bold**  *italic*  __underlined__   inside a line
 *   {{name_of_blank}}         a detail still to fill in; the PDF is not made while one is left
 *
 * Nothing here holds a secret or reads a request.
 */

export type Align = "left" | "center" | "right";

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; align: Align; text: string }
  | { kind: "bullet"; align: Align; text: string }
  | { kind: "number"; number: number; align: Align; text: string }
  | { kind: "para"; align: Align; text: string }
  | { kind: "row"; cells: string[] }
  | { kind: "divider" }
  | { kind: "pagebreak" }
  | { kind: "rule" }
  | { kind: "blank" };

export type Run = { text: string; bold: boolean; italic: boolean; underline: boolean };

export const PAGE_BREAK = "---PAGE BREAK---";

/** What one line of the text is. */
export function parseLine(raw: string): Block {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "blank" };
  if (trimmed === PAGE_BREAK) return { kind: "pagebreak" };
  if (/^-{3,}$/.test(trimmed)) return { kind: "rule" };
  if (/^\|.*\|$/.test(trimmed)) {
    const cells = trimmed.slice(1, -1).split("|").map((cell) => cell.trim());
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) return { kind: "divider" };
    return { kind: "row", cells };
  }
  let align: Align = "left";
  let rest = trimmed;
  const placed = /^\[(center|right)\]\s*(.*)$/.exec(rest);
  if (placed) {
    align = placed[1] as Align;
    rest = placed[2];
  }
  const heading = /^(#{1,3})\s+(.*)$/.exec(rest);
  if (heading) return { kind: "heading", level: heading[1].length as 1 | 2 | 3, align, text: heading[2].trim() };
  const bullet = /^[-*]\s+(.*)$/.exec(rest);
  if (bullet) return { kind: "bullet", align, text: bullet[1].trim() };
  const numbered = /^(\d{1,4})\.\s+(.*)$/.exec(rest);
  if (numbered) return { kind: "number", number: Number(numbered[1]), align, text: numbered[2].trim() };
  return { kind: "para", align, text: rest };
}


/**
 * The words of a line with their emphasis. A mark is only a mark when it is
 * closed in the same line and holds some words; otherwise it is kept as typed
 * ("5 * 3", "snake_case"). Marks can hold each other: __**both**__.
 */
export function parseInline(text: string, outer: Omit<Run, "text"> = { bold: false, italic: false, underline: false }): Run[] {
  const runs: Run[] = [];
  const inner = (body: string, add: Partial<Omit<Run, "text">>): Run[] =>
    parseInline(body, { bold: outer.bold || Boolean(add.bold), italic: outer.italic || Boolean(add.italic), underline: outer.underline || Boolean(add.underline) });
  // ***both***, **bold**, __underline__, *italic*: the longest mark first.
  const mark = /(\*\*\*)(?=\S)([\s\S]*?\S)\*\*\*|(\*\*)(?=\S)([\s\S]*?\S)\*\*|(__)(?=\S)([\s\S]*?\S)__|(\*)(?=\S)([^*]*?\S)\*/g;
  let at = 0;
  for (let m = mark.exec(text); m; m = mark.exec(text)) {
    // "__" inside a word (snake__case) is not a mark.
    if (m[5] && /\w/.test(text[m.index - 1] ?? "") ) continue;
    if (m.index > at) runs.push({ ...outer, text: text.slice(at, m.index) });
    if (m[1]) runs.push(...inner(m[2], { bold: true, italic: true }));
    else if (m[3]) runs.push(...inner(m[4], { bold: true }));
    else if (m[5]) runs.push(...inner(m[6], { underline: true }));
    else runs.push(...inner(m[8], { italic: true }));
    at = m.index + m[0].length;
  }
  if (at < text.length) runs.push({ ...outer, text: text.slice(at) });
  // Plain runs next to each other are one.
  const out: Run[] = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (last && last.bold === run.bold && last.italic === run.italic && last.underline === run.underline) last.text += run.text;
    else out.push({ ...run });
  }
  return out.length ? out : [{ ...outer, text: "" }];
}

/** The words of a line without their marks. */
export const plainOf = (text: string): string => parseInline(text).map((run) => run.text).join("");

/**
 * What the AI wrote, with its bold and italic marks taken out (the owner does
 * not want them), and "* item" written as "- item". Headings, lists, tables
 * and blanks are kept.
 */
export function stripEmphasis(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const star = /^(\s*)\*\s+(.*)$/.exec(line);
      const body = star ? `${star[1]}- ${star[2]}` : line;
      return body
        .replace(/\*\*\*(\S(?:[^*]*?\S)?)\*\*\*/g, "$1")
        .replace(/\*\*(\S(?:[\s\S]*?\S)?)\*\*/g, "$1")
        .replace(/(^|[^\w])__(\S(?:[^_]*?\S)?)__(?!\w)/g, "$1$2")
        .replace(/(^|[^\w*])\*(\S(?:[^*]*?\S)?)\*(?![\w*])/g, "$1$2")
        .replace(/\*\*/g, "");
    })
    .join("\n");
}

// Names up to 120 letters: a longer one the AI wrote must still be found, or it would block the PDF without ever being listed.
const BLANK = /\{\{\s*([A-Za-z0-9_.\- ]{1,120}?)\s*\}\}/g;

/** The blanks still to fill in, once each, in the order they come. */
export function blanksOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(BLANK)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** "client_name", "startDate", "payment-terms" → "Client name", "Start date", "Payment terms". */
export function blankLabel(name: string): string {
  const words = name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_.\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

/**
 * The text with the answered blanks filled in, everywhere they come. A blank
 * with no answer stays. An answer is words on one line: it cannot start a
 * heading, a page break or another blank.
 */
export function fillBlanks(text: string, answers: Record<string, string>): string {
  return text.replace(BLANK, (whole, name: string) => {
    const answer = (answers[name] ?? "").replace(/\s+/g, " ").replace(/\{\{|\}\}/g, "").trim();
    return answer ? answer : whole;
  });
}

/** The text with every blank shown as its name in brackets ("[Monthly fee]"): for a preview while blanks are left. */
export function showBlanks(text: string): string {
  return text.replace(BLANK, (_whole, name: string) => `[${blankLabel(name)}]`);
}
