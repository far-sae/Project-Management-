import React from 'react';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

const NO_WORKSPACE = '__none__';

/**
 * The workspace one person is in (hr_person_workspaces, 185), on a row of the
 * Team page. The owner and Org admins move people between workspaces here.
 */
export const PersonWorkspaceSelect: React.FC<{
  name: string;
  value: string | null;
  workspaces: Array<{ workspaceId: string; name: string }>;
  onChange: (workspaceId: string | null) => void;
  className?: string;
}> = ({ name, value, workspaces, onChange, className }) => (
  <Select
    value={value ?? NO_WORKSPACE}
    onValueChange={(next) => {
      const target = next === NO_WORKSPACE ? null : next;
      if (target !== value) onChange(target);
    }}
  >
    <SelectTrigger aria-label={`Workspace for ${name}`} className={cn('md:h-7 md:px-2 md:text-xs w-40', className)}>
      <SelectValue />
    </SelectTrigger>
    <SelectContent>
      {workspaces.map((w) => (
        <SelectItem key={w.workspaceId} value={w.workspaceId}>{w.name}</SelectItem>
      ))}
      <SelectItem value={NO_WORKSPACE}>No workspace</SelectItem>
    </SelectContent>
  </Select>
);

export default PersonWorkspaceSelect;
