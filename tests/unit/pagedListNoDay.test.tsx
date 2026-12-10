// A long list that has no day to choose (people, balances): pages only.
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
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
