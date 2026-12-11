// "Your words versus AI words": version B of an A/B test, written by the AI
// from the person's own version A, read and changed by the person, with the
// share of people who get it. Nothing is sent from here: the person saves the
// step and activates the sequence as always.
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ write: vi.fn(), check: vi.fn(), toastError: vi.fn(), costs: { ai_short: 4 } as Record<string, number> | null }));
vi.mock('@/services/drafts', async (original) => ({ ...(await original<typeof import('@/services/drafts')>()), writeVersionB: h.write, checkDraft: h.check }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: h.costs ? { costs: h.costs } : null, drop: null, refresh: () => undefined }) }));
vi.mock('@/components/email/RichTextEditor', () => ({
  RichTextEditor: ({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) => (
    <textarea aria-label="Message B" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock('sonner', () => ({ toast: { error: h.toastError, success: vi.fn() } }));

import { VersionBSection, type VersionBValue } from '@/components/email/VersionBSection';
import { textToHtml } from '@/services/drafts';

const A = { subject: 'A new website for {{group_name}}', bodyHtml: '<p>Hi {{first_name}},</p><p>We build websites from £2,000.</p>' };
const NONE: VersionBValue = { hasB: false, subjectB: '', bodyHtmlB: '', shareB: null };

const Harness: React.FC<{ start?: VersionBValue; frozen?: boolean; shareKnown?: boolean; a?: typeof A }> = ({ start = NONE, frozen = false, shareKnown = true, a = A }) => {
  const [b, setB] = useState(start);
  return (
    <MemoryRouter>
      <VersionBSection stepIndex={0} workspaceId="ws-1" frozen={frozen} shareKnown={shareKnown} a={a} b={b} mergeFields={['first_name']} onChange={(patch) => setB((old) => ({ ...old, ...patch }))} />
      <output data-testid="now">{JSON.stringify(b)}</output>
    </MemoryRouter>
  );
};
const now = () => JSON.parse(screen.getByTestId('now').textContent ?? '{}') as VersionBValue;

beforeEach(() => {
  h.write.mockReset();
  h.check.mockReset();
  h.toastError.mockReset();
  h.costs = { ai_short: 4 };
  h.write.mockResolvedValue({ subject: 'Your practice online', body: 'Hi {{first_name}},\n\nA website from us costs from £2,000.', ticket: 'ticket-1' });
  h.check.mockResolvedValue({ status: 'checked', claims: [] });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('plain paragraphs for the email editor', () => {
  it('become paragraphs, with nothing in them that could be read as a tag', () => {
    expect(textToHtml('Hi {{first_name}},\n\nA <b>website</b> & more.\nSecond line.')).toBe('<p>Hi {{first_name}},</p><p>A &lt;b&gt;website&lt;/b&gt; &amp; more.<br>Second line.</p>');
    expect(textToHtml('  ')).toBe('');
  });
});

describe('Let AI write version B', () => {
  it('says what it does and costs before it is pressed', () => {
    render(<Harness />);
    const button = screen.getByRole('button', { name: 'Let AI write version B' });
    expect(button.getAttribute('title')).toContain('Uses 4 credits');
    expect(button.getAttribute('title')).toContain('same offer and the same facts');
    expect(h.write).not.toHaveBeenCalled();
  });

  it('writes B from the person’s version A, puts it in the editor to read and change, and starts B with 10 in 100 people', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Let AI write version B' }));
    expect(h.write).toHaveBeenCalledWith('ws-1', A);
    await waitFor(() => expect(now().hasB).toBe(true));
    expect(now()).toEqual({ hasB: true, subjectB: 'Your practice online', bodyHtmlB: '<p>Hi {{first_name}},</p><p>A website from us costs from £2,000.</p>', shareB: 10 });
    expect(screen.getByText(/Written by AI from your version A/)).toBeTruthy();
    expect(screen.getByText(/Nothing is sent until you save this step/)).toBeTruthy();
    // The person can change it.
    fireEvent.change(screen.getByLabelText('Subject B'), { target: { value: 'My own subject' } });
    expect(now().subjectB).toBe('My own subject');
    expect((screen.getByLabelText('Version B goes to') as HTMLSelectElement).value).toBe('10');
    expect(screen.getByText(/90 in 100 people get version A, 10 in 100 get version B\./)).toBeTruthy();
  });

  it('shows the real steps while the AI works: writing, then checking the claims', async () => {
    let written: (v: unknown) => void = () => undefined;
    let checked: (v: unknown) => void = () => undefined;
    h.write.mockReturnValue(new Promise((resolve) => { written = resolve; }));
    h.check.mockReturnValue(new Promise((resolve) => { checked = resolve; }));
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Let AI write version B' }));
    const steps = () => [...document.querySelectorAll('[role="status"] ol li')].map((li) => `${li.textContent?.replace(/\s*\(done\)/, '')}:${li.getAttribute('data-state')}`);
    expect(steps()).toEqual(['Writing version B from your version A:now', 'Checking the claims:next']);
    written({ subject: 'Your practice online', body: 'Hi,\n\nWe guarantee results.', ticket: 'ticket-1' });
    await waitFor(() => expect(steps()).toEqual(['Writing version B from your version A:done', 'Checking the claims:now']));
    expect(h.check).toHaveBeenCalledWith('ws-1', { subject: 'Your practice online', body: 'Hi,\n\nWe guarantee results.', ticket: 'ticket-1' });
    checked({ status: 'checked', claims: [{ quote: 'We guarantee results.', reason: 'Your facts show no guarantee.' }] });
    expect(await screen.findByText('Check this claim')).toBeTruthy();
    expect(steps()).toEqual([]);
  });

  it('asks before it replaces a version B the person already wrote', async () => {
    const mine: VersionBValue = { hasB: true, subjectB: 'My subject', bodyHtmlB: '<p>My own words.</p>', shareB: 50 };
    (window.confirm as ReturnType<typeof vi.fn>).mockReturnValue(false);
    render(<Harness start={mine} />);
    fireEvent.click(screen.getByRole('button', { name: 'Let AI write version B' }));
    expect(window.confirm).toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
    expect(now()).toEqual(mine);
  });

  it('keeps the share the person chose when the AI writes again', async () => {
    render(<Harness start={{ hasB: true, subjectB: 'My subject', bodyHtmlB: '<p>My own words.</p>', shareB: 30 }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Let AI write version B' }));
    await waitFor(() => expect(now().subjectB).toBe('Your practice online'));
    expect(now().shareB).toBe(30);
  });

  it('needs a version A first', () => {
    render(<Harness a={{ subject: '', bodyHtml: '<p> </p>' }} />);
    expect((screen.getByRole('button', { name: 'Let AI write version B' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Write version A first: the AI writes version B from it.')).toBeTruthy();
  });

  it('says a plain sentence when the AI could not write it, and changes nothing', async () => {
    h.write.mockRejectedValue(new Error('syntax error at or near "select"'));
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Let AI write version B' }));
    await waitFor(() => expect(h.toastError).toHaveBeenCalled());
    expect(String(h.toastError.mock.calls[0][0])).not.toContain('syntax');
    expect(now()).toEqual(NONE);
  });
});

describe('version B by hand, and the share', () => {
  it('starts from version A at half and half, as before', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Add version B (A/B test)' }));
    expect(now()).toEqual({ hasB: true, subjectB: A.subject, bodyHtmlB: A.bodyHtml, shareB: null });
    expect((screen.getByLabelText('Version B goes to') as HTMLSelectElement).value).toBe('50');
    expect(screen.getByText(/Half the people get version A, half get version B\./)).toBeTruthy();
  });

  it('lets the person choose the share', () => {
    render(<Harness start={{ hasB: true, subjectB: 'S', bodyHtmlB: '<p>B</p>', shareB: null }} />);
    fireEvent.change(screen.getByLabelText('Version B goes to'), { target: { value: '20' } });
    expect(now().shareB).toBe(20);
    fireEvent.change(screen.getByLabelText('Version B goes to'), { target: { value: '50' } });
    expect(now().shareB).toBeNull();
  });

  it('offers no share before the database keeps it: version B then goes to half the people, and it says so', async () => {
    render(<Harness shareKnown={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Let AI write version B' }));
    await waitFor(() => expect(now().hasB).toBe(true));
    expect(now().shareB).toBeNull();
    expect(screen.queryByLabelText('Version B goes to')).toBeNull();
    expect(screen.getByText(/Half the people get version A, half get version B\./)).toBeTruthy();
  });

  it('takes version B off', () => {
    render(<Harness start={{ hasB: true, subjectB: 'S', bodyHtmlB: '<p>B</p>', shareB: 10 }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Take version B off' }));
    expect(now().hasB).toBe(false);
  });

  it('shows a version B that was sent as it is: nothing to write, choose or take off', () => {
    render(<Harness frozen start={{ hasB: true, subjectB: 'S', bodyHtmlB: '<p>B</p>', shareB: 10 }} />);
    expect(screen.queryByRole('button', { name: 'Let AI write version B' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take version B off' })).toBeNull();
    expect((screen.getByLabelText('Subject B') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('Version B goes to') as HTMLSelectElement).disabled).toBe(true);
  });

  it('shows nothing for a sent step that has no version B', () => {
    const { container } = render(<Harness frozen />);
    expect(container.querySelector('button')).toBeNull();
  });
});
