// Automatic reminders for an agreement or an invoice: the tick in the send
// window ("Send reminders automatically"), and the box on the document's page
// that shows what is planned, what went, and lets them be stopped.
import React, { useState } from 'react';
import { BellOff, BellRing, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import type { ReminderLine, ReminderView, Workspace } from '../../../api/_signroom/shared/types';
import { useSignroom } from '@/hooks/useSignroom';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import { errorSentence } from '@/lib/signroom/billing';
import { cn } from '@/lib/utils';
import { SetupHint } from '@/components/common/SetupHint';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card } from './billing/shared';
import { useServerData } from './billing/useBilling';

/** What the person who runs the site reads while the reminders' database file is not run. Nobody else sees it. */
export const REMINDERS_SETUP_HINT =
  'Automatic reminders are not set up yet: run supabase/crm_setup.sql (it holds 282_document_reminders.sql) in the Supabase SQL editor.';

type Kind = 'agreement' | 'invoice';
const DEADLINE: Record<Kind, string> = { agreement: 'deadline', invoice: 'due date' };

/** The label of the tick, the same words in both send windows. */
export const reminderTickLabel = (what: Kind): string =>
  `Send reminders automatically: 2 days before the ${DEADLINE[what]} and on the day`;

/**
 * Whether reminders can be offered in a send window, and whether the tick
 * starts on: the workspace's own choice (Document settings → Records), which
 * is on unless somebody switched it off. `ready` is null until the server has
 * answered, and false while the reminders' database file is not run.
 */
export function useReminderSetup(active = true): { ready: boolean | null; startOn: boolean } {
  const { data } = useServerData<{ workspace?: Workspace; remindersReady?: boolean }>(active ? 'session' : null);
  return { ready: data ? data.remindersReady === true : null, startOn: data?.workspace?.autoReminders !== false };
}

interface TickProps {
  what: Kind;
  /** From useReminderSetup: nothing is offered until reminders are set up. */
  ready: boolean | null;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Who gets them, for the line under the tick: "the signers", or the client's address. */
  to: string;
  /** An agreement may have no deadline: then there is nothing to remind about. */
  hasDeadline?: boolean;
  className?: string;
}

/**
 * The tick in a send window. Ticking it is the sender's yes to the two
 * reminders, so the line under it says exactly what goes and to whom.
 */
export const ReminderTick: React.FC<TickProps> = ({ what, ready, checked, onChange, to, hasDeadline = true, className }) => {
  const internals = useInternalsVisible();
  if (ready === null) return null;
  if (!ready) {
    return internals
      ? <p className={cn('text-xs text-muted-foreground', className)}><SetupHint other={null}>{REMINDERS_SETUP_HINT}</SetupHint></p>
      : null;
  }
  return (
    <label className={cn('flex items-start gap-2 text-sm text-foreground', className)}>
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0">
        {reminderTickLabel(what)}
        <span className="block text-xs text-muted-foreground">
          {!checked
            ? 'No reminders are sent for this one.'
            : !hasDeadline
              ? <span className="text-warning-soft-foreground">Add a deadline to have reminders sent.</span>
              : what === 'agreement'
                ? `Each signer who has not signed (${to}) gets one short email with the signing link 2 days before the deadline, and one on the deadline day. You can stop them on the agreement's page.`
                : `If it is not marked paid, ${to} gets one short email 2 days before the due date and one on the day, with the amount still to pay. You can stop them on the invoice's page.`}
        </span>
      </span>
    </label>
  );
};

const LINE_TONE: Record<ReminderLine['state'], string> = {
  planned: 'text-foreground',
  sending: 'text-foreground',
  sent: 'text-success',
  failed: 'text-destructive',
  skipped: 'text-muted-foreground',
};

interface BoxProps {
  what: Kind;
  /** `agreements/<id>/reminders` or `billing/<id>/reminders`. */
  path: string;
  /** Who they go to, for the question before they are switched on. */
  to: string;
  /** The document's name or number, for that question. */
  name: string;
  /** False when the owner closed sending for this person: they can stop reminders, not start them. */
  maySend?: boolean;
}

/**
 * "Reminders" on a document's page: "Reminder planned for 14 Dec", "Reminder
 * sent 14 Dec, 09:02 to …", "Reminder not sent: the address is on the
 * do-not-email list", with "Stop reminders". The server writes the lines.
 */
export const ReminderBox: React.FC<BoxProps> = ({ what, path, to, name, maySend = true }) => {
  const { client } = useSignroom();
  const internals = useInternalsVisible();
  const { data, loading, error, notSetUp, reload } = useServerData<ReminderView>(path);
  const [changed, setChanged] = useState<ReminderView | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const view = changed ?? data;

  const set = async (on: boolean) => {
    setBusy(true);
    try {
      setChanged(await client.call<ReminderView>(path, { on }));
      toast.success(on ? 'Reminders are on.' : 'Reminders are stopped.');
    } catch (err) {
      toast.error(errorSentence(err, 'The reminders could not be changed. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    setChanged(null);
    await reload();
  };

  // The box is an extra on the page: when it cannot be read, the page goes on without it.
  if (!view && error && !notSetUp) return null;
  // Not set up yet: only the person who runs the site is told; for everybody else there is simply no box.
  if ((view && !view.ready) || notSetUp) {
    return internals ? (
      <Card title="Reminders">
        <p className="px-4 py-3 text-sm text-muted-foreground"><SetupHint other={null}>{REMINDERS_SETUP_HINT}</SetupHint></p>
      </Card>
    ) : null;
  }

  return (
    <Card
      title="Reminders"
      action={
        <Button size="sm" variant="ghost" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={loading ? 'animate-spin' : undefined} aria-hidden /> Refresh
        </Button>
      }
    >
      {!view ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">Loading the reminders</p>
      ) : (
        <div className="flex flex-col gap-2 px-4 py-3">
          {view.lines.length > 0 && (
            <ul className="flex flex-col gap-1" aria-label="Reminders">
              {view.lines.map((line, n) => (
                <li key={`${line.kind}-${n}`} className={cn('break-words text-sm', LINE_TONE[line.state])}>{line.text}</li>
              ))}
            </ul>
          )}
          {view.note && <p className="text-sm text-muted-foreground">{view.note}</p>}
          {view.repeatDays > 0 && (
            <p className="text-sm text-muted-foreground">
              A reminder also goes {view.repeatDays === 1 ? 'every day' : `every ${view.repeatDays} days`} until everyone has signed. That was chosen when it was sent.
            </p>
          )}
          {(view.canStop || (view.canStart && maySend)) && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {view.canStop && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void set(false)}>
                  <BellOff aria-hidden /> Stop reminders
                </Button>
              )}
              {view.canStart && maySend && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(true)}>
                  <BellRing aria-hidden /> Send reminders automatically
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {/* Switching them on is a yes to emails going out later, so it asks first, like every send. */}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send reminders automatically?</AlertDialogTitle>
            <AlertDialogDescription>
              For <span className="font-medium text-foreground">{name}</span>:{' '}
              <span className="font-medium text-foreground">{to}</span>{' '}
              {view && !view.hasDeadline
                ? 'gets the reminder every few days again, as chosen when it was sent, until it is signed.'
                : `gets one short email 2 days before the ${DEADLINE[what]} and one on the day, unless it is ${what === 'invoice' ? 'marked paid' : 'signed'} first.`}
              {' '}You can stop them here at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setAsking(false); void set(true); }}>
              <BellRing aria-hidden />Yes, send reminders
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default ReminderBox;
