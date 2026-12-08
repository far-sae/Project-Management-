import React, { useId } from 'react';
import { cn } from '@/lib/utils';
import { inviteChoices, type InviteChoice } from '@/lib/inviteRoles';

type Props = {
  /** Only the owner may invite an admin of the whole team. */
  isOwner: boolean;
  value: InviteChoice;
  onChange: (value: InviteChoice) => void;
};

/** The one "Role" choice of an invitation, with a short hint under each option. */
export const InviteRolePicker: React.FC<Props> = ({ isOwner, value, onChange }) => {
  const labelId = useId();
  const name = useId();
  return (
    <div className="space-y-2">
      <p id={labelId} className="text-sm font-medium text-foreground">Role</p>
      <div role="radiogroup" aria-labelledby={labelId} className="space-y-1.5">
        {inviteChoices(isOwner).map((c) => {
          const checked = c.value === value;
          return (
            <label
              key={c.value}
              className={cn(
                'flex cursor-pointer items-start gap-2.5 rounded-md border border-border px-3 py-2 text-sm hover:bg-surface-2',
                checked && 'border-primary bg-surface-2',
              )}
            >
              <input
                type="radio"
                name={name}
                value={c.value}
                checked={checked}
                onChange={() => onChange(c.value)}
                className="mt-0.5 accent-primary"
              />
              <span className="min-w-0">
                <span className="block font-medium text-foreground">{c.label}</span>
                <span className="block text-xs text-muted-foreground">{c.hint}</span>
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
};
