import React, { useId } from 'react';
import { cn } from '@/lib/utils';
import {
  PROJECT_ROLES, projectRoleFor, teamRoleChoices,
  type InviteProjectRole, type InviteTeamRole, type RoleChoice,
} from '@/lib/inviteRoles';

type Props = {
  /** Only the owner may invite somebody as an org admin. */
  isOwner: boolean;
  teamRole: InviteTeamRole;
  /** The project role chosen; the one shown can differ (see projectRoleFor). */
  projectRole: InviteProjectRole;
  onTeamRoleChange: (role: InviteTeamRole) => void;
  onProjectRoleChange: (role: InviteProjectRole) => void;
};

function RoleGroup<T extends string>({
  label, name, choices, value, disabled, onChange, note,
}: {
  label: string;
  name: string;
  choices: RoleChoice<T>[];
  value: T;
  disabled?: boolean;
  onChange: (value: T) => void;
  note?: string;
}) {
  const labelId = useId();
  return (
    <div className="space-y-2">
      <p id={labelId} className="text-sm font-medium text-foreground">{label}</p>
      <div role="radiogroup" aria-labelledby={labelId} className="space-y-1.5">
        {choices.map((c) => {
          const checked = c.value === value;
          return (
            <label
              key={c.value}
              className={cn(
                'flex items-start gap-2.5 rounded-md border border-border px-3 py-2 text-sm',
                checked && 'border-primary bg-surface-2',
                disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:bg-surface-2',
              )}
            >
              <input
                type="radio"
                name={name}
                value={c.value}
                checked={checked}
                disabled={disabled}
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
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

/** The two roles of an invitation: in the whole team, and in this project. */
export const InviteRolePicker: React.FC<Props> = ({
  isOwner, teamRole, projectRole, onTeamRoleChange, onProjectRoleChange,
}) => {
  const name = useId();
  const shown = projectRoleFor(teamRole, projectRole);
  return (
    <div className="space-y-4">
      <RoleGroup
        label="Role in the whole team"
        name={`${name}-team`}
        choices={teamRoleChoices(isOwner)}
        value={teamRole}
        onChange={onTeamRoleChange}
      />
      <RoleGroup
        label="Role in this project"
        name={`${name}-project`}
        choices={PROJECT_ROLES}
        value={shown.role}
        disabled={shown.locked}
        onChange={onProjectRoleChange}
        note={
          teamRole === 'admin'
            ? 'An org admin manages every project.'
            : teamRole === 'viewer'
              ? 'An org viewer only looks, in every project they are in.'
              : undefined
        }
      />
    </div>
  );
};
