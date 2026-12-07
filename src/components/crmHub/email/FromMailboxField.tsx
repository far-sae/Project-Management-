// "From" in a CRM send window: which of the CRM's mailboxes the email goes
// from. Shown only when two or more can send; the default one is chosen.
import React, { useEffect, useId, useState } from 'react';
import { signroomClient } from '@/services/signroom/client';
import { defaultFrom, fromChoices, showsFromChoice, type CrmEmailView } from '@/lib/crmEmail';

export const FROM_SELECT = 'h-11 md:h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

/** The CRM's mailboxes for the workspace, read once per workspace; null until known (or when they cannot be read). */
export function useCrmMailboxes(workspaceId: string | null, enabled = true): CrmEmailView | null {
  const [view, setView] = useState<CrmEmailView | null>(null);
  useEffect(() => {
    if (!workspaceId || !enabled) return;
    let alive = true;
    signroomClient(workspaceId).call<CrmEmailView>('crm-email')
      .then((v) => { if (alive) setView(v); })
      // Without the list the email simply goes from the default mailbox.
      .catch(() => undefined);
    return () => { alive = false; };
  }, [workspaceId, enabled]);
  return view;
}

interface Props {
  workspaceId: string | null;
  /** The chosen mailbox's id; '' until the list is known. */
  value: string;
  onChange: (id: string) => void;
  /** Read the list only while the window is open. */
  open?: boolean;
  disabled?: boolean;
}

export const FromMailboxField: React.FC<Props> = ({ workspaceId, value, onChange, open = true, disabled }) => {
  const id = useId();
  const view = useCrmMailboxes(workspaceId, open);
  const choices = fromChoices(view);
  const shown = showsFromChoice(view);

  // The default mailbox is chosen as soon as the list is known.
  useEffect(() => {
    if (shown && !choices.some((c) => c.id === value)) onChange(defaultFrom(view));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, view]);

  if (!shown) return null;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${id}-from`} className="text-sm font-medium text-foreground">From</label>
      <select id={`${id}-from`} className={FROM_SELECT} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {choices.map((m) => (
          <option key={m.id} value={m.id}>{m.email}{m.isDefault ? ' (default)' : ''}</option>
        ))}
      </select>
    </div>
  );
};

export default FromMailboxField;
