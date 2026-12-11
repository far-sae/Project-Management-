// "Automatic reminders: on/off": whether the tick "Send reminders
// automatically" starts on in the send windows of new agreements and invoices.
import React, { useId, useState } from 'react';
import { toast } from 'sonner';
import type { Workspace } from '../../../../api/_signroom/shared/types';
import { useSignroom } from '@/hooks/useSignroom';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import { SetupHint } from '@/components/common/SetupHint';
import { Card } from '@/components/signroom/billing/shared';
import { REMINDERS_SETUP_HINT } from '@/components/signroom/Reminders';
import type { SettingsCardProps } from './SenderCard';

export const RemindersCard: React.FC<SettingsCardProps & { ready: boolean }> = ({ workspace, readOnly, onSaved, onRefused, ready }) => {
  const id = useId();
  const { client } = useSignroom();
  const internals = useInternalsVisible();
  const [on, setOn] = useState(workspace.autoReminders !== false);
  const [busy, setBusy] = useState(false);

  // Not set up yet: only the person who runs the site is told; for everybody else there is no box.
  if (!ready) {
    return internals ? (
      <Card title="Automatic reminders">
        <p className="px-4 py-3 text-sm text-muted-foreground"><SetupHint other={null}>{REMINDERS_SETUP_HINT}</SetupHint></p>
      </Card>
    ) : null;
  }

  const save = async (next: boolean) => {
    setOn(next);
    setBusy(true);
    onRefused();
    try {
      onSaved(await client.call<Workspace>('workspaces/settings', { name: workspace.name, autoReminders: next }));
      toast.success(next ? 'Automatic reminders are on for new documents.' : 'Automatic reminders are off for new documents.');
    } catch (err) {
      setOn(!next);
      onRefused(err, 'Could not save the reminders setting');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Automatic reminders">
      <div className="flex flex-col gap-2 p-4">
        <label htmlFor={`${id}-reminders`} className="flex items-start gap-2 text-sm text-foreground">
          <input
            id={`${id}-reminders`} type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
            checked={on} disabled={readOnly || busy} onChange={(e) => void save(e.target.checked)}
          />
          <span>Automatic reminders: {on ? 'on' : 'off'}</span>
        </label>
        <p className="text-xs text-muted-foreground">
          On: when you send an agreement or an invoice, “Send reminders automatically” starts ticked. A signer who has not signed, or a
          client whose invoice is not marked paid, then gets one short email 2 days before the deadline and one on the day. You can
          untick it for any document, and stop the reminders later on the document’s page. Documents already sent are not changed.
        </p>
      </div>
    </Card>
  );
};

export default RemindersCard;
