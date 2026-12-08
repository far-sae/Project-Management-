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

  it('opens the formatting where the words are, on a right click', () => {
    render(<Harness start="Pay now." seen={vi.fn()} />);
    const page = screen.getByRole('textbox', { name: 'Agreement content' });
    fireEvent.contextMenu(page, { clientX: 120, clientY: 300 });
    const menu = screen.getByRole('menu', { name: 'Format' });
    for (const name of ['Bold', 'Italic', 'Underline', 'Heading 1', 'Heading 2', 'Heading 3', 'Normal text', 'Bulleted list', 'Numbered list', 'Align left', 'Align centre', 'Align right', 'Clear formatting']) {
      expect(within(menu).getByRole('menuitem', { name })).toBeTruthy();
    }
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Bold' }));
    expect(exec).toHaveBeenCalledWith('bold', false, undefined);
    expect(screen.queryByRole('menu', { name: 'Format' })).toBeNull();
  });

  it('closes the right-click menu with Escape, and leaves the browser menu to Shift + right click', () => {
    render(<Harness start="Pay now." seen={vi.fn()} />);
    const page = screen.getByRole('textbox', { name: 'Agreement content' });
    fireEvent.contextMenu(page);
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Format' }), { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Format' })).toBeNull();
    fireEvent.contextMenu(page, { shiftKey: true });
    expect(screen.queryByRole('menu', { name: 'Format' })).toBeNull();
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
