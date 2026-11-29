// The agreement editor shows the text of an agreement as a document and keeps
// it as text. The text (its marks are in api/_signroom/shared/agreementMarkup.ts)
// stays what is stored, what the PDF is drawn from and what the AI writes, so
// the editor never keeps a second copy that could drift from it.
//
//   textToHtml   the stored text → the editor's page. Everything a person
//                typed is escaped: nothing in it can become a part of the page.
//   htmlToText   the editor's page, as the browser has made it while a person
//                writes (<div>, <b>, <span style="font-weight:bold"> …) → text.
import { parseInline, parseLine, type Align, type Run } from '../../../api/_signroom/shared/agreementMarkup';

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const BLANK = /\{\{\s*([A-Za-z0-9_.\- ]{1,60}?)\s*\}\}/g;

/** Plain words with the blanks marked, so they stand out until they are filled in. */
const wordsHtml = (text: string): string => {
  let out = '';
  let at = 0;
  for (const m of text.matchAll(BLANK)) {
    out += escapeHtml(text.slice(at, m.index));
    out += `<mark data-blank="${escapeHtml(m[1])}">${escapeHtml(m[0])}</mark>`;
    at = (m.index ?? 0) + m[0].length;
  }
  return out + escapeHtml(text.slice(at));
};

const runHtml = (run: Run): string => {
  let html = wordsHtml(run.text);
  if (run.underline) html = `<u>${html}</u>`;
  if (run.italic) html = `<em>${html}</em>`;
  if (run.bold) html = `<strong>${html}</strong>`;
  return html;
};

const inlineHtml = (text: string): string => parseInline(text).map(runHtml).join('');
const alignAttr = (align: Align): string => (align === 'left' ? '' : ` style="text-align: ${align};"`);

/** The stored text as the editor's page. */
export function textToHtml(text: string): string {
  const lines = text.split('\n');
  let html = '';
  for (let i = 0; i < lines.length; i += 1) {
    const block = parseLine(lines[i]);
    switch (block.kind) {
      case 'heading':
        html += `<h${block.level}${alignAttr(block.align)}>${inlineHtml(block.text)}</h${block.level}>`;
        break;
      case 'bullet': {
        html += '<ul>';
        let b = block;
        for (;;) {
          html += `<li${alignAttr(b.align)}>${inlineHtml(b.text)}</li>`;
          const next = parseLine(lines[i + 1] ?? '');
          if (next.kind !== 'bullet') break;
          b = next;
          i += 1;
        }
        html += '</ul>';
        break;
      }
      case 'number': {
        html += `<ol start="${block.number}">`;
        let n = block;
        for (;;) {
          html += `<li${alignAttr(n.align)}>${inlineHtml(n.text)}</li>`;
          const next = parseLine(lines[i + 1] ?? '');
          if (next.kind !== 'number') break;
          n = next;
          i += 1;
        }
        html += '</ol>';
        break;
      }
      case 'row':
      case 'divider': {
        // A table is the rows that follow each other; a divider after the first row makes that row the header.
        const rows: string[][] = [];
        let header = false;
        let j = i;
        for (; j < lines.length; j += 1) {
          const row = parseLine(lines[j]);
          if (row.kind === 'divider') {
            if (rows.length === 1) header = true;
            continue;
          }
          if (row.kind !== 'row') break;
          rows.push(row.cells);
        }
        i = j - 1;
        if (rows.length === 0) break;
        html += '<table><tbody>';
        rows.forEach((cells, r) => {
          const tag = header && r === 0 ? 'th' : 'td';
          html += `<tr>${cells.map((cell) => `<${tag}>${inlineHtml(cell)}</${tag}>`).join('')}</tr>`;
        });
        html += '</tbody></table>';
        break;
      }
      case 'pagebreak':
        html += '<div data-page-break="true" contenteditable="false" class="agreement-page-break">Page break</div>';
        break;
      case 'rule':
        html += '<hr>';
        break;
      case 'blank':
        html += '<p><br></p>';
        break;
      default:
        html += `<p${alignAttr(block.align)}>${inlineHtml(block.text)}</p>`;
    }
  }
  return html;
}

// ── the page back to text ────────────────────────────────────────────────────

type Style = { bold: boolean; italic: boolean; underline: boolean };

/** Bold, italic or underlined, as the tag or the browser's own style says. */
function styleOf(el: HTMLElement, outer: Style): Style {
  const tag = el.tagName;
  const css = el.style;
  const weight = css.fontWeight;
  return {
    bold: outer.bold || tag === 'B' || tag === 'STRONG' || weight === 'bold' || Number(weight) >= 600,
    italic: outer.italic || tag === 'I' || tag === 'EM' || css.fontStyle === 'italic',
    underline: outer.underline || tag === 'U' || /underline/.test(css.textDecoration || css.textDecorationLine || ''),
  };
}

