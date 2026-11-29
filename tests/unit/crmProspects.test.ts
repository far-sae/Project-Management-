// Find leads: how a typed list is read.
import { describe, expect, it } from 'vitest';
import { splitList } from '@/lib/crmProspects';

describe('what is typed into a filter', () => {
  it('is split on commas, semicolons and new lines, without repeats', () => {
    expect(splitList(' CEO, Founder;Head of  Sales\nceo\n\n')).toEqual(['CEO', 'Founder', 'Head of Sales']);
    expect(splitList('')).toEqual([]);
  });
});
