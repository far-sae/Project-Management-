// A meeting's short link, taskcalendar.co.uk/m/abc-defg-hij, opens the meeting's own join page.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const h = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/services/supabase/config', () => ({ supabase: { rpc: h.rpc } }));

import { MeetingShortLinkPage } from '@/pages/MeetingShortLink';

const Where: React.FC = () => { const at = useLocation(); return <p data-testid="where">{at.pathname}</p>; };
const open = (code: string) => render(
  <MemoryRouter initialEntries={[`/m/${code}`]}>
    <Routes>
      <Route path="/m/:code" element={<MeetingShortLinkPage />} />
      <Route path="/join/:token" element={<Where />} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => h.rpc.mockReset());
afterEach(cleanup);

describe('a meeting short link', () => {
  it('opens the join page of the meeting with that code', async () => {
    h.rpc.mockResolvedValue({ data: 'https://taskcalendar.co.uk/join/eyJhbGciOi.abc_DEF-123', error: null });
    open('abc-defg-hij');
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/join/eyJhbGciOi.abc_DEF-123'));
    expect(h.rpc).toHaveBeenCalledWith('meeting_join_link', { p_code: 'abc-defg-hij' });
  });

  it('says plainly when the link is wrong or the meeting is over, and asks nothing for a code that cannot be one', async () => {
    h.rpc.mockResolvedValue({ data: null, error: null });
    open('abc-defg-hij');
    expect(await screen.findByText(/This meeting link does not work any more/)).toBeTruthy();
    cleanup();
    h.rpc.mockReset();
    open('not-a-code');
    expect(await screen.findByText(/This meeting link does not work any more/)).toBeTruthy();
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it('never leaves for another site, whatever the answer says', async () => {
    h.rpc.mockResolvedValue({ data: 'https://evil.example/join/abc', error: null });
    open('abc-defg-hij');
    expect(await screen.findByText(/This meeting link does not work any more/)).toBeTruthy();
  });
});
