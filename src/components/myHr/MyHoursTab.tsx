import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { addWeeks, format, startOfWeek } from 'date-fns';
import { Clock, Loader2, MessageSquareWarning } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { StatusPill } from '@/components/common/StatusPill';
import { publicMessage } from '@/lib/publicError';
import { hoursByWeek, hoursText, shiftSeconds } from '@/lib/hrSelf';
import {
  askToFixTime, listMyShifts, listMyTimeFixRequests, type MyShift, type TimeFixRequest,
} from '@/services/supabase/myHr';
import { TABLE_BOX, TABLE_HEAD_ROW, TABLE_ROW } from '@/components/hr/leave/leaveView';
import { EmptyBox, ErrorBox, LoadingBox } from './MyHrBits';

/** How many weeks back the page shows. */
const WEEKS_SHOWN = 8;

interface MyHoursTabProps {
  organizationId: string;
  userId: string;
}

/** The person's own shifts by week, read only. A wrong time is put right by asking the owner or HR. */
export const MyHoursTab: React.FC<MyHoursTabProps> = ({ organizationId, userId }) => {
  const [shifts, setShifts] = useState<MyShift[]>([]);
  const [asks, setAsks] = useState<TimeFixRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fixing, setFixing] = useState<MyShift | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const since = addWeeks(startOfWeek(new Date(), { weekStartsOn: 1 }), -(WEEKS_SHOWN - 1));
      setShifts(await listMyShifts(organizationId, userId, since));
      setError(null);
    } catch (e) {
      setError(publicMessage(e, 'Could not load your hours.'));
    } finally {
      setLoading(false);
    }
    try {
      setAsks(await listMyTimeFixRequests(organizationId, userId));
    } catch {
      // The hours still show without the list of asks.
      setAsks([]);
    }
  }, [organizationId, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const now = new Date();
  const weeks = useMemo(() => hoursByWeek(shifts, now), [shifts]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <LoadingBox label="Loading your hours" />;
  if (error) return <ErrorBox message={error} onRetry={() => void load()} />;

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        Your clock-in times for the last {WEEKS_SHOWN} weeks. If a time is wrong, press Ask to fix.
      </p>

      {weeks.length === 0 ? (
        <EmptyBox icon={Clock} title="No hours yet." note="Your shifts show here after you clock in." />
      ) : (
        weeks.map((week) => (
          <section key={week.weekStart} className="flex flex-col gap-2" aria-label={week.label}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">{week.label}</h2>
              <span className="text-sm tabular-nums text-muted-foreground">{hoursText(week.totalSeconds)} in total</span>
            </div>
            <div className={TABLE_BOX}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead>
                    <tr className={TABLE_HEAD_ROW}>
                      <th scope="col" className="px-4 font-medium">Day</th>
                      <th scope="col" className="px-4 font-medium">In</th>
                      <th scope="col" className="px-4 font-medium">Out</th>
                      <th scope="col" className="px-4 text-right font-medium">Hours</th>
                      <th scope="col" className="px-4 font-medium">Project</th>
                      <th scope="col" className="px-4 text-right font-medium"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {week.entries.map((s) => (
                      <tr key={s.entryId} className={TABLE_ROW}>
                        <td className="whitespace-nowrap px-4">{format(s.clockedInAt, 'EEE d MMM')}</td>
                        <td className="whitespace-nowrap px-4 tabular-nums">{format(s.clockedInAt, 'HH:mm')}</td>
                        <td className="whitespace-nowrap px-4 tabular-nums">
                          {s.clockedOutAt ? format(s.clockedOutAt, 'HH:mm') : <StatusPill tone="info">On the clock</StatusPill>}
                        </td>
                        <td className="px-4 text-right tabular-nums">{hoursText(shiftSeconds(s, now))}</td>
                        <td className="max-w-[14rem] truncate px-4 text-muted-foreground">{s.projectName || '—'}</td>
                        <td className="whitespace-nowrap px-4 text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setFixing(s)}
                            aria-label={`Ask to fix ${format(s.clockedInAt, 'EEE d MMM')}`}
                          >
                            Ask to fix
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        ))
      )}

      {asks.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Your requests to fix a time">
          <h2 className="text-sm font-semibold text-foreground">Your requests to fix a time</h2>
          <ul className="divide-y divide-border/60 rounded-lg border border-border">
            {asks.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-medium tabular-nums">{format(new Date(`${a.workDate}T12:00:00`), 'EEE d MMM yyyy')}</p>
                  <p className="truncate text-muted-foreground" title={a.note}>{a.note}</p>
                </div>
                <StatusPill tone={a.status === 'done' ? 'success' : 'warning'}>{a.status === 'done' ? 'Done' : 'Waiting'}</StatusPill>
              </li>
            ))}
          </ul>
        </section>
      )}

      <AskToFixDialog
        shift={fixing}
        onClose={() => setFixing(null)}
        onSend={async (note) => {
          if (!fixing) return;
          await askToFixTime(organizationId, userId, {
            entryId: fixing.entryId,
            workDate: format(fixing.clockedInAt, 'yyyy-MM-dd'),
            note,
          });
          toast.success('Sent. The owner or HR will look at it.');
          setFixing(null);
          void load();
        }}
      />
    </div>
  );
};

const AskToFixDialog: React.FC<{
  shift: MyShift | null;
  onClose: () => void;
  onSend: (note: string) => Promise<void>;
}> = ({ shift, onClose, onSend }) => {
  const id = useId();
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (shift) setNote('');
  }, [shift]);

  const send = async () => {
    if (!note.trim()) return;
    setSending(true);
    try {
      await onSend(note.trim());
    } catch (e) {
      toast.error(publicMessage(e, 'Could not send it. Please try again.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={shift !== null} onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageSquareWarning className="h-4 w-4" aria-hidden />
              Ask to fix a time
            </DialogTitle>
            <DialogDescription>
              {shift
                ? `${format(shift.clockedInAt, 'EEE d MMM')}, ${format(shift.clockedInAt, 'HH:mm')} – ${shift.clockedOutAt ? format(shift.clockedOutAt, 'HH:mm') : 'now'}. The owner or HR will see your note.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-note`}>What is wrong?</Label>
            <Textarea
              id={`${id}-note`}
              rows={3}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="For example: I left at 17:30, not 12:00."
              disabled={sending}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={sending}>Cancel</Button>
            <Button type="submit" disabled={sending || !note.trim()}>
              {sending && <Loader2 className="animate-spin" aria-hidden />}
              Send
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default MyHoursTab;
