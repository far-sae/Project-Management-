// The shared motion of the AI screens: a "working" line with its steps, things
// that come in one after another, and words that appear as if written.
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AiReveal, AiWords, AiWorking } from '@/components/common/AiMotion';

afterEach(cleanup);

describe('AiWorking', () => {
  it('says what is being done, for screen readers too, with a moving light on the words', () => {
    render(<AiWorking label="Reading your website" />);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Reading your website');
    expect(status.querySelector('.ai-sheen')?.textContent).toBe('Reading your website');
  });

  it('shows the steps: done ones ticked, the current one lit, the rest waiting', () => {
    render(<AiWorking label="Finding buyer groups" steps={['Reading your website', 'Looking at your market', 'Counting companies']} at={1} />);
    const items = screen.getAllByRole('listitem');
    expect(items.map((li) => li.getAttribute('data-state'))).toEqual(['done', 'now', 'next']);
    expect(items[1].querySelector('.ai-sheen')?.textContent).toBe('Looking at your market');
    expect(items[1].getAttribute('aria-current')).toBe('step');
    expect(items[0].querySelector('.ai-pop')).toBeTruthy();
  });
});

describe('AiReveal', () => {
  it('brings its children in one after another, and stops adding delay after a few', () => {
    render(
      <AiReveal step={40} max={3}>
        {['a', 'b', 'c', 'd', 'e', 'f'].map((k) => <p key={k} className="row">{k}</p>)}
      </AiReveal>,
    );
    const rows = [...document.querySelectorAll('p.row')] as HTMLElement[];
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.classList.contains('ai-rise-sm'))).toBe(true);
    expect(rows.map((r) => r.style.animationDelay)).toEqual(['0ms', '40ms', '80ms', '120ms', '120ms', '120ms']);
  });

  it('leaves text and empty children alone', () => {
    render(<AiReveal>{null}{'plain'}<span data-testid="x">x</span></AiReveal>);
    expect(screen.getByTestId('x').classList.contains('ai-rise-sm')).toBe(true);
  });
});

describe('AiWords', () => {
  it('writes the words in one by one, and reads as one sentence', () => {
    render(<AiWords text="Dentists in Leeds with 5 to 20 staff" />);
    const line = screen.getByLabelText('Dentists in Leeds with 5 to 20 staff');
    const words = [...line.querySelectorAll('.ai-word')] as HTMLElement[];
    expect(words.map((w) => w.textContent)).toEqual(['Dentists', 'in', 'Leeds', 'with', '5', 'to', '20', 'staff']);
    expect(words.every((w) => w.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(words[0].style.animationDelay).toBe('0ms');
    expect(parseInt(words[7].style.animationDelay, 10)).toBeGreaterThan(parseInt(words[1].style.animationDelay, 10));
  });

  it('brings a long text in as one piece, so nobody waits for it', () => {
    const long = Array.from({ length: 90 }, (_, i) => `w${i}`).join(' ');
    render(<AiWords text={long} />);
    expect(document.querySelector('.ai-word')).toBeNull();
    expect(screen.getByText(long).classList.contains('ai-rise-sm')).toBe(true);
  });
});
