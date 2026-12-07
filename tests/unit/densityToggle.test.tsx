// The density button next to Light / System / Dark: "Compact view" makes the
// whole app tighter (tables, lists, cards, menus), not just the task cards.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@/context/ThemeContext';
import { ThemeQuickToggle } from '@/components/sidebar/ThemeQuickToggle';
import { AppearanceSettings } from '@/components/settings/AppearanceSettings';

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove('dense');
});
afterEach(cleanup);

describe('the density button', () => {
  it('says what it does, and switches the whole app to compact and back', () => {
    render(<ThemeProvider><ThemeQuickToggle /></ThemeProvider>);
    const toCompact = screen.getByRole('button', { name: 'Compact view' });
    expect(toCompact.getAttribute('title')).toBe('Compact view');
    expect(document.documentElement.classList.contains('dense')).toBe(false);

    fireEvent.click(toCompact);
    expect(document.documentElement.classList.contains('dense')).toBe(true);
    const toComfortable = screen.getByRole('button', { name: 'Comfortable view' });
    expect(toComfortable.getAttribute('title')).toBe('Comfortable view');

    fireEvent.click(toComfortable);
    expect(document.documentElement.classList.contains('dense')).toBe(false);
    expect(screen.getByRole('button', { name: 'Compact view' })).toBeTruthy();
  });

  it('Settings → Appearance offers the same two views', () => {
    render(<ThemeProvider><AppearanceSettings /></ThemeProvider>);
    const compact = screen.getByRole('button', { name: /Compact view/ });
    fireEvent.click(compact);
    expect(document.documentElement.classList.contains('dense')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Comfortable view/ }));
    expect(document.documentElement.classList.contains('dense')).toBe(false);
  });
});

describe('compact view styles (index.css)', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
  const denseRules = css.split('\n').filter((l) => l.includes('.dense')).join('\n');

  it('tightens table cells and rows', () => {
    expect(denseRules).toMatch(/\.dense[^{]*\btd\b/);
    expect(denseRules).toMatch(/\.dense[^{]*\btr\b/);
  });

  it('tightens cards, the sidebar menu, list rows, kanban columns and page sections', () => {
    expect(css).toMatch(/\.dense\s*\{[^}]*--card-pad:/);
    expect(denseRules).toMatch(/\.dense[^{]*\[data-sidebar\]/);
    expect(denseRules).toMatch(/\.dense[^{]*\bli\b/);
    expect(denseRules).toMatch(/\.dense[^{]*\.kanban-columns/);
    expect(denseRules).toMatch(/\.dense[^{]*\.space-y-6/);
  });

  it('keeps buttons and fields big enough to press on a phone', () => {
    // Desktop-only rules for controls: phones keep their 40px+ targets.
    expect(css).toMatch(/@media \(min-width: 768px\)\s*\{[^@]*\.dense/);
  });

  it('cards read their padding from --card-pad (1.25rem as before when comfortable)', () => {
    const card = readFileSync(resolve(process.cwd(), 'src/components/ui/card.tsx'), 'utf8');
    expect(card).toContain('p-[var(--card-pad)]');
    expect(css).toMatch(/--card-pad:\s*1\.25rem/);
  });
});
