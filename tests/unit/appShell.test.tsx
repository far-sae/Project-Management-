// The signed-in app fills the screen and never scrolls as a whole: only the
// page area does. Nothing can push it up and leave an empty space under it.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('@/components/sidebar/Sidebar', () => ({ Sidebar: () => <nav>sidebar</nav> }));
vi.mock('@/components/messaging/ChatLauncher', () => ({ ChatLauncher: () => null }));
vi.mock('@/components/workspace/FirstWorkspaceGate', () => ({ FirstWorkspaceGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/context/ProjectChromeContext', () => ({ ProjectChromeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import { AppLayout } from '@/components/layout/AppLayout';
import { Card } from '@/components/signroom/agreements/Card';

afterEach(cleanup);

const show = () => render(
  <MemoryRouter initialEntries={['/crm']}>
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/crm" element={<div>page</div>} />
      </Route>
    </Routes>
  </MemoryRouter>,
);

describe('the app frame', () => {
  it('cannot be scrolled, not even by the browser showing a focused field', () => {
    show();
    const frame = screen.getByText('sidebar').parentElement as HTMLElement;
    expect(frame.className).toContain('h-screen');
    // "clip" cuts off like "hidden" but is not a box the browser can scroll.
    expect(frame.className).toContain('overflow-clip');
    expect(frame.className).not.toContain('overflow-hidden');
  });

  it('keeps the page behind it from scrolling while it is open, and lets go when it closes', () => {
    const { unmount } = show();
    expect(document.documentElement.classList.contains('app-shell')).toBe(true);
    unmount();
    expect(document.documentElement.classList.contains('app-shell')).toBe(false);
  });
});

describe('a documents card', () => {
  it('clips its corners without becoming a scroll box, so what is inside can stay in view while the page scrolls', () => {
    render(<Card title="Start with the document">body</Card>);
    const card = screen.getByRole('region', { name: 'Start with the document' });
    expect(card.className).toContain('overflow-clip');
    expect(card.className).not.toContain('overflow-hidden');
  });
});
