// "Ask AI" on the Project Management home page opens the AI page with the
// Projects agent chosen. It is there only when the AI page and the Projects
// agent are open for the person. There is no Ask AI inside projects any more.
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { vi } from 'vitest';

const h = vi.hoisted(() => ({ closed: new Set<string>(), closedPages: new Set<string>(), viewer: false }));

vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    partOpen: (key: string) => !h.closed.has(key),
    canAccessPage: (page: string) => !h.closedPages.has(page),
    isViewer: h.viewer,
  }),
}));

import { AskAiButton, askAiPath } from '@/components/projectAi/AskAiButton';

const Where = () => {
  const l = useLocation();
  return <p data-testid="where">{`${l.pathname}${l.search}`}</p>;
};

const show = (projectIds: string[] = []) =>
  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route path="*" element={<><AskAiButton projectIds={projectIds} page="dashboard" /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  h.closed = new Set();
  h.closedPages = new Set();
  h.viewer = false;
});

describe('the Ask AI button', () => {
  it('on the home page opens the Projects agent, also for a new account with no project yet', () => {
    show([]);
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));
    expect(screen.getByTestId('where').textContent).toBe('/ai?agent=projects');
    expect(askAiPath(['a', 'b'])).toBe('/ai?agent=projects');
  });

  it('is gone when the AI page or the Projects agent is not open for the person', () => {
    h.closed = new Set(['action_ai']);
    show();
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
    cleanup();
    h.closed = new Set(['ai_projects']);
    show();
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
  });

  it('an old "Ask AI inside projects" switch changes nothing', () => {
    h.closed = new Set(['project_ai']);
    show();
    expect(screen.getByRole('button', { name: 'Ask AI' })).toBeTruthy();
  });

  it('is gone when Project Management is closed for the person, and for a viewer', () => {
    h.closedPages = new Set(['dashboard']);
    show();
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
    cleanup();
    h.closedPages = new Set();
    h.viewer = true;
    show();
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
  });
});
