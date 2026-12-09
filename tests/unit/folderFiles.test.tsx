// Attaching a whole folder wherever files can be attached: every file in it
// (and in the folders inside it) is taken, without the hidden files a computer
// keeps for itself, and never more than a sensible number at once.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ toast: { message: vi.fn(), error: vi.fn(), success: vi.fn() } }));
vi.mock('sonner', () => ({ toast: h.toast }));

import { FOLDER_MAX_FILES, asFileList, filesFromDrop, folderFilesOf } from '@/lib/folderFiles';
import { FolderPickButton } from '@/components/common/FolderPickButton';

const file = (name: string, text = 'x') => new File([text], name, { type: 'text/plain' });

beforeEach(() => { for (const f of [h.toast.message, h.toast.error, h.toast.success]) f.mockReset(); });
afterEach(cleanup);

describe('the files of a folder', () => {
  it('are every real file in it: not the hidden ones a computer keeps for itself, not an empty one', () => {
    const out = folderFilesOf([file('brief.pdf'), file('.DS_Store'), file('Thumbs.db'), file('desktop.ini'), file('.gitignore'), file('empty.txt', ''), file('logo.png')]);
    expect(out.files.map((f) => f.name)).toEqual(['brief.pdf', 'logo.png']);
    expect(out.leftOut).toBe(0);
  });

  it('are never more than the most a folder may bring at once, and say how many were left', () => {
    const many = Array.from({ length: FOLDER_MAX_FILES + 25 }, (_, i) => file(`photo-${i}.jpg`));
    const out = folderFilesOf(many);
    expect(FOLDER_MAX_FILES).toBe(200);
    expect(out.files).toHaveLength(200);
    expect(out.leftOut).toBe(25);
  });

  it('can be handed on as the list a file box gives', () => {
    const list = asFileList([file('a.txt'), file('b.txt')]);
    expect(list.length).toBe(2);
    expect(list[0].name).toBe('a.txt');
    expect(list.item(1)?.name).toBe('b.txt');
    expect(list.item(5)).toBeNull();
    expect(Array.from(list).map((f) => f.name)).toEqual(['a.txt', 'b.txt']);
  });
});

describe('a folder dropped on the page', () => {
  type Entry = { isFile: boolean; isDirectory: boolean; name: string; file?: (ok: (f: File) => void) => void; createReader?: () => { readEntries: (ok: (e: Entry[]) => void) => void } };
  const fileEntry = (f: File): Entry => ({ isFile: true, isDirectory: false, name: f.name, file: (ok) => ok(f) });
  /** A folder hands its entries over in pieces, and an empty piece means the end. */
  const folderEntry = (name: string, children: Entry[]): Entry => ({
    isFile: false, isDirectory: true, name,
    createReader: () => {
      let given = false;
      return { readEntries: (ok) => { ok(given ? [] : children); given = true; } };
    },
  });
  const drop = (entries: Entry[], files: File[] = []) => ({
    items: entries.map((e) => ({ kind: 'file', webkitGetAsEntry: () => e })),
    files,
  }) as unknown as DataTransfer;

  it('gives every file in it and in the folders inside it', async () => {
    const out = await filesFromDrop(drop([
      folderEntry('Kestrel Gym', [fileEntry(file('brief.pdf')), folderEntry('photos', [fileEntry(file('front.jpg')), fileEntry(file('.DS_Store'))])]),
      fileEntry(file('loose.txt')),
    ]));
    expect(out.files.map((f) => f.name).sort()).toEqual(['brief.pdf', 'front.jpg', 'loose.txt']);
  });

  it('is the dropped files as they are where the browser cannot open folders', async () => {
    const plain = { items: undefined, files: [file('a.txt'), file('b.txt')] } as unknown as DataTransfer;
    expect((await filesFromDrop(plain)).files.map((f) => f.name)).toEqual(['a.txt', 'b.txt']);
  });
});

describe('the "attach a folder" button', () => {
  const choose = (input: HTMLInputElement, files: File[]) => fireEvent.change(input, { target: { files } });

  it('opens the folder window, and hands over the files of the folder that was chosen', async () => {
    const onFiles = vi.fn();
    render(<FolderPickButton onFiles={onFiles} />);
    const button = screen.getByRole('button', { name: 'Attach a folder' });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.hasAttribute('webkitdirectory')).toBe(true);
    const clicked = vi.spyOn(input, 'click').mockImplementation(() => {});
    fireEvent.click(button);
    expect(clicked).toHaveBeenCalled();

    choose(input, [file('brief.pdf'), file('.DS_Store'), file('logo.png')]);
    await waitFor(() => expect(onFiles).toHaveBeenCalledTimes(1));
    const [files, list] = onFiles.mock.calls[0];
    expect((files as File[]).map((f) => f.name)).toEqual(['brief.pdf', 'logo.png']);
    expect((list as FileList).length).toBe(2);
  });

  it('says so when the folder has nothing to attach, and when it had too many files', async () => {
    const onFiles = vi.fn();
    render(<FolderPickButton onFiles={onFiles} />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    choose(input, [file('.DS_Store')]);
    await waitFor(() => expect(h.toast.message).toHaveBeenCalledWith('That folder has no files to attach.'));
    expect(onFiles).not.toHaveBeenCalled();

    choose(input, Array.from({ length: 203 }, (_, i) => file(`p${i}.jpg`)));
    await waitFor(() => expect(onFiles).toHaveBeenCalledTimes(1));
    expect(h.toast.message).toHaveBeenCalledWith('The folder has more than 200 files. The first 200 were taken; 3 were left out.');
  });

  it('can be switched off, and takes its own words', () => {
    render(<FolderPickButton onFiles={() => {}} disabled label="Add a folder to this note" />);
    expect((screen.getByRole('button', { name: 'Add a folder to this note' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
