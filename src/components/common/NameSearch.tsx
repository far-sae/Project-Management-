// A box to find people in a long list by name (or email). The list that uses
// it filters with nameMatches() and pages what is left.
import React from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** Whether any of the texts contains what was typed, ignoring capitals and extra spaces. */
export function nameMatches(query: string, ...texts: Array<string | null | undefined>): boolean {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return true;
  return texts.some((t) => (t ?? '').toLowerCase().replace(/\s+/g, ' ').includes(q));
}

export const NOBODY_FOUND = 'Nobody with that name.';

export const NameSearch: React.FC<{ value: string; onChange: (value: string) => void; className?: string }> = ({ value, onChange, className }) => (
  <div className={cn('relative w-full max-w-xs', className)}>
    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
    <Input
      type="search" aria-label="Search by name" placeholder="Search by name" value={value}
      onChange={(e) => onChange(e.target.value)} className="h-8 pl-8 text-sm"
    />
  </div>
);

export default NameSearch;
