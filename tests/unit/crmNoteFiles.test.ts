// @vitest-environment node
// Files on CRM notes: which files are taken, how they are kept, and how they
// are shown.
import { describe, expect, it } from 'vitest';
import { FILE_MAX_BYTES, NOTE_FILES_MAX, checkNoteFiles, fileSizeText, isImage, safeFileName, storedType } from '@/lib/crmNoteFiles';

const file = (name: string, type: string, size = 1000) => ({ name, type, size });

describe('which files are taken', () => {
  it('takes any kind of file up to 25 MB', () => {
    const out = checkNoteFiles([file('brief.pdf', 'application/pdf'), file('photo.jpg', 'image/jpeg'), file('plan.xlsx', ''), file('notes.zip', 'application/zip')], 0);
    expect(out.ok.map((f) => f.name)).toEqual(['brief.pdf', 'photo.jpg', 'plan.xlsx', 'notes.zip']);
    expect(out.refused).toEqual([]);
  });

  it('says which were left out and why: too big, empty, or one too many', () => {
    const out = checkNoteFiles([file('huge.mov', 'video/quicktime', FILE_MAX_BYTES + 1), file('empty.txt', 'text/plain', 0), file('a.png', 'image/png'), file('b.png', 'image/png')], NOTE_FILES_MAX - 1);
    expect(out.ok.map((f) => f.name)).toEqual(['a.png']);
    expect(out.refused).toEqual([
      'huge.mov is bigger than 25 MB.',
      'empty.txt is empty.',
      `b.png: a note holds at most ${NOTE_FILES_MAX} files.`,
    ]);
  });
});

describe('how a file is kept', () => {
  it('keeps pictures and PDFs as what they are, and anything else as a plain download', () => {
    expect(storedType(file('a.png', 'image/png'))).toBe('image/png');
    expect(storedType(file('a.pdf', 'application/pdf'))).toBe('application/pdf');
    // A page or a picture that can hold code is never opened as one.
    expect(storedType(file('a.html', 'text/html'))).toBe('application/octet-stream');
    expect(storedType(file('a.svg', 'image/svg+xml'))).toBe('application/octet-stream');
    expect(storedType(file('a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'))).toBe('application/octet-stream');
  });

  it('gives it a name that is safe in a path, keeping its ending', () => {
    expect(safeFileName('Client brief (final) v2.PDF')).toBe('Client_brief_final_v2.PDF');
    // Only the name itself: a folder in it is dropped.
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('صورة.jpg')).toBe('file.jpg');
    expect(safeFileName('x'.repeat(200) + '.png').length).toBeLessThanOrEqual(84);
  });
});

describe('how a file is shown', () => {
  it('as a picture when it is one', () => {
    expect(isImage('image/jpeg')).toBe(true);
    expect(isImage('image/webp')).toBe(true);
    expect(isImage('application/octet-stream')).toBe(false);
  });

  it('with its size in words', () => {
    expect(fileSizeText(900)).toBe('900 B');
    expect(fileSizeText(15_360)).toBe('15 KB');
    expect(fileSizeText(2_621_440)).toBe('2.5 MB');
  });
});
