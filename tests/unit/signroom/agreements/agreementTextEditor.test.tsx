// The agreement written like a document: a page with a full toolbar, and a
// short form for the blanks still to fill in.
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AgreementTextEditor } from '@/components/signroom/agreements/AgreementTextEditor';
import { BlanksPanel } from '@/components/signroom/agreements/BlanksPanel';

const exec = vi.fn(() => true);

/** The editor with its text kept as a page would keep it. */
const Harness: React.FC<{ start: string; seen: (text: string) => void }> = ({ start, seen }) => {
  const [text, setText] = useState(start);
  return <AgreementTextEditor value={text} onChange={(next) => { setText(next); seen(next); }} />;
};

beforeEach(() => {
  exec.mockClear();
  Object.defineProperty(document, 'execCommand', { configurable: true, value: exec });
  Object.defineProperty(document, 'queryCommandState', { configurable: true, value: () => false });
});
afterEach(cleanup);

/** Chooses the words of one element in the page, as dragging over them does. */
const choose = (el: Element) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
};
/** Puts the cursor in an element without choosing anything, as one click does, and lets the page notice. */
const clickInto = (page: HTMLElement, el: Element) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(true);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent.mouseUp(page);
};
/** A right click: the press of the right button, then the menu event. True when the browser's own menu was kept. */
const rightClick = (el: Element, init: Record<string, unknown> = {}) => {
  fireEvent.mouseDown(el, { button: 2, ...init });
  return fireEvent.contextMenu(el, init);
};
const TABLE = '| Item | Details |\n| --- | --- |\n| Logo | Three drafts |\n|  |  |\n| Website | Five pages |';

