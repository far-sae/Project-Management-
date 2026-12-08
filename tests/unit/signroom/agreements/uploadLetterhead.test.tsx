// Uploading a PDF: the letterhead is added unless the person switches it off,
// for a PDF that already has its own letterhead.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { agreement } from './fixtures';

vi.mock('@/components/signroom/agreements/AgreementLivePreview', () => ({
  AgreementLivePreview: () => null,
}));
vi.mock('@/components/signroom/PdfViewer', () => ({ default: () => null }));

import { EditorDocumentStep } from '@/components/signroom/agreements/EditorDocumentStep';

afterEach(cleanup);

const show = () => {
  const onUpload = vi.fn();
  render(
    <EditorDocumentStep
      draft={agreement({ content: 'Terms' })} workspaceId="w" busy={false} uploaded={false}
      onTitle={vi.fn()} onText={vi.fn()} onUpload={onUpload} onWriteInstead={vi.fn()} onPrepare={vi.fn()} onDownloadSource={vi.fn()}
    />,
  );
  return onUpload;
};
const pick = () => {
  const file = new File(['%PDF-1.7'], 'terms.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('Upload agreement PDF'), { target: { files: [file] } });
  return file;
};

describe('uploading a PDF', () => {
  it('adds the letterhead unless told not to', () => {
    const onUpload = show();
    expect(screen.getByRole('switch', { name: 'Add my letterhead' }).getAttribute('aria-checked')).toBe('true');
    const file = pick();
    expect(onUpload).toHaveBeenCalledWith(file, true);
  });

  it('keeps the PDF as it is when the letterhead is switched off', () => {
    const onUpload = show();
    fireEvent.click(screen.getByRole('switch', { name: 'Add my letterhead' }));
    const file = pick();
    expect(onUpload).toHaveBeenCalledWith(file, false);
  });
});
