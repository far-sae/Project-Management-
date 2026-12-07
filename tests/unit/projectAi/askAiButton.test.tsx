// "Ask AI" on the project pages opens the AI page with the Projects agent
// chosen, and on a project page with that project as what the chat is about.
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

const show = (projectIds: string[], page: 'project_management' | 'dashboard' = 'project_management') =>
  render(
    <MemoryRouter initialEntries={['/project/p-web']}>
      <Routes>
        <Route path="*" element={<><AskAiButton projectIds={projectIds} page={page} /><Where /></>} />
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
  it('on a project page opens the AI page with the Projects agent and that project', () => {
    show(['p-web']);
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));
    expect(screen.getByTestId('where').textContent).toBe('/ai?agent=projects&project=p-web');
  });

  it('on the home page opens the Projects agent, also for a new account with no project yet', () => {
    show([], 'dashboard');
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));
    expect(screen.getByTestId('where').textContent).toBe('/ai?agent=projects');
    expect(askAiPath(['a', 'b'])).toBe('/ai?agent=projects');
  });

  it('is gone when the owner switched the AI off for the person (here or for the whole AI page)', () => {
    h.closed = new Set(['project_ai']);
    show(['p-web']);
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
    cleanup();
    h.closed = new Set(['action_ai']);
    show(['p-web']);
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
  });

  it('is gone when Project Management is closed for the person, and for a viewer', () => {
    h.closedPages = new Set(['project_management']);
    show(['p-web']);
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
    cleanup();
    h.closedPages = new Set();
    h.viewer = true;
    show(['p-web']);
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
  });
});