/** The words inside one block, with their marks. */
function inlineText(node: Node, outer: Style = { bold: false, italic: false, underline: false }): Run[] {
  const runs: Run[] = [];
  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = (child.textContent ?? '').replace(/\s+/g, ' ');
      if (text) runs.push({ text, ...outer });
      return;
    }
    if (!(child instanceof HTMLElement)) return;
    if (child.tagName === 'BR') {
      runs.push({ text: '\n', ...outer });
      return;
    }
    runs.push(...inlineText(child, styleOf(child, outer)));
  });
  return runs;
}

/** Runs as text with their marks. Spaces stay outside a mark, where the text rules want them. */
function marked(runs: Run[]): string {
  // Next to each other with the same style: one run.
  const merged: Run[] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && last.bold === run.bold && last.italic === run.italic && last.underline === run.underline) last.text += run.text;
    else merged.push({ ...run });
  }
  return merged.map((run) => {
    if (!run.bold && !run.italic && !run.underline) return run.text;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text);
    const [, lead, body, tail] = m ?? ['', '', run.text, ''];
    if (!body) return run.text;
    let out = body;
    if (run.bold && run.italic) out = `***${out}***`;
    else if (run.bold) out = `**${out}**`;
    else if (run.italic) out = `*${out}*`;
    if (run.underline) out = `__${out}__`;
    return lead + out + tail;
  }).join('');
}

const alignOf = (el: HTMLElement): Align => {
  const a = (el.style.textAlign || el.getAttribute('align') || '').toLowerCase();
  return a === 'center' ? 'center' : a === 'right' ? 'right' : 'left';
};
const alignPrefix = (align: Align): string => (align === 'left' ? '' : `[${align}] `);

/** A block's words as one or more lines (a <br> inside a block starts a new line). */
const blockLines = (el: Node): string[] =>
  // A <br> at the very end of a block is the browser holding an empty line open, not a line of its own.
  marked(inlineText(el)).replace(/\n\s*$/, '').split('\n').map((line) => line.trim());

const BLOCKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'TABLE', 'HR', 'BLOCKQUOTE', 'SECTION', 'ARTICLE']);

/** The editor's page as the stored text. */
export function htmlToText(root: HTMLElement): string {
  const lines: string[] = [];
  /** Words that are not inside a block (typed straight into the editor) are gathered into a line of their own. */
  let loose: Node[] = [];
  const flushLoose = () => {
    if (!loose.length) return;
    const holder = document.createElement('div');
    loose.forEach((node) => holder.appendChild(node.cloneNode(true)));
    lines.push(...blockLines(holder));
    loose = [];
  };

  const walk = (parent: Node) => {
    parent.childNodes.forEach((node) => {
      if (!(node instanceof HTMLElement) || !BLOCKS.has(node.tagName)) {
        if (node instanceof HTMLElement && node.dataset.pageBreak) {
          flushLoose();
          lines.push('---PAGE BREAK---');
          return;
        }
        loose.push(node);
        return;
      }
      flushLoose();
      const el = node;
      const prefix = alignPrefix(alignOf(el));
      switch (el.tagName) {
        case 'H1':
        case 'H2':
        case 'H3':
        case 'H4':
        case 'H5':
        case 'H6': {
          const level = Math.min(3, Number(el.tagName[1]));
          const text = blockLines(el).join(' ').trim();
          lines.push(text ? `${prefix}${'#'.repeat(level)} ${text}` : '');
          break;
        }
        case 'UL':
        case 'OL': {
          let n = Number(el.getAttribute('start')) || 1;
          el.querySelectorAll(':scope > li').forEach((li) => {
            const item = blockLines(li).join(' ').trim();
            const mark = el.tagName === 'UL' ? '- ' : `${n}. `;
            lines.push(`${alignPrefix(alignOf(li as HTMLElement))}${mark}${item}`);
            n += 1;
          });
          break;
        }
        case 'TABLE': {
          const rows = Array.from(el.querySelectorAll('tr'));
          rows.forEach((tr, r) => {
            const cells = Array.from(tr.children).map((cell) => blockLines(cell).join(' ').replace(/\|/g, '/').trim());
            lines.push(`| ${cells.join(' | ')} |`);
            if (r === 0 && tr.querySelector('th')) lines.push(`| ${cells.map(() => '---').join(' | ')} |`);
          });
          break;
        }
        case 'HR':
          lines.push('---');
          break;
        default: {
          if (el.dataset.pageBreak) {
            lines.push('---PAGE BREAK---');
            break;
          }
          // A block holding other blocks (the browser nests them now and then) is read as those blocks.
          if (Array.from(el.children).some((child) => BLOCKS.has(child.tagName))) {
            walk(el);
            break;
          }
          const text = blockLines(el);
          if (text.length === 1 && text[0] === '') lines.push('');
          else text.forEach((line) => lines.push(line ? `${prefix}${line}` : ''));
        }
      }
    });
    flushLoose();
  };
  walk(root);
  return lines.join('\n');
}
