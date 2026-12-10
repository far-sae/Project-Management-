// A long list that has no day to choose (people, balances): pages only.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';

const NAMES = Array.from({ length: 23 }, (_, i) => `Person ${String(i + 1).padStart(2, '0')}`);

const People: React.FC<{ size?: number }> = ({ size }) => {
  const pages = usePagedList(NAMES, { key: 'team', size });
  return (
    <ActivityPaged pages={pages} dayPicker={false} what={{ pagesLabel: 'Pages of people', nothingOn: () => '' }}>
      <ul>{pages.shown.map((n) => <li key={n}>{n}</li>)}</ul>
    </ActivityPaged>
  );
};

afterEach(cleanup);

describe('a list with pages and no day', () => {
  it('shows no day to choose, ten at a time, and moves page by page', () => {
    render(<People />);
    expect(screen.queryByLabelText('Show a day')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(screen.getAllByRole('listitem')[0].textContent).toBe('Person 11');
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('takes another page size', () => {
    render(<People size={25} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(23);
    expect(screen.queryByRole('navigation', { name: 'Pages of people' })).toBeNull();
  });
});

describe('a list with days ahead (holidays, leave, pay runs)', () => {
  const Ahead: React.FC<{ futureDays?: boolean }> = ({ futureDays }) => {
    const rows = [{ id: 'h1', on: new Date('2099-12-25T12:00:00Z') }];
    const pages = usePagedList(rows, { key: 'ahead', at: (r) => r.on });
    return (
      <ActivityPaged pages={pages} futureDays={futureDays} what={{ pagesLabel: 'Pages', nothingOn: (d) => `Nothing on ${d}.` }}>
        <ul>{pages.shown.map((r) => <li key={r.id}>{r.id}</li>)}</ul>
      </ActivityPaged>
    );
  };

  it('a past list stops the day box at today; one with days ahead lets a later day be chosen', () => {
    const { unmount } = render(<Ahead />);
    expect((screen.getByLabelText('Show a day') as HTMLInputElement).max).not.toBe('');
    unmount();
    render(<Ahead futureDays />);
    const box = screen.getByLabelText('Show a day') as HTMLInputElement;
    expect(box.max).toBe('');
    fireEvent.change(box, { target: { value: '2099-12-25' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });
});

describe('quick dates beside the search: today, the last 7 or 30 days, or a day of your own', () => {
  // Days back from Thursday 10 December 2026, noon.
  const NOW = new Date(2026, 11, 10, 12, 0);
  const rows = [0, 1, 6, 7, 20, 40].map((back) => ({ id: `r${back}`, on: new Date(2026, 11, 10 - back, 9, 0) }));
  const ahead = [0, 3, 6, 7, 25, 45].map((fwd) => ({ id: `a${fwd}`, on: new Date(2026, 11, 10 + fwd, 9, 0) }));

  const List: React.FC<{ list: typeof rows; futureDays?: boolean }> = ({ list, futureDays }) => {
    const pages = usePagedList(list, { key: 'quick', at: (r) => r.on });
    return (
      <ActivityPaged
        pages={pages} futureDays={futureDays} what={{ pagesLabel: 'Pages', nothingOn: (d) => `Nothing on ${d}.` }}
        tools={<input aria-label="Search by name" />}
      >
        <ul>{pages.shown.map((r) => <li key={r.id}>{r.id}</li>)}</ul>
      </ActivityPaged>
    );
  };
  const ids = () => screen.queryAllByRole('listitem').map((li) => li.textContent);
  const choose = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('the search and the dates are on one line', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      render(<List list={rows} />);
      const bar = screen.getByLabelText('Search by name').parentElement as HTMLElement;
      expect(bar.contains(screen.getByLabelText('Show a day'))).toBe(true);
      expect(bar.contains(screen.getByRole('button', { name: 'Last 7 days' }))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('looking back: today, the last 7 days, the last 30 days, all, and a chosen day', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      render(<List list={rows} />);
      expect(ids()).toHaveLength(6);
      choose('Today');
      expect(ids()).toEqual(['r0']);
      expect(screen.getByRole('button', { name: 'Today' }).getAttribute('aria-pressed')).toBe('true');
      choose('Last 7 days');
      expect(ids()).toEqual(['r0', 'r1', 'r6']);
      choose('Last 30 days');
      expect(ids()).toEqual(['r0', 'r1', 'r6', 'r7', 'r20']);
      fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-12-03' } });
      expect(ids()).toEqual(['r7']);
      expect(screen.getByRole('button', { name: 'Last 30 days' }).getAttribute('aria-pressed')).toBe('false');
      choose('All');
      expect(ids()).toHaveLength(6);
      expect((screen.getByLabelText('Show a day') as HTMLInputElement).value).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a list with days ahead looks forward instead, and says when nothing is in the time chosen', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      render(<List list={ahead} futureDays />);
      expect(screen.queryByRole('button', { name: 'Last 7 days' })).toBeNull();
      choose('7 days ahead');
      expect(ids()).toEqual(['a0', 'a3', 'a6']);
      choose('30 days ahead');
      expect(ids()).toEqual(['a0', 'a3', 'a6', 'a7', 'a25']);
      cleanup();
      render(<List list={[{ id: 'old', on: new Date(2026, 0, 1) }]} />);
      choose('Today');
      expect(screen.getByText('Nothing today.')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
