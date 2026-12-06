// A person's picture in a list: their photo, or the first letter of their name when there is none.
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemberAvatar } from '@/components/common/MemberAvatar';

afterEach(cleanup);

describe('a member picture', () => {
  it('shows the photo when the person has one', () => {
    const { container } = render(<MemberAvatar name="ZgXd Gaming" photoURL="https://example.com/p.png" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://example.com/p.png');
  });

  it('shows the first letter when there is no photo, or the photo cannot be loaded', () => {
    render(<MemberAvatar name="securovix" />);
    expect(screen.getByText('S')).toBeTruthy();
    cleanup();
    const { container } = render(<MemberAvatar name="Dana" photoURL="https://example.com/gone.png" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('D')).toBeTruthy();
  });
});
