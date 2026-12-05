// Beside the writing page: the blanks to fill in and the preview sit together
// in one column, one under the other, so no empty space opens between them.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { agreement } from './fixtures';

vi.mock('@/components/signroom/agreements/AgreementLivePreview', () => ({
  AgreementLivePreview: () => <div data-testid="live-preview">preview</div>,
}));
vi.mock('@/components/signroom/PdfViewer', () => ({ default: () => null }));

import { EditorDocumentStep } from '@/components/signroom/agreements/EditorDocumentStep';

const show = (content: string) => render(
  <EditorDocumentStep
    draft={agreement({ content })} workspaceId="w" busy={false} uploaded={false}
    onTitle={vi.fn()} onText={vi.fn()} onUpload={vi.fn()} onWriteInstead={vi.fn()} onPrepare={vi.fn()} onDownloadSource={vi.fn()}
  />,
);

afterEach(cleanup);

describe('the document step', () => {
  it('puts the blanks and the preview in one column beside the page, blanks first', () => {
    show('Fee: {{monthly_fee}}\nStart: {{start_date}}');
    const side = screen.getByTestId('agreement-side');
    const blanks = screen.getByRole('region', { name: 'Blanks to fill in' });
    const preview = screen.getByTestId('live-preview');
    expect(side.contains(blanks)).toBe(true);
    expect(side.contains(preview)).toBe(true);
    expect(blanks.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The writing page is not in that column.
    expect(side.contains(screen.getByTestId('agreement-writing'))).toBe(false);
  });

  it('shows the preview alone there when nothing is left to fill in', () => {
    show('All done.');
    expect(screen.queryByRole('region', { name: 'Blanks to fill in' })).toBeNull();
    expect(screen.getByTestId('agreement-side').contains(screen.getByTestId('live-preview'))).toBe(true);
  });
});
