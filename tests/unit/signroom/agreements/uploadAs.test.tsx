// Uploading a PDF: its words open in the editor, or the PDF is used with or
// without the company letterhead.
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
  it('opens the words to edit unless told otherwise', () => {
    const onUpload = show();
    expect(screen.getByRole('combobox', { name: 'Upload as' }).textContent).toContain('Editable text');
    const file = pick();
    expect(onUpload).toHaveBeenCalledWith(file, 'edit');
  });

  it('can use the PDF as it is, or with the letterhead', async () => {
    const onUpload = show();
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Upload as' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: 'PDF as it is' }));
    const file = pick();
    expect(onUpload).toHaveBeenCalledWith(file, 'asis');
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Upload as' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: 'PDF with my letterhead' }));
    pick();
    expect(onUpload).toHaveBeenLastCalledWith(expect.any(File), 'letterhead');
  });
});
