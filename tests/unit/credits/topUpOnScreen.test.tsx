// When a paid action is refused because the team is out of credits, the screen
// says the one plain sentence, and the owner and admins get a "Top up" button
// that leads to the plan in Settings. Everybody else reads the sentence only.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';

const shown = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn(), success: vi.fn() }));
// A copy: the safety net replaces the copy's functions and calls these.
vi.mock('sonner', () => ({ toast: { ...shown } }));
vi.mock('@/services/supabase/config', () => ({ supabase: { rpc: vi.fn(async () => ({ data: null, error: null })) } }));

import { toast } from 'sonner';
import { installPublicToasts } from '@/lib/publicToasts';
import { TOP_UP_PATH, canTopUp, setCanTopUp } from '@/lib/outOfCredits';
import { OutOfCreditsHint } from '@/components/credits/OutOfCreditsHint';
import { CreditsChip } from '@/components/credits/CreditsChip';

installPublicToasts();

beforeEach(() => {
  for (const fn of Object.values(shown)) fn.mockReset();
  setCanTopUp(false);
  window.history.replaceState({}, '', '/crm');
});
afterEach(cleanup);

type Action = { label: string; onClick: () => void };
const lastOptions = () => shown.error.mock.calls.at(-1)?.[1] as { action?: Action } | undefined;

describe('the out-of-credits pop-up', () => {
  it('offers the owner and admins a Top up button that opens the plan in Settings', () => {
    setCanTopUp(true);
    const went = vi.fn();
    window.addEventListener('popstate', went);
    toast.error(OUT_OF_CREDITS_MESSAGE);
    expect(shown.error.mock.calls[0][0]).toBe(OUT_OF_CREDITS_MESSAGE);
    const action = lastOptions()?.action as Action;
    expect(action.label).toBe('Top up');
    action.onClick();
    expect(window.location.pathname + window.location.search).toBe(TOP_UP_PATH);
    expect(TOP_UP_PATH).toBe('/settings?tab=subscription');
    expect(went).toHaveBeenCalled();
    window.removeEventListener('popstate', went);
  });

  it('is the sentence only for everybody else', () => {
    toast.error(OUT_OF_CREDITS_MESSAGE);
    expect(shown.error.mock.calls[0][0]).toBe(OUT_OF_CREDITS_MESSAGE);
    expect(lastOptions()?.action).toBeUndefined();
  });

  it('leaves every other pop-up, and a button the screen chose itself, as they were', () => {
    setCanTopUp(true);
    toast.error('This lead was not found.');
    expect(lastOptions()).toBeUndefined();
    const own = { label: 'Retry', onClick: vi.fn() };
    toast.error(OUT_OF_CREDITS_MESSAGE, { action: own });
    expect(lastOptions()?.action).toBe(own);
  });
});

describe('the out-of-credits line on a screen', () => {
  const hint = (message: string | null) => render(<MemoryRouter><OutOfCreditsHint message={message} /></MemoryRouter>);

  it('is a Top up link for the owner and admins, under the sentence', () => {
    setCanTopUp(true);
    hint(OUT_OF_CREDITS_MESSAGE);
    expect(screen.getByRole('link', { name: 'Top up' }).getAttribute('href')).toBe(TOP_UP_PATH);
  });

  it('asks the others to go to the owner, and is nothing for any other message', () => {
    hint(OUT_OF_CREDITS_MESSAGE);
    expect(screen.queryByRole('link', { name: 'Top up' })).toBeNull();
    expect(screen.getByText('Ask the owner of your team to top up.')).toBeTruthy();
    cleanup();
    setCanTopUp(true);
    const { container } = hint('This lead was not found.');
    expect(container.textContent).toBe('');
  });
});

describe('who may top up', () => {
  it('is told by the side menu, which knows whether the person is the owner or an admin', () => {
    render(<MemoryRouter><CreditsChip canManage /></MemoryRouter>);
    expect(canTopUp()).toBe(true);
    cleanup();
    render(<MemoryRouter><CreditsChip canManage={false} /></MemoryRouter>);
    expect(canTopUp()).toBe(false);
    // The words-only chip at the top of a page says nothing about who is looking.
    setCanTopUp(true);
    render(<MemoryRouter><CreditsChip variant="page" canManage={false} /></MemoryRouter>);
    expect(canTopUp()).toBe(true);
  });
});
