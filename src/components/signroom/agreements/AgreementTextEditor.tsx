// The agreement, written like a document in a word processor: headings, bold,
// italic, underline, lists, alignment, tables, lines, page breaks and blanks to
// fill in, with a toolbar for each. What is kept is the agreement's text (see
// lib/signroom/agreementHtml.ts), so the PDF, the AI and the templates read it
// as before.
//
// A `contentEditable` page driven by `document.execCommand`, like the email
// editor: that API is old but every browser has it, and it needs no editor
// library. The page is read back into text after every change.
//
// A table has its own buttons while the cursor is in it (add a row, delete the
// row, delete the table), and Backspace in an empty row takes the row away:
// the browser alone never lets go of an empty row.
//
// Spelling is the browser's: it marks wrong words in the page, and its own
// right-click menu offers the right spelling. So a right click on a word with
// nothing chosen is left to the browser; our formatting menu opens on chosen
// words (and in an empty table cell, where there is no word to spell).
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, Bold, Braces, FilePlus, Heading1, Heading2, Heading3, Italic, List, ListOrdered,
  Minus, Pilcrow, Redo2, RemoveFormatting, Table, Trash2, Underline, Undo2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { htmlToText, textToHtml } from '@/lib/signroom/agreementHtml';
import { cn } from '@/lib/utils';

interface Props {
  value: string;
  onChange: (text: string) => void;
  disabled?: boolean;
  /** The name screen readers give the page. */
  label?: string;
  className?: string;
  placeholder?: string;
}

/** A toolbar button that does not take the focus: the words chosen in the page must stay chosen. */
const Tool: React.FC<{ label: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean; active?: boolean }> = ({ label, icon, onClick, disabled, active }) => (
  <Button
    type="button" variant="ghost" size="sm" className={cn('h-8 shrink-0 px-1.5', active && 'bg-secondary text-foreground')}
    title={label} aria-label={label} aria-pressed={active} disabled={disabled}
    onMouseDown={(e) => e.preventDefault()} onClick={onClick}
  >
    {icon}
  </Button>
);

const Divider: React.FC = () => <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-border" />;

/** What the right-click menu offers, in groups: the formatting used most while writing. */
const MENU: Array<Array<{ label: string; icon: React.ReactNode; command: string; argument?: string }>> = [
  [
    { label: 'Bold', icon: <Bold />, command: 'bold' },
    { label: 'Italic', icon: <Italic />, command: 'italic' },
    { label: 'Underline', icon: <Underline />, command: 'underline' },
  ],
  [
    { label: 'Normal text', icon: <Pilcrow />, command: 'formatBlock', argument: '<p>' },
    { label: 'Heading 1', icon: <Heading1 />, command: 'formatBlock', argument: '<h1>' },
    { label: 'Heading 2', icon: <Heading2 />, command: 'formatBlock', argument: '<h2>' },
    { label: 'Heading 3', icon: <Heading3 />, command: 'formatBlock', argument: '<h3>' },
  ],
  [
    { label: 'Bulleted list', icon: <List />, command: 'insertUnorderedList' },
    { label: 'Numbered list', icon: <ListOrdered />, command: 'insertOrderedList' },
  ],
  [
    { label: 'Align left', icon: <AlignLeft />, command: 'justifyLeft' },
    { label: 'Align centre', icon: <AlignCenter />, command: 'justifyCenter' },
    { label: 'Align right', icon: <AlignRight />, command: 'justifyRight' },
  ],
  [{ label: 'Clear formatting', icon: <RemoveFormatting />, command: 'removeFormat' }],
];

/** What can be done to the table the cursor is in. */
type TableChange = 'row-above' | 'row-below' | 'delete-row' | 'delete-table';
const TABLE_CHANGES: Array<{ change: TableChange; label: string; danger?: boolean }> = [
  { change: 'row-above', label: 'Add row above' },
  { change: 'row-below', label: 'Add row below' },
  { change: 'delete-row', label: 'Delete row', danger: true },
  { change: 'delete-table', label: 'Delete table', danger: true },
];