describe('the agreement page', () => {
  it('shows the text as a document: headings, bold words, lists, and blanks that stand out', () => {
    render(<Harness start={'# Services\nThe client pays **£500**.\n- Logo\nFee: {{monthly_fee}}'} seen={vi.fn()} />);
    const page = screen.getByRole('textbox', { name: 'Agreement content' });
    expect(page.querySelector('h1')?.textContent).toBe('Services');
    expect(page.querySelector('strong')?.textContent).toBe('£500');
    expect(page.querySelector('ul li')?.textContent).toBe('Logo');
    expect(page.querySelector('mark[data-blank="monthly_fee"]')?.textContent).toBe('{{monthly_fee}}');
    // No marks are shown to the person.
    expect(page.textContent).not.toContain('**');
    expect(page.textContent).not.toContain('#');
  });

  it('keeps what is written as the agreement text', () => {
    const seen = vi.fn();
    render(<Harness start="Old" seen={seen} />);
    const page = screen.getByRole('textbox', { name: 'Agreement content' });
    page.innerHTML = '<h2>Fees</h2><p>Pay <b>now</b>.</p><ol><li>One</li><li>Two</li></ol>';
    fireEvent.input(page);
    expect(seen).toHaveBeenLastCalledWith('## Fees\nPay **now**.\n1. One\n2. Two');
  });

  it('has a button for each kind of formatting a document needs', () => {
    render(<Harness start="Text" seen={vi.fn()} />);
    const bar = screen.getByRole('toolbar', { name: 'Document formatting' });
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Undo', 'Redo', 'Normal text', 'Heading 1', 'Heading 2', 'Heading 3', 'Bold', 'Italic', 'Underline',
      'Bulleted list', 'Numbered list', 'Align left', 'Align centre', 'Align right',
      'Insert table', 'Insert line', 'Insert page break', 'Insert a blank to fill in', 'Clear formatting',
    ]);
  });

  it('formats the chosen words with the browser’s own commands', () => {
    render(<Harness start="Text" seen={vi.fn()} />);
    const bar = screen.getByRole('toolbar', { name: 'Document formatting' });
    const press = (name: string) => fireEvent.click(within(bar).getByRole('button', { name }));
    press('Bold');
    press('Heading 2');
    press('Numbered list');
    press('Align centre');
    press('Insert line');
    press('Undo');
    expect(exec.mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ['bold', undefined], ['formatBlock', '<h2>'], ['insertOrderedList', undefined], ['justifyCenter', undefined], ['insertHorizontalRule', undefined], ['undo', undefined],
    ]);
  });

  it('opens the formatting where the chosen words are, on a right click', () => {
    render(<Harness start="Pay now." seen={vi.fn()} />);
    const page = screen.getByRole('textbox', { name: 'Agreement content' });
    choose(page.querySelector('p')!);
    expect(rightClick(page, { clientX: 120, clientY: 300 })).toBe(false);
    const menu = screen.getByRole('menu', { name: 'Format' });
    for (const name of ['Bold', 'Italic', 'Underline', 'Heading 1', 'Heading 2', 'Heading 3', 'Normal text', 'Bulleted list', 'Numbered list', 'Align left', 'Align centre', 'Align right', 'Clear formatting']) {
      expect(within(menu).getByRole('menuitem', { name })).toBeTruthy();
    }
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Bold' }));
    expect(exec).toHaveBeenCalledWith('bold', false, undefined);
    expect(screen.queryByRole('menu', { name: 'Format' })).toBeNull();
  });

  it('a right click on a word, with nothing chosen, keeps the browser menu: that is where the right spelling is', () => {
    render(<Harness start="Hair colur and other atributes." seen={vi.fn()} />);
    const page = screen.getByRole('textbox', { name: 'Agreement content' });
    // The browser marks wrong spelling in the page.
    expect(page.getAttribute('spellcheck')).toBe('true');
    window.getSelection()!.removeAllRanges();
    // Not stopped: the browser shows its own menu, with the right spelling of the word under the pointer.
    expect(rightClick(page.querySelector('p')!)).toBe(true);
    expect(screen.queryByRole('menu', { name: 'Format' })).toBeNull();
    // The cursor standing in a word is not "chosen words" either.
    clickInto(page, page.querySelector('p')!);
    expect(rightClick(page.querySelector('p')!)).toBe(true);
    expect(screen.queryByRole('menu', { name: 'Format' })).toBeNull();
  });

  it('closes the right-click menu with Escape, says where spelling is, and leaves the browser menu to Shift + right click', () => {
    render(<Harness start="Pay now." seen={vi.fn()} />);
    const page = screen.getByRole('textbox', { name: 'Agreement content' });
    choose(page.querySelector('p')!);
    rightClick(page);
    expect(screen.getByRole('menu', { name: 'Format' }).textContent).toContain('For spelling, right click a word without choosing it');
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Format' }), { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Format' })).toBeNull();
    choose(page.querySelector('p')!);
    expect(rightClick(page, { shiftKey: true })).toBe(true);
    expect(screen.queryByRole('menu', { name: 'Format' })).toBeNull();
  });

  describe('a table', () => {
    const rows = (html: unknown) => {
      const box = document.createElement('div');
      box.innerHTML = String(html);
      return Array.from(box.querySelectorAll('tr')).map((tr) => Array.from(tr.children).map((c) => c.textContent ?? '').join(' / '));
    };
    const open = () => {
      render(<Harness start={TABLE} seen={vi.fn()} />);
      const page = screen.getByRole('textbox', { name: 'Agreement content' });
      const trs = Array.from(page.querySelectorAll('tr'));
      expect(trs).toHaveLength(4);
      return { page, trs };
    };

    it('has its own buttons while the cursor is in it: add a row, delete the row, delete the table', () => {
      const { page, trs } = open();
      expect(screen.queryByRole('group', { name: 'Table' })).toBeNull();
      clickInto(page, trs[1].children[0]);
      const bar = screen.getByRole('group', { name: 'Table' });
      expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['Add row above', 'Add row below', 'Delete row', 'Delete table']);
      // Out of the table again: the buttons go.
      page.insertAdjacentHTML('beforeend', '<p>After</p>');
      clickInto(page, page.querySelector('p')!);
      expect(screen.queryByRole('group', { name: 'Table' })).toBeNull();
    });

    it('deletes the row the cursor is in, in one step that Undo takes back', () => {
      const { page, trs } = open();
      // The empty row between "Logo" and "Website".
      clickInto(page, trs[2].children[0]);
      fireEvent.click(within(screen.getByRole('group', { name: 'Table' })).getByRole('button', { name: 'Delete row' }));
      // The whole table is put back without that row, through the browser's own command (so Undo works).
      expect(exec).toHaveBeenCalledTimes(1);
      expect(exec.mock.calls[0][0]).toBe('insertHTML');
      expect(rows(exec.mock.calls[0][2])).toEqual(['Item / Details', 'Logo / Three drafts', 'Website / Five pages']);
      // The table was what the command replaced.
      const chosen = window.getSelection()!.getRangeAt(0);
      expect(chosen.cloneContents().querySelector('table')).not.toBeNull();
    });

    it('Backspace or Delete in an empty row takes the row away; in a row with words it is the browser’s', () => {
      const { page, trs } = open();
      clickInto(page, trs[2].children[1]);
      expect(fireEvent.keyDown(page, { key: 'Backspace' })).toBe(false);
      expect(rows(exec.mock.calls[0][2])).toEqual(['Item / Details', 'Logo / Three drafts', 'Website / Five pages']);
      exec.mockClear();
      clickInto(page, trs[2].children[0]);
      expect(fireEvent.keyDown(page, { key: 'Delete' })).toBe(false);
      expect(exec).toHaveBeenCalledTimes(1);
      exec.mockClear();
      clickInto(page, trs[1].children[0]);
      expect(fireEvent.keyDown(page, { key: 'Backspace' })).toBe(true);
      expect(exec).not.toHaveBeenCalled();
    });

    it('adds a row above or below, with as many cells as the row beside it', () => {
      const { page, trs } = open();
      clickInto(page, trs[1].children[0]);
      const bar = screen.getByRole('group', { name: 'Table' });
      fireEvent.click(within(bar).getByRole('button', { name: 'Add row below' }));
      expect(rows(exec.mock.calls[0][2])).toEqual(['Item / Details', 'Logo / Three drafts', ' / ', ' / ', 'Website / Five pages']);
      exec.mockClear();
      clickInto(page, trs[1].children[0]);
      fireEvent.click(within(screen.getByRole('group', { name: 'Table' })).getByRole('button', { name: 'Add row above' }));
      expect(rows(exec.mock.calls[0][2])).toEqual(['Item / Details', ' / ', 'Logo / Three drafts', ' / ', 'Website / Five pages']);
    });

    it('deletes the whole table, and the last row takes the table with it', () => {
      const { page, trs } = open();
      clickInto(page, trs[1].children[0]);
      fireEvent.click(within(screen.getByRole('group', { name: 'Table' })).getByRole('button', { name: 'Delete table' }));
      expect(exec.mock.calls[0][0]).toBe('insertHTML');
      expect(String(exec.mock.calls[0][2])).not.toContain('<table');
      cleanup();
      exec.mockClear();
      render(<Harness start={'|  |  |'} seen={vi.fn()} />);
      const one = screen.getByRole('textbox', { name: 'Agreement content' });
      clickInto(one, one.querySelector('td')!);
      fireEvent.click(within(screen.getByRole('group', { name: 'Table' })).getByRole('button', { name: 'Delete row' }));
      expect(String(exec.mock.calls[0][2])).not.toContain('<table');
    });

    it('a right click in an empty cell opens the table’s own choices, since there is no word to spell there', () => {
      const { page, trs } = open();
      window.getSelection()!.removeAllRanges();
      expect(rightClick(trs[2].children[0])).toBe(false);
      const menu = screen.getByRole('menu', { name: 'Format' });
      fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete row' }));
      expect(rows(exec.mock.calls[0][2])).toEqual(['Item / Details', 'Logo / Three drafts', 'Website / Five pages']);
      expect(screen.queryByRole('menu', { name: 'Format' })).toBeNull();
      // In a cell with words, and nothing chosen, the browser menu stays (spelling).
      exec.mockClear();
      // (A real browser leaves the cursor after what it put in; the stand-in here leaves the table chosen.)
      window.getSelection()!.removeAllRanges();
      expect(rightClick(page.querySelectorAll('tr')[1].children[0])).toBe(true);
      // Outside a table the menu has no table choices.
      page.insertAdjacentHTML('beforeend', '<p>After</p>');
      choose(page.querySelector('p')!);
      rightClick(page.querySelector('p')!);
      expect(within(screen.getByRole('menu', { name: 'Format' })).queryByRole('menuitem', { name: 'Delete row' })).toBeNull();
    });

    it('does nothing to a table while the page cannot be changed', () => {
      render(<AgreementTextEditor value={TABLE} onChange={vi.fn()} disabled />);
      const page = screen.getByRole('textbox', { name: 'Agreement content' });
      clickInto(page, page.querySelectorAll('tr')[2].children[0]);
      expect(screen.queryByRole('group', { name: 'Table' })).toBeNull();
      fireEvent.keyDown(page, { key: 'Backspace' });
      expect(exec).not.toHaveBeenCalled();
    });
  });

  it('inserts a table and a page break', () => {
    render(<Harness start="Text" seen={vi.fn()} />);
    const bar = screen.getByRole('toolbar', { name: 'Document formatting' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Insert table' }));
    fireEvent.click(within(bar).getByRole('button', { name: 'Insert page break' }));
    expect(exec.mock.calls[0][0]).toBe('insertHTML');
    expect(String(exec.mock.calls[0][2])).toContain('<table>');
    expect(String(exec.mock.calls[1][2])).toContain('data-page-break="true"');
  });

  it('asks what a blank is for, and inserts it with that name', () => {
    render(<Harness start="Text" seen={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Insert a blank to fill in' }));
    fireEvent.change(screen.getByLabelText('What should be filled in here?'), { target: { value: 'Monthly fee (GBP)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Insert blank' }));
    expect(exec).toHaveBeenLastCalledWith('insertText', false, '{{monthly_fee_gbp}}');
    expect(screen.queryByLabelText('What should be filled in here?')).toBeNull();
  });

  it('takes pasted text as words, without another program’s fonts', () => {
    render(<Harness start="Text" seen={vi.fn()} />);
    const page = screen.getByRole('textbox', { name: 'Agreement content' });
    fireEvent.paste(page, { clipboardData: { getData: (kind: string) => (kind === 'text/plain' ? 'Pasted words' : '<span style="font-family:Comic Sans">Pasted words</span>') } });
    expect(exec).toHaveBeenLastCalledWith('insertText', false, 'Pasted words');
  });

  it('draws the new text when it changes from outside, such as an AI draft', () => {
    const { rerender } = render(<AgreementTextEditor value="Old" onChange={vi.fn()} />);
    rerender(<AgreementTextEditor value={'# New draft\nBody'} onChange={vi.fn()} />);
    const page = screen.getByRole('textbox', { name: 'Agreement content' });
    expect(page.querySelector('h1')?.textContent).toBe('New draft');
  });
});

describe('the blanks to fill in', () => {
  const TEXT = 'Between {{client_name}} and us. Fee {{monthly_fee}}. Again {{client_name}}.';

  it('are listed once each, named in words', () => {
    render(<BlanksPanel content={TEXT} onFill={vi.fn()} />);
    const panel = screen.getByRole('region', { name: 'Blanks to fill in' });
    expect(within(panel).getByRole('heading').textContent).toBe('2 blanks to fill in');
    expect(within(panel).getByLabelText('Client name')).toBeTruthy();
    expect(within(panel).getByLabelText('Monthly fee')).toBeTruthy();
    expect((within(panel).getByRole('button', { name: /Fill in/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('fill in what was answered, everywhere, and leave the rest', () => {
    const onFill = vi.fn();
    render(<BlanksPanel content={TEXT} onFill={onFill} />);
    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: 'Harbour Dental' } });
    fireEvent.click(screen.getByRole('button', { name: 'Fill in' }));
    expect(onFill).toHaveBeenCalledWith('Between Harbour Dental and us. Fee {{monthly_fee}}. Again Harbour Dental.');
  });

  it('sit in a box of their own height that scrolls, so a long list never pushes the page away', () => {
    const many = Array.from({ length: 33 }, (_, n) => `{{detail_${n + 1}}}`).join(' ');
    render(<BlanksPanel content={many} onFill={vi.fn()} />);
    const list = screen.getByRole('group', { name: 'Blanks' });
    expect(list.className).toContain('overflow-y-auto');
    expect(list.className).toMatch(/max-h-/);
    expect(within(list).getAllByRole('textbox')).toHaveLength(33);
  });

  it('can be folded away and opened again', () => {
    render(<BlanksPanel content={TEXT} onFill={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide the blanks' }));
    expect(screen.queryByRole('group', { name: 'Blanks' })).toBeNull();
    expect(screen.getByRole('heading').textContent).toBe('2 blanks to fill in');
    fireEvent.click(screen.getByRole('button', { name: 'Show the blanks' }));
    expect(screen.getByRole('group', { name: 'Blanks' })).toBeTruthy();
  });

  it('are not shown when there is nothing to fill in', () => {
    render(<BlanksPanel content="All done." onFill={vi.fn()} />);
    expect(screen.queryByRole('region', { name: 'Blanks to fill in' })).toBeNull();
  });
});
