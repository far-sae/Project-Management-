// The agreement, written like a document in a word processor: headings, bold,
// italic, underline, lists, alignment, tables, lines, page breaks and blanks to
// fill in, with a toolbar for each. What is kept is the agreement's text (see
// lib/signroom/agreementHtml.ts), so the PDF, the AI and the templates read it
// as before.
//
// A `contentEditable` page driven by `document.execCommand`, like the email
// editor: that API is old but every browser has it, and it needs no editor
// library. The page is read back into text after every change.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, Bold, Braces, FilePlus, Heading1, Heading2, Heading3, Italic, List, ListOrdered,
  Minus, Pilcrow, Redo2, RemoveFormatting, Table, Underline, Undo2,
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
    if (el.contains(range.commonAncestorContainer)) savedRange.current = range.cloneRange();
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

  return (
    <div className={cn('flex min-w-0 flex-col rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-ring', className)}>
      <div role="toolbar" aria-label="Document formatting" className="flex flex-nowrap items-center gap-0.5 overflow-x-auto border-b border-border px-1 py-1">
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
        onInput={emit}
        onBlur={emit}
        onKeyUp={remember}
        onMouseUp={remember}
        onPaste={paste}
        className={cn(
          'agreement-page min-h-[28rem] max-w-none overflow-y-auto px-5 py-4 font-serif text-base leading-7 text-foreground focus-visible:outline-none',
          'empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]',
          '[&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-2xl [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-3 [&_h2]:text-xl [&_h2]:font-semibold',
          '[&_h3]:mb-1 [&_h3]:mt-3 [&_h3]:text-lg [&_h3]:font-semibold [&_p]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-6',
          '[&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:bg-secondary [&_th]:px-2 [&_th]:py-1 [&_th]:text-left',
          '[&_hr]:my-3 [&_hr]:border-border [&_mark]:rounded [&_mark]:bg-amber-100 [&_mark]:px-0.5 [&_mark]:text-amber-900 dark:[&_mark]:bg-amber-500/25 dark:[&_mark]:text-amber-100',
          '[&_.agreement-page-break]:my-3 [&_.agreement-page-break]:select-none [&_.agreement-page-break]:border-y [&_.agreement-page-break]:border-dashed [&_.agreement-page-break]:border-border [&_.agreement-page-break]:py-1 [&_.agreement-page-break]:text-center [&_.agreement-page-break]:font-sans [&_.agreement-page-break]:text-xs [&_.agreement-page-break]:text-muted-foreground',
        )}
      />
    </div>
  );
};

export default AgreementTextEditor;
