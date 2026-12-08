// Reads the words of an uploaded PDF so they open in the agreement editor.
//
// A PDF this app made carries its own text inside (agreement-source.json), so it
// comes back exactly. Any other PDF is read from the page: lines are rebuilt
// from where the words sit, what repeats on every page (the letterhead, the
// footer, "Client initials", page numbers) is left out, bigger lines become
// headings, "•" lines become bullets and words far apart become a table row.

/** The file inside a PDF made by this app that holds its title and text. */
export const SOURCE_FILE = 'agreement-source.json';

/** One line of a page: its cells (one, unless words stand far apart), where it starts and how big it is. */
export interface PdfLine {
  page: number;
  cells: string[];
  x: number;
  /** The baseline, from the bottom of the page (bigger is higher). */
  y: number;
  size: number;
  /** Where the line's last word ends, and how wide its first word is: they tell a wrapped line from a new one. */
  end?: number;
  first?: number;
}

interface PdfItem {
  str: string;
  x: number;
  y: number;
  w: number;
  size: number;
}

/** Lines this app draws on its own pages that are not part of the agreement. */
const APP_LINES = new Set([
  'Client initials',
  'Client signature',
  'Signed by the client to accept this document.',
  'Full name',
  'Signature',
  'Date',
]);

const isPageNumber = (s: string) => /^(page\s+)?\d+\s*(\/|of)\s*\d+$/i.test(s.trim());

/** The words of one page, put back into lines. */
export function linesOfPage(items: PdfItem[], page: number): PdfLine[] {
  const words = items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfItem[][] = [];
  for (const item of words) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - item.y) <= Math.max(row[0].size, item.size) * 0.4) row.push(item);
    else rows.push([item]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const size = Math.max(...row.map((i) => i.size));
    const cells: string[] = [];
    let cell = '';
    let end = -Infinity;
    for (const item of row) {
      const gap = item.x - end;
      if (cell && gap > size * 1.2) {
        cells.push(cell.trim());
        cell = '';
      } else if (cell && (gap > size * 0.12 || /\s$/.test(cell))) cell += ' ';
      cell += item.str;
      end = item.x + item.w;
    }
    cells.push(cell.trim());
    const firstWord = row[0].str.trim().split(/\s+/)[0] ?? '';
    const first = row[0].str.trim() ? (row[0].w * firstWord.length) / Math.max(1, row[0].str.trim().length) : 0;
    return { page, cells: cells.map((c) => c.replace(/\s+/g, ' ')), x: row[0].x, y: row[0].y, size, end, first };
  });
}