/** The table cell a place in the page is in, or null. */
const cellOf = (node: Node | null | undefined, page: HTMLElement | null): HTMLTableCellElement | null => {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  const cell = el?.closest<HTMLTableCellElement>('td, th') ?? null;
  return cell && page?.contains(cell) ? cell : null;
};
const isEmpty = (el: Element): boolean => (el.textContent ?? '').trim() === '';

/**
 * The table of a cell as it is after a change, as HTML. "" when nothing is
 * left of it: the table was deleted, or its last row was.
 */
function changedTable(cell: HTMLTableCellElement, change: TableChange): string {
  const row = cell.closest('tr');
  const table = cell.closest('table');
  if (!row || !table) return '';
  const rows = Array.from(table.querySelectorAll('tr'));
  if (change === 'delete-table' || (change === 'delete-row' && rows.length <= 1)) return '';
  const copy = table.cloneNode(true) as HTMLTableElement;
  const at = Array.from(copy.querySelectorAll('tr'))[rows.indexOf(row)];
  if (!at) return table.outerHTML;
  if (change === 'delete-row') at.remove();
  else {
    // As many cells as the row beside it, each with a line to write on.
    const fresh = document.createElement('tr');
    for (let i = 0; i < Math.max(1, row.children.length); i += 1) {
      const td = document.createElement('td');
      td.innerHTML = '<br>';
      fresh.appendChild(td);
    }
    at.insertAdjacentElement(change === 'row-above' ? 'beforebegin' : 'afterend', fresh);
  }
  return copy.outerHTML;
}

/**
 * The formatting, opened with a right click on chosen words, so a long
 * document needs no trip back to the toolbar. In a table it also has the
 * table's own choices. A right click on a word with nothing chosen is the
 * browser's own menu (spelling, paste), and so is Shift + right click.
 */