/** Turns the lines of every page into the agreement's title and text. */
export function wordsToMarkup(all: PdfLine[]): { title: string; content: string } {
  const pageCount = new Set(all.map((l) => l.page)).size;
  // What sits on most pages is the letterhead or the footer, not the agreement. Numbers are
  // ignored when comparing, so "1 / 9" and "2 / 9" count as the same line.
  const key = (l: PdfLine) => l.cells.join(' | ').replace(/\d+/g, '#').toLowerCase();
  const pagesWith = new Map<string, Set<number>>();
  for (const l of all) pagesWith.set(key(l), (pagesWith.get(key(l)) ?? new Set()).add(l.page));
  const repeatAt = Math.max(2, Math.ceil(pageCount / 2));
  // On a page made by this app the footer sits under the "Client initials" box.
  const initialsAt = new Map<number, number>();
  for (const l of all) if (l.cells.join(' ') === 'Client initials') initialsAt.set(l.page, l.y);
  const lines = all.filter((l) => {
    if (initialsAt.has(l.page) && l.y < initialsAt.get(l.page)! - 1) return false;
    const text = l.cells.join(' ');
    if (APP_LINES.has(text) || isPageNumber(text)) return false;
    return pageCount < 2 || (pagesWith.get(key(l))?.size ?? 0) < repeatAt;
  });

  // The body size is the size most words are written in (table cells aside).
  const weight = new Map<number, number>();
  for (const l of lines) if (l.cells.length === 1) {
    const s = Math.round(l.size * 2) / 2;
    weight.set(s, (weight.get(s) ?? 0) + l.cells[0].length);
  }
  const body = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12;

  // The title is the biggest line near the top of the first page; what stands above it is the letterhead.
  let title = '';
  const top = lines.slice(0, 8).filter((l) => l.page === lines[0]?.page && l.cells.length === 1);
  const biggest = top.reduce<PdfLine | null>((b, l) => (!b || l.size > b.size ? l : b), null);
  if (biggest && biggest.size >= body * 1.5) {
    title = biggest.cells[0];
    lines.splice(0, lines.indexOf(biggest) + 1);
  }

  // How far the words of each page reach to the right: a line stops short of it only where the writer ended it.
  const rightEdge = new Map<number, number>();
  for (const l of lines) if (l.cells.length === 1 && l.end !== undefined) rightEdge.set(l.page, Math.max(rightEdge.get(l.page) ?? 0, l.end));

  type Kind = 'text' | 'bullet' | 'heading' | 'row';
  const out: string[] = [];
  let prev: (PdfLine & { kind: Kind; textX: number }) | null = null;
  let tableRows = 0;
  for (const l of lines) {
    const text = l.cells.join(' ');
    const gap = prev && prev.page === l.page ? prev.y - l.y : 0;
    const ratio = l.size / body;
    let kind: Kind = 'text';
    let line = text;
    let textX = l.x;
    if (l.cells.length >= 2) {
      kind = 'row';
      line = `| ${l.cells.join(' | ')} |`;
    } else if (ratio >= 1.03) {
      kind = 'heading';
      line = `${ratio >= 1.4 ? '#' : ratio >= 1.12 ? '##' : '###'} ${text}`;
    } else if (/^[•◦▪●]\s*/.test(text)) {
      kind = 'bullet';
      line = `- ${text.replace(/^[•◦▪●]\s*/, '')}`;
      textX = l.x + l.size;
    }

    // A wrapped line of the same paragraph or bullet: it carries on where the last one stopped.
    const carriesOn = prev && kind === 'text' && (prev.kind === 'text' || prev.kind === 'bullet')
      && prev.page === l.page && Math.abs(prev.size - l.size) < 0.3
      && gap > 0 && gap <= l.size * 1.9 && l.x >= prev.textX - 2
      // Wrapped only when the first word of this line would not have fitted at the end of the last one.
      && (prev.end === undefined || l.first === undefined || prev.end + l.size * 0.3 + l.first > (rightEdge.get(l.page) ?? Infinity) - 1);
    if (carriesOn) {
      out[out.length - 1] += ` ${text}`;
      prev = { ...l, kind: prev!.kind, textX: prev!.textX };
      continue;
    }

    const wasRow = prev?.kind === 'row';
    if (kind !== 'row') tableRows = 0;
    // A wider space than a line apart is an empty line in the text.
    const blank = (gap > l.size * 2.2 && !(wasRow && kind === 'row')) || (wasRow && kind !== 'row');
    if (blank && out.length && out[out.length - 1] !== '') out.push('');
    out.push(line);
    if (kind === 'row') {
      tableRows += 1;
      if (tableRows === 1) out.push(`| ${l.cells.map(() => '---').join(' | ')} |`);
    }
    prev = { ...l, kind, textX };
  }
  return { title, content: out.join('\n').trim() };
}

type PdfJs = typeof import('pdfjs-dist');

/**
 * The title and text of a PDF, or null when it has no words (a scanned page).
 * `useSource: false` reads the page even when the PDF carries its own text.
 */
export async function readPdfWords(
  bytes: Uint8Array,
  opts: { pdfjs?: unknown; useSource?: boolean } = {},
): Promise<{ title: string; content: string } | null> {
  const pdfjs = (opts.pdfjs ?? (await import('pdfjs-dist'))) as PdfJs;
  if (typeof window !== 'undefined' && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = '/signroom/pdf.worker.min.mjs';
  }
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), enableXfa: false });
  const doc = await task.promise;
  try {
    if (opts.useSource !== false) {
      // pdf.js gives a Map in newer versions and a plain object in older ones.
      const files = (await doc.getAttachments()) as Map<string, { content?: Uint8Array }> | Record<string, { content?: Uint8Array }> | null;
      const found = files instanceof Map ? files.get(SOURCE_FILE) : files?.[SOURCE_FILE];
      // Newer pdf.js gives the file's bytes only when asked for them.
      const asker = doc as unknown as { getAttachmentContent?: (id: string) => Promise<Uint8Array | null> };
      const source = found ? (found.content ?? (await asker.getAttachmentContent?.(SOURCE_FILE).catch(() => null))) : null;
      if (source) {
        try {
          const parsed = JSON.parse(new TextDecoder().decode(source)) as { title?: unknown; content?: unknown };
          if (typeof parsed.content === 'string' && parsed.content.trim()) {
            return { title: typeof parsed.title === 'string' ? parsed.title : '', content: parsed.content };
          }
        } catch {
          /* a broken copy: read the page instead */
        }
      }
    }
    const lines: PdfLine[] = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const content = await (await doc.getPage(n)).getTextContent();
      const items: PdfItem[] = [];
      for (const it of content.items) {
        if (!('str' in it)) continue;
        const t = it.transform as number[];
        items.push({ str: it.str, x: t[4], y: t[5], w: it.width, size: Math.hypot(t[2], t[3]) || it.height });
      }
      lines.push(...linesOfPage(items, n));
    }
    const result = wordsToMarkup(lines);
    return result.content ? result : null;
  } finally {
    void task.destroy();
  }
}