const FormatMenu: React.FC<{
  at: { x: number; y: number };
  /** The click was in a table: its rows can be added and deleted from here. */
  inTable: boolean;
  onPick: (command: string, argument?: string) => void;
  onTable: (change: TableChange) => void;
  onClose: () => void;
}> = ({ at, inTable, onPick, onTable, onClose }) => {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(at);
  // Kept inside the window, also near its right or bottom edge.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPlace({
      x: Math.max(8, Math.min(at.x, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(at.y, window.innerHeight - height - 8)),
    });
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [at]);
  useEffect(() => {
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('mousedown', away);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const now = items.indexOf(document.activeElement as HTMLElement);
    items[(now + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  return (
    <div
      ref={box} role="menu" aria-label="Format" onKeyDown={move} onContextMenu={(e) => e.preventDefault()}
      style={{ left: place.x, top: place.y }}
      className="fixed z-50 w-56 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg"
    >
      {inTable && (
        <div className="mb-1 border-b border-border pb-1">
          <p className="px-2 pb-0.5 pt-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Table</p>
          {TABLE_CHANGES.map((item) => (
            <button
              key={item.change} type="button" role="menuitem" tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()} onClick={() => onTable(item.change)}
              className={cn(
                'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-secondary focus:bg-secondary focus:outline-none [&_svg]:h-4 [&_svg]:w-4',
                item.danger && 'text-destructive',
              )}
            >
              {item.danger ? <Trash2 /> : <Table />}
              {item.label}
            </button>
          ))}
        </div>
      )}
      {MENU.map((group, g) => (
        <div key={g} className={cn(g > 0 && 'mt-1 border-t border-border pt-1')}>
          {group.map((item) => (
            <button
              key={item.label} type="button" role="menuitem" tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(item.command, item.argument)}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-secondary focus:bg-secondary focus:outline-none [&_svg]:h-4 [&_svg]:w-4"
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      ))}
      <p className="mt-1 border-t border-border px-2 pt-1.5 pb-0.5 text-[11px] leading-snug text-muted-foreground">For spelling, right click a word without choosing it.</p>
    </div>
  );
};

/** A name for a blank: snake_case words, as the AI writes them. */
const blankName = (label: string): string => label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

export const AgreementTextEditor: React.FC<Props> = ({ value, onChange, disabled = false, label = 'Agreement content', className, placeholder }) => {
  const page = useRef<HTMLDivElement>(null);
  /** The text the page shows now: a new value from outside (an AI draft, a filled blank) is drawn again, typing is not. */
  const shown = useRef<string | null>(null);
  const savedRange = useRef<Range | null>(null);
  const [asking, setAsking] = useState(false);
  const [blank, setBlank] = useState('');
  const [state, setState] = useState({ bold: false, italic: false, underline: false });
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; cell: HTMLTableCellElement | null } | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  /** The cursor is in a table: its own buttons are shown. */
  const [inTable, setInTable] = useState(false);
  /** Words were chosen in the page when the right button went down (a Mac chooses the word under it only afterwards). */
  const choseWords = useRef(false);

  // After every draw: a new value from outside (an AI draft, a filled blank), or a change the page refused
  // (it asked first, and the answer was no), is drawn again. While typing, the value is what the page shows.
  useEffect(() => {
    const el = page.current;
    if (!el || shown.current === value) return;
    el.innerHTML = textToHtml(value);
    shown.current = value;
  });

  const emit = useCallback(() => {
    const el = page.current;
    if (!el) return;
    const text = htmlToText(el);
    shown.current = text;
    if (text !== value) onChange(text);
  }, [onChange, value]);

  /** Where the words chosen in the page are, kept while the toolbar is used. */
  const remember = useCallback(() => {
    const selection = window.getSelection();
    const el = page.current;
    if (!selection || selection.rangeCount === 0 || !el) return;
    const range = selection.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      savedRange.current = range.cloneRange();
      setInTable(cellOf(range.startContainer, el) !== null);
    }
    try {
      setState({
        bold: document.queryCommandState?.('bold') ?? false,
        italic: document.queryCommandState?.('italic') ?? false,
        underline: document.queryCommandState?.('underline') ?? false,
      });
    } catch {
      /* A browser that cannot say: the buttons simply do not show it. */
    }
  }, []);

  // The cursor is followed wherever it goes in the page, not only after a click or a key in it: Undo, a touch,
  // or a mouse let go outside the page move it too, and the table's buttons must still show.
  useEffect(() => {
    const follow = () => {
      const el = page.current;
      const selection = window.getSelection();
      if (!el || !selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      // Somewhere else (the box for a blank's name, say): what was remembered stays.
      if (!el.contains(range.commonAncestorContainer)) return;
      savedRange.current = range.cloneRange();
      setInTable(cellOf(range.startContainer, el) !== null);
    };
    document.addEventListener('selectionchange', follow);
    return () => document.removeEventListener('selectionchange', follow);
  }, []);

  const restore = useCallback(() => {
    const el = page.current;
    if (!el) return;
    el.focus();
    const selection = window.getSelection();
    if (!selection || !savedRange.current) return;
    selection.removeAllRanges();
    selection.addRange(savedRange.current);
  }, []);

  const exec = useCallback((command: string, argument?: string) => {
    if (disabled) return;
    restore();
    document.execCommand(command, false, argument);
    remember();
    emit();
  }, [disabled, restore, remember, emit]);

  const insertHtml = (html: string) => exec('insertHTML', html);

  /**
   * Adds or deletes a row, or deletes the table, where the cursor is (or in
   * `from`, the cell that was right-clicked). The whole table is put back as
   * it should be with one command of the browser, so Undo takes it back.
   */
  const changeTable = useCallback((change: TableChange, from?: HTMLTableCellElement | null) => {
    if (disabled) return;
    const el = page.current;
    const cell = from ?? cellOf(savedRange.current?.startContainer, el);
    const table = cell?.closest('table');
    if (!el || !cell || !table || !el.contains(table)) return;
    const html = changedTable(cell, change);
    el.focus();
    const range = document.createRange();
    range.selectNode(table);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    // A table that is gone leaves a line to write on, so the cursor has somewhere to be.
    document.execCommand('insertHTML', false, html || '<p><br></p>');
    remember();
    emit();
  }, [disabled, remember, emit]);

  // Backspace or Delete in a row with nothing in it takes the row away: the browser alone never does.
  const keyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled || (e.key !== 'Backspace' && e.key !== 'Delete')) return;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return;
    const cell = cellOf(selection.anchorNode, page.current);
    const row = cell?.closest('tr');
    if (!cell || !row || !isEmpty(row)) return;
    e.preventDefault();
    changeTable('delete-row', cell);
  };

  const addBlank = () => {
    const name = blankName(blank);
    if (!name) return;
    setAsking(false);
    setBlank('');
    // As words, so the blank reaches the text exactly as typed.
    exec('insertText', `{{${name}}}`);
  };

  // Pasted text comes in as words: no fonts or colours of another program.
  const paste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    document.execCommand('insertText', false, text);
    emit();
  };

  const wordsChosen = (): boolean => {
    const selection = window.getSelection();
    return Boolean(selection && selection.rangeCount > 0 && !selection.isCollapsed && page.current?.contains(selection.getRangeAt(0).commonAncestorContainer));
  };
  const mouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 2) choseWords.current = wordsChosen();
  };

  // A right click on chosen words opens the formatting there, and so does one in an empty table cell (its
  // rows can be deleted from there). A right click on a word with nothing chosen is left to the browser: its
  // menu has the right spelling of the word. Shift + right click is always the browser's menu.
  const openMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    // From the keyboard (the Menu key) there was no press of the right button: the words chosen now count.
    const chose = e.button === 2 ? choseWords.current : wordsChosen();
    choseWords.current = false;
    if (disabled || e.shiftKey) return;
    const clicked = cellOf(e.target as Node, page.current);
    const emptyCell = clicked !== null && isEmpty(clicked);
    if (!chose && !emptyCell) return;
    e.preventDefault();
    remember();
    setMenuAt({ x: e.clientX, y: e.clientY, cell: clicked ?? cellOf(savedRange.current?.startContainer, page.current) });
  };

  return (
    <div className={cn('flex min-w-0 flex-col rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-ring', className)}>
      {/* The toolbar stays at the top of the screen while a long document scrolls under it. */}
      <div role="toolbar" aria-label="Document formatting" className="sticky top-[var(--crm-bar,0px)] z-10 flex flex-nowrap items-center gap-0.5 overflow-x-auto rounded-t-md border-b border-border bg-background px-1 py-1">
        <Tool label="Undo" icon={<Undo2 />} onClick={() => exec('undo')} disabled={disabled} />
        <Tool label="Redo" icon={<Redo2 />} onClick={() => exec('redo')} disabled={disabled} />
        <Divider />
        <Tool label="Normal text" icon={<Pilcrow />} onClick={() => exec('formatBlock', '<p>')} disabled={disabled} />
        <Tool label="Heading 1" icon={<Heading1 />} onClick={() => exec('formatBlock', '<h1>')} disabled={disabled} />
        <Tool label="Heading 2" icon={<Heading2 />} onClick={() => exec('formatBlock', '<h2>')} disabled={disabled} />
        <Tool label="Heading 3" icon={<Heading3 />} onClick={() => exec('formatBlock', '<h3>')} disabled={disabled} />
        <Divider />
        <Tool label="Bold" icon={<Bold />} active={state.bold} onClick={() => exec('bold')} disabled={disabled} />
        <Tool label="Italic" icon={<Italic />} active={state.italic} onClick={() => exec('italic')} disabled={disabled} />
        <Tool label="Underline" icon={<Underline />} active={state.underline} onClick={() => exec('underline')} disabled={disabled} />
        <Divider />
        <Tool label="Bulleted list" icon={<List />} onClick={() => exec('insertUnorderedList')} disabled={disabled} />
        <Tool label="Numbered list" icon={<ListOrdered />} onClick={() => exec('insertOrderedList')} disabled={disabled} />
        <Divider />
        <Tool label="Align left" icon={<AlignLeft />} onClick={() => exec('justifyLeft')} disabled={disabled} />
        <Tool label="Align centre" icon={<AlignCenter />} onClick={() => exec('justifyCenter')} disabled={disabled} />
        <Tool label="Align right" icon={<AlignRight />} onClick={() => exec('justifyRight')} disabled={disabled} />
        <Divider />
        <Tool
          label="Insert table" icon={<Table />} disabled={disabled}
          onClick={() => insertHtml('<table><tbody><tr><th>Item</th><th>Details</th></tr><tr><td>Service</td><td>Description</td></tr></tbody></table><p><br></p>')}
        />
        <Tool label="Insert line" icon={<Minus />} onClick={() => exec('insertHorizontalRule')} disabled={disabled} />
        <Tool
          label="Insert page break" icon={<FilePlus />} disabled={disabled}
          onClick={() => insertHtml('<div data-page-break="true" contenteditable="false" class="agreement-page-break">Page break</div><p><br></p>')}
        />
        <Tool label="Insert a blank to fill in" icon={<Braces />} onClick={() => { remember(); setAsking((open) => !open); }} disabled={disabled} active={asking} />
        <Divider />
        <Tool label="Clear formatting" icon={<RemoveFormatting />} onClick={() => exec('removeFormat')} disabled={disabled} />
      </div>

      {/* The table's own buttons, while the cursor is in one. */}
      {inTable && !disabled && (
        <div role="group" aria-label="Table" className="flex flex-wrap items-center gap-1.5 border-b border-border bg-secondary/40 px-2 py-1.5">
          <span className="mr-1 text-xs font-medium text-muted-foreground" aria-hidden>Table</span>
          {TABLE_CHANGES.map((item) => (
            <Button
              key={item.change} type="button" size="sm" variant="outline"
              className={cn('h-7 px-2 text-xs', item.danger && 'text-destructive hover:text-destructive')}
              onMouseDown={(e) => e.preventDefault()} onClick={() => changeTable(item.change)}
            >
              {item.label}
            </Button>
          ))}
        </div>
      )}

      {asking && (
        <form
          className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/40 px-2 py-2"
          onSubmit={(e) => { e.preventDefault(); addBlank(); }}
        >
          <label htmlFor="agreement-blank-name" className="text-xs text-muted-foreground">What should be filled in here?</label>
          <Input
            id="agreement-blank-name" autoFocus value={blank} onChange={(e) => setBlank(e.target.value)} maxLength={40}
            placeholder="For example: monthly fee" className="h-8 w-56"
          />
          <Button type="submit" size="sm" disabled={!blankName(blank)}>Insert blank</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => { setAsking(false); setBlank(''); }}>Cancel</Button>
        </form>
      )}

      <div
        ref={page}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        aria-disabled={disabled || undefined}
        data-text={value}
        data-placeholder={placeholder}
        contentEditable={!disabled}
        suppressContentEditableWarning
        // The browser marks wrong spelling here; its right-click menu has the right word.
        spellCheck
        onInput={emit}
        onBlur={emit}
        onKeyDown={keyDown}
        onKeyUp={remember}
        onMouseDown={mouseDown}
        onMouseUp={remember}
        onPaste={paste}
        onContextMenu={openMenu}
        className={cn(
          'agreement-page min-h-[28rem] max-w-none overflow-y-auto px-5 py-4 font-serif text-base leading-7 text-foreground focus-visible:outline-none',
          'empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]',
          '[&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-2xl [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-3 [&_h2]:text-xl [&_h2]:font-semibold',
          '[&_h3]:mb-1 [&_h3]:mt-3 [&_h3]:text-lg [&_h3]:font-semibold [&_p]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-6',
          // A cell is at least a line high, so an empty row can be seen and clicked into.
          '[&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_td]:h-9 [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:h-9 [&_th]:border [&_th]:border-border [&_th]:bg-secondary [&_th]:px-2 [&_th]:py-1 [&_th]:text-left',
          '[&_hr]:my-3 [&_hr]:border-border [&_mark]:rounded [&_mark]:bg-amber-100 [&_mark]:px-0.5 [&_mark]:text-amber-900 dark:[&_mark]:bg-amber-500/25 dark:[&_mark]:text-amber-100',
          '[&_.agreement-page-break]:my-3 [&_.agreement-page-break]:select-none [&_.agreement-page-break]:border-y [&_.agreement-page-break]:border-dashed [&_.agreement-page-break]:border-border [&_.agreement-page-break]:py-1 [&_.agreement-page-break]:text-center [&_.agreement-page-break]:font-sans [&_.agreement-page-break]:text-xs [&_.agreement-page-break]:text-muted-foreground',
        )}
      />
      {menuAt && (
        <FormatMenu
          at={menuAt}
          inTable={menuAt.cell !== null}
          onClose={closeMenu}
          onPick={(command, argument) => { setMenuAt(null); exec(command, argument); }}
          onTable={(change) => { const cell = menuAt.cell; setMenuAt(null); changeTable(change, cell); }}
        />
      )}
    </div>
  );
};

export default AgreementTextEditor;
